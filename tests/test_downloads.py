"""Downloads: limites durante o download, vagas, cancelamento e limpeza das pastas."""

from __future__ import annotations

import asyncio
import http.server
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from starlette.requests import Request

from server import main


class EndlessRadio(http.server.BaseHTTPRequestHandler):
    """Manda áudio sem parar e sem Content-Length, como uma rádio."""

    chunk = b"\0" * 65536
    pause = 0.0

    def do_HEAD(self) -> None:  # noqa: N802
        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        self.do_HEAD()
        try:
            while not self.server.stopping:  # type: ignore[attr-defined]
                self.wfile.write(self.chunk)
                time.sleep(self.pause)
        except OSError:
            pass

    def log_message(self, *args: object) -> None:
        pass


class SlowRadio(EndlessRadio):
    chunk = b"\0" * 2048
    pause = 0.02


class BigFile(EndlessRadio):
    """Diz o tamanho só na hora do download, como um link direto comum."""

    def do_GET(self) -> None:  # noqa: N802
        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(50 * 1024 * 1024))
        self.end_headers()
        try:
            self.wfile.write(self.chunk)
        except OSError:
            pass


def request_from(host: str = "127.0.0.1", origin: str = "", gone: threading.Event | None = None) -> Request:
    async def receive() -> dict[str, object]:
        while not (gone and gone.is_set()):
            await asyncio.sleep(0.01)
        return {"type": "http.disconnect"}

    headers = [(b"origin", origin.encode())] if origin else []
    scope = {"type": "http", "method": "POST", "path": "/", "headers": headers, "client": (host, 50000)}
    return Request(scope, receive)


