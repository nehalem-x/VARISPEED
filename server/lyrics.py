"""Busca de letras no LRCLIB (https://lrclib.net), um banco aberto e sem chave.

Só roda quando a pessoa pede a busca. Saem deste computador o título e o artista
digitados; a comparação de duração é feita na tela, com o que voltou.
"""

from __future__ import annotations

import http.client
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

SEARCH_URL = "https://lrclib.net/api/search"
TIMEOUT_SECONDS = 12
MAX_BYTES = 4 * 1024 * 1024
MAX_TEXT = 200_000
MAX_RESULTS = 20


class LyricsError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """O endereço é fixo: um redirecionamento não leva a consulta para outro lugar."""

    def redirect_request(self, *_: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def _fetch(params: dict[str, str]) -> Any:
    request = urllib.request.Request(  # noqa: S310 - URL fixa em https
        f"{SEARCH_URL}?{urllib.parse.urlencode(params)}",
        headers={"Accept": "application/json", "User-Agent": "VARISPEED"},
    )
    try:
        with _OPENER.open(request, timeout=TIMEOUT_SECONDS) as response:
            body = response.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return []
        if exc.code == 429:
            wait = exc.headers.get("Retry-After", "") if exc.headers else ""
            when = f"Tente de novo em {wait} segundos." if wait.isdigit() else "Tente de novo em um minuto."
            raise LyricsError(429, f"O LRCLIB recebeu buscas demais. {when}") from exc
        raise LyricsError(502, "O LRCLIB não respondeu à busca. Tente de novo mais tarde.") from exc
    except (OSError, http.client.HTTPException) as exc:  # sem rede, tempo esgotado ou resposta cortada
        raise LyricsError(502, "Não foi possível falar com o LRCLIB. Confira a internet e tente de novo.") from exc
    if len(body) > MAX_BYTES:
        raise LyricsError(502, "A resposta do LRCLIB veio grande demais. Escreva também o artista.")
    try:
        return json.loads(body)
    except ValueError as exc:
        raise LyricsError(502, "O LRCLIB respondeu algo que não dá para ler. Tente de novo mais tarde.") from exc


def _text(value: Any, limit: int = 300) -> str:
    return value[:limit] if isinstance(value, str) else ""


def _results(data: Any) -> list[dict[str, Any]]:
    found = []
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict):
            continue
        synced, plain = _text(item.get("syncedLyrics"), MAX_TEXT), _text(item.get("plainLyrics"), MAX_TEXT)
        if not synced and not plain:
            continue  # instrumental, ou registro sem letra
        duration = item.get("duration")
        found.append({
            "id": item.get("id"),
            "title": _text(item.get("trackName")),
            "artist": _text(item.get("artistName")),
            "album": _text(item.get("albumName")),
            "duration": float(duration) if isinstance(duration, (int, float)) else 0.0,
            "synced": synced,
            "plain": plain,
        })
    return found[:MAX_RESULTS]


def search(title: str, artist: str = "") -> list[dict[str, Any]]:
    """Procura pelos campos; sem resultado, tenta tudo junto uma vez."""
    title, artist = " ".join(title.split()), " ".join(artist.split())
    params = {"track_name": title}
    if artist:
        params["artist_name"] = artist
    found = _results(_fetch(params))
    if not found and artist:
        found = _results(_fetch({"q": f"{artist} {title}"}))
    return found
