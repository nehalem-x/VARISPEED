"""Busca de letras: a rede é sempre falsa e as letras são inventadas."""

from __future__ import annotations

import io
import json
import sys
import unittest
import urllib.error
import urllib.request
from email.message import Message
from http.client import IncompleteRead
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import lyrics, main
from tests.test_host_check import call

SONG = {
    "id": 7, "trackName": "Noite Clara", "artistName": "Banda X", "albumName": "Teste",
    "duration": 200, "syncedLyrics": "[00:01.00]linha de mentira", "plainLyrics": "linha de mentira",
}


WORDS = """version: '1.0'
metadata:
  title: 'lines: um título'
  artist: Banda X
  instrumental: false
lines:
- text: 'Linha de mentira: sim'
  start_ms: 61005
  end_ms: 64250
  words:
  - text: 'Linha '
    start_ms: 61005
  - text: 'de '
    start_ms: 61400
  - text: men
    start_ms: 61900
  - text: 'tira: '
    start_ms: 62300
  - text: sim
    start_ms: 63000
- text: ''
  start_ms: 65000
- text: Yes
  start_ms: 66000
  words:
  - text: Yes
    start_ms: 66000
- text: 'D''água "fria"'
  start_ms: 70000
  end_ms: 71000
plain: |-
  Linha de mentira
"""
WORDS_LRC = "\n".join([
    "[01:01.005]<01:01.005>Linha <01:01.400>de <01:01.900>men<01:02.300>tira: <01:03.000>sim<01:04.250>",
    "[01:05.000]", "[01:06.000]<01:06.000>Yes", "[01:10.000]D'água \"fria\"<01:11.000>",
])


class FakeWeb:
    def __init__(self, *replies):
        self.replies = list(replies)
        self.requests = []

    def open(self, request, timeout):
        self.requests.append(request)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return io.BytesIO(reply if isinstance(reply, bytes) else json.dumps(reply).encode())

    def queries(self):
        return [{k: v[0] for k, v in parse_qs(urlparse(r.full_url).query).items()} for r in self.requests]


