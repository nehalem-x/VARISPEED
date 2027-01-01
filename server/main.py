"""VARISPEED — backend local de importação remota via yt-dlp.

O frontend continua responsável por decodificação, waveform, playbackRate,
osciloscópio e exportação WAV. Este serviço faz somente duas coisas:
1) extrai metadados de uma URL sem baixar a mídia;
2) obtém a melhor faixa de áudio disponível e a entrega ao navegador.

Por padrão o servidor só aceita conexões deste computador (127.0.0.1). Com o
acesso pela rede ligado nas Configurações ele escuta em 0.0.0.0; rotas
sensíveis de controle continuam restritas ao próprio computador.
"""

from __future__ import annotations

import asyncio
import ipaddress
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from collections.abc import AsyncIterator, Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import asynccontextmanager, contextmanager, suppress
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.responses import JSONResponse, Response
from yt_dlp.downloader.external import ExternalFD

from server import app_version, cover, desktop_shortcut, lyrics, network_prefs, ytdlp_update
from server.browser_auth import BrowserAuthError, BrowserSessionResolver
from server.dedicated_auth import DedicatedAuthError, DedicatedYouTubeSession, is_plain_directory, read_cookie_buffer
from server.relaunch import detached_flags
from server.youtube_pot import authenticated_youtube_options, helper_browser_allowed, prepare_helper_browser
from server.youtube_pot import status as youtube_pot_status

ROOT = Path(__file__).resolve().parent.parent
# Versão em disco quando o servidor subiu; o launcher compara para saber
# se este processo ficou desatualizado (server/app_version.py).
APP_BUILD = app_version.fingerprint(ROOT)
APP_LABEL = app_version.label(ROOT)

APP_PORT = int(os.getenv("VARISPEED_PORT", "8765") or 8765)
APP_BIND_HOST = os.getenv("VARISPEED_BIND_HOST", network_prefs.LOCAL_HOST) or network_prefs.LOCAL_HOST
# O launcher marca o processo que ele mesmo iniciou; só esse reinicia sozinho.
# Quem sobe o Uvicorn à mão (start-tempo, execução manual) reinicia à mão.
MANAGED = os.getenv("VARISPEED_MANAGED") == "1"
LATEST_CACHE_SECONDS = 6 * 60 * 60
_UPDATE_LOCK = threading.Lock()
SUPPORTED_AUTH_BROWSERS = frozenset({"chrome", "chromium", "edge", "firefox", "brave", "vivaldi"})
SUPPORTED_AUTH_MODES = SUPPORTED_AUTH_BROWSERS | {"auto", "dedicated"}

# Tamanho máximo de uma mídia baixada por link. Livra o disco de um download
# que não termina. VARISPEED_MAX_FILESIZE_MB=0 desliga o limite.
MAX_FILESIZE_MB = int(os.getenv("VARISPEED_MAX_FILESIZE_MB", "1024") or 0)


def _max_duration_seconds() -> int:
    return int(os.getenv("VARISPEED_MAX_DURATION_SECONDS", os.getenv("TEMPO_MAX_DURATION_SECONDS", "0")) or 0)


# ── trava de rede do yt-dlp ─────────────────────────────────────
# _validate_url só confere o primeiro endereço. Redirecionamentos, ou um
# domínio que troca de IP entre a checagem e o download (DNS rebinding),
# levariam o yt-dlp até a rede local. Enquanto uma extração ou um download
# roda (_network_guard), toda resolução de nome feita nessa thread recusa
# endereços que não são públicos. O próprio computador (loopback) só entra
# quando a chamada usa uma conta, porque o provedor de PO Token conversa com um
# navegador local; contas só valem para quem está neste computador. O proxy
# configurado no sistema também passa, com o host e a porta exatos.
_NET_GUARD = threading.local()
_ORIGINAL_GETADDRINFO = socket.getaddrinfo
_PROXY_DEFAULT_PORTS = {"http": 80, "https": 443}


def _guarded_ip_allowed(ip_text: str, loopback: bool = False) -> bool:
    try:
        ip = ipaddress.ip_address(ip_text.split("%", 1)[0])
    except ValueError:
        return False
    return ip.is_global or (loopback and ip.is_loopback)


def _is_configured_proxy(host: Any, port: Any) -> bool:
    name = host.decode("ascii", "replace") if isinstance(host, bytes) else str(host or "")
    for scheme, address in urllib.request.getproxies().items():
        if scheme == "no":
            continue
        try:
            proxy = urlparse(address if "://" in address else f"http://{address}")
            proxy_port = proxy.port or _PROXY_DEFAULT_PORTS.get(proxy.scheme, 1080)
        except ValueError:
            continue
        if proxy.hostname and proxy.hostname == name.lower() and str(proxy_port) == str(port):
            return True
    return False


def _guarded_getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> list[Any]:
    infos = _ORIGINAL_GETADDRINFO(host, port, *args, **kwargs)
    if not getattr(_NET_GUARD, "active", False):
        return infos
    loopback = getattr(_NET_GUARD, "loopback", False)
    allowed = [info for info in infos if _guarded_ip_allowed(str(info[4][0]), loopback)]
    if len(allowed) < len(infos) and _is_configured_proxy(host, port):
        return infos
    if not allowed:
        raise socket.gaierror(socket.EAI_NONAME, "Endereços de rede local/privada não são permitidos.")
    return allowed


socket.getaddrinfo = _guarded_getaddrinfo


@contextmanager
def _network_guard(loopback: bool = False) -> Iterator[None]:
    previous = getattr(_NET_GUARD, "active", False), getattr(_NET_GUARD, "loopback", False)
    _NET_GUARD.active, _NET_GUARD.loopback = True, loopback
    try:
        yield
    finally:
        _NET_GUARD.active, _NET_GUARD.loopback = previous


def _guarded(fn: Any, *args: Any, **kwargs: Any) -> Any:
    with _network_guard():
        return fn(*args, **kwargs)


# ── downloads em andamento ──────────────────────────────────────
# Um download pode levar minutos. Eles têm vagas próprias para não ocupar as
# threads que analisam links, fazem login e mudam as configurações.
DOWNLOAD_SLOTS = 4
DOWNLOAD_PREFIX = "tempo-ytdlp-"
STALE_DOWNLOAD_SECONDS = 24 * 60 * 60
# Tempo máximo quando o site não informa tamanho nem duração. Uma rádio não
# termina nunca e só chegaria ao limite de tamanho depois de muitas horas.
UNKNOWN_LENGTH_SECONDS = 10 * 60
_DOWNLOAD_POOL = ThreadPoolExecutor(max_workers=DOWNLOAD_SLOTS, thread_name_prefix="varispeed-download")
_DOWNLOAD_VACANCIES = threading.BoundedSemaphore(DOWNLOAD_SLOTS)
# A análise tem fila própria: links lentos não travam login e Configurações.
ANALYSIS_SLOTS = 6
_ANALYSIS_POOL = ThreadPoolExecutor(max_workers=ANALYSIS_SLOTS, thread_name_prefix="varispeed-analysis")
_ANALYSIS_VACANCIES = threading.BoundedSemaphore(ANALYSIS_SLOTS)
_ACTIVE_DOWNLOADS: dict[Path, threading.Event] = {}
_ACTIVE_DOWNLOADS_LOCK = threading.Lock()


def _new_download_dir(cancel: threading.Event) -> Path:
    path = Path(tempfile.mkdtemp(prefix=DOWNLOAD_PREFIX))
    with _ACTIVE_DOWNLOADS_LOCK:
        _ACTIVE_DOWNLOADS[path] = cancel
    return path


def _discard_download_dir(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)
    with _ACTIVE_DOWNLOADS_LOCK:
        _ACTIVE_DOWNLOADS.pop(path, None)


def _abandon_downloads(wait: float = 2.0) -> None:
    """Interrompe os downloads em andamento e apaga as pastas antes de encerrar."""
    with _ACTIVE_DOWNLOADS_LOCK:
        active = dict(_ACTIVE_DOWNLOADS)
    for cancel in active.values():
        cancel.set()
    # No Windows um arquivo aberto não pode ser apagado: espera o yt-dlp parar.
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline and any(path.exists() for path in active):
        time.sleep(0.05)
        for path in active:
            shutil.rmtree(path, ignore_errors=True)


