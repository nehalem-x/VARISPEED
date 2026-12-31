"""O VARISPEED não toma a porta de outro programa."""

from __future__ import annotations

import contextlib
import http.client
import http.server
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import launcher
from server import network_prefs, port_choice, relaunch
from server import serve as serve_module


def serve(body: bytes, host: str = "0.0.0.0", status: int = 200) -> http.server.ThreadingHTTPServer:
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args: object) -> None:
            pass

    server = http.server.ThreadingHTTPServer((host, 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


OURS = json.dumps({"ok": True, "yt_dlp": "2026.12.12"}).encode()


class PortCase(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.prefs = Path(folder.name) / "port.json"
        for patcher in (
            patch.object(port_choice, "prefs_file", lambda: self.prefs),
            patch.dict(os.environ),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        os.environ.pop("VARISPEED_PORT", None)

    def start(self, *args: object, **kwargs: object) -> int:
        server = serve(*args, **kwargs)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server.server_address[1]

    def candidates(self, *ports: int) -> None:
        class Ports(tuple):
            start = ports[0]
            stop = ports[-1] + 1

        for name, value in (("DEFAULT_PORT", ports[0]), ("CANDIDATES", Ports(ports))):
            patcher = patch.object(port_choice, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)


class PortChoiceTests(PortCase):
    def test_porta_em_uso_em_todos_os_enderecos_nao_esta_livre(self) -> None:
        port = self.start(b"outro")
        self.assertFalse(port_choice.is_free(port))
        self.assertFalse(port_choice.is_free(port, "0.0.0.0"))

    def test_porta_em_uso_so_no_endereco_local_nao_esta_livre(self) -> None:
        port = self.start(b"outro", "127.0.0.1")
        self.assertFalse(port_choice.is_free(port))
        self.assertFalse(port_choice.is_free(port, "0.0.0.0"))

    def test_reconhece_quem_responde(self) -> None:
        self.assertEqual(port_choice.identify(self.start(OURS)), port_choice.OURS)
        for body in (b'{"status":"ok"}', b'{"ok":true}', b"[]", b"<html>", b""):
            self.assertEqual(port_choice.identify(self.start(body)), port_choice.OTHER, body)
        self.assertEqual(port_choice.identify(self.start(b"nao", status=404)), port_choice.OTHER)
        self.assertEqual(port_choice.identify(free_port()), port_choice.FREE)

    @unittest.skipUnless(os.name == "nt" and socket.has_ipv6, "o caso é do Windows com IPv6")
    def test_porta_em_uso_em_ipv6_nao_esta_livre(self) -> None:
        # O Node e outros servidores escutam em [::], que também atende IPv4.
        with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as other:
            other.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            other.bind(("::", 0))
            other.listen()
            self.assertFalse(port_choice.is_free(other.getsockname()[1]))

    def test_maquina_sem_ipv6_continua_achando_porta_livre(self) -> None:
        real = socket.socket

        def only_ipv4(family: int = socket.AF_INET, *args: object, **kwargs: object) -> socket.socket:
            if family == socket.AF_INET6:
                raise OSError("sem IPv6")
            return real(family, *args, **kwargs)

        port = free_port()
        with patch.object(port_choice.socket, "socket", only_ipv4):
            self.assertTrue(port_choice.is_free(port))

    def test_sem_porta_guardada_usa_a_proxima_livre_e_guarda_quando_abre(self) -> None:
        busy, spare = self.start(b'{"status":"ok"}'), free_port()
        self.candidates(busy, spare)
        self.assertEqual(port_choice.choose(), spare)
        self.assertFalse(self.prefs.exists())
        port_choice.confirm(spare)
        self.assertEqual(json.loads(self.prefs.read_text()), {"port": spare})
        # Na próxima abertura a porta guardada vale, sem voltar para a disputada.
        self.assertEqual(port_choice.saved_port(), spare)

    def test_primeira_abertura_guarda_tambem_a_porta_padrao(self) -> None:
        default = free_port()
        self.candidates(default, free_port())
        port_choice.confirm(port_choice.choose())
        self.assertEqual(json.loads(self.prefs.read_text()), {"port": default})

    def test_porta_guardada_ocupada_por_outro_programa_avisa_em_vez_de_mudar(self) -> None:
        busy, spare = self.start(b"outro"), free_port()
        self.candidates(busy, spare)
        port_choice.confirm(busy)
        with self.assertRaises(port_choice.LibraryPortTakenError) as caught:
            port_choice.choose()
        self.assertIn("Biblioteca", str(caught.exception))
        self.assertIn(str(busy), str(caught.exception))
        self.assertEqual(port_choice.saved_port(), busy)
        # O botão da tela inicial pede outro endereço, que passa a valer.
        self.assertEqual(port_choice.next_port(), spare)

    def test_porta_fixa_nao_muda_a_porta_guardada(self) -> None:
        os.environ["VARISPEED_PORT"] = "8790"
        port_choice.confirm(8790)
        self.assertFalse(self.prefs.exists())

    def test_porta_recusada_conta_como_de_outro_programa(self) -> None:
        # Reservada pelo Windows ou presa sem ninguém escutando: não é um VARISPEED travado.
        with socket.socket() as held:
            held.bind(("127.0.0.1", 0))
            port, spare = held.getsockname()[1], free_port()
            with patch.object(port_choice, "is_free", lambda p, host="": p != port):
                self.assertEqual(port_choice.identify(port), port_choice.OTHER)
                self.candidates(port, spare)
                self.assertEqual(port_choice.choose(), spare)

    def test_varispeed_ja_aberto_e_reaproveitado(self) -> None:
        port = self.start(OURS)
        self.candidates(port, free_port())
        self.assertEqual(port_choice.choose(), port)
        self.assertFalse(self.prefs.exists())

    def test_porta_que_nao_responde_nao_muda_a_biblioteca_de_lugar(self) -> None:
        with socket.socket() as mute:
            mute.bind(("0.0.0.0", 0))
            mute.listen()
            self.candidates(mute.getsockname()[1], free_port())
            with (
                patch.object(port_choice, "HEALTH_TIMEOUT", 0.5),
                self.assertRaisesRegex(port_choice.PortBusyError, "VARISPEED_PORT"),
            ):
                port_choice.choose()
        self.assertFalse(self.prefs.exists())

    def test_porta_fixa_invalida_da_erro_claro(self) -> None:
        for value in ("abc", "99999", "0", "-1", "8765.5", "9" * 400, "²"):
            os.environ["VARISPEED_PORT"] = value
            with self.subTest(value=value[:12]), self.assertRaisesRegex(port_choice.PortBusyError, "VARISPEED_PORT"):
                port_choice.choose()

    def test_porta_fixa_ocupada_da_erro_claro(self) -> None:
        port = self.start(b"outro")
        os.environ["VARISPEED_PORT"] = str(port)
        with self.assertRaisesRegex(port_choice.PortBusyError, str(port)):
            port_choice.choose()

    def test_preferencia_estragada_volta_ao_padrao(self) -> None:
        for text in ("", "[]", '{"port":"8766"}', '{"port":22}', "null"):
            self.prefs.write_text(text)
            self.assertEqual(port_choice.saved_port(), port_choice.DEFAULT_PORT, text)

    def test_reinicio_espera_a_porta_ficar_livre(self) -> None:
        port = self.start(OURS, "127.0.0.1")
        root = self.prefs.parent
        with patch.object(relaunch, "ROOT", root), patch.object(relaunch.subprocess, "Popen") as popen:
            self.assertEqual(relaunch.main(["--port", str(port), "--wait", "0.3"]), 1)
        popen.assert_not_called()
        self.assertIn(str(port), (root / "logs" / "server.log").read_text(encoding="utf-8"))

    @unittest.skipUnless(os.name == "nt", "só o Windows abre os dois endereços na mesma porta")
    def test_reinicio_volta_mesmo_com_outro_programa_em_todos_os_enderecos(self) -> None:
        port = self.start(b"outro")
        self.assertFalse(port_choice.is_free(port))
        with patch.object(relaunch, "ROOT", self.prefs.parent), patch.object(relaunch.subprocess, "Popen") as popen:
            self.assertEqual(relaunch.main(["--port", str(port), "--wait", "0.3"]), 0)
        popen.assert_called_once()

    def test_quem_ja_usava_e_avisado_em_vez_de_abrir_com_a_biblioteca_vazia(self) -> None:
        busy, spare = self.start(b"outro"), free_port()
        self.candidates(busy, spare)
        (self.prefs.parent / "ytdlp-update.json").write_text("{}")
        with self.assertRaisesRegex(port_choice.LibraryPortTakenError, f"pode estar na porta {busy}"):
            port_choice.choose()
        self.assertEqual(port_choice.next_port(), spare)


class ServeTests(PortCase):
    """start-tempo: a mesma escolha de porta e de rede, com mensagens no terminal."""

    def run_serve(self, lan: bool = False) -> tuple[int, str, object]:
        text = io.StringIO()
        with (
            patch.object(network_prefs, "lan_enabled", return_value=lan),
            patch("uvicorn.run") as run,
            contextlib.redirect_stdout(text),
        ):
            code = serve_module.main()
        return code, text.getvalue(), run

    def test_respeita_o_acesso_pela_rede(self) -> None:
        port = free_port()
        self.candidates(port, free_port())
        for lan, host in ((False, "127.0.0.1"), (True, "0.0.0.0")):
            with self.subTest(lan=lan):
                os.environ.pop("VARISPEED_PORT", None)
                code, _, run = self.run_serve(lan)
                self.assertEqual(code, 0)
                self.assertEqual(run.call_args.kwargs, {"host": host, "port": port, "timeout_graceful_shutdown": 2})
                self.assertEqual(os.environ["VARISPEED_BIND_HOST"], host)
                self.assertEqual(os.environ["VARISPEED_PORT"], str(port))
                self.assertEqual(port_choice.stored_port(), port)

    def test_servidor_de_versao_anterior_nao_passa_por_atual(self) -> None:
        self.candidates(self.start(OURS), free_port())
        code, text, run = self.run_serve()
        self.assertEqual(code, 1)
        self.assertIn("versão anterior", text)
        run.assert_not_called()

    def test_porta_da_biblioteca_ocupada_explica_a_saida(self) -> None:
        busy = self.start(b"outro")
        self.candidates(busy, free_port())
        port_choice.remember(busy)
        code, text, run = self.run_serve()
        self.assertEqual(code, 1)
        self.assertIn("Biblioteca", text)
        self.assertIn("VARISPEED_PORT", text)
        run.assert_not_called()


class LauncherCase(PortCase):
    """Launcher com estado, portas e pastas de teste. Nada abre navegador nem instala."""

    def setUp(self) -> None:
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.logs = Path(folder.name)
        app_port = launcher.APP_PORT
        for name, value in (
            ("STATE", launcher.StartupState()),
            ("LOG_DIR", self.logs),
            ("LOG_FILE", self.logs / "startup.log"),
            ("STARTUP_PORT", free_port()),
            ("STARTUP_URL", ""),
        ):
            patcher = patch.object(launcher, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        launcher.STARTUP_URL = f"http://127.0.0.1:{launcher.STARTUP_PORT}/"
        self.addCleanup(launcher._use_port, app_port)
        for patcher in (
            patch.object(launcher.ytdlp_update, "storage_root", return_value=self.logs),
            patch.object(launcher.network_prefs, "lan_enabled", return_value=False),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        browser = patch.object(launcher.webbrowser, "open")
        self.browser = browser.start()
        self.addCleanup(browser.stop)

    def screen(self) -> None:
        server, _ = launcher._claim_startup_screen()
        assert server is not None
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def ask(self, path: str, method: str = "GET", **headers: str) -> tuple[int, bytes]:
        connection = http.client.HTTPConnection("127.0.0.1", launcher.STARTUP_PORT, timeout=5)
        self.addCleanup(connection.close)
        connection.request(method, path, headers=headers)
        answer = connection.getresponse()
        return answer.status, answer.read()


class LauncherScreenTests(LauncherCase):
    def test_consultas_locais_ignoram_o_proxy_do_sistema(self) -> None:
        port = self.start(b'{"ok": true, "yt_dlp": "1"}')
        proxy = {"HTTP_PROXY": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9", "NO_PROXY": "", "no_proxy": ""}
        with patch.dict(os.environ, proxy):
            self.assertEqual(launcher._http_json(f"http://127.0.0.1:{port}/api/health", timeout=5),
                             {"ok": True, "yt_dlp": "1"})

    def test_segundo_clique_espera_a_tela_do_primeiro(self) -> None:
        # O primeiro já tem a porta, mas ainda não responde.
        first, _ = launcher._claim_startup_screen()
        self.addCleanup(first.server_close)
        self.addCleanup(first.shutdown)
        serving = threading.Timer(0.8, lambda: first.serve_forever(0.05))
        serving.daemon = True
        serving.start()
        second, status = launcher._claim_startup_screen()
        self.assertIsNone(second)
        self.assertIn("steps", status)
        launcher._join_running_launcher(status)
        self.browser.assert_called_once_with(launcher.STARTUP_URL, new=1)

    def test_porta_da_tela_de_outro_programa_usa_uma_qualquer(self) -> None:
        launcher.STARTUP_PORT = busy = self.start(b"outro")
        with patch.object(launcher, "SCREEN_CLAIM_SECONDS", 0.2):
            server, _ = launcher._claim_startup_screen()
        self.addCleanup(server.server_close)
        self.assertNotEqual(launcher.STARTUP_PORT, busy)
        self.assertEqual(launcher.STARTUP_URL, f"http://127.0.0.1:{launcher.STARTUP_PORT}/")

    def test_segundo_clique_depois_de_desligar_o_app_pede_para_abrir_de_novo(self) -> None:
        self.screen()
        launcher._use_port(free_port())
        launcher.STATE.mark_ready()
        with patch.object(launcher, "_bootstrap") as bootstrap:
            launcher._join_running_launcher(launcher._running_launcher())
            bootstrap.assert_called_once()
        self.assertFalse(launcher.STATE.ready)
        self.browser.assert_called_once_with(launcher.STARTUP_URL, new=1)

    def test_a_tela_so_fecha_depois_que_a_pagina_leu_pronto(self) -> None:
        self.screen()
        state = launcher.STATE
        with patch.object(launcher, "TRANSITION_SECONDS", 0), patch.object(launcher, "SCREEN_LIMIT_SECONDS", 600):
            self.assertFalse(state.may_retire(600))
            self.assertEqual(self.ask("/")[0], 200)
            self.assertEqual(self.ask("/status?screen=1")[0], 200)
            state.mark_ready()
            launcher._running_launcher()  # outro launcher consultando não conta como leitura
            self.assertFalse(state.may_retire(0))
            self.assertTrue(json.loads(self.ask("/status?screen=1")[1])["ready"])
            deadline = time.monotonic() + 3  # a leitura é anotada depois de a resposta sair
            while not state.may_retire(600) and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertTrue(state.may_retire(600))
            state.reset_for_retry()
            self.assertFalse(state.may_retire(0))

    def test_a_tela_tem_um_tempo_maximo(self) -> None:
        launcher.STATE.screen_loaded = True
        launcher.STATE.mark_ready()
        with patch.object(launcher, "SCREEN_LIMIT_SECONDS", 0):
            self.assertTrue(launcher.STATE.may_retire(600))

    def test_so_atende_pelo_endereco_deste_computador(self) -> None:
        self.screen()
        for host, expected in (("127.0.0.1:8764", 200), ("LocalHost", 200), ("[::1]:8764", 200),
                               ("mau.exemplo", 421), ("192.168.1.20", 421), ("", 421)):
            with self.subTest(host=host):
                self.assertEqual(self.ask("/status", Host=host)[0], expected)
        self.assertEqual(self.ask("/retry", "POST", Host="mau.exemplo")[0], 421)

    def test_app_ja_aberto_abre_direto_e_guarda_a_porta(self) -> None:
        port = self.start(json.dumps({"ok": True, "yt_dlp": "1", "build": "atual"}).encode())
        self.candidates(port, free_port())
        with (
            patch.object(launcher.app_version, "fingerprint", return_value="atual"),
            patch.object(launcher, "LATE_CLICK_SECONDS", 0),
            patch.object(launcher, "_bootstrap") as bootstrap,
        ):
            self.assertEqual(launcher.main(), 0)
            bootstrap.assert_not_called()
        self.browser.assert_called_once_with(f"http://127.0.0.1:{port}/", new=1)
        self.assertEqual(port_choice.stored_port(), port)

    def test_resposta_estranha_de_outro_programa_nao_derruba_o_launcher(self) -> None:
        for body in (b"[1]", b'"texto"', b"7", b"<html>"):
            port = self.start(body)
            with self.subTest(body=body):
                self.assertFalse(launcher._serves_current_app(f"http://127.0.0.1:{port}/"))


class LauncherBootstrapTests(LauncherCase):
    def test_porta_da_biblioteca_ocupada_oferece_outro_endereco(self) -> None:
        busy = self.start(b"outro")
        spare = self.start(json.dumps({"ok": True, "yt_dlp": "1", "build": "atual"}).encode())
        self.candidates(busy, spare)
        port_choice.remember(busy)
        self.screen()
        launcher._bootstrap()
        state = launcher.STATE.snapshot()
        self.assertTrue(state["error"])
        self.assertTrue(state["can_change_port"])
        self.assertIn("Biblioteca", state["message"])
        self.assertEqual(port_choice.stored_port(), busy)

        with patch.object(launcher.app_version, "fingerprint", return_value="atual"):
            status, _ = self.ask("/other-address", "POST", Origin="https://mau.exemplo")
            self.assertEqual(status, 403)
            self.assertTrue(json.loads(self.ask("/other-address", "POST")[1])["started"])
            for _ in range(100):
                if launcher.STATE.snapshot()["ready"]:
                    break
                time.sleep(0.1)
        self.assertEqual(launcher.STATE.snapshot()["app_url"], f"http://127.0.0.1:{spare}/")
        self.assertEqual(port_choice.stored_port(), spare)

    def test_outro_endereco_so_quando_a_tela_ofereceu(self) -> None:
        launcher.STATE.mark_error("outro erro")
        with patch.object(launcher, "_bootstrap") as bootstrap:
            self.assertFalse(launcher._retry(other_port=True))
        bootstrap.assert_not_called()

    def test_porta_fixa_invalida_aparece_na_tela(self) -> None:
        os.environ["VARISPEED_PORT"] = "abc"
        launcher._bootstrap()
        state = launcher.STATE.snapshot()
        self.assertTrue(state["error"])
        self.assertIn("VARISPEED_PORT", state["message"])
        self.assertFalse(state["can_change_port"])

    def test_launcher_importa_com_porta_fixa_invalida(self) -> None:
        env = {**os.environ, "VARISPEED_PORT": "99999", "LOCALAPPDATA": str(self.logs)}
        result = subprocess.run(
            [sys.executable, "-c", "import launcher"], cwd=launcher.ROOT, env=env, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_uma_preparacao_por_vez_entre_processos(self) -> None:
        code = (
            "import msvcrt, os, sys, time\n" if os.name == "nt" else "import fcntl, os, sys, time\n"
        ) + (
            "handle = open(sys.argv[1], 'a+b'); handle.seek(0)\n"
            + ("msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)\n" if os.name == "nt"
               else "fcntl.flock(handle, fcntl.LOCK_EX)\n")
            + "print('ok', flush=True); time.sleep(60)\n"
        )
        owner = subprocess.Popen(
            [sys.executable, "-c", code, str(self.logs / "bootstrap.lock")], stdout=subprocess.PIPE,
        )
        self.addCleanup(owner.stdout.close)
        self.addCleanup(owner.wait)
        self.addCleanup(owner.kill)
        self.assertEqual(owner.stdout.readline().strip(), b"ok")
        with patch.object(launcher, "BOOTSTRAP_WAIT_SECONDS", 0.1), self.assertRaises(RuntimeError):
            launcher._lock_bootstrap()
        self.assertEqual(launcher.STATE.stage, "AGUARDANDO OUTRA ABERTURA")
        # O arquivo continua lá, mas a trava some com o processo morto.
        owner.kill()
        owner.wait()
        lock = launcher._lock_bootstrap()
        self.assertIsNotNone(lock)
        lock.close()
        launcher._lock_bootstrap().close()


class LauncherPortTests(unittest.TestCase):
    def test_porta_escolhida_vale_para_enderecos_e_para_o_servidor(self) -> None:
        before = launcher.APP_PORT
        self.addCleanup(launcher._use_port, before)
        launcher._use_port(8771)
        self.assertEqual(launcher.APP_URL, "http://127.0.0.1:8771/")
        self.assertEqual(launcher.HEALTH_URL, "http://127.0.0.1:8771/api/health")
        self.assertEqual(launcher.STATE.snapshot()["app_url"], "http://127.0.0.1:8771/")
        with patch.object(launcher.subprocess, "Popen") as popen, tempfile.TemporaryDirectory() as logs:
            with patch.object(launcher, "LOG_DIR", Path(logs)), patch.object(launcher, "LOG_FILE", Path(logs) / "a.log"):
                launcher._start_backend()
                popen.call_args.kwargs["stdout"].close()
        self.assertIn("8771", popen.call_args.args[0])
        self.assertEqual(popen.call_args.kwargs["env"]["VARISPEED_PORT"], "8771")


if __name__ == "__main__":
    unittest.main()