class LyricsSearchTests(unittest.TestCase):
    def search(self, web, *args):
        with mock.patch.object(lyrics, "_OPENER", web):
            return lyrics.search(*args)

    def failure(self, reply):
        with self.assertRaises(lyrics.LyricsError) as caught:
            self.search(FakeWeb(reply), "Noite")
        return caught.exception

    def test_sends_only_title_and_artist(self):
        web = FakeWeb([SONG])
        found = self.search(web, "  Noite   Clara ", "Banda X")
        self.assertEqual(web.queries(), [{"track_name": "Noite Clara", "artist_name": "Banda X"}])
        self.assertTrue(web.requests[0].full_url.startswith("https://lrclib.net/api/search?"))
        self.assertEqual(web.requests[0].get_header("User-agent"), "VARISPEED")
        self.assertEqual((found[0]["title"], found[0]["duration"], found[0]["synced"]), ("Noite Clara", 200.0, SONG["syncedLyrics"]))

    def test_second_attempt_joins_the_words_and_there_is_no_third(self):
        web = FakeWeb([], [SONG])
        self.assertEqual(len(self.search(web, "Noite Clara", "Banda X")), 1)
        self.assertEqual(web.queries()[1], {"q": "Banda X Noite Clara"})
        web = FakeWeb([])
        self.assertEqual(self.search(web, "Noite Clara"), [])
        self.assertEqual(len(web.requests), 1)

    def test_ignores_broken_and_empty_records(self):
        web = FakeWeb([{**SONG, "syncedLyrics": None, "plainLyrics": None}, "x", None, {**SONG, "duration": None, "syncedLyrics": 5}])
        found = self.search(web, "Noite")
        self.assertEqual([(r["duration"], r["synced"]) for r in found], [(0.0, "")])
        self.assertEqual(self.search(FakeWeb({"erro": 1}), "Noite"), [])

    def test_album_null_is_no_album(self):
        albums = [lyrics._results([{**SONG, "albumName": name}])[0]["album"] for name in ("null", "Nulla")]
        self.assertEqual(albums, ["", "Nulla"])

    def test_word_times_become_marks_in_the_lrc(self):
        indented = 'version: "1.0"\nlines:\n  - text: "Oi, \\"noite\\""\n    start_ms: 500\n    words:\n      - text: "Oi, "\n        start_ms: 500\n      - text: "\\"noite\\""\n        start_ms: 900\n'
        for source, expected in ((WORDS, WORDS_LRC), (WORDS.replace("de mentira: sim'", "de\n    mentira: sim'"), WORDS_LRC), (WORDS.replace("\n", "\r\n"), WORDS_LRC), (indented, '[00:00.500]<00:00.500>Oi, <00:00.900>"noite"')):
            with self.subTest(source=source[:14]):
                found = self.search(FakeWeb([{**SONG, "lyricsfile": source}]), "Noite")
                self.assertEqual((found[0]["words"], found[0]["synced"]), (True, expected))

    def test_escaped_characters_in_word_files(self):
        def read(text):
            return lyrics._word_lrc(f'lines:\n- text: {text}\n  start_ms: 0\n  words:\n  - text: {text}\n    start_ms: 0\n')

        self.assertEqual(read(r'"\U0001F3B5 a\xE7\u00e3o \\ fim"'), "[00:00.000]<00:00.000>\U0001f3b5 a\u00e7\u00e3o \\ fim")
        self.assertEqual(read(r'"Oi \ud83d"'), "")
        self.assertEqual(read(r'"\UFFFFFFFF"'), "")
        found = lyrics._results([{"trackName": "Oi \ud83d", "syncedLyrics": "[00:01.00]Um \ud83d"}])
        json.dumps(found, ensure_ascii=False).encode()

    def test_strange_word_files_fall_back_to_the_common_lrc(self):
        broken = (
            None, 5, "", "words:", "lines: []\nplain: 'words:'", WORDS.replace("start_ms: 61900", "start_ms: depois"),
            WORDS.replace("text: men\n", "text: |-\n      men\n"), WORDS.replace("text: men\n", "text: men\n      tira\n"),
            WORDS.replace("mentira: sim'", "mentira: sim"), WORDS.replace("start_ms: 61005\n  end_ms", "end_ms"), WORDS.replace("61400", "-61400"), WORDS.replace("  instrumental", "  offset_ms: 300\n  instrumental"),
            "lines:\n- text: sem palavras\n  start_ms: 10\n  words: []\n",
            "lines:\n- text: uma coisa\n  start_ms: 10\n  words:\n  - text: outra\n    start_ms: 10\n",
        )
        for source in broken:
            with self.subTest(source=str(source)[:60]):
                found = self.search(FakeWeb([{**SONG, "lyricsfile": source}]), "Noite")
                self.assertEqual((found[0]["words"], found[0]["synced"]), (False, SONG["syncedLyrics"]))

    def test_failures_become_messages(self):
        def http(code, retry=None):
            headers = Message()
            if retry:
                headers["Retry-After"] = retry
            return urllib.error.HTTPError(lyrics.SEARCH_URL, code, "x", headers, None)

        self.assertEqual(self.failure(http(429, "30")).status, 429)
        self.assertIn("30 segundos", str(self.failure(http(429, "30"))))
        self.assertIn("um minuto", str(self.failure(http(429))))
        for reply in (http(500), http(302), urllib.error.URLError("x"), TimeoutError(), IncompleteRead(b"["), b"<html>", b" " * (lyrics.MAX_BYTES + 1)):
            with self.subTest(reply=type(reply).__name__):
                self.assertEqual(self.failure(reply).status, 502)

    def test_the_real_opener_does_not_follow_redirects(self):
        redirects = [h for h in lyrics._OPENER.handlers if isinstance(h, urllib.request.HTTPRedirectHandler)]
        self.assertEqual([type(h) for h in redirects], [lyrics._NoRedirect])
        self.assertIsNone(redirects[0].redirect_request(None, None, 302, "x", Message(), "http://127.0.0.1/"))

    def test_missing_record_is_not_a_failure(self):
        error = urllib.error.HTTPError(lyrics.SEARCH_URL, 404, "x", Message(), None)
        self.assertEqual(self.search(FakeWeb(error), "Noite"), [])


class LyricsRouteTests(unittest.TestCase):
    def post(self, body, origin=f"http://127.0.0.1:{main.APP_PORT}"):
        host = f"127.0.0.1:{main.APP_PORT}"
        sent = json.dumps(body).encode()
        status, headers, content = call("/api/lyrics/search", host, method="POST", origin=origin, body=sent)
        return status, headers, json.loads(content)

    def test_answers_the_results_without_cache(self):
        with mock.patch.object(lyrics, "search", return_value=[{"id": 1}]) as search:
            status, headers, body = self.post({"title": "Noite", "artist": "Banda"})
        self.assertEqual((status, body), (200, {"results": [{"id": 1}]}))
        self.assertEqual(headers["cache-control"], "no-store")
        search.assert_called_once_with("Noite", "Banda")

    def test_error_keeps_status_and_message(self):
        with mock.patch.object(lyrics, "search", side_effect=lyrics.LyricsError(429, "Espere.")):
            status, _, body = self.post({"title": "Noite"})
        self.assertEqual((status, body["detail"]), (429, "Espere."))

    def test_refuses_blank_long_and_foreign_requests(self):
        with mock.patch.object(lyrics, "search") as search:
            self.assertEqual(self.post({"title": "   "})[0], 422)
            self.assertEqual(self.post({"title": "a" * 400})[0], 422)
            self.assertEqual(self.post({"title": "Noite"}, "https://outro.example")[0], 403)
        search.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)