def _remove_stale_downloads(now: float | None = None) -> None:
    """Apaga pastas de downloads que uma queda deixou no diretório temporário."""
    now = time.time() if now is None else now
    for path in Path(tempfile.gettempdir()).glob(f"{DOWNLOAD_PREFIX}*"):
        try:
            if is_plain_directory(path) and now - path.lstat().st_mtime > STALE_DOWNLOAD_SECONDS:
                shutil.rmtree(path, ignore_errors=True)
        except OSError:
            continue


def _remove_leftovers() -> None:
    """Limpeza da subida: downloads e perfis de login que não foram apagados a tempo."""
    _remove_stale_downloads()
    DEDICATED_AUTH.remove_stale_profiles()


_AUTH_LOCK = threading.Lock()
_AUTH_BROWSER = ""
_AUTH_PROFILE = ""
DEDICATED_AUTH = DedicatedYouTubeSession()
BROWSER_SESSIONS = BrowserSessionResolver()


def _local_ipv4s() -> list[str]:
    """Descobre IPv4s privados úteis para acesso pela LAN, priorizando a rota ativa."""
    ordered: list[str] = []

    def add(value: str) -> None:
        try:
            ip = ipaddress.ip_address(value)
        except ValueError:
            return
        if ip.version != 4 or not ip.is_private or ip.is_loopback or ip.is_link_local:
            return
        text = str(ip)
        if text not in ordered:
            ordered.append(text)

    # UDP connect não envia payload; apenas pede ao SO qual interface/rota
    # seria usada. Esse endereço tende a ser a LAN principal do computador.
    for target in (("8.8.8.8", 80), ("1.1.1.1", 80)):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(target)
            add(sock.getsockname()[0])
            if ordered:
                break
        except OSError:
            pass
        finally:
            sock.close()

    try:
        host = socket.gethostname()
        for info in socket.getaddrinfo(host, None, family=socket.AF_INET):
            add(info[4][0])
    except OSError:
        pass

    return ordered


_FORWARDED_HEADERS = ("x-forwarded-for", "x-real-ip", "forwarded")


def _is_loopback_client(request: Request) -> bool:
    # Atrás de um proxy ou túnel, todo visitante chega por 127.0.0.1.
    if any(name in request.headers for name in _FORWARDED_HEADERS):
        return False
    host = request.client.host if request.client else ""
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host.lower() in {"localhost", "localhost.localdomain"}


def _has_authorized_local_origin(request: Request) -> bool:
    origin = (request.headers.get("origin") or "").lower().rstrip("/")
    return not origin or origin in {
        f"http://127.0.0.1:{APP_PORT}",
        f"http://localhost:{APP_PORT}",
    }


# Terminações de rede doméstica, que ninguém pode registrar na internet.
_HOME_SUFFIXES = frozenset({"lan", "home", "local", "internal", "home.arpa", "localdomain"})


@lru_cache(maxsize=1)
def _machine_names() -> frozenset[str]:
    name = socket.gethostname().lower()
    # getfqdn consulta o DNS e pode demorar; o resultado fica guardado.
    return frozenset({name, f"{name}.local", socket.getfqdn().rstrip(".").lower()} - {"", ".local"})


def _is_literal_host(name: str) -> bool:
    if name == "localhost":
        return True
    try:
        ipaddress.ip_address(name.split("%", 1)[0])
    except ValueError:
        return False
    return True


async def _is_known_host(header: str) -> bool:
    """O endereço digitado no navegador é mesmo o deste computador?

    Um site pode apontar o próprio domínio para 127.0.0.1 (DNS rebinding) e, para
    o navegador, virar a mesma origem do VARISPEED. O domínio dele aparece aqui.
    """
    name = network_prefs.host_name(header)
    if _is_literal_host(name):
        return True
    names = await asyncio.to_thread(_machine_names)
    # O roteador costuma dar ao computador um nome como recepcao.lan.
    first, _, suffix = name.partition(".")
    return name in names or (first in names and suffix in _HOME_SUFFIXES)


def _shutdown_process(delay: float = 0.45) -> None:
    time.sleep(delay)
    _abandon_downloads()
    DEDICATED_AUTH.shutdown()
    os._exit(0)


def _restart_process(delay: float = 0.6) -> None:
    """Sobe um ajudante que espera a porta liberar e inicia o servidor de novo."""
    time.sleep(delay)
    subprocess.Popen(  # noqa: S603 - comando fixo, sem shell
        # O endereço vem da preferência atual: ligar ou desligar a rede reinicia
        # o servidor já no novo endereço.
        [sys.executable, "-m", "server.relaunch", "--host", network_prefs.bind_host(), "--port", str(APP_PORT)],
        cwd=ROOT,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **detached_flags(),
    )
    _abandon_downloads()
    DEDICATED_AUTH.shutdown()
    os._exit(0)


PUBLIC_FILES = {
    "index.html",
    "styles.css",
    "theme-boot.js",
    "core.js",
    "motion.js",
    "dots.js",
    "modal.js",
    "scope-view.js",
    "visualizers.js",
    "scope-win.js",
    "scope.html",
    "settings.js",
    "remote-import.js",
    "graph-engine.js",
    "library.js",
    "library-model.js",
    "lyrics-model.js",
    "lyrics-mural.js",
    "lyrics.js",
    "video-model.js",
    "lyrics-orbit.js",
    "lyrics-video.js",
    "app.js",
    "assets/cat-brand-light.png",
    "assets/cat-brand-dark.png",
    "assets/favicon.png",
    "assets/fonts/space-grotesk.woff2",
    "assets/fonts/jetbrains-mono.woff2",
    "assets/varispeed.ico",
    "assets/creator-light.png",
    "assets/creator-dark.png",
    "assets/yt-dlp-logo.png",
}

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; "
        "script-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; "
        "media-src 'self' blob:; worker-src 'self' blob:; "
        "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com"
    ),
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}


def _apply_response_headers(path: str, response: Response) -> Response:
    """Aplica a política HTTP do app sem sobrescrever decisões da rota.

    A interface local é pequena e muda junto com o código, então assets são
    sempre revalidados. Respostas da API podem conter metadados de mídia ou
    estado de autenticação e nunca devem ficar no cache do navegador.
    """

    for name, value in SECURITY_HEADERS.items():
        if name not in response.headers:
            response.headers[name] = value
    if "Cache-Control" not in response.headers:
        response.headers["Cache-Control"] = "no-store" if path.startswith("/api/") else "no-cache"
    return response


@asynccontextmanager
async def _lifespan(_: FastAPI) -> AsyncIterator[None]:
    threading.Thread(target=_remove_leftovers, name="varispeed-cleanup", daemon=True).start()
    yield
    _abandon_downloads()
    await asyncio.to_thread(DEDICATED_AUTH.shutdown)


app = FastAPI(
    title="VARISPEED local backend",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    lifespan=_lifespan,
)


@app.exception_handler(RequestValidationError)
async def _invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
    """A lista em inglês do FastAPI não serve para a interface."""
    fields = {str(error["loc"][-1]) for error in exc.errors() if error.get("loc")}
    message = "O endereço é longo demais ou inválido." if "url" in fields else "O pedido tem dados inválidos."
    return JSONResponse({"detail": message}, status_code=422)


@app.middleware("http")
async def response_policy(request: Request, call_next) -> Response:
    if await _is_known_host(request.headers.get("host") or ""):
        response = await call_next(request)
    else:
        response = JSONResponse(
            status_code=421,
            content={"detail": f"Endereço não reconhecido. Abra o VARISPEED em http://127.0.0.1:{APP_PORT}/."},
        )
    return _apply_response_headers(request.url.path, response)


class MediaRequest(BaseModel):
    url: str = Field(min_length=4, max_length=8192)
    authenticated: bool = False


class LyricsRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    artist: str = Field(default="", max_length=300)


class CoverRequest(BaseModel):
    url: str = Field(min_length=8, max_length=4096)


class BrowserAuthRequest(BaseModel):
    browser: str = Field(default="off", min_length=2, max_length=24)


class BrowserAutoRequest(BaseModel):
    url: str = Field(min_length=4, max_length=8192)


