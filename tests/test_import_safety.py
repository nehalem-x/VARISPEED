"""Mensagens de erro, limites da análise e regras que protegem a importação por link."""

from __future__ import annotations

import asyncio
import http.server
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import yt_dlp
from fastapi import HTTPException
from starlette.requests import Request

from server import dedicated_auth, main, youtube_pot
from tests.test_host_check import call

COOKIES = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tvalor\n"
NO_VARIABLE = {"VARISPEED_COOKIES_FILE": "", "TEMPO_COOKIES_FILE": ""}


def request_with(headers: dict[str, str]) -> Request:
    raw = [(name.encode(), value.encode()) for name, value in headers.items()]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": raw, "client": ("127.0.0.1", 50000)})


class ErrorMessageTests(unittest.TestCase):
    def test_common_failures_are_explained_in_portuguese(self):
        report = " please report this issue on https://github.com/yt-dlp/yt-dlp/issues"
        for text, expected in (
            ("ERROR: [youtube] abc: Video unavailable. This content isn't available, try again later. "
             "The current session has been rate-limited by YouTube for up to an hour", "até uma hora"),
            ("ERROR: [Outro] 9: Server busy, please try again later", "O site pediu uma pausa"),
            ("ERROR: Unable to extract title;" + report, "Atualize o yt-dlp"),
            ("ERROR: No video formats found!;" + report, "Atualize o yt-dlp"),
            ("ERROR: HTTP Error 503: Service Unavailable;" + report, "está com problemas"),
            ("ERROR: [WinError 10061] No connection could be made", "recusou a conexão"),
            ("ERROR: HTTP Error 401: Unauthorized", "pediu login"),
        ):
            with self.subTest(text=text):
                self.assertIn(expected, main._clean_error(Exception(text)))

    def test_unknown_failure_keeps_the_technical_detail_after_a_plain_sentence(self):
        message = main._clean_error(Exception("ERROR: something odd"))
        self.assertTrue(message.startswith("Não foi possível importar este link."))
        self.assertIn("something odd", message)

    def test_sealed_browser_cookies_offer_the_login_window(self):
        error = yt_dlp.utils.DownloadError("ERROR: Failed to decrypt with DPAPI")
        answer = main._download_error(error, "chrome", "https://youtu.be/abc", allow_account=True)
        self.assertEqual((answer.status_code, answer.detail["code"]), (401, "youtube_session_not_found"))
        self.assertIn("Entrar no YouTube", answer.detail["message"])

    def test_other_devices_are_told_where_to_sign_in(self):
        error = yt_dlp.utils.DownloadError("ERROR: Sign in to confirm your age")
        answer = main._download_error(error, "", "https://youtu.be/abc", allow_account=False)
        self.assertEqual(answer.detail["code"], "login_host_only")

    def test_invalid_request_answers_with_a_short_sentence(self):
        body = json.dumps({"url": "https://exemplo.com/" + "a" * 20_000}).encode()
        status, _, content = call("/api/media/info", "127.0.0.1", method="POST", body=body)
        self.assertEqual(status, 422)
        self.assertEqual(json.loads(content)["detail"], "O endereço é longo demais ou inválido.")


class ProxyTests(unittest.TestCase):
    def test_visitors_behind_a_proxy_are_not_this_computer(self):
        self.assertTrue(main._is_loopback_client(request_with({})))
        for name in ("x-forwarded-for", "x-real-ip", "forwarded"):
            with self.subTest(header=name):
                self.assertFalse(main._is_loopback_client(request_with({name: "203.0.113.5"})))


class CookieSourceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.session = main.DedicatedYouTubeSession(self.folder / "auth")
        self.session._ensure_root()
        patcher = mock.patch.object(main, "DEDICATED_AUTH", self.session)
        patcher.start()
        self.addCleanup(patcher.stop)

    def options(self, variable: Path, browser: str = ""):
        with mock.patch.dict(os.environ, {**NO_VARIABLE, "VARISPEED_COOKIES_FILE": str(variable)}):
            return main._common_opts(browser)

    def test_connected_account_wins_over_the_variable(self):
        old = self.folder / "antigo.txt"
        old.write_text("# antigo\n", encoding="utf-8")
        self.session.cookie_file.write_text("# conta nova\n", encoding="utf-8")
        self.assertEqual(self.options(old, "dedicated")["cookiefile"].getvalue(), "# conta nova\n")
        self.assertEqual(self.options(old)["cookiefile"].getvalue(), "# antigo\n")

    def test_missing_variable_file_does_not_break_public_links(self):
        self.assertNotIn("cookiefile", self.options(self.folder / "sumiu.txt"))

    def test_state_file_that_cannot_be_written_does_not_stop_the_import(self):
        with mock.patch.object(dedicated_auth.os, "replace", side_effect=PermissionError("em uso")):
            self.session.mark_validation("verified")

    def test_empty_cookie_file_says_it_is_empty(self):
        with self.assertRaisesRegex(dedicated_auth.DedicatedAuthError, "vazio"):
            self.session.save_manual_cookies("  \n")

    def test_disconnect_removes_leftover_profiles_right_away(self):
        leftover = self.session.root / "login-sobra"
        leftover.mkdir()
        (leftover / "Cookies").write_text("conta", encoding="utf-8")
        self.session.disconnect()
        self.assertEqual(list(self.session.root.glob("login-*")), [])

    def test_profile_still_held_by_the_browser_is_removed_later(self):
        profile = self.session.root / "login-preso"
        profile.mkdir()
        real, calls = dedicated_auth.shutil.rmtree, []

        def busy_once(path, ignore_errors=False):
            calls.append(path)
            if len(calls) > 1:
                real(path, ignore_errors=ignore_errors)

        with mock.patch.object(dedicated_auth.shutil, "rmtree", busy_once):
            self.session._safe_remove_profile(profile)
            deadline = time.monotonic() + 5
            while profile.exists() and time.monotonic() < deadline:
                time.sleep(0.05)
        self.assertFalse(profile.exists())


class EndlessPage(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        try:
            while True:
                self.wfile.write(b"<p>" * 20_000)
        except OSError:
            pass

    do_HEAD = do_GET  # noqa: N815

    def log_message(self, *args: object) -> None:
        pass


class AnalysisLimitTests(unittest.TestCase):
    def setUp(self):
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), EndlessPage)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}/pagina"
        for patcher in (
            mock.patch.object(main, "_guarded_ip_allowed", return_value=True),
            mock.patch.dict(os.environ, NO_VARIABLE),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_page_without_end_is_refused(self):
        with mock.patch.object(main, "ANALYSIS_BYTES", 300_000), self.assertRaises(HTTPException) as caught:
            main._extract_info_sync(self.url, allow_account=False)
        self.assertEqual(caught.exception.status_code, 413)

    def test_cancelled_analysis_stops(self):
        cancel = threading.Event()
        threading.Timer(0.3, cancel.set).start()
        main._NET_GUARD.cancel = cancel
        self.addCleanup(setattr, main._NET_GUARD, "cancel", None)
        started = time.monotonic()
        with mock.patch.object(main, "ANALYSIS_BYTES", 1 << 40), self.assertRaises(HTTPException):
            main._extract_info_sync(self.url, allow_account=False)
        self.assertLess(time.monotonic() - started, 10)

    def test_external_program_never_downloads(self):
        with yt_dlp.YoutubeDL({**main._common_opts(allow_account=False)}) as ydl:
            main._watch_analysis(ydl, None)
            info = {"url": "https://exemplo.com/a.m3u8", "ext": "mp4", "id": "a"}
            # Caminho direto e o que o leitor de HLS usa quando não entende o manifesto.
            unsupported = "#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"k\"\n"
            for extra in ({"protocol": "m3u8", "is_live": True},
                          {"protocol": "m3u8_native", "hls_media_playlist_data": unsupported}):
                with self.subTest(**extra), self.assertRaises(main.AnalysisRefused):
                    ydl.dl("saida.mp4", {**info, **extra})

    def test_full_queue_answers_at_once(self):
        async def ask():
            return await main._run_in_slot(
                request_with({}), threading.Event(), lambda: None, main._ANALYSIS_POOL,
                threading.BoundedSemaphore(1), "Cheio.")

        with mock.patch.object(threading.BoundedSemaphore, "acquire", return_value=False), \
                self.assertRaises(HTTPException) as caught:
            asyncio.run(ask())
        self.assertEqual(caught.exception.status_code, 429)


class HlsPage(EndlessPage):
    def do_GET(self) -> None:  # noqa: N802
        listing = self.path.endswith(".m3u8")
        body = b"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\na.ts\n#EXTINF:4,\nb.ts\n#EXT-X-ENDLIST\n"
        body = body if listing else self.path[-4:-3].encode() * 1000
        self.send_response(200)
        self.send_header("Content-Type", "application/vnd.apple.mpegurl" if listing else "video/mp2t")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(body)

    do_HEAD = do_GET  # noqa: N815


class SegmentedAudioTests(unittest.TestCase):
    def test_audio_in_pieces_is_downloaded_without_ffmpeg(self):
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HlsPage)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with mock.patch.object(main, "_guarded_ip_allowed", return_value=True), \
                mock.patch.dict(os.environ, NO_VARIABLE):
            folder, path, _ = main._download_sync(
                f"http://127.0.0.1:{server.server_port}/musica.m3u8", allow_account=False)
        self.addCleanup(main._discard_download_dir, folder)
        self.assertEqual(path.read_bytes(), b"a" * 1000 + b"b" * 1000)


