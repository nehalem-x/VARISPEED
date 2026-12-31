"""Login de um botão: navegador, conclusão automática, sessão expirada e cookies manuais."""

from __future__ import annotations

import asyncio
import os
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import yt_dlp
from fastapi import HTTPException
from starlette.requests import Request

from server import dedicated_auth, main
from server.dedicated_auth import DedicatedAuthError, DedicatedYouTubeSession

COOKIES = (
    "# Netscape HTTP Cookie File\n"
    ".youtube.com\tTRUE\t/\tTRUE\t2000000000\tSAPISID\tsegredo\n"
)


async def still_connected() -> dict:
    await asyncio.Event().wait()
    return {}


def request_from(host: str) -> Request:
    scope = {"type": "http", "method": "POST", "path": "/", "headers": [], "client": (host, 50000)}
    return Request(scope, still_connected)


def make_link(link: Path, target: Path) -> None:
    if os.name == "nt":  # junção: não pede privilégio, ao contrário do link simbólico
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True, capture_output=True)
    else:
        link.symlink_to(target, target_is_directory=True)


class BrowserDiscoveryTests(unittest.TestCase):
    def test_prefers_edge_then_chrome_and_reports_the_name(self):
        def which(command):
            return {"google-chrome": "/usr/bin/google-chrome", "brave": "/usr/bin/brave"}.get(command)

        with (
            # No Windows a busca também olha as pastas de programas; vazias, só o PATH conta.
            mock.patch.dict(os.environ, {"VARISPEED_LOGIN_BROWSER": "", "PROGRAMFILES": "", "PROGRAMFILES(X86)": "", "LOCALAPPDATA": ""}),
            mock.patch.object(dedicated_auth.platform, "system", return_value="Linux"),
            mock.patch.object(dedicated_auth.shutil, "which", side_effect=which),
            mock.patch.object(dedicated_auth.Path, "is_file", return_value=True),
            mock.patch.object(dedicated_auth.Path, "resolve", lambda self: self),
        ):
            path, label = dedicated_auth.find_login_browser()
        self.assertEqual(label, "Chrome")
        self.assertEqual(path, Path("/usr/bin/google-chrome"))

    def test_without_any_browser_login_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp:
            session = DedicatedYouTubeSession(Path(tmp) / "auth")
            with mock.patch.object(dedicated_auth, "find_login_browser", return_value=None):
                self.assertFalse(session.status()["available"])
                with self.assertRaises(DedicatedAuthError) as ctx:
                    session.start()
        self.assertIn("Chrome", str(ctx.exception))


class AutoFinishTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.session = DedicatedYouTubeSession(Path(self.tmp.name) / "auth")
        self.process = mock.Mock()
        self.process.poll.return_value = None
        self.session._process = self.process
        self.patches = [
            mock.patch.object(dedicated_auth, "LOGIN_POLL_SECONDS", 0.01),
            mock.patch.object(dedicated_auth, "LOGIN_SETTLE_SECONDS", 0.03),
        ]
        for patch in self.patches:
            patch.start()

    def tearDown(self):
        for patch in self.patches:
            patch.stop()
        self.tmp.cleanup()

    def test_finishes_by_itself_once_the_account_stays_logged_in(self):
        answers = iter([False, False, True, True, True, True, True, True, True])
        with (
            mock.patch.object(self.session, "_logged_in", side_effect=lambda port: next(answers, True)),
            mock.patch.object(self.session, "finish") as finish,
        ):
            self.session._watch_login(self.process, 9222)
        finish.assert_called_once()

    def test_window_closed_by_the_user_stops_the_watcher(self):
        self.process.poll.return_value = 0
        with mock.patch.object(self.session, "finish") as finish:
            self.session._watch_login(self.process, 9222)
        finish.assert_not_called()

    def test_failed_finish_is_reported_in_the_status(self):
        with (
            mock.patch.object(self.session, "_logged_in", return_value=True),
            mock.patch.object(self.session, "finish", side_effect=DedicatedAuthError("A sessão não ficou salva.")),
            mock.patch.object(self.session, "abort_login"),
        ):
            self.session._watch_login(self.process, 9222)
        self.assertEqual(self.session._last_error, "A sessão não ficou salva.")

    def test_login_that_never_ends_times_out(self):
        with (
            mock.patch.object(dedicated_auth, "LOGIN_TIMEOUT_SECONDS", 0.05),
            mock.patch.object(self.session, "_logged_in", return_value=False),
            mock.patch.object(self.session, "abort_login") as abort,
        ):
            self.session._watch_login(self.process, 9222)
        abort.assert_called_once()
        self.assertIn("a tempo", self.session._last_error)


class SessionStateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.session = DedicatedYouTubeSession(Path(self.tmp.name) / "auth")
        self.session._ensure_root()

    def tearDown(self):
        self.tmp.cleanup()

    def test_invalid_validation_shows_as_expired(self):
        self.session.cookie_file.write_text(COOKIES, encoding="utf-8")
        self.assertFalse(self.session.status()["expired"])
        self.session.mark_validation("invalid")
        self.assertTrue(self.session.status()["expired"])

    def test_manual_cookies_are_checked_saved_privately_and_removed(self):
        with self.assertRaises(DedicatedAuthError):
            self.session.save_manual_cookies("isto não é um cookies.txt\tcom\tcampos")
        self.assertFalse(self.session.status()["manual_cookies"])

        state = self.session.save_manual_cookies(COOKIES)
        self.assertTrue(state["manual_cookies"])
        if os.name != "nt":
            mode = stat.S_IMODE(self.session.manual_cookie_file.stat().st_mode)
            self.assertEqual(mode, stat.S_IRUSR | stat.S_IWUSR)
        self.assertNotIn(str(self.tmp.name), str(state))

        self.assertFalse(self.session.remove_manual_cookies()["manual_cookies"])

    def test_huge_manual_file_is_rejected(self):
        with self.assertRaises(DedicatedAuthError):
            self.session.save_manual_cookies("#" * (dedicated_auth.MANUAL_COOKIES_MAX_BYTES + 1))


class LeftoverProfileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.session = DedicatedYouTubeSession(Path(self.tmp.name) / "auth")
        self.session._ensure_root()

    def profile(self, name, age=3600):
        path = self.session.root / name
        path.mkdir()
        (path / "Cookies").write_text("segredo", encoding="utf-8")
        old = time.time() - age
        os.utime(path, (old, old))
        return path

    def test_old_login_profiles_are_removed_and_the_rest_stays(self):
        self.profile("login-antigo")
        current, recent, other = self.profile("login-atual"), self.profile("login-novo", 5), self.profile("outra-pasta")
        self.session._profile = current
        self.session.cookie_file.write_text(COOKIES, encoding="utf-8")
        self.session.remove_stale_profiles()
        self.assertEqual(set(self.session.root.iterdir()), {current, recent, other, self.session.cookie_file})

    def test_profile_open_in_a_browser_is_kept(self):
        profile = self.profile("login-aberto")
        if os.name != "nt":
            os.symlink(f"maquina-{os.getpid()}", profile / "SingletonLock")
            old = time.time() - 3600
            os.utime(profile, (old, old))
        with (profile / "Cookies").open("rb"):
            self.session.remove_stale_profiles()
        self.assertTrue((profile / "Cookies").exists())

    def test_links_are_never_followed(self):
        target = Path(self.tmp.name) / "documentos"
        target.mkdir()
        (target / "importante.txt").write_text("x", encoding="utf-8")
        link = self.session.root / "login-link"
        make_link(link, target)
        self.session.remove_stale_profiles(now=time.time() + 9999)
        self.assertTrue((target / "importante.txt").exists())
        self.assertTrue(link.exists())
        self.assertFalse(dedicated_auth.is_plain_directory(link))


class AuthSourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.session = DedicatedYouTubeSession(Path(self.tmp.name) / "auth")
        self.patch = mock.patch.object(main, "DEDICATED_AUTH", self.session)
        self.patch.start()
        main._set_auth_browser("off")

    def tearDown(self):
        main._set_auth_browser("off")
        self.patch.stop()
        self.tmp.cleanup()

    def test_connected_account_is_used_without_choosing_a_mode(self):
        self.assertEqual(main._configured_auth_source(request_from("127.0.0.1")), ("", ""))
        self.session._ensure_root()
        self.session.cookie_file.write_text(COOKIES, encoding="utf-8")
        self.assertEqual(main._configured_auth_source(request_from("127.0.0.1")), ("dedicated", ""))
        # Clientes da rede nunca herdam a conta.
        self.assertEqual(main._configured_auth_source(request_from("192.168.1.30")), ("", ""))

    def test_browser_chosen_in_advanced_options_wins(self):
        self.session._ensure_root()
        self.session.cookie_file.write_text(COOKIES, encoding="utf-8")
        main._set_auth_browser("firefox")
        self.assertEqual(main._configured_auth_source(request_from("127.0.0.1"))[0], "firefox")

    def test_manual_cookie_file_is_used_and_protected(self):
        self.session.save_manual_cookies(COOKIES)
        with mock.patch.dict(os.environ, {"VARISPEED_COOKIES_FILE": "", "TEMPO_COOKIES_FILE": ""}):
            opts = main._common_opts()
        self.assertIsInstance(opts["cookiefile"], dedicated_auth.EphemeralCookieBuffer)

    def test_fresh_login_wins_over_an_old_cookies_file_on_the_retry(self):
        self.session.save_manual_cookies(COOKIES)
        self.session.cookie_file.write_text("# conta nova\n", encoding="utf-8")
        with mock.patch.dict(os.environ, {"VARISPEED_COOKIES_FILE": "", "TEMPO_COOKIES_FILE": ""}), \
                mock.patch.object(main, "authenticated_youtube_options", return_value={}):
            self.assertEqual(main._common_opts("dedicated")["cookiefile"].getvalue(), "# conta nova\n")
            # A primeira tentativa, sem conta, continua com o arquivo escolhido.
            self.assertNotEqual(main._common_opts()["cookiefile"].getvalue(), "# conta nova\n")
            self.session.cookie_file.unlink()
            self.assertIn("cookiefile", main._common_opts("dedicated"))

    def test_other_devices_never_use_the_owner_cookies(self):
        self.session.save_manual_cookies(COOKIES)
        payload = main.MediaRequest(url="https://exemplo.com/a", authenticated=True)
        routes = ((main.media_info, "_extract_info_sync"), (main.media_audio, "_download_sync"))
        for cookies_file in ("", "C:/segredo/cookies.txt"):
            for host, expected in (("127.0.0.1", True), ("192.168.1.30", False)):
                for route, worker in routes:
                    with (
                        self.subTest(route=worker, host=host, variable=bool(cookies_file)),
                        mock.patch.dict(os.environ, {"VARISPEED_COOKIES_FILE": cookies_file, "TEMPO_COOKIES_FILE": ""}),
                        mock.patch.object(main, "_validate_url", side_effect=lambda url: url),
                        mock.patch.object(main, worker, side_effect=HTTPException(418)) as called,
                        self.assertRaises(HTTPException),
                    ):
                        asyncio.run(route(payload, request_from(host)))
                    allow = called.call_args.kwargs["allow_account"]
                    self.assertEqual(allow, expected)
                    self.assertEqual("cookiefile" in main._common_opts(allow_account=allow), expected)

    def test_rejected_account_becomes_session_expired(self):
        error = yt_dlp.utils.DownloadError("ERROR: Sign in to confirm your age")
        error.varispeed_account_cookies = False
        exc = main._authentication_error(error, "dedicated")
        self.assertEqual(exc.detail["code"], "youtube_session_expired")
        self.assertEqual(exc.detail["message"], main.SESSION_EXPIRED_MESSAGE)
        self.assertEqual(main._authentication_error(error, "").detail["code"], "authentication_required")

    def test_recognized_account_is_not_called_expired(self):
        error = yt_dlp.utils.DownloadError("ERROR: Sign in to confirm your age")
        error.varispeed_account_cookies = True
        self.assertEqual(main._authentication_error(error, "dedicated").detail["code"], "authentication_required")


if __name__ == "__main__":
    unittest.main(verbosity=2)