class QuietLogger:
    """Evita que mensagens normais do yt-dlp poluam o terminal."""

    def debug(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass

    def error(self, msg: str) -> None:
        pass


class ExtractionLogger(QuietLogger):
    """Registra somente sinais de autenticacao, nunca valores de cookies."""

    def __init__(self) -> None:
        self.playback_verification = False

    def _track(self, msg: str) -> None:
        text = str(msg or "")
        if re.search(r"requiring account age-verification", text, re.I):
            self.playback_verification = True

    def debug(self, msg: str) -> None:
        self._track(msg)

    def warning(self, msg: str) -> None:
        self._track(msg)

    def error(self, msg: str) -> None:
        self._track(msg)


# O yt-dlp responde em inglês técnico. Cada par é o que ele diz e o que a pessoa lê.
FRIENDLY_ERRORS = (
    (r"getaddrinfo failed|name or service not known|temporary failure in name resolution|network is unreachable",
     "Sem conexão com a internet, ou o site está fora do ar. Confira a rede e tente de novo."),
    (r"not available in your country|geo[- ]?restrict|not made this video available in your country",
     "O site não libera esta mídia no seu país."),
    (r"premieres in|live event will begin", "Esta mídia ainda não estreou."),
    (r"no space left|errno 28\b", "Falta espaço no disco para baixar o áudio."),
    (r"requested format is not available",
     "O site não ofereceu um áudio que dê para baixar. Atualize o yt-dlp em Configurações e tente de novo."),
    (r"certificate_verify_failed",
     "Não foi possível confirmar a identidade do site. Confira a data e a hora do computador."),
    (r"rate-limited by youtube|this content isn.t available, try again later",
     "O YouTube pediu uma pausa por excesso de acessos. Tente de novo em até uma hora."),
    (r"live stream recording is not available", "A gravação desta transmissão não está disponível."),
    (r"unsupported url", "Este site não é compatível com a importação por link."),
    (r"video unavailable|has been removed|no longer available|account .*terminated|http error 404",
     "Esta mídia não existe mais ou foi removida."),
    (r"http error 403", "O site recusou o download. Atualize o yt-dlp em Configurações, Sistema, e tente de novo."),
    (r"http error 429|too many requests", "O site pediu uma pausa por excesso de acessos. Tente de novo em alguns minutos."),
    (r"http error 5\d\d", "O site está com problemas. Tente de novo em alguns minutos."),
    (r"rate-limited|try again later", "O site pediu uma pausa por excesso de acessos. Tente de novo em alguns minutos."),
    (r"timed out|timeout", "O site demorou demais para responder. Tente de novo."),
    (r"fragment .*not found|unable to continue|giving up after",
     "O download falhou no meio. Confira a rede e tente de novo."),
    (r"winerror 1005[34]|connection reset", "A conexão caiu. Tente de novo."),
    (r"winerror 10061|connection refused", "O site recusou a conexão. Tente de novo em alguns minutos."),
    (r"http error 401", "O site pediu login para liberar esta mídia."),
    (r"drm protected|drm protection", "Esta mídia tem proteção contra cópia e não pode ser importada."),
    # Por último: o yt-dlp acrescenta este pedido a quase toda falha inesperada.
    (r"please report this issue|no video formats found|unable to extract",
     "O site mudou e o yt-dlp instalado não conseguiu ler este link. Atualize o yt-dlp em Configurações, Sistema."),
)


def _clean_error(exc: Exception) -> str:
    text = re.sub(r"\x1b\[[0-9;]*m", "", str(exc)).strip()
    text = re.sub(r"^ERROR:\s*", "", text, flags=re.I)
    if getattr(exc, "varispeed_playback_verification", False):
        provider = youtube_pot_status()
        if not provider["ready"]:
            # Só o componente de PO Token é instalado sozinho quando o VARISPEED reinicia.
            advice = (
                "Instale o que falta, abra o VARISPEED de novo e tente outra vez."
                if provider.get("provider_version")
                else "Reinicie o VARISPEED para concluir a instalação e tente novamente."
            )
            return f"{provider['message']} {advice}"
        return (
            "A sessão foi reconhecida, mas o provedor local não conseguiu concluir a verificação de "
            "reprodução deste link. Tente novamente; se persistir, reinicie o VARISPEED para atualizar "
            "o yt-dlp e o componente de PO Token."
        )
    if _requires_authentication(text):
        return "Este vídeo precisa de login no YouTube."
    if re.search(r"could not copy .*cookie database", text, re.I):
        return (
            "O navegador escolhido está aberto e mantém a sessão bloqueada. Feche-o completamente, "
            "inclusive em segundo plano, ou escolha outro navegador conectado que não esteja sendo usado "
            "para abrir o VARISPEED; depois clique em Analisar novamente."
        )
    if _browser_cookies_sealed(text):
        return "Este navegador não deixa outros programas lerem a sessão dele. Entre pelo botão Entrar no YouTube."
    if re.search(r"failed to load cookies|could not copy .*cookies|failed to decrypt|cookie.*database", text, re.I):
        return (
            "Não foi possível ler a sessão do navegador escolhido. Confirme que o YouTube está "
            "conectado nesse navegador; se necessário, feche-o completamente e tente novamente."
        )
    for pattern, message in FRIENDLY_ERRORS:
        if re.search(pattern, text, re.I):
            return message
    if not text:
        return "O yt-dlp não conseguiu processar esse endereço."
    return f"Não foi possível importar este link. Detalhe técnico: {text[-600:]}"


def _browser_cookies_sealed(message: object) -> bool:
    """O Chromium cifra os cookies para si mesmo no Windows; fechar o navegador não resolve."""
    return bool(re.search(r"failed to decrypt with dpapi", str(message or ""), re.I))


def _requires_authentication(message: object) -> bool:
    text = str(message or "")
    return bool(re.search(
        r"sign in to confirm your age|age[- ]restricted|login required|requires authentication|"
        r"use --cookies(?:-from-browser)?|members[- ]only|private video",
        text,
        re.I,
    ))


def _account_recognized(ydl: Any) -> bool:
    """A conta continua valendo depois da tentativa.

    O YouTube apaga LOGIN_INFO quando a sessão vence; é também o que o yt-dlp olha.
    """
    names = {
        cookie.name for cookie in getattr(ydl, "cookiejar", None) or ()
        if f".{cookie.domain}".endswith(".youtube.com")
    }
    return "LOGIN_INFO" in names and bool(names & {"SAPISID", "__Secure-1PAPISID", "__Secure-3PAPISID"})


def _needs_playback_token(exc: Exception, url: str) -> bool:
    """O YouTube aceitou a conta e ainda assim não entregou o áudio."""
    if not _is_youtube(url) or not helper_browser_allowed():
        return False
    if getattr(exc, "varispeed_playback_verification", False):
        return True
    text = str(exc)
    if not getattr(exc, "varispeed_account_cookies", False) or re.search(r"private video|members[- ]only", text, re.I):
        return False
    return _requires_authentication(text) or bool(
        re.search(r"requested format is not available|http error 403", text, re.I)
    )


def _with_playback_token_if_needed(url: str, attempt: Callable[[bool], dict[str, Any]]) -> dict[str, Any]:
    """Tenta primeiro sem o navegador auxiliar, que só abre se o YouTube exigir."""
    try:
        return attempt(False)
    except yt_dlp.utils.DownloadError as exc:
        if not _needs_playback_token(exc, url):
            raise
    return attempt(True)


SESSION_EXPIRED_MESSAGE = "Sua sessão do YouTube expirou."
ACCOUNT_REFUSED_MESSAGE = (
    "Sua conta está conectada, mas o YouTube não liberou este vídeo. Ele pode ser privado ou só para "
    "membros, ou o YouTube está limitando os acessos. Neste caso, tente de novo em alguns minutos."
)


def _authentication_error_code(exc: Exception, auth_browser: str = "") -> str:
    if getattr(exc, "varispeed_playback_verification", False):
        return "youtube_po_token_failed" if youtube_pot_status()["ready"] else "youtube_po_token_unavailable"
    if auth_browser == "dedicated":
        # Só pede outro login quando o YouTube deixou de reconhecer a conta.
        recognized = getattr(exc, "varispeed_account_cookies", False)
        return "youtube_account_refused" if recognized else "youtube_session_expired"
    return "authentication_required"


def _is_youtube(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower().rstrip(".")
    return host == "youtu.be" or host == "youtube.com" or host.endswith(".youtube.com")


def _authentication_error(
    exc: Exception, auth_browser: str = "", url: str = "", *, allow_account: bool = True,
) -> HTTPException:
    if not allow_account:
        # Outro aparelho da rede: a janela de login só abre no computador do app.
        return HTTPException(status_code=401, detail={
            "code": "login_host_only",
            "message": "Este link precisa de login, que só vale no computador em que o VARISPEED está aberto. "
            "Importe por lá.",
        })
    if url and not _is_youtube(url):
        # A janela de login é só do YouTube; nos outros sites ela nunca resolveria.
        return HTTPException(status_code=401, detail={
            "code": "site_login_required",
            "message": "Este site pede login. Escolha um navegador já conectado ou um arquivo de cookies "
            "em Configurações, Biblioteca, Opções avançadas.",
        })
    code = _authentication_error_code(exc, auth_browser)
    message = {
        "youtube_session_expired": SESSION_EXPIRED_MESSAGE,
        "youtube_account_refused": ACCOUNT_REFUSED_MESSAGE,
    }.get(code) or _clean_error(exc)
    return HTTPException(status_code=401, detail={"code": code, "message": message})


def _validate_url(raw: str) -> str:
    """Validação defensiva para o serviço local.

    Além de aceitar apenas HTTP(S), bloqueia hosts locais/privados para não
    transformar o endpoint em um proxy para recursos da rede local.
    """

    value = raw.strip()
    try:
        parsed = urlparse(value)
        port = parsed.port
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Endereço inválido.") from exc

    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Use um endereço http ou https válido.")
    if port == 0:
        raise HTTPException(status_code=400, detail="Porta inválida no endereço.")

    host = parsed.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        raise HTTPException(status_code=400, detail="Endereços locais não são permitidos.")

    def reject(ip_text: str) -> None:
        try:
            ip = ipaddress.ip_address(ip_text)
        except ValueError:
            return
        if not ip.is_global:
            raise HTTPException(status_code=400, detail="Endereços de rede local/privada não são permitidos.")

    reject(host)
    try:
        infos = socket.getaddrinfo(host, port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail="Não foi possível encontrar este site. Confira o endereço e a internet.") from exc
    except ValueError as exc:
        # Ponto duplo ou trecho com mais de 63 letras: o nome nem chega ao DNS.
        raise HTTPException(status_code=400, detail="O domínio do endereço é inválido.") from exc

    for info in infos:
        reject(info[4][0])

    return value


def _retry_wait(n: int) -> float:
    return min(4.0, 0.5 * 2**n)


def _common_opts(
    auth_browser: str = "",
    auth_profile: str = "",
    *,
    allow_account: bool = True,
    playback_token: bool = False,
) -> dict[str, Any]:
    """Opções comuns do yt-dlp.

    Sem allow_account (aparelhos da rede), nenhuma sessão do dono entra: nem o
    arquivo de cookies, nem navegador, nem conta conectada.
    """
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "logger": QuietLogger(),
        "noplaylist": True,
        "socket_timeout": 25,
        "retries": 3,
        "fragment_retries": 3,
        # Sem isto, um pedaço que falha some da música e a importação parece certa.
        "skip_unavailable_fragments": False,
        "retry_sleep_functions": {"http": _retry_wait, "fragment": _retry_wait},
        # De uma playlist basta saber que é uma: ela é recusada em seguida.
        "extract_flat": "in_playlist",
        "playlist_items": "1",
        # O leitor próprio respeita a trava de rede, o limite e o cancelamento.
        "hls_prefer_native": True,
        "cachedir": False,
        # Sem isto, o componente de PO Token pode abrir um navegador em qualquer link.
        "extractor_args": {"youtube": {"fetch_pot": ["never"]}},
    }
    if not allow_account:
        return opts
    cookie_file = os.getenv("VARISPEED_COOKIES_FILE", os.getenv("TEMPO_COOKIES_FILE", "")).strip()
    authenticated_source = False
    # Na tentativa com a conta conectada, o login novo vale mais que um arquivo antigo.
    account_cookies = DEDICATED_AUTH.cookie_buffer() if auth_browser == "dedicated" else None
    manual_cookies = None
    if account_cookies is None:
        # Sem o arquivo indicado na variável, vale o escolhido nas Configurações.
        manual_cookies = read_cookie_buffer(Path(cookie_file)) if cookie_file else None
        manual_cookies = manual_cookies or DEDICATED_AUTH.manual_cookie_buffer()
    if account_cookies is not None:
        # O yt-dlp pode atualizar seu cookiejar ao encerrar. O buffer mantém
        # essas mudanças somente em memória e preserva o arquivo filtrado.
        opts["cookiefile"] = account_cookies
        authenticated_source = True
    elif manual_cookies is not None:
        # Arquivo da variável de ambiente ou de Opções avançadas: vale para todo
        # site e também fica protegido contra regravação.
        opts["cookiefile"] = manual_cookies
        authenticated_source = True
    elif auth_browser in SUPPORTED_AUTH_BROWSERS:
        # A API Python usa a mesma especificação de --cookies-from-browser.
        # Perfil/keyring/container ficam automáticos; nenhum cookie é gravado.
        opts["cookiesfrombrowser"] = (auth_browser, auth_profile or None, None, None)
        authenticated_source = True
    if authenticated_source:
        opts.update(authenticated_youtube_options(playback_token=playback_token))
    return opts


def _uses_account(opts: dict[str, Any]) -> bool:
    return "cookiefile" in opts or "cookiesfrombrowser" in opts


def _configured_auth_source(request: Request) -> tuple[str, str]:
    if not _is_loopback_client(request):
        return "", ""
    with _AUTH_LOCK:
        browser, profile = _AUTH_BROWSER, _AUTH_PROFILE
    if browser in {"", "dedicated"}:
        # Sem navegador escolhido nas opções avançadas, a conta conectada vale
        # sozinha: quem entrou no YouTube não precisa escolher um modo.
        return ("dedicated", "") if DEDICATED_AUTH.has_session() else ("", "")
    return browser, profile


def _configured_auth_browser(request: Request) -> str:
    return _configured_auth_source(request)[0]


def _set_auth_browser(browser: str, profile: str = "") -> str:
    normalized = str(browser or "").strip().lower()
    if normalized in {"", "off", "none"}:
        normalized = ""
    elif normalized not in SUPPORTED_AUTH_MODES:
        raise HTTPException(status_code=400, detail="Navegador de autenticação não suportado.")
    global _AUTH_BROWSER, _AUTH_PROFILE
    with _AUTH_LOCK:
        _AUTH_BROWSER = normalized
        _AUTH_PROFILE = str(profile or "") if normalized in SUPPORTED_AUTH_BROWSERS else ""
    if normalized != "auto":
        BROWSER_SESSIONS.clear()
    return normalized


def _single_media(info: Any) -> dict[str, Any]:
    if not isinstance(info, dict):
        raise HTTPException(status_code=422, detail="O endereço não retornou uma mídia reconhecível.")
    if info.get("_type") in {"playlist", "multi_video"} or info.get("entries"):
        raise HTTPException(status_code=422, detail="Use o link de uma faixa ou vídeo individual, não uma playlist.")
    if info.get("is_live"):
        raise HTTPException(status_code=422, detail="Streams ao vivo não são suportados nesta versão.")
    return info


def _auth_mode_for_url(url: str, auth_browser: str) -> str:
    if auth_browser not in {"auto", "dedicated"}:
        return auth_browser
    return auth_browser if _is_youtube(url) else ""


ANALYSIS_BYTES = 50 * 1024 * 1024
ANALYSIS_SECONDS = 120
EXTERNAL_DOWNLOAD_MESSAGE = "Este formato de transmissão não pode ser importado."


def _watch_analysis(ydl: Any, cancel: threading.Event | None) -> None:
    """Limita o que um site pode mandar antes do download e para quando o navegador desiste.

    O download tem os próprios limites (_DownloadWatch). Aqui entram as páginas
    e os manifestos que o yt-dlp lê inteiros na memória.
    """
    deadline = time.monotonic() + ANALYSIS_SECONDS
    original_urlopen, original_dl = ydl.urlopen, ydl.dl
    downloading = False

    def check(received: int) -> None:
        if cancel is not None and cancel.is_set():
            raise yt_dlp.utils.DownloadCancelled("Importação cancelada.")
        if received > ANALYSIS_BYTES or time.monotonic() > deadline:
            raise AnalysisRefused("O site demorou demais ou mandou dados demais. Este link não pode ser importado.")

    def urlopen(request: Any) -> Any:
        if downloading:
            return original_urlopen(request)
        check(0)
        response = original_urlopen(request)
        read, received = response.read, 0

        def limited(amount: int | None = None) -> bytes:
            nonlocal received
            if amount is not None and amount >= 0:
                data = read(amount)
                received += len(data)
                check(received)
                return data
            chunks, size = [], 256
            while chunk := read(size):
                chunks.append(chunk)
                received += len(chunk)
                check(received)
                size = min(size * 2, 1 << 16)
            return b"".join(chunks)

        response.read = limited
        return response

    def dl(name: str, info: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        nonlocal downloading
        downloading = True
        try:
            return original_dl(name, info, *args, **kwargs)
        finally:
            downloading = False

    ydl.urlopen, ydl.dl = urlopen, dl


class AnalysisRefused(yt_dlp.utils.DownloadCancelled):
    """O link foi recusado por segurança; a mensagem já é para a pessoa."""


def _refuse_external_program(*_args: Any, **_kwargs: Any) -> bool:
    raise AnalysisRefused(EXTERNAL_DOWNLOAD_MESSAGE)


# FFmpeg e outros programas abririam endereços fora da trava de rede, do limite
# e do cancelamento. O HlsFD chama este método direto, por isso a troca na classe.
ExternalFD.real_download = _refuse_external_program


def _run_ytdlp(url: str, opts: dict[str, Any], *, download: bool, playback_token: bool) -> dict[str, Any]:
    logger = ExtractionLogger()
    opts["logger"] = logger
    ydl = None
    try:
        with _network_guard(loopback=_uses_account(opts)), yt_dlp.YoutubeDL(opts) as ydl:
            _watch_analysis(ydl, getattr(_NET_GUARD, "cancel", None))
            if playback_token:
                prepare_helper_browser()
            info = ydl.extract_info(url, download=download)
            return info if download else ydl.sanitize_info(_single_media(info))
    except Exception as exc:
        # Os atributos carregam apenas booleanos e permitem uma mensagem correta
        # sem guardar o log tecnico (que pode conter informacao sensivel).
        setattr(exc, "varispeed_account_cookies", _uses_account(opts) and _account_recognized(ydl))
        setattr(exc, "varispeed_playback_verification", logger.playback_verification)
        raise


def _extract_info_once(
    url: str,
    auth_browser: str = "",
    auth_profile: str = "",
    *,
    allow_account: bool = True,
) -> dict[str, Any]:
    def attempt(playback_token: bool) -> dict[str, Any]:
        opts = _common_opts(
            auth_browser, auth_profile, allow_account=allow_account, playback_token=playback_token)
        opts.update({"skip_download": True, "format": "bestaudio/best"})
        return _run_ytdlp(url, opts, download=False, playback_token=playback_token)

    return _with_playback_token_if_needed(url, attempt)


def _extract_with_auto_browser(url: str) -> tuple[dict[str, Any], str]:
    active = BROWSER_SESSIONS.active()
    if active:
        try:
            return _extract_info_once(url, active.browser, str(active.profile)), active.browser
        except Exception:
            BROWSER_SESSIONS.clear()
    candidate, data = BROWSER_SESSIONS.resolve(url, _extract_info_once)
    return data, candidate.browser


def _media_payload(data: dict[str, Any], url: str, *, auth_required: bool) -> dict[str, Any]:
    duration = data.get("duration")
    max_duration = _max_duration_seconds()
    if max_duration > 0 and duration and float(duration) > max_duration:
        raise HTTPException(
            status_code=413,
            detail=f"A mídia excede o limite configurado de {max_duration} segundos.",
        )
    return {
        "id": data.get("id"),
        "title": data.get("title") or data.get("fulltitle") or "Áudio",
        "uploader": data.get("uploader") or data.get("channel") or data.get("artist"),
        "channel": data.get("channel"),
        "duration": duration,
        "thumbnail": data.get("thumbnail"),
        "extractor": data.get("extractor_key") or data.get("extractor") or data.get("webpage_url_domain"),
        "site": data.get("webpage_url_domain"),
        "webpage_url": data.get("webpage_url") or url,
        "auth_required": auth_required,
    }


def _extract_info_sync(
    url: str,
    auth_browser: str = "",
    auth_profile: str = "",
    *,
    allow_account: bool = True,
) -> dict[str, Any]:
    auth_browser = _auth_mode_for_url(url, auth_browser)
    used_browser_auth = False
    try:
        try:
            data = _extract_info_once(url, allow_account=allow_account)
        except yt_dlp.utils.DownloadError as exc:
            if not auth_browser or not _requires_authentication(exc):
                raise
            if auth_browser == "auto":
                data, _ = _extract_with_auto_browser(url)
            else:
                data = _extract_info_once(url, auth_browser, auth_profile)
            used_browser_auth = True
            if auth_browser == "dedicated":
                DEDICATED_AUTH.mark_validation("verified")
    except HTTPException:
        raise
    except BrowserAuthError as exc:
        raise HTTPException(status_code=401, detail={"code": exc.code, "message": str(exc)}) from exc
    except yt_dlp.utils.DownloadError as exc:
        raise _download_error(exc, auth_browser, url, allow_account=allow_account) from exc
    except AnalysisRefused as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=_clean_error(exc)) from exc

    return _media_payload(data, url, auth_required=used_browser_auth)


def _download_error(exc: Exception, auth_browser: str, url: str, *, allow_account: bool) -> HTTPException:
    _mark_dedicated_result(exc, auth_browser)
    if _requires_authentication(exc):
        return _authentication_error(exc, auth_browser, url, allow_account=allow_account)
    if _browser_cookies_sealed(exc):
        return HTTPException(
            status_code=401, detail={"code": "youtube_session_not_found", "message": _clean_error(exc)})
    return HTTPException(status_code=422, detail=_clean_error(exc))


def _mark_dedicated_result(exc: Exception, auth_browser: str) -> None:
    if auth_browser != "dedicated" or not _requires_authentication(exc):
        return
    if getattr(exc, "varispeed_playback_verification", False):
        DEDICATED_AUTH.mark_validation("playback_verification_required")
    elif not getattr(exc, "varispeed_account_cookies", False):
        DEDICATED_AUTH.mark_validation("invalid")


def _download_refusal(info: dict[str, Any]) -> str:
    """Motivo para não baixar, decidido antes do download começar."""
    if info.get("is_live") or info.get("live_status") in {"is_live", "is_upcoming"}:
        return "Streams ao vivo não são suportados nesta versão."
    duration = info.get("duration")
    max_duration = _max_duration_seconds()
    if max_duration > 0 and duration and float(duration) > max_duration:
        return f"A mídia excede o limite configurado de {max_duration} segundos."
    size = info.get("filesize") or info.get("filesize_approx")
    if MAX_FILESIZE_MB > 0 and size and float(size) > MAX_FILESIZE_MB * 1024 * 1024:
        return f"O arquivo passa do limite de {MAX_FILESIZE_MB} MB."
    return ""


class _DownloadWatch:
    """Acompanha os bytes baixados e interrompe o que não deve continuar.

    O max_filesize do yt-dlp só age quando o site informa o tamanho, e desiste sem dizer por quê. Aqui o
    limite vale para o que já chegou, e um stream sem tamanho nem duração tem
    também um tempo máximo.
    """

    def __init__(self, cancel: threading.Event) -> None:
        self.cancel = cancel
        self.refusal = ""
        self.started = 0.0

    def __call__(self, progress: dict[str, Any]) -> None:
        self.stop_if_cancelled()
        self.started = self.started or time.monotonic()
        info = progress.get("info_dict") or {}
        size_known = progress.get("total_bytes") or progress.get("total_bytes_estimate") or info.get("duration")
        if MAX_FILESIZE_MB > 0 and (progress.get("total_bytes") or 0) > MAX_FILESIZE_MB * 1024 * 1024:
            self.refuse(f"O arquivo passa do limite de {MAX_FILESIZE_MB} MB.")
        if MAX_FILESIZE_MB > 0 and (progress.get("downloaded_bytes") or 0) > MAX_FILESIZE_MB * 1024 * 1024:
            self.refuse(f"O download passou do limite de {MAX_FILESIZE_MB} MB e foi interrompido.")
        if not size_known and time.monotonic() - self.started > UNKNOWN_LENGTH_SECONDS:
            self.refuse(
                f"O download passou de {UNKNOWN_LENGTH_SECONDS // 60} minutos sem o site informar tamanho nem duração. "
                "Rádios e transmissões contínuas não podem ser importadas."
            )

    def stop_if_cancelled(self) -> None:
        if self.cancel.is_set():
            raise yt_dlp.utils.DownloadCancelled("Importação cancelada.")

    def refuse(self, reason: str) -> None:
        self.refusal = reason
        raise yt_dlp.utils.DownloadCancelled(reason)


def _download_sync(
    url: str,
    auth_browser: str = "",
    authenticated: bool = False,
    auth_profile: str = "",
    *,
    allow_account: bool = True,
    cancel: threading.Event | None = None,
) -> tuple[Path, Path, str]:
    auth_browser = _auth_mode_for_url(url, auth_browser)
    watch = _DownloadWatch(cancel or threading.Event())
    temp_dir = _new_download_dir(watch.cancel)

    def options(browser: str, profile: str, playback_token: bool) -> dict[str, Any]:
        opts = _common_opts(browser, profile, allow_account=allow_account, playback_token=playback_token)
        opts.update({
            # M4A e WebM são preferidos por terem bom suporte nos navegadores
            # atuais e evitarem uma transcodificação desnecessária no servidor.
            "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
            # Nome fixo: um id longo ou reservado no Windows impediria gravar.
            "outtmpl": str(temp_dir / "audio.%(ext)s"),
            "overwrites": True,
            # Lives, mídias longas e arquivos grandes são recusados antes de
            # baixar (antes, a checagem só vinha depois do download inteiro).
            "match_filter": refuse_before_download,
            "progress_hooks": [watch],
        })
        return opts

    refused: dict[str, str] = {}

    def refuse_before_download(info: dict[str, Any], *, incomplete: bool = False) -> str | None:
        if incomplete:
            return None
        reason = _download_refusal(info)
        if reason:
            refused["reason"] = reason
            return reason
        return None

    def download_once(browser: str = "", profile: str = "") -> dict[str, Any]:
        def attempt(playback_token: bool) -> dict[str, Any]:
            watch.stop_if_cancelled()
            # Um pedaço da tentativa anterior seria continuado em outro formato.
            for leftover in temp_dir.iterdir():
                with suppress(OSError):
                    leftover.unlink()
            return _run_ytdlp(
                url, options(browser, profile, playback_token), download=True, playback_token=playback_token)

        info = _with_playback_token_if_needed(url, attempt)
        if refused.get("reason"):
            raise HTTPException(status_code=413, detail=refused["reason"])
        return _single_media(info)

    def resolved_source() -> tuple[str, str]:
        if auth_browser != "auto":
            return auth_browser, auth_profile
        active = BROWSER_SESSIONS.active()
        if not active:
            _extract_with_auto_browser(url)
            active = BROWSER_SESSIONS.active()
        if not active:
            raise BrowserAuthError("youtube_session_not_found", "Nenhuma sessão válida do YouTube foi encontrada.")
        return active.browser, str(active.profile)

    try:
        try:
            if authenticated:
                browser, profile = resolved_source()
                info = download_once(browser, profile)
            else:
                info = download_once()
        except yt_dlp.utils.DownloadError as exc:
            if authenticated or not auth_browser or not _requires_authentication(exc):
                raise
            browser, profile = resolved_source()
            info = download_once(browser, profile)
        title = str(info.get("title") or "audio")

        candidates = [
            path
            for path in temp_dir.iterdir()
            if path.is_file() and path.suffix.lower() not in {".part", ".ytdl", ".json"}
        ]
        if not candidates:
            raise RuntimeError("O download terminou sem produzir um arquivo de áudio.")
        media_path = max(candidates, key=lambda p: p.stat().st_size)
        if MAX_FILESIZE_MB > 0 and media_path.stat().st_size > MAX_FILESIZE_MB * 1024 * 1024:
            raise HTTPException(status_code=413, detail=f"O arquivo passa do limite de {MAX_FILESIZE_MB} MB.")

        # Nome apresentado ao navegador. O arquivo temporário continua usando
        # apenas o ID para não depender do título vindo da plataforma.
        safe_title = yt_dlp.utils.sanitize_filename(title, restricted=False).strip(" .") or "audio"
        # Títulos de algumas plataformas podem ser enormes. Limitar o nome
        # apresentado no Content-Disposition evita headers/nomes problemáticos,
        # preservando a extensão real do arquivo temporário.
        safe_title = safe_title[:180].rstrip(" .") or "audio"
        display_name = f"{safe_title}{media_path.suffix.lower()}"
        return temp_dir, media_path, display_name
    except HTTPException:
        _discard_download_dir(temp_dir)
        raise
    except yt_dlp.utils.DownloadCancelled as exc:
        _discard_download_dir(temp_dir)
        refused_link = watch.refusal or isinstance(exc, AnalysisRefused)
        raise HTTPException(status_code=413 if refused_link else 499, detail=str(exc)) from exc
    except BrowserAuthError as exc:
        _discard_download_dir(temp_dir)
        raise HTTPException(status_code=401, detail={"code": exc.code, "message": str(exc)}) from exc
    except yt_dlp.utils.DownloadError as exc:
        _discard_download_dir(temp_dir)
        raise _download_error(exc, auth_browser, url, allow_account=allow_account) from exc
    except Exception as exc:
        _discard_download_dir(temp_dir)
        raise HTTPException(status_code=422, detail=_clean_error(exc)) from exc


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "build": APP_BUILD,
        "version": APP_LABEL,
        "yt_dlp": yt_dlp.version.__version__,
        "ffmpeg": shutil.which("ffmpeg") is not None,
        "youtube_po": await asyncio.to_thread(youtube_pot_status),
    }


