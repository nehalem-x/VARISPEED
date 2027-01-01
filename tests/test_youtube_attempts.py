"""Quando a conta é usada e quando o navegador auxiliar pode abrir."""

from __future__ import annotations

import asyncio
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

import yt_dlp
from fastapi import HTTPException

from server import main, youtube_pot

URL = "https://www.youtube.com/watch?v=abc"
LOGIN = "ERROR: Sign in to confirm you're not a bot. Use --cookies-from-browser"
ACCOUNT = ("LOGIN_INFO", "SAPISID")


def cookies(names, domain=".youtube.com"):
    return [types.SimpleNamespace(name=name, domain=domain) for name in names]


class FakeYoutubeDL:
    """Responde a cada tentativa com o próximo resultado da lista."""

    results: list = []
    attempts: list = []

    urlopen = dl = None

    def __init__(self, opts):
        self.opts = self.params = opts
        self.cookiejar: list = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def extract_info(self, _url, download):
        youtube = self.opts["extractor_args"]["youtube"]
        token = youtube.get("fetch_pot") != ["never"]
        self.attempts.append(("conta" if main._uses_account(self.opts) else "sem conta", token))
        result = self.results.pop(0)
        if isinstance(result, tuple):
            text, names = result
            self.cookiejar = cookies(names)
            raise yt_dlp.utils.DownloadError(text)
        if download:
            Path(self.opts["outtmpl"].replace("%(ext)s", "m4a")).write_bytes(b"som")
        return {"id": "abc", "title": "Faixa"}

    @staticmethod
    def sanitize_info(info):
        return info


