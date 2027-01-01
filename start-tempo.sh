#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

PY=".venv/bin/python"
# Um .venv sem pip ficou pela metade: cria de novo.
if ! "$PY" -c 'import pip' >/dev/null 2>&1; then
  echo "[VARISPEED] Criando ambiente Python local..."
  rm -rf .venv
  python3 -m venv .venv
fi

if ! "$PY" -c 'import fastapi,uvicorn,yt_dlp; from importlib.metadata import version; v=tuple(map(int,yt_dlp.version.__version__.split(".")[:3])); assert v >= (2026,7,4); assert version("yt-dlp-ejs"); assert version("yt-dlp-getpot-wpc")' >/dev/null 2>&1; then
  echo "[VARISPEED] Instalando dependencias..."
  "$PY" -m pip install -r server/requirements.txt
fi

command -v ffmpeg >/dev/null 2>&1 || echo '[VARISPEED] Aviso: FFmpeg nao foi encontrado no PATH. Alguns links podem exigir FFmpeg.'
exec "$PY" -m server.serve