@app.get("/api/system/info")
async def system_info(request: Request) -> dict[str, Any]:
    listening = network_prefs.listens_on_lan(APP_BIND_HOST)
    lan_urls = [f"http://{ip}:{APP_PORT}/" for ip in _local_ipv4s()] if listening else []
    return {
        "ok": True,
        "version": APP_LABEL,
        "port": APP_PORT,
        "lan": listening,
        "lan_preference": network_prefs.lan_enabled(),
        "local_url": f"http://127.0.0.1:{APP_PORT}/",
        "lan_urls": lan_urls,
        "can_shutdown": _is_loopback_client(request),
        "can_configure_auth": _is_loopback_client(request),
        "can_create_shortcut": desktop_shortcut.available() and _is_loopback_client(request),
    }


@app.get("/api/auth/status")
async def auth_status(request: Request) -> dict[str, Any]:
    if not _is_loopback_client(request):
        raise HTTPException(status_code=403, detail="A autenticação só pode ser configurada neste computador.")
    browser, _ = _configured_auth_source(request)
    cookie_file = bool(os.getenv("VARISPEED_COOKIES_FILE", os.getenv("TEMPO_COOKIES_FILE", "")).strip())
    dedicated = DEDICATED_AUTH.status()
    return {
        "ok": True,
        "mode": "file" if cookie_file else (
            "dedicated" if browser == "dedicated" else ("auto" if browser == "auto" else ("browser" if browser else "off"))
        ),
        "browser": browser or "off",
        "dedicated": dedicated,
        "auto": BROWSER_SESSIONS.status(),
        "po_token": await asyncio.to_thread(youtube_pot_status),
    }


