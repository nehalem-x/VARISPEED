"""Atalho da Área de Trabalho criado pelo próprio app."""

import asyncio
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from starlette.requests import Request

from server import desktop_shortcut, main


def _request(client_host: str, origin: str = "") -> Request:
    headers = [(b"origin", origin.encode())] if origin else []
    return Request({"type": "http", "method": "POST", "path": "/", "headers": headers, "client": (client_host, 50000)})


class DesktopShortcutTests(unittest.TestCase):
    def test_other_devices_and_sites_cannot_create_it(self) -> None:
        with mock.patch.object(desktop_shortcut, "create") as create:
            for request in (_request("192.168.0.20"), _request("127.0.0.1", "https://site.exemplo")):
                with self.assertRaises(HTTPException) as caught:
                    asyncio.run(main.system_shortcut(request))
                self.assertEqual(caught.exception.status_code, 403)
        create.assert_not_called()

    def test_this_computer_creates_it(self) -> None:
        with mock.patch.object(desktop_shortcut, "available", return_value=True), \
                mock.patch.object(desktop_shortcut, "create") as create:
            self.assertEqual(asyncio.run(main.system_shortcut(_request("127.0.0.1"))), {"ok": True})
        create.assert_called_once_with(main.ROOT)

    def test_failure_is_explained(self) -> None:
        with mock.patch.object(desktop_shortcut, "available", return_value=True), \
                mock.patch.object(desktop_shortcut, "create", side_effect=OSError("negado")), \
                self.assertRaises(HTTPException) as caught:
            asyncio.run(main.system_shortcut(_request("127.0.0.1")))
        self.assertEqual(caught.exception.status_code, 500)

    def test_missing_desktop_is_not_blamed_on_the_app_folder(self) -> None:
        # O Windows também responde "arquivo não encontrado" quando a Área de Trabalho sumiu.
        cases = ((FileNotFoundError(2, "sumiu"), "Área de Trabalho"), (desktop_shortcut.LauncherMissing(), "abre o VARISPEED"))
        for error, expected in cases:
            with mock.patch.object(desktop_shortcut, "available", return_value=True), \
                    mock.patch.object(desktop_shortcut, "create", side_effect=error), \
                    self.assertRaises(HTTPException) as caught:
                asyncio.run(main.system_shortcut(_request("127.0.0.1")))
            self.assertIn(expected, caught.exception.detail)

    def test_other_systems_do_not_offer_it(self) -> None:
        with mock.patch.object(desktop_shortcut, "available", return_value=False):
            self.assertFalse(asyncio.run(main.system_info(_request("127.0.0.1")))["can_create_shortcut"])
            with self.assertRaises(HTTPException) as caught:
                asyncio.run(main.system_shortcut(_request("127.0.0.1")))
        self.assertEqual(caught.exception.status_code, 404)

    @unittest.skipUnless(os.name == "nt", "o atalho .lnk só existe no Windows")
    def test_link_points_to_the_app_in_a_folder_with_accents(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve() / "Música nova"
            (root / "assets").mkdir(parents=True)
            (root / "VARISPEED.vbs").write_text("", encoding="utf-8")
            (root / "assets" / "varispeed.ico").write_bytes(b"")
            link = desktop_shortcut.create(root, Path(tmp).resolve())
            desktop_shortcut.create(root, Path(tmp).resolve())  # refazer troca o atalho antigo
            self.assertEqual(link.name, "VARISPEED.lnk")
            read = (
                "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
                "$l=(New-Object -ComObject WScript.Shell).CreateShortcut($env:VS_LINK);"
                "$l.TargetPath;$l.Arguments;$l.WorkingDirectory;$l.IconLocation"
            )
            lines = subprocess.run(
                ["powershell", "-NoProfile", "-Command", read], env={**os.environ, "VS_LINK": str(link)},
                capture_output=True, text=True, encoding="utf-8", check=True, timeout=30,
            ).stdout.splitlines()
        self.assertTrue(lines[0].lower().endswith("\\system32\\wscript.exe"), lines[0])
        self.assertEqual(lines[1], f'"{root / "VARISPEED.vbs"}"')
        self.assertEqual(lines[2], str(root))
        self.assertEqual(lines[3], f"{root / 'assets' / 'varispeed.ico'},0")

    def test_bundle_opens_with_its_own_python(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "runtime" / "python").mkdir(parents=True)
            (root / "runtime" / "python" / "pythonw.exe").write_bytes(b"")
            program, launcher = desktop_shortcut._opener(root)
        self.assertEqual((program.name, launcher.name), ("pythonw.exe", "launcher.py"))

    def test_missing_launcher_does_not_create_a_broken_link(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(desktop_shortcut.LauncherMissing):
                desktop_shortcut.create(Path(tmp), Path(tmp))
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_no_helper_script_in_the_repository(self) -> None:
        self.assertEqual([p.name for p in main.ROOT.glob("*.vbs")], ["VARISPEED.vbs"])


if __name__ == "__main__":
    unittest.main()
