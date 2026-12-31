"""Onde o launcher e o reinício do servidor gravam os logs.

Só biblioteca padrão: o launcher importa este módulo antes da .venv existir.
"""

from __future__ import annotations

import tempfile
from pathlib import Path

from server import ytdlp_update


def log_dir(root: Path) -> Path:
    """logs/ na pasta do app ou, se ela só permite leitura, na pasta do usuário."""
    folder = root / "logs"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryFile(dir=folder):
            return folder
    except OSError:
        return ytdlp_update.storage_root() / "logs"
