"""Reinício com a pasta do app só para leitura."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import app_logs, relaunch, ytdlp_update


class RelaunchLogTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "app"
        self.user = Path(folder.name) / "usuario"
        self.root.mkdir()
        # Um arquivo no lugar da pasta impede criar logs/, como numa pasta só para leitura.
        (self.root / "logs").touch()
        for patcher in (
            mock.patch.object(ytdlp_update, "storage_root", return_value=self.user),
            mock.patch.object(relaunch, "ROOT", self.root),
            mock.patch.object(relaunch, "can_bind", return_value=True),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def relaunch(self):
        with mock.patch.object(relaunch.subprocess, "Popen") as popen:
            self.assertEqual(relaunch.main(["--port", "8799"]), 0)
        popen.assert_called_once()
        return popen.call_args.kwargs["stdout"]

    def test_usa_a_pasta_do_usuario(self) -> None:
        self.assertEqual(app_logs.log_dir(self.root), self.user / "logs")
        self.relaunch()
        self.assertTrue((self.user / "logs" / "server.log").is_file())

    def test_sem_onde_gravar_o_servidor_volta_mesmo_assim(self) -> None:
        self.user.touch()
        self.assertIs(self.relaunch(), subprocess.DEVNULL)


if __name__ == "__main__":
    unittest.main()
