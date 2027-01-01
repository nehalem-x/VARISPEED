"""O servidor só responde ao endereço deste computador (DNS rebinding)."""

from __future__ import annotations

import asyncio
import json
import unittest
from unittest import mock

from server import main


def call(path: str, host: str, *, method: str = "GET", origin: str = "", body: bytes = b"") -> tuple[int, dict, bytes]:
    """Passa um pedido pelo app inteiro, com middleware, sem abrir porta."""
    headers = [(b"host", host.encode())] if host else []
    headers.append((b"content-type", b"application/json"))
    if origin:
        headers.append((b"origin", origin.encode()))
    scope = {
        "type": "http", "http_version": "1.1", "method": method, "path": path, "raw_path": path.encode(),
        "query_string": b"", "headers": headers, "client": ("127.0.0.1", 50000), "server": ("127.0.0.1", 8765),
        "scheme": "http", "root_path": "",
    }
    sent: list[dict] = []
    received = iter([{"type": "http.request", "body": body, "more_body": False}])

    async def receive() -> dict:
        message = next(received, None)
        if message is None:
            # O navegador continua na linha até a resposta chegar.
            await asyncio.Event().wait()
        return message

    async def send(message: dict) -> None:
        sent.append(message)

    asyncio.run(main.app(scope, receive, send))
    content = b"".join(message.get("body", b"") for message in sent[1:])
    return sent[0]["status"], {k.decode(): v.decode() for k, v in sent[0]["headers"]}, content


class HostTests(unittest.TestCase):
    def setUp(self) -> None:
        patcher = mock.patch.object(main, "_machine_names", return_value=frozenset({"recepcao", "recepcao.local"}))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_addresses_of_this_computer_are_accepted(self) -> None:
        for host in ("127.0.0.1:8765", "localhost:8765", "LOCALHOST", "192.168.1.20:8765", "[::1]:8765",
                     "Recepcao:8765", "RECEPCAO.local.:8765", "recepcao.lan:8765", "recepcao.home.arpa"):
            with self.subTest(host=host):
                self.assertEqual(call("/theme-boot.js", host)[0], 200)

    def test_other_names_are_refused_with_421(self) -> None:
        for host in ("mau.exemplo:8765", "recepcao.mau.exemplo", "outro.lan", "127.0.0.1.mau.exemplo", "localhost.mau.exemplo", "", "[::1", "a b"):
            for path in ("/", "/api/auth/status"):
                with self.subTest(host=host, path=path):
                    status, headers, body = call(path, host)
                    self.assertEqual(status, 421)
                    self.assertIn("127.0.0.1", json.loads(body)["detail"])
                    self.assertEqual(headers["x-frame-options"], "DENY")

    def test_other_sites_cannot_import_with_the_owner_account(self) -> None:
        body = json.dumps({"url": "https://exemplo.com/a"}).encode()
        for path, worker in (("/api/media/info", "_extract_info_sync"), ("/api/media/audio", "_download_sync")):
            with self.subTest(path=path), mock.patch.object(main, worker) as called:
                status, _, _ = call(path, "127.0.0.1", method="POST", origin="https://mau.exemplo", body=body)
                self.assertEqual(status, 403)
                called.assert_not_called()

    def test_own_interface_still_imports(self) -> None:
        body = json.dumps({"url": "https://exemplo.com/a"}).encode()
        with (
            mock.patch.object(main, "_validate_url", side_effect=lambda url: url),
            mock.patch.object(main, "_extract_info_sync", return_value={"title": "ok"}),
        ):
            for host, origin in (
                ("127.0.0.1", ""),
                ("127.0.0.1", f"http://127.0.0.1:{main.APP_PORT}"),
                ("127.0.0.1", f"http://localhost:{main.APP_PORT}"),
                # Uvicorn manual em outra porta e acesso pelo nome da máquina.
                ("127.0.0.1:8000", "http://127.0.0.1:8000"),
                ("recepcao:8765", "http://recepcao:8765"),
            ):
                with self.subTest(origin=origin):
                    status, _, content = call("/api/media/info", host, method="POST", origin=origin, body=body)
                    self.assertEqual((status, json.loads(content)), (200, {"title": "ok"}))


class MachineNameTests(unittest.TestCase):
    def test_uses_hostname_local_and_full_name(self) -> None:
        main._machine_names.cache_clear()
        self.addCleanup(main._machine_names.cache_clear)
        with (
            mock.patch.object(main.socket, "gethostname", return_value="RECEPCAO"),
            mock.patch.object(main.socket, "getfqdn", return_value="Recepcao.empresa.com.br."),
        ):
            self.assertEqual(main._machine_names(), {"recepcao", "recepcao.local", "recepcao.empresa.com.br"})


if __name__ == "__main__":
    unittest.main()