@app.post("/api/auth/browser")
async def configure_browser_auth(payload: BrowserAuthRequest, request: Request) -> dict[str, Any]:
    if not _is_loopback_client(request):
        raise HTTPException(status_code=403, detail="A autenticação só pode ser configurada neste computador.")
    if not _has_authorized_local_origin(request):
        raise HTTPException(status_code=403, detail="Origem não autorizada para configurar autenticação.")
    browser = _set_auth_browser(payload.browser)
    mode = "dedicated" if browser == "dedicated" else ("auto" if browser == "auto" else ("browser" if browser else "off"))
    return {
        "ok": True,
        "mode": mode,
        "browser": browser or "off",
        "dedicated": DEDICATED_AUTH.status(),
        "auto": BROWSER_SESSIONS.status(),
        "po_token": await asyncio.to_thread(youtube_pot_status),
    }


def _require_local_auth_control(request: Request) -> None:
    if not _is_loopback_client(request):
        raise HTTPException(status_code=403, detail="A autenticação só pode ser configurada neste computador.")
    if not _has_authorized_local_origin(request):
        raise HTTPException(status_code=403, detail="Origem não autorizada para configurar autenticação.")


@app.post("/api/auth/browser/auto")
async def use_browser_auth_automatically(payload: BrowserAutoRequest, request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    url = await asyncio.to_thread(_validate_url, payload.url)
    if _auth_mode_for_url(url, "auto") != "auto":
        raise HTTPException(status_code=400, detail="A busca automática de sessão está disponível somente para links do YouTube.")
    try:
        data, _ = await asyncio.to_thread(_extract_with_auto_browser, url)
    except BrowserAuthError as exc:
        raise HTTPException(status_code=401, detail={"code": exc.code, "message": str(exc)}) from exc
    except yt_dlp.utils.DownloadError as exc:
        code = _authentication_error_code(exc)
        raise HTTPException(status_code=401, detail={"code": code, "message": _clean_error(exc)}) from exc
    active = BROWSER_SESSIONS.active()
    if not active:
        raise HTTPException(status_code=401, detail={"code": "youtube_session_not_found", "message": "Nenhuma sessão válida foi encontrada."})
    _set_auth_browser("auto")
    return {
        "ok": True,
        "mode": "auto",
        "browser": active.browser,
        "source": active.public(),
        "media": _media_payload(data, url, auth_required=True),
        "auto": BROWSER_SESSIONS.status(),
    }


class CookiesFileRequest(BaseModel):
    # O tamanho e o arquivo vazio são conferidos em save_manual_cookies, com a mensagem certa.
    content: str = Field(max_length=20_000_000)


@app.post("/api/auth/cookies-file")
async def save_cookies_file(payload: CookiesFileRequest, request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    try:
        dedicated = await asyncio.to_thread(DEDICATED_AUTH.save_manual_cookies, payload.content)
    except DedicatedAuthError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"ok": True, "dedicated": dedicated}


@app.post("/api/auth/cookies-file/remove")
async def remove_cookies_file(request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    return {"ok": True, "dedicated": await asyncio.to_thread(DEDICATED_AUTH.remove_manual_cookies)}


@app.post("/api/auth/dedicated/start")
async def start_dedicated_auth(request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    _refuse_import_during_update()
    try:
        state = await asyncio.to_thread(DEDICATED_AUTH.start)
    except DedicatedAuthError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    # Entrar no YouTube vale mais que um navegador escolhido nas opções avançadas.
    _set_auth_browser("")
    return {"ok": True, "mode": "dedicated", "browser": "dedicated", "dedicated": state}


@app.post("/api/auth/dedicated/finish")
async def finish_dedicated_auth(request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    try:
        state = await asyncio.to_thread(DEDICATED_AUTH.finish)
    except DedicatedAuthError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _set_auth_browser("")
    return {"ok": True, "mode": "dedicated", "browser": "dedicated", "dedicated": state}


@app.post("/api/auth/dedicated/disconnect")
async def disconnect_dedicated_auth(request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    state = await asyncio.to_thread(DEDICATED_AUTH.disconnect)
    if _configured_auth_browser(request) == "dedicated":
        _set_auth_browser("off")
    return {"ok": True, "mode": "off", "browser": "off", "dedicated": state}


@app.post("/api/auth/dedicated/cancel")
async def cancel_dedicated_auth(request: Request) -> dict[str, Any]:
    _require_local_auth_control(request)
    await asyncio.to_thread(DEDICATED_AUTH.abort_login)
    state = DEDICATED_AUTH.status()
    browser = _configured_auth_browser(request)
    mode = "dedicated" if browser == "dedicated" else ("auto" if browser == "auto" else ("browser" if browser else "off"))
    return {"ok": True, "mode": mode, "browser": browser or "off", "dedicated": state}


def _schedule_restart() -> None:
    threading.Thread(target=_restart_process, name="varispeed-restart", daemon=True).start()


def _ytdlp_state(request: Request, *, refresh: bool = False) -> dict[str, Any]:
    prefs = ytdlp_update.load_prefs()
    error = ""
    stale = time.time() - prefs["checked_at"] >= LATEST_CACHE_SECONDS
    if refresh or (stale and _is_loopback_client(request)):
        try:
            latest = ytdlp_update.latest_version(prefs["channel"])
            prefs = ytdlp_update.save_latest(prefs["channel"], latest)
        except Exception:  # noqa: BLE001 - sem rede, PyPI fora ou JSON inesperado
            error = "Não foi possível consultar a versão mais recente."
    loaded = yt_dlp.version.__version__
    on_disk = ytdlp_update.installed_version() or loaded
    return {
        "ok": True,
        "version": loaded,
        "installed": on_disk,
        "latest": prefs["latest"],
        "update_available": ytdlp_update.is_newer(prefs["latest"], on_disk),
        # pip já trocou os arquivos, mas o processo ainda roda a versão antiga.
        "restart_required": not ytdlp_update.same_version(on_disk, loaded),
        "channel": prefs["channel"],
        "auto": prefs["auto"],
        "checked_at": prefs["checked_at"],
        "can_update": _is_loopback_client(request),
        "managed": MANAGED,
        "error": error,
    }


class YtDlpPrefsRequest(BaseModel):
    auto: bool | None = None
    channel: str | None = Field(default=None, max_length=16)


@app.get("/api/system/ytdlp")
async def ytdlp_status(request: Request, refresh: bool = False) -> dict[str, Any]:
    if refresh:
        _require_local_system_control(request)
    return await asyncio.to_thread(_ytdlp_state, request, refresh=refresh)


@app.post("/api/system/ytdlp/prefs")
async def ytdlp_prefs(payload: YtDlpPrefsRequest, request: Request) -> dict[str, Any]:
    _require_local_system_control(request)
    changes: dict[str, Any] = {}
    if payload.auto is not None:
        changes["auto"] = payload.auto
    if payload.channel is not None:
        if payload.channel not in ytdlp_update.CHANNELS:
            raise HTTPException(status_code=422, detail="Canal de atualização desconhecido.")
        # Trocar de canal invalida a última versão consultada.
        changes.update(channel=payload.channel, latest="", checked_at=0.0)
    if changes:
        await asyncio.to_thread(lambda: ytdlp_update.save_prefs(**changes))
    return await asyncio.to_thread(_ytdlp_state, request, refresh=payload.channel is not None)


@app.post("/api/system/ytdlp/update")
async def ytdlp_update_now(request: Request) -> dict[str, Any]:
    _require_local_system_control(request)
    _refuse_restart_during_import()
    if not _UPDATE_LOCK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="Uma atualização do yt-dlp já está em andamento.")
    try:
        before = yt_dlp.version.__version__
        channel = ytdlp_update.load_prefs()["channel"]
        ok, output = await asyncio.to_thread(ytdlp_update.run_upgrade, sys.executable, channel)
        if not ok:
            tail = output.splitlines()[-1] if output else ""
            raise HTTPException(status_code=502, detail=f"O pip não conseguiu atualizar o yt-dlp. {tail}".strip())
        after = await asyncio.to_thread(ytdlp_update.installed_version) or before
        await asyncio.to_thread(ytdlp_update.save_latest, channel, after)
    finally:
        _UPDATE_LOCK.release()

    changed = not ytdlp_update.same_version(after, before)
    restarting = changed and MANAGED
    if restarting:
        _schedule_restart()
    return {
        "ok": True,
        "previous": before,
        "version": after,
        "changed": changed,
        "restarting": restarting,
        "restart_required": changed and not MANAGED,
    }


def _refuse_restart_during_import() -> None:
    """Reiniciar o servidor agora interromperia o download."""
    with _ACTIVE_DOWNLOADS_LOCK:
        busy = bool(_ACTIVE_DOWNLOADS)
    if busy:
        raise HTTPException(status_code=409, detail="Há uma importação em andamento. Espere terminar e tente de novo.")
    if DEDICATED_AUTH.login_open():
        raise HTTPException(
            status_code=409, detail="A janela de login do YouTube está aberta. Termine o login e tente de novo.")


def _refuse_import_during_update() -> None:
    """O servidor reinicia quando o pip termina e levaria o download ou o login junto."""
    if _UPDATE_LOCK.locked():
        raise HTTPException(status_code=409, detail="O yt-dlp está sendo atualizado. Tente de novo em instantes.")


def _require_local_system_control(request: Request) -> None:
    if not _is_loopback_client(request):
        raise HTTPException(status_code=403, detail="Só é possível alterar o sistema neste computador.")
    if not _has_authorized_local_origin(request):
        raise HTTPException(status_code=403, detail="Origem não autorizada para alterar o sistema.")


class NetworkRequest(BaseModel):
    lan: bool


@app.post("/api/system/network")
async def system_network(payload: NetworkRequest, request: Request) -> dict[str, Any]:
    """Liga ou desliga o acesso de outros aparelhos da rede (só neste computador)."""
    _require_local_system_control(request)
    _refuse_restart_during_import()
    await asyncio.to_thread(network_prefs.set_lan, payload.lan)
    wanted = network_prefs.bind_host()
    changed = wanted != APP_BIND_HOST
    restarting = changed and MANAGED
    if restarting:
        _schedule_restart()
    return {
        "ok": True,
        "lan": payload.lan,
        "restarting": restarting,
        "restart_required": changed and not MANAGED,
    }


@app.post("/api/system/shortcut")
async def system_shortcut(request: Request) -> dict[str, Any]:
    """Cria o atalho na Área de Trabalho deste computador."""
    _require_local_system_control(request)
    if not desktop_shortcut.available():
        raise HTTPException(status_code=404, detail="O atalho pelo app só existe no Windows.")
    try:
        await asyncio.to_thread(desktop_shortcut.create, ROOT)
    except desktop_shortcut.LauncherMissing as exc:
        raise HTTPException(
            status_code=500, detail="O arquivo que abre o VARISPEED não está na pasta do app. Baixe o VARISPEED de novo."
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail="O Windows não deixou criar o atalho na Área de Trabalho."
        ) from exc
    return {"ok": True}


@app.post("/api/system/shutdown")
async def system_shutdown(request: Request) -> dict[str, Any]:
    # Controle destrutivo disponível apenas via loopback. Assim, abrir o
    # VARISPEED em outro dispositivo da LAN não dá poder para encerrar o host.
    if not _is_loopback_client(request):
        raise HTTPException(status_code=403, detail="O desligamento só pode ser feito neste computador.")

    if not _has_authorized_local_origin(request):
        raise HTTPException(status_code=403, detail="Origem não autorizada para desligamento.")

    threading.Thread(target=_shutdown_process, name="varispeed-shutdown", daemon=True).start()
    return {"ok": True, "message": "VARISPEED será desligado."}


def _require_own_origin(request: Request) -> None:
    """Neste computador, só a própria interface importa: ela pode usar a conta conectada."""
    # O endereço em Host já foi conferido; a página aberta nele é a do VARISPEED.
    same_origin = request.headers.get("origin", "").lower() == f"http://{request.headers.get('host', '').lower()}"
    if _is_loopback_client(request) and not same_origin and not _has_authorized_local_origin(request):
        raise HTTPException(status_code=403, detail="Origem não autorizada para importar mídia.")


async def _client_left(request: Request) -> None:
    """Termina quando o navegador cancela ou fecha a conexão.

    request.is_disconnected() sempre responde falso atrás do middleware HTTP
    deste app, então a espera é pela própria mensagem de desconexão.
    """
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def _run_download(request: Request, cancel: threading.Event, job: Callable[[], Any]) -> Any:
    """Roda job numa vaga de download e o interrompe se o navegador desistir."""
    return await _run_in_slot(
        request, cancel, job, _DOWNLOAD_POOL, _DOWNLOAD_VACANCIES,
        f"Já há {DOWNLOAD_SLOTS} importações em andamento. Espere uma terminar e tente de novo.",
        _discard_unclaimed,
    )


async def _run_in_slot(
    request: Request,
    cancel: threading.Event,
    job: Callable[[], Any],
    pool: ThreadPoolExecutor,
    vacancies: threading.BoundedSemaphore,
    full: str,
    unclaimed: Callable[[Future[Any]], None] | None = None,
) -> Any:
    if not vacancies.acquire(blocking=False):
        raise HTTPException(status_code=429, detail=full)

    def work() -> Any:
        _NET_GUARD.cancel = cancel
        try:
            return job()
        finally:
            _NET_GUARD.cancel = None

    try:
        future = pool.submit(work)
    except RuntimeError:
        vacancies.release()
        raise
    # A vaga só abre quando a thread termina, mesmo que o navegador já tenha saído.
    future.add_done_callback(lambda _: vacancies.release())
    waiting = asyncio.wrap_future(future)
    leaving = asyncio.create_task(_client_left(request))
    delivered = False
    try:
        await asyncio.wait({waiting, leaving}, return_when=asyncio.FIRST_COMPLETED)
        if leaving.done():
            raise HTTPException(status_code=499, detail="Importação cancelada.")
        delivered = True
        return waiting.result()
    finally:
        leaving.cancel()
        if not delivered:
            cancel.set()
            waiting.cancel()
            if unclaimed is not None:
                future.add_done_callback(unclaimed)


def _discard_unclaimed(done: Future[Any]) -> None:
    """O download terminou bem, mas ninguém vai receber o arquivo."""
    if not done.cancelled() and done.exception() is None:
        _discard_download_dir(done.result()[0])


@app.post("/api/media/info")
async def media_info(payload: MediaRequest, request: Request) -> dict[str, Any]:
    _require_own_origin(request)
    url = await asyncio.to_thread(_validate_url, payload.url)
    browser, profile = _configured_auth_source(request)
    return await _run_in_slot(
        request, threading.Event(),
        lambda: _guarded(_extract_info_sync, url, browser, profile, allow_account=_is_loopback_client(request)),
        _ANALYSIS_POOL, _ANALYSIS_VACANCIES, "Há links demais sendo analisados. Espere um instante e tente de novo.",
    )


@app.post("/api/media/audio")
async def media_audio(payload: MediaRequest, request: Request) -> FileResponse:
    _require_own_origin(request)
    url = await asyncio.to_thread(_validate_url, payload.url)
    _refuse_import_during_update()
    browser, profile = _configured_auth_source(request)
    cancel = threading.Event()
    temp_dir, media_path, display_name = await _run_download(request, cancel, lambda: _guarded(
        _download_sync,
        url,
        browser,
        payload.authenticated,
        profile,
        allow_account=_is_loopback_client(request),
        cancel=cancel,
    ))
    media_type = mimetypes.guess_type(media_path.name)[0] or "application/octet-stream"
    return FileResponse(
        path=media_path,
        filename=display_name,
        media_type=media_type,
        content_disposition_type="inline",
        background=BackgroundTask(_discard_download_dir, temp_dir),
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/media/cover")
async def media_cover(payload: CoverRequest, request: Request) -> Response:
    """A capa para o vídeo da letra: a página não pode ler imagens de outro site."""
    _require_own_origin(request)
    url = await asyncio.to_thread(_validate_url, payload.url)
    try:
        data, media_type = await asyncio.to_thread(_guarded, cover.fetch, url)
    except cover.CoverError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return Response(data, media_type=media_type, headers={"Cache-Control": "no-store"})


@app.post("/api/lyrics/search")
async def lyrics_search(payload: LyricsRequest, request: Request) -> dict[str, Any]:
    _require_own_origin(request)
    if not payload.title.strip():
        raise HTTPException(status_code=422, detail="Escreva o título da música.")
    try:
        return {"results": await asyncio.to_thread(lyrics.search, payload.title, payload.artist)}
    except lyrics.LyricsError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(ROOT / "index.html", media_type="text/html")


@app.get("/{asset_name:path}")
async def public_asset(asset_name: str) -> FileResponse:
    # Whitelist explícita: o diretório server/ e a documentação não são
    # publicados acidentalmente pelo servidor local.
    # Arquivos opcionais (as fotos do criador não vêm no Git nem no pacote)
    # podem faltar: 404, que a seção Sobre trata, em vez de 500.
    if asset_name not in PUBLIC_FILES or not (ROOT / asset_name).is_file():
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    # O mimetypes do Windows nem sempre conhece woff2.
    media_type = "font/woff2" if asset_name.endswith(".woff2") else None
    return FileResponse(ROOT / asset_name, media_type=media_type)
