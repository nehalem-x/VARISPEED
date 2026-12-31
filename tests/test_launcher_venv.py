"""Ambiente .venv pela metade: o launcher apaga e cria de novo."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import launcher


class VenvTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.venv = Path(folder.name) / ".venv"
        for name, value in (
            ("STATE", launcher.StartupState()),
            ("LOG_DIR", Path(folder.name)),
            ("LOG_FILE", Path(folder.name) / "a.log"),
            ("VENV_DIR", self.venv),
            ("VENV_PY", self.venv / "python"),
            ("PORTABLE", False),
        ):
            patcher = mock.patch.object(launcher, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.commands: list[list[str]] = []

    def run_with(self, venv_code: int, pip_code: int = 0):
        def fake(command, **_):
            self.commands.append(command[1:3])
            if command[2] == "venv":
                self.venv.mkdir(exist_ok=True)
                (self.venv / "python").touch()
                return subprocess.CompletedProcess(command, venv_code, "")
            return subprocess.CompletedProcess(command, pip_code, "")

        return mock.patch.object(launcher, "_run", fake)

    def test_venv_que_falhou_nao_fica_para_tras(self) -> None:
        with self.run_with(1), self.assertRaises(RuntimeError):
            launcher._create_venv()
        self.assertFalse(self.venv.exists())

    def test_venv_sem_pip_e_recriado_uma_vez(self) -> None:
        self.venv.mkdir()
        (self.venv / "resto").touch()
        with self.run_with(0, pip_code=1):
            launcher._ensure_pip()
        self.assertEqual(self.commands, [["-m", "pip"], ["-m", "venv"]])
        self.assertFalse((self.venv / "resto").exists())

    def test_com_pip_ou_no_pacote_pronto_nada_muda(self) -> None:
        self.venv.mkdir()
        with self.run_with(0):
            launcher._ensure_pip()
        with self.run_with(0, pip_code=1), mock.patch.object(launcher, "PORTABLE", True):
            launcher._ensure_pip()
        self.assertEqual(self.commands, [["-m", "pip"]])


if __name__ == "__main__":
    unittest.main()
