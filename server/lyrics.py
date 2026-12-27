"""Busca de letras no LRCLIB (https://lrclib.net), um banco aberto e sem chave.

Parte das músicas traz o tempo de cada palavra, num campo em YAML (lyricsfile). Ele vira
LRC com marcas de palavra, o mesmo formato dos arquivos .lrc que a tela já lê.

Só roda quando a pessoa pede a busca. Saem deste computador o título e o artista
digitados; a comparação de duração é feita na tela, com o que voltou.
"""

from __future__ import annotations

import http.client
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

SEARCH_URL = "https://lrclib.net/api/search"
TIMEOUT_SECONDS = 12
MAX_BYTES = 4 * 1024 * 1024
MAX_TEXT = 200_000
MAX_RESULTS = 20
MAX_LINE = 2_000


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
    # Metade de um emoji cortado não cabe em UTF-8 e derrubaria a resposta inteira.
    return value[:limit].encode(errors="ignore").decode() if isinstance(value, str) else ""


_FIELD = re.compile(r"^( *)(- +)?([a-z_]+):(?: +(.*))?$")


_WHOLE = re.compile(r"""'(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^'"].*|""")


_ESCAPE = re.compile(r"\\(?:U([0-9A-Fa-f]{8})|x([0-9A-Fa-f]{2})|.)")


def _json_escape(match: re.Match[str]) -> str:
    if not (match[1] or match[2]):
        return match[0]
    code = int(match[1] or match[2], 16)
    if code > sys.maxunicode:
        raise ValueError("caractere que não existe")  # chr() muda de erro entre versões do Python
    return json.dumps(chr(code))[1:-1]


def _scalar(value: str) -> str:
    if not _WHOLE.fullmatch(value):
        raise ValueError("aspas abertas")
    if value[:1] == "'":
        return value[1:-1].replace("''", "'")
    if value[:1] == '"':
        text = str(json.loads(_ESCAPE.sub(_json_escape, value)))
        text.encode()  # meio emoji não é texto
        return text
    if value[:1] in tuple("|>&*!{}[]%@`#"):
        raise ValueError("forma de texto não prevista")
    return value


def _lines(lyricsfile: str) -> list[dict[str, Any]]:
    """Lê só a lista `lines` do arquivo. Qualquer coisa fora do formato esperado é ValueError."""
    body = lyricsfile.replace("\r\n", "\n").split("\n")
    start = next((i for i, line in enumerate(body) if line.rstrip() == "lines:"), None)
    if start is None:
        raise ValueError("sem linhas")
    lines: list[dict[str, Any]] = []
    margin = -1
    item: dict[str, Any] = {}
    rest = iter(body[start + 1:])
    for source in rest:
        if not source.strip():
            continue
        match = _FIELD.match(source.rstrip())
        if not match:
            raise ValueError("linha fora do formato")
        indent, dash, name, value = len(match[1]), match[2], match[3], match[4] or ""
        if not indent and not dash:
            break  # começou outro campo do arquivo
        if dash:
            margin = indent if margin < 0 else margin
            if indent > margin and not lines:
                raise ValueError("palavra sem linha")
            item = {}
            (lines if indent == margin else lines[-1].setdefault("words", [])).append(item)
        elif lines and indent == margin + 2:
            item = lines[-1]
        if name == "text":
            # Um texto comprido entre aspas pode continuar nas linhas de baixo.
            while value[:1] in ("'", '"') and not _WHOLE.fullmatch(value):
                more = next(rest, "").strip()
                if not more or value.endswith("\\") or len(value) > MAX_LINE:
                    raise ValueError("aspas abertas")
                value += f" {more}"
            if len(value) > MAX_LINE:
                raise ValueError("linha comprida demais")
            item["text"] = " ".join(_scalar(value).split("\n"))
        elif name in ("start_ms", "end_ms"):
            item[name] = int(value)
    return lines


def _stamp(ms: int) -> str:
    if ms < 0:
        raise ValueError("tempo negativo")
    return f"{ms // 60000:02d}:{ms // 1000 % 60:02d}.{ms % 1000:03d}"


def _word_lrc(lyricsfile: Any) -> str:
    """LRC com o tempo de cada palavra, ou vazio quando o registro não tem isso."""
    if not isinstance(lyricsfile, str) or "words:" not in lyricsfile:
        return ""
    if re.search(r"^ +offset_ms: *-?0*[1-9]", lyricsfile, re.M):
        return ""  # raro; o LRC comum do mesmo registro já vem ajustado
    try:
        out, timed = [], False
        for line in _lines(lyricsfile):
            text, words = line["text"], line.get("words") or []
            if words and " ".join("".join(word["text"] for word in words).split()) == " ".join(text.split()):
                text, timed = "".join(f"<{_stamp(word['start_ms'])}>{word['text']}" for word in words), True
            end = f"<{_stamp(line['end_ms'])}>" if text.strip() and "end_ms" in line else ""
            out.append(f"[{_stamp(line['start_ms'])}]{text.rstrip()}{end}")
    except (KeyError, ValueError):
        return ""
    found = "\n".join(out)
    return found if timed and len(found) <= MAX_TEXT else ""


def _results(data: Any) -> list[dict[str, Any]]:
    found = []
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict):
            continue
        synced, plain = _text(item.get("syncedLyrics"), MAX_TEXT), _text(item.get("plainLyrics"), MAX_TEXT)
        if not synced and not plain:
            continue  # instrumental, ou registro sem letra
        duration = item.get("duration")
        timed = _word_lrc(item.get("lyricsfile"))
        album = _text(item.get("albumName"))
        found.append({
            "id": item.get("id"),
            "title": _text(item.get("trackName")),
            "artist": _text(item.get("artistName")),
            "album": "" if album == "null" else album,  # o banco guarda assim quem não informou
            "duration": float(duration) if isinstance(duration, (int, float)) else 0.0,
            "synced": timed or synced,
            "words": bool(timed),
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
