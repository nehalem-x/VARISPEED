"""Capa para o vídeo da letra: a rede é sempre falsa."""

from __future__ import annotations

import io
import json
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import cover, main
from tests.test_host_check import call


class Reply(io.BytesIO):
    def __init__(self, body: bytes, kind: str) -> None:
        super().__init__(body)
        self.headers = {"Content-Type": kind}


class FakeWeb:
    def __init__(self, reply):
        self.reply = reply

    def open(self, request, timeout):
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


class CoverTests(unittest.TestCase):
    def fetch(self, reply):
        with mock.patch.object(cover, "_OPENER", FakeWeb(reply)):
            return cover.fetch("https://exemplo.com/capa.webp")

    def test_returns_the_image_and_its_type(self):
        self.assertEqual(self.fetch(Reply(b"imagem", "image/webp; q=1")), (b"imagem", "image/webp"))

    def test_refuses_what_is_not_a_plain_image(self):
        for kind in ("text/html", "image/svg+xml", ""):
            with self.subTest(kind=kind), self.assertRaises(cover.CoverError):
                self.fetch(Reply(b"x", kind))

    def test_refuses_a_huge_file_and_a_redirect(self):
        with mock.patch.object(cover, "MAX_BYTES", 4), self.assertRaises(cover.CoverError):
            self.fetch(Reply(b"12345", "image/png"))
        with self.assertRaises(cover.CoverError):
            self.fetch(urllib.error.HTTPError("https://exemplo.com", 302, "", {}, None))

    def post(self, url, origin="http://127.0.0.1:8765"):
        body = json.dumps({"url": url}).encode()
        return call("/api/media/cover", "127.0.0.1:8765", method="POST", origin=origin, body=body)

    def test_the_guard_is_on_while_fetching(self):
        seen = []

        def fake(url):
            seen.append((url, getattr(main._NET_GUARD, "active", False)))
            return b"imagem", "image/png"

        with mock.patch.object(cover, "fetch", fake), mock.patch.object(main, "_validate_url", side_effect=str):
            status, headers, content = self.post("https://exemplo.com/a.png")
        self.assertEqual((status, headers["content-type"], content), (200, "image/png", b"imagem"))
        self.assertEqual(seen, [("https://exemplo.com/a.png", True)])

    def test_local_addresses_and_other_sites_are_refused(self):
        with mock.patch.object(cover, "fetch", side_effect=AssertionError("não devia buscar")):
            self.assertEqual(self.post("http://127.0.0.1:8765/a.png")[0], 400)
            self.assertEqual(self.post("https://exemplo.com/a.png", origin="https://mau.exemplo")[0], 403)


if __name__ == "__main__":
    unittest.main()