class DownloadCase(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.temp = Path(folder.name)
        for patcher in (
            mock.patch.object(tempfile, "tempdir", folder.name),
            mock.patch.object(main, "_guarded_ip_allowed", return_value=True),
            mock.patch.dict(os.environ, {"VARISPEED_COOKIES_FILE": "", "TEMPO_COOKIES_FILE": ""}),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def radio(self, handler: type[EndlessRadio] = EndlessRadio) -> str:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        server.daemon_threads = True
        server.stopping = False  # type: ignore[attr-defined]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def stop() -> None:
            server.stopping = True  # type: ignore[attr-defined]
            server.shutdown()
            server.server_close()

        self.addCleanup(stop)
        return f"http://127.0.0.1:{server.server_address[1]}/radio.mp3"

    def leftovers(self) -> list[str]:
        return [path.name for path in self.temp.glob(f"{main.DOWNLOAD_PREFIX}*")]


class LimitTests(DownloadCase):
    def refused(self, url: str) -> HTTPException:
        with self.assertRaises(HTTPException) as caught:
            main._download_sync(url)
        self.assertEqual(caught.exception.status_code, 413)
        self.assertEqual(self.leftovers(), [])
        self.assertEqual(main._ACTIVE_DOWNLOADS, {})
        return caught.exception

    def test_stream_without_size_stops_at_the_byte_limit(self) -> None:
        with mock.patch.object(main, "MAX_FILESIZE_MB", 2):
            self.assertIn("2 MB", self.refused(self.radio()).detail)

    def test_file_over_the_limit_says_so(self) -> None:
        with mock.patch.object(main, "MAX_FILESIZE_MB", 2):
            self.assertIn("limite de 2 MB", self.refused(self.radio(BigFile)).detail)

    def test_missing_fragment_fails_the_import(self) -> None:
        self.assertIs(main._common_opts()["skip_unavailable_fragments"], False)

    def test_stream_without_size_or_duration_stops_at_the_time_limit(self) -> None:
        with mock.patch.object(main, "UNKNOWN_LENGTH_SECONDS", 0.5):
            self.assertIn("contínuas", self.refused(self.radio(SlowRadio)).detail)

    def test_time_limit_ignores_media_with_known_size_or_duration(self) -> None:
        with mock.patch.object(main, "UNKNOWN_LENGTH_SECONDS", -1):
            for progress in (
                {"total_bytes": 10},
                {"total_bytes_estimate": 10},
                {"info_dict": {"duration": 200}},
            ):
                main._DownloadWatch(threading.Event())({"downloaded_bytes": 5, **progress})

    def test_ffmpeg_downloads_receive_the_same_limit(self) -> None:
        with mock.patch.object(main, "MAX_FILESIZE_MB", 3), mock.patch.object(main.yt_dlp, "YoutubeDL") as ydl:
            ydl.side_effect = RuntimeError("não baixa nada")
            with self.assertRaises(HTTPException):
                main._download_sync("https://exemplo.com/a")
        args = ydl.call_args.args[0]["external_downloader_args"]
        self.assertEqual(args, {"ffmpeg_o": ["-fs", str(3 * 1024 * 1024)]})


class CancelTests(DownloadCase):
    def setUp(self) -> None:
        super().setUp()
        patcher = mock.patch.object(main, "_validate_url", side_effect=lambda url: url)
        patcher.start()
        self.addCleanup(patcher.stop)

    def import_audio(self, url: str, **kwargs: object) -> object:
        return main.media_audio(main.MediaRequest(url=url), request_from(**kwargs))  # type: ignore[arg-type]

    def wait_until(self, ready: object, seconds: float = 8) -> bool:
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if ready():  # type: ignore[operator]
                return True
            time.sleep(0.05)
        return False

    def test_leaving_the_page_interrupts_the_download_and_frees_the_slot(self) -> None:
        url, gone = self.radio(SlowRadio), threading.Event()
        threading.Timer(1.0, gone.set).start()
        with self.assertRaises(HTTPException) as caught:
            asyncio.run(self.import_audio(url, gone=gone))
        self.assertEqual(caught.exception.status_code, 499)
        self.assertTrue(self.wait_until(lambda: not self.leftovers() and not main._ACTIVE_DOWNLOADS))

    def test_disconnection_reaches_the_download_through_the_middleware(self) -> None:
        cancelled = threading.Event()

        def waits(*_args: object, cancel: threading.Event, **_kwargs: object) -> None:
            if cancel.wait(5):
                cancelled.set()
            raise HTTPException(status_code=499, detail="cancelado")

        async def scenario() -> None:
            messages = iter([{"type": "http.request", "body": b'{"url": "https://exemplo.com/a"}', "more_body": False}])

            async def receive() -> dict:
                message = next(messages, None)
                if message is None:
                    await asyncio.sleep(0.3)
                    message = {"type": "http.disconnect"}
                return message

            async def send(_message: dict) -> None:
                pass

            headers = [(b"host", b"127.0.0.1"), (b"content-type", b"application/json")]
            await main.app({
                "type": "http", "http_version": "1.1", "method": "POST", "path": "/api/media/audio",
                "raw_path": b"/api/media/audio", "query_string": b"", "headers": headers, "scheme": "http",
                "client": ("127.0.0.1", 50000), "server": ("127.0.0.1", 8790), "root_path": "",
            }, receive, send)

        with mock.patch.object(main, "_download_sync", side_effect=waits):
            asyncio.run(scenario())
            self.assertTrue(cancelled.wait(5))

    def test_fifth_download_is_refused_and_other_tasks_keep_running(self) -> None:
        release = threading.Event()
        started = threading.Semaphore(0)

        def slow(*_args: object, **_kwargs: object) -> None:
            started.release()
            release.wait(10)
            raise HTTPException(status_code=422, detail="fim")

        async def scenario() -> None:
            jobs = [asyncio.create_task(self.import_audio("https://exemplo.com/a")) for _ in range(main.DOWNLOAD_SLOTS)]
            for _ in jobs:
                await asyncio.to_thread(started.acquire)
            with self.assertRaises(HTTPException) as caught:
                await self.import_audio("https://exemplo.com/b")
            self.assertEqual(caught.exception.status_code, 429)
            self.assertIn("importações em andamento", caught.exception.detail)
            release.set()
            for result in await asyncio.gather(*jobs, return_exceptions=True):
                self.assertEqual(result.status_code, 422)  # type: ignore[union-attr]

        with mock.patch.object(main, "_download_sync", side_effect=slow):
            asyncio.run(scenario())
            # Com as vagas livres de novo, o próximo download entra.
            self.assertTrue(self.wait_until(lambda: main._DOWNLOAD_VACANCIES._value == main.DOWNLOAD_SLOTS))

    def test_file_ready_after_the_browser_left_is_discarded(self) -> None:
        gone = threading.Event()

        def finishes_late(*_args: object, cancel: threading.Event, **_kwargs: object) -> tuple[Path, Path, str]:
            folder = main._new_download_dir(cancel)
            (folder / "a.mp3").write_bytes(b"x")
            gone.set()
            cancel.wait(5)
            return folder, folder / "a.mp3", "a.mp3"

        with mock.patch.object(main, "_download_sync", side_effect=finishes_late):
            with self.assertRaises(HTTPException):
                asyncio.run(self.import_audio("https://exemplo.com/a", gone=gone))
        self.assertTrue(self.wait_until(lambda: not self.leftovers() and not main._ACTIVE_DOWNLOADS))

    def test_shutdown_interrupts_downloads_and_removes_their_folders(self) -> None:
        url = self.radio(SlowRadio)
        worker = threading.Thread(target=lambda: self.assertRaises(HTTPException, main._download_sync, url))
        worker.start()
        self.assertTrue(self.wait_until(lambda: any(self.temp.glob(f"{main.DOWNLOAD_PREFIX}*/*"))))
        with mock.patch.object(main.os, "_exit") as leave, mock.patch.object(main.DEDICATED_AUTH, "shutdown"):
            main._shutdown_process(delay=0)
        leave.assert_called_once_with(0)
        self.assertEqual(self.leftovers(), [])
        worker.join(5)
        self.assertFalse(worker.is_alive())


class LeftoverTests(DownloadCase):
    def test_only_old_download_folders_are_removed(self) -> None:
        old = time.time() - 25 * 3600
        for name in ("tempo-ytdlp-velho", "tempo-ytdlp-novo", "outra-pasta"):
            (self.temp / name).mkdir()
            (self.temp / name / "a.part").write_bytes(b"x")
        (self.temp / "tempo-ytdlp-arquivo").write_bytes(b"x")
        for name in ("tempo-ytdlp-velho", "outra-pasta", "tempo-ytdlp-arquivo"):
            os.utime(self.temp / name, (old, old))
        main._remove_stale_downloads()
        self.assertEqual(
            sorted(path.name for path in self.temp.iterdir()),
            ["outra-pasta", "tempo-ytdlp-arquivo", "tempo-ytdlp-novo"],
        )

    def test_startup_cleans_in_the_background(self) -> None:
        cleaned = threading.Event()

        async def start() -> None:
            async with main._lifespan(main.app):
                await asyncio.to_thread(cleaned.wait, 5)

        with mock.patch.object(main, "_remove_leftovers", side_effect=cleaned.set):
            asyncio.run(start())
        self.assertTrue(cleaned.is_set())


if __name__ == "__main__":
    unittest.main()