class AttemptOrderTests(unittest.TestCase):
    def setUp(self) -> None:
        youtube_pot._helper_failed.clear()
        self.addCleanup(youtube_pot._helper_failed.clear)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        session = main.DedicatedYouTubeSession(Path(tmp.name))
        session._ensure_root()
        session.cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
        self.session = session
        FakeYoutubeDL.attempts = []
        self.ready = {"ready": True, "message": "Pronto", "provider_version": "1"}
        for target, value in (
            ("DEDICATED_AUTH", session),
            ("youtube_pot_status", lambda: self.ready),
        ):
            patcher = mock.patch.object(main, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        for patcher in (
            mock.patch.object(main.yt_dlp, "YoutubeDL", FakeYoutubeDL),
            mock.patch.object(youtube_pot, "status", lambda: self.ready),
            mock.patch.object(youtube_pot, "find_chromium_executable", return_value=(Path("edge.exe"), "Edge")),
            mock.patch.object(youtube_pot, "find_node_runtime", return_value=(Path("node.exe"), "Node 24")),
            mock.patch.dict(main.os.environ, {"VARISPEED_COOKIES_FILE": "", "TEMPO_COOKIES_FILE": ""}),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def info(self, *results):
        FakeYoutubeDL.results = list(results)
        return main._extract_info_sync(URL, "dedicated")

    def refused(self, *results) -> dict:
        with self.assertRaises(HTTPException) as caught:
            self.info(*results)
        return caught.exception.detail

    def test_account_alone_is_tried_before_the_helper_browser(self) -> None:
        self.assertTrue(self.info((LOGIN, ()), {})["auth_required"])
        self.assertEqual(FakeYoutubeDL.attempts, [("sem conta", False), ("conta", False)])

    def test_helper_browser_opens_only_when_youtube_refuses_the_account(self) -> None:
        for text in (LOGIN, "ERROR: Requested format is not available", "ERROR: HTTP Error 403: Forbidden"):
            with self.subTest(text=text):
                FakeYoutubeDL.attempts = []
                self.info((LOGIN, ()), (text, ACCOUNT), {})
                self.assertEqual(
                    FakeYoutubeDL.attempts, [("sem conta", False), ("conta", False), ("conta", True)])

    def test_helper_browser_stays_closed_when_it_cannot_help(self) -> None:
        for text, names in (
            (LOGIN, ("SAPISID",)),
            ("ERROR: Private video. Sign in if you've been granted access", ACCOUNT),
            ("ERROR: Join this channel to get access to members-only content", ACCOUNT),
            ("ERROR: Video unavailable", ACCOUNT),
        ):
            with self.subTest(text=text, names=names):
                FakeYoutubeDL.attempts = []
                self.refused((LOGIN, ()), (text, names))
                self.assertEqual(FakeYoutubeDL.attempts[-1], ("conta", False))
        self.ready["ready"] = False
        FakeYoutubeDL.attempts = []
        self.refused((LOGIN, ()), (LOGIN, ACCOUNT))
        self.assertEqual(FakeYoutubeDL.attempts[-1], ("conta", False))

    def test_helper_browser_does_not_open_again_after_failing(self) -> None:
        youtube_pot._helper_failed.set()
        self.assertEqual(self.refused((LOGIN, ()), (LOGIN, ACCOUNT))["code"], "youtube_account_refused")
        self.assertEqual(FakeYoutubeDL.attempts, [("sem conta", False), ("conta", False)])

    def test_valid_account_is_not_asked_to_sign_in_again(self) -> None:
        detail = self.refused((LOGIN, ()), (LOGIN, ACCOUNT), (LOGIN, ACCOUNT))
        self.assertEqual(detail["code"], "youtube_account_refused")
        self.assertIn("conta está conectada", detail["message"])
        self.assertNotEqual(self.session.status()["validation"], "invalid")

    def test_session_cleared_by_youtube_is_expired(self) -> None:
        self.assertEqual(self.refused((LOGIN, ()), (LOGIN, ()))["code"], "youtube_session_expired")

    def test_download_follows_the_same_order(self) -> None:
        FakeYoutubeDL.results = [("ERROR: HTTP Error 403: Forbidden", ACCOUNT), {}]
        folder, media, _name = main._download_sync(URL, "dedicated", authenticated=True)
        self.addCleanup(main._discard_download_dir, folder)
        self.assertEqual(media.read_bytes(), b"som")
        self.assertEqual(FakeYoutubeDL.attempts, [("conta", False), ("conta", True)])


class HelperBrowserTests(unittest.TestCase):
    def setUp(self) -> None:
        youtube_pot._helper_failed.clear()
        self.addCleanup(youtube_pot._helper_failed.clear)
        self.opened: list = []
        self.minted = 0

        async def launch_browser(config):
            self.opened.append(config.args)
            return "navegador"

        async def mint_po_token(**_kwargs):
            self.minted += 1
            return "token"

        self.plugin = types.SimpleNamespace(
            launch_browser=launch_browser, mint_po_token=mint_po_token, PoTokenProviderError=RuntimeError)
        patcher = mock.patch.dict(youtube_pot.sys.modules, {youtube_pot.PROVIDER_MODULE: self.plugin})
        patcher.start()
        self.addCleanup(patcher.stop)

    def launch(self):
        config = types.SimpleNamespace(args=[])
        config.add_argument = config.args.append
        return asyncio.run(self.plugin.launch_browser(config))

    def test_opens_once_without_extensions_and_minimized(self) -> None:
        youtube_pot.prepare_helper_browser()
        self.assertEqual(self.launch(), "navegador")
        self.assertEqual(asyncio.run(self.plugin.mint_po_token()), "token")
        youtube_pot.prepare_helper_browser()
        self.launch()
        self.assertEqual(self.opened, [["--disable-extensions", "--start-minimized"]] * 2)

    def test_closed_by_the_person_it_does_not_come_back(self) -> None:
        youtube_pot.prepare_helper_browser()
        self.launch()
        with self.assertRaises(RuntimeError):
            self.launch()
        youtube_pot.prepare_helper_browser()
        with self.assertRaises(RuntimeError):
            self.launch()
        self.assertEqual(len(self.opened), 1)

    def test_token_that_never_comes_is_not_waited_for_twice(self) -> None:
        async def never(**_kwargs):
            self.minted += 1
            await asyncio.sleep(60)

        self.plugin.mint_po_token = never
        with mock.patch.object(youtube_pot, "HELPER_BROWSER_SECONDS", 0.05):
            youtube_pot.prepare_helper_browser()
            for _ in range(3):
                with self.assertRaises(RuntimeError):
                    asyncio.run(self.plugin.mint_po_token())
        self.assertEqual(self.minted, 1)
        self.assertFalse(youtube_pot.helper_browser_allowed())

    def test_missing_component_changes_nothing(self) -> None:
        youtube_pot.sys.modules.pop(youtube_pot.PROVIDER_MODULE, None)
        youtube_pot.prepare_helper_browser()


if __name__ == "__main__":
    unittest.main()