class UpdateGuardTests(unittest.TestCase):
    def test_import_waits_for_the_update(self):
        with main._UPDATE_LOCK, self.assertRaises(HTTPException) as caught:
            main._refuse_import_during_update()
        self.assertEqual(caught.exception.status_code, 409)
        main._refuse_import_during_update()

    def test_open_login_window_holds_the_restart(self):
        with mock.patch.object(main.DEDICATED_AUTH, "login_open", return_value=True), \
                self.assertRaises(HTTPException) as caught:
            main._refuse_restart_during_import()
        self.assertIn("login", caught.exception.detail)

    def test_login_does_not_open_during_the_update(self):
        with main._UPDATE_LOCK, mock.patch.object(main, "_require_local_auth_control"), \
                mock.patch.object(main.DEDICATED_AUTH, "start") as start, self.assertRaises(HTTPException) as caught:
            asyncio.run(main.start_dedicated_auth(request_with({})))
        self.assertEqual(caught.exception.status_code, 409)
        start.assert_not_called()

    def test_import_checks_the_update_after_the_address(self):
        def update_starts(url: str) -> str:
            self.assertTrue(main._UPDATE_LOCK.acquire(blocking=False))
            self.addCleanup(main._UPDATE_LOCK.release)
            return url

        with mock.patch.object(main, "_require_own_origin"), \
                mock.patch.object(main, "_validate_url", side_effect=update_starts), \
                mock.patch.object(main, "_run_download") as download, self.assertRaises(HTTPException) as caught:
            asyncio.run(main.media_audio(main.MediaRequest(url="https://exemplo.com/a"), request_with({})))
        self.assertEqual(caught.exception.status_code, 409)
        download.assert_not_called()

    def test_only_this_computer_forces_a_version_lookup(self):
        request = request_with({"x-forwarded-for": "203.0.113.5"})
        with mock.patch.object(main, "_ytdlp_state") as state, self.assertRaises(HTTPException) as caught:
            asyncio.run(main.ytdlp_status(request, refresh=True))
        self.assertEqual(caught.exception.status_code, 403)
        state.assert_not_called()


class ProfileCleanupTests(unittest.TestCase):
    def test_shutdown_waits_for_a_profile_the_browser_still_holds(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        auth = dedicated_auth.DedicatedYouTubeSession(Path(folder.name))
        profile = auth.root / "login-abc"
        profile.mkdir(parents=True)
        real, calls = dedicated_auth.shutil.rmtree, []

        def held_for_a_while(path: Path, **kwargs: object) -> None:
            calls.append(path)
            if len(calls) > 3:
                real(path, **kwargs)

        with mock.patch.object(dedicated_auth.shutil, "rmtree", side_effect=held_for_a_while):
            auth._safe_remove_profile(profile)
            self.assertTrue(profile.exists())
            auth.shutdown()
        self.assertFalse(profile.exists())


class LateInstallTests(unittest.TestCase):
    def test_old_node_is_not_started_on_every_check(self):
        youtube_pot.find_node_runtime.cache_clear()
        self.addCleanup(youtube_pot.find_node_runtime.cache_clear)
        self.addCleanup(youtube_pot._node_version.cache_clear)
        old = mock.Mock(stdout="v18.0.0")
        with mock.patch.object(youtube_pot, "_first_executable", return_value=Path(__file__)), \
                mock.patch.object(youtube_pot.subprocess, "run", return_value=old) as run:
            for _ in range(3):
                self.assertIsNone(youtube_pot.find_node_runtime()[0])
        run.assert_called_once()

    def test_node_installed_with_the_app_open_is_found(self):
        youtube_pot.find_node_runtime.cache_clear()
        self.addCleanup(youtube_pot.find_node_runtime.cache_clear)
        with mock.patch.object(youtube_pot, "_first_executable", return_value=None):
            youtube_pot.status()
        installed = mock.Mock(stdout="v24.1.0")
        with mock.patch.object(youtube_pot, "_first_executable", return_value=Path("node")), \
                mock.patch.object(youtube_pot.subprocess, "run", return_value=installed):
            self.assertEqual(youtube_pot.find_node_runtime()[1], "Node 24")
