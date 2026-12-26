"""Busca a capa de uma música para o vídeo da letra.

A página não pode ler os pixels de uma imagem de outro site. Quem chama já conferiu
o endereço e ligou a trava que recusa a rede local (ver main._network_guard).
"""

from __future__ import annotations

import http.client
import urllib.request

from server.lyrics import _NoRedirect

TIMEOUT_SECONDS = 12
MAX_BYTES = 10 * 1024 * 1024
TYPES = frozenset({"image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"})
_OPENER = urllib.request.build_opener(_NoRedirect)


class CoverError(Exception):
    """A capa não pôde ser baixada."""


def fetch(url: str) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"Accept": ", ".join(sorted(TYPES)), "User-Agent": "VARISPEED"})  # noqa: S310 - http(s) já conferido
    try:
        with _OPENER.open(request, timeout=TIMEOUT_SECONDS) as response:
            kind = str(response.headers.get("Content-Type", "")).split(";")[0].strip().lower()
            if kind not in TYPES:
                raise CoverError("O endereço da capa não trouxe uma imagem.")
            data = response.read(MAX_BYTES + 1)
    except (OSError, ValueError, http.client.HTTPException) as exc:
        raise CoverError("Não foi possível baixar a capa.") from exc
    if len(data) > MAX_BYTES:
        raise CoverError("A capa é grande demais.")
    return data, kind
