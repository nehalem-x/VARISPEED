"""VARISPEED — reinício do backend depois de uma atualização.

O yt-dlp fica carregado na memória do processo do servidor. Para usar a versão
nova, o servidor dispara este script e se encerra; o script espera a porta
ficar livre e sobe o Uvicorn de novo com os mesmos parâmetros.

Uso: python -m server.relaunch --host 127.0.0.1 --port 8765
"""

from __future__ import annotations

import argparse
import contextlib
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import IO

from server import app_logs
from server.port_choice import can_bind

ROOT = Path(__file__).resolve().parent.parent


def detached_flags() -> dict[str, object]:
    if os.name == "nt":
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        return {"creationflags": flags}
    return {"start_new_session": True}


def _open_log() -> IO[str] | None:
    folder = app_logs.log_dir(ROOT)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        return (folder / "server.log").open("a", encoding="utf-8")
    except OSError:
        return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--wait", type=float, default=20.0)
    args = parser.parse_args(argv)

    deadline = time.monotonic() + args.wait
    while not can_bind(args.port, args.host):
        if time.monotonic() > deadline:
            if log := _open_log():
                with log:
                    log.write(f"\n[relaunch] a porta {args.port} não ficou livre em {args.host}; o servidor não voltou\n")
            return 1
        time.sleep(0.2)

    # Sem onde gravar o log, o servidor volta mesmo assim.
    with _open_log() or contextlib.nullcontext(subprocess.DEVNULL) as log:
        if log != subprocess.DEVNULL:
            log.write(f"\n[relaunch] reiniciando o servidor em {args.host}:{args.port}\n")
            log.flush()
        subprocess.Popen(  # noqa: S603 - comando fixo, sem shell
            [
                sys.executable,
                "-m",
                "uvicorn",
                "server.main:app",
                "--host",
                args.host,
                "--port",
                str(args.port),
                "--log-level",
                "warning",
            ],
            cwd=ROOT,
            # O servidor lê o próprio endereço de VARISPEED_BIND_HOST. Sem isto,
            # ele herdaria o endereço antigo: ao ligar a rede, escutava em
            # 0.0.0.0 mas se dizia só local ("Rede local: Desligada").
            env={**os.environ, "VARISPEED_BIND_HOST": args.host, "VARISPEED_PORT": str(args.port)},
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            **detached_flags(),
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
