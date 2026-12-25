"""Trava de rede do yt-dlp e recusa antes do download."""

import os
import socket
import threading
import unittest
from unittest import mock

from server import main


def _fake_infos(*ips: str) -> list[tuple]:
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443)) for ip in ips]


class NetworkGuardTests(unittest.TestCase):
    def test_guard_blocks_private_addresses_only_inside_guarded_threads(self) -> None:
        with mock.patch.object(main, "_ORIGINAL_GETADDRINFO", return_value=_fake_infos("192.168.0.1")):
            # Fora da trava (rotas de login, devtools locais), nada muda.
            self.assertEqual(socket.getaddrinfo("roteador.exemplo", 80)[0][4][0], "192.168.0.1")
            with main._network_guard():
                with self.assertRaises(socket.gaierror):
                    socket.getaddrinfo("roteador.exemplo", 80)

    def kept(self, **guard: bool) -> list[str]:
        infos = _fake_infos("10.0.0.5", "93.184.216.34", "127.0.0.1")
        with mock.patch.object(main, "_ORIGINAL_GETADDRINFO", return_value=infos):
            with main._network_guard(**guard):
                return [info[4][0] for info in socket.getaddrinfo("misto.exemplo", 443)]

    def test_guard_keeps_only_public_addresses(self) -> None:
        self.assertEqual(self.kept(), ["93.184.216.34"])

    def test_loopback_passes_only_when_the_call_uses_an_account(self) -> None:
        self.assertEqual(self.kept(loopback=True), ["93.184.216.34", "127.0.0.1"])
        self.assertTrue(main._uses_account({"cookiefile": "x"}))
        self.assertTrue(main._uses_account({"cookiesfrombrowser": ("edge",)}))
        self.assertFalse(main._uses_account({"quiet": True}))

    def test_inner_guard_does_not_open_the_outer_one(self) -> None:
        with mock.patch.object(main, "_ORIGINAL_GETADDRINFO", return_value=_fake_infos("127.0.0.1")):
            with main._network_guard():
                with main._network_guard(loopback=True):
                    socket.getaddrinfo("127.0.0.1", 80)
                with self.assertRaises(socket.gaierror):
                    socket.getaddrinfo("127.0.0.1", 80)

    def test_configured_proxy_passes_only_with_its_exact_host_and_port(self) -> None:
        proxies = {"https": "http://10.0.0.9:3128", "http": "proxy.empresa", "no": "localhost", "ftp": "http://x:abc"}
        with (
            mock.patch.object(main.urllib.request, "getproxies", return_value=proxies),
            mock.patch.object(main, "_ORIGINAL_GETADDRINFO", return_value=_fake_infos("10.0.0.9")),
            main._network_guard(),
        ):
            self.assertEqual(socket.getaddrinfo("10.0.0.9", 3128)[0][4][0], "10.0.0.9")
            self.assertEqual(socket.getaddrinfo("Proxy.Empresa", 80)[0][4][0], "10.0.0.9")
            for host, port in (("10.0.0.9", 80), ("10.0.0.8", 3128), ("localhost", 80), ("x", 80)):
                with self.subTest(host=host, port=port), self.assertRaises(socket.gaierror):
                    socket.getaddrinfo(host, port)

    def test_guard_is_per_thread(self) -> None:
        seen: list[str] = []
        with mock.patch.object(main, "_ORIGINAL_GETADDRINFO", return_value=_fake_infos("192.168.0.1")):
            with main._network_guard():
                worker = threading.Thread(target=lambda: seen.append(socket.getaddrinfo("x", 80)[0][4][0]))
                worker.start()
                worker.join()
        self.assertEqual(seen, ["192.168.0.1"])


class DownloadRefusalTests(unittest.TestCase):
    def test_live_is_refused_before_download(self) -> None:
        self.assertIn("ao vivo", main._download_refusal({"is_live": True}))
        self.assertIn("ao vivo", main._download_refusal({"live_status": "is_upcoming"}))

    def test_duration_limit_applies_to_download(self) -> None:
        with mock.patch.dict(os.environ, {"VARISPEED_MAX_DURATION_SECONDS": "60"}):
            self.assertIn("60 segundos", main._download_refusal({"duration": 61}))
            self.assertEqual(main._download_refusal({"duration": 59}), "")

    def test_filesize_limit(self) -> None:
        with mock.patch.object(main, "MAX_FILESIZE_MB", 10):
            self.assertIn("10 MB", main._download_refusal({"filesize_approx": 11 * 1024 * 1024}))
            self.assertEqual(main._download_refusal({"filesize": 5 * 1024 * 1024}), "")

    def test_regular_media_passes(self) -> None:
        self.assertEqual(main._download_refusal({"duration": 200, "filesize": 4_000_000}), "")


if __name__ == "__main__":
    unittest.main()
