"""Escolha da porta do VARISPEED.

A porta padrão é 8765, mas outro programa do computador pode já usar esse
número. No Windows, abrir em 127.0.0.1:8765 ao lado de um programa que escuta
em 0.0.0.0:8765 não dá erro: o endereço local passa a responder o VARISPEED e
o outro programa some do navegador. Por isso a porta é conferida antes.

O navegador separa a Biblioteca por endereço, então a porta da primeira abertura
que deu certo fica guardada em port.json. Numa instalação nova, uma porta ocupada
faz usar a próxima livre. Depois disso a porta só muda quando a
pessoa pede. VARISPEED_PORT continua valendo e fixa a porta.

Só biblioteca padrão: o launcher importa este módulo antes da .venv existir.
"""

from __future__ import annotations

import errno
import http.client
import json
import os
import socket
from pathlib import Path

from server.ytdlp_update import storage_root

DEFAULT_PORT = 8765
CANDIDATES = range(DEFAULT_PORT, DEFAULT_PORT + 10)
LOCAL_HOST = "127.0.0.1"
ANY_HOST = "0.0.0.0"  # noqa: S104 - só confere se a porta está livre
# O Windows leva cerca de 2 s para recusar uma conexão local. Com menos tempo,
# porta sem ninguém escutando pareceria um programa que não responde.
HEALTH_TIMEOUT = 3.0

FREE = "free"
OURS = "varispeed"
OTHER = "other"
SILENT = "silent"


class PortBusyError(RuntimeError):
    """A porta não pode ser usada; a mensagem vai para a tela de inicialização."""


class LibraryPortTakenError(PortBusyError):
    """Outro programa usa a porta guardada, que é o endereço da Biblioteca."""


def prefs_file() -> Path:
    return storage_root() / "port.json"


def fixed_port() -> int | None:
    """Porta imposta por VARISPEED_PORT, ou None."""
    value = os.getenv("VARISPEED_PORT", "").strip()
    if not value:
        return None
    if value.isascii() and value.isdigit() and len(value) <= 5 and 1 <= int(value) <= 65535:
        return int(value)
    raise PortBusyError(f"VARISPEED_PORT precisa ser um número de 1 a 65535. O valor atual é {value[:40]}.")


def stored_port() -> int | None:
    """Porta guardada em port.json, ou None se ainda não há uma válida."""
    try:
        port = json.loads(prefs_file().read_text(encoding="utf-8"))["port"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return port if isinstance(port, int) and port in CANDIDATES else None


def _used_before() -> bool:
    """Há preferências de uma versão que ainda não guardava a porta?

    Ela sempre abria na padrão, então a Biblioteca dessa pessoa está lá.
    """
    folder = prefs_file().parent
    return any((folder / name).is_file() for name in ("ytdlp-update.json", "network.json"))


def saved_port() -> int:
    return stored_port() or DEFAULT_PORT


def remember(port: int) -> None:
    path = prefs_file()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"port": port}), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        pass  # sem gravar, a escolha se repete na próxima abertura


def confirm(port: int) -> None:
    """Guarda a porta de uma abertura que deu certo, a menos que VARISPEED_PORT a fixe."""
    if fixed_port() is None and stored_port() != port:
        remember(port)


def _taken_in_ipv6(port: int) -> bool:
    """Alguém escuta em [::]? No Windows, esse endereço também atende IPv4."""
    try:
        with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            sock.bind(("::", port))
    except OSError as exc:
        # Qualquer outro erro é de máquina sem IPv6, onde não há o que conferir.
        return exc.errno in {errno.EADDRINUSE, errno.EACCES}
    return False


def is_free(port: int, host: str = LOCAL_HOST) -> bool:
    """Ninguém escuta nesta porta?

    No Windows, SO_REUSEADDR deixa abrir uma porta em uso, e o endereço local
    abre ao lado de 0.0.0.0 e de [::]. Sem a opção e testando os três, a porta
    ocupada aparece. Nos outros sistemas a opção só ignora conexões encerradas.
    """
    for address in (LOCAL_HOST, ANY_HOST) if os.name == "nt" else (host,):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if os.name != "nt":
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((address, port))
            except OSError:
                return False
    return not (os.name == "nt" and _taken_in_ipv6(port))


def can_bind(port: int, host: str) -> bool:
    """Este endereço aceita abrir a porta agora?

    É menos exigente que is_free. Serve para o reinício, em que a porta já é do
    VARISPEED e outro programa pode ter aberto depois em 0.0.0.0.
    """
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if os.name != "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def health(port: int, timeout: float | None = None) -> object:
    """Resposta JSON de /api/health; None se a resposta não for JSON.

    TimeoutError quer dizer que ninguém respondeu a tempo.
    """
    connection = http.client.HTTPConnection(LOCAL_HOST, port, timeout=timeout or HEALTH_TIMEOUT)
    try:
        connection.request("GET", "/api/health")
        return json.loads(connection.getresponse().read(65536))
    except (http.client.HTTPException, ValueError):
        return None
    finally:
        connection.close()


def is_varispeed(answer: object) -> bool:
    # Todas as versões do servidor informam o yt-dlp em /api/health.
    return isinstance(answer, dict) and answer.get("ok") is True and "yt_dlp" in answer


def identify(port: int, host: str = LOCAL_HOST) -> str:
    if is_free(port, host):
        return FREE
    try:
        answer = health(port)
    except TimeoutError:
        return SILENT
    except OSError:
        # Conexão recusada: a porta está reservada ou presa, e não é um
        # VARISPEED travado.
        return OTHER
    return OURS if is_varispeed(answer) else OTHER


def choose(host: str = LOCAL_HOST) -> int:
    """Porta em que o VARISPEED já está ou deve abrir."""
    fixed = fixed_port()
    if fixed is not None:
        if identify(fixed, host) in {OTHER, SILENT}:
            raise PortBusyError(f"A porta {fixed} (VARISPEED_PORT) está em uso por outro programa.")
        return fixed

    stored = stored_port()
    preferred = stored or DEFAULT_PORT
    state = identify(preferred, host)
    if state in {FREE, OURS}:
        return preferred
    if state == SILENT:
        # Pode ser um VARISPEED travado. Mudar de porta esconderia a Biblioteca.
        raise PortBusyError(
            f"A porta {preferred} está ocupada por um programa que não responde. "
            "Reinicie o computador e abra o VARISPEED de novo. "
            "Se continuar, defina VARISPEED_PORT com o número de outra porta."
        )
    if stored is not None or _used_before():
        place = "fica" if stored is not None else "pode estar"
        raise LibraryPortTakenError(
            f"Sua Biblioteca {place} na porta {preferred}, que está em uso por outro programa. "
            "Feche esse programa e tente de novo, ou abra em outro endereço, com uma Biblioteca separada. "
            "A atual continua guardada no navegador."
        )
    return next_port(host)


def next_port(host: str = LOCAL_HOST) -> int:
    """Próxima porta em que o VARISPEED pode abrir, sem contar a preferida."""
    preferred = saved_port()
    for port in CANDIDATES:
        if port != preferred and identify(port, host) in {FREE, OURS}:
            return port
    raise PortBusyError(
        f"As portas {CANDIDATES.start} a {CANDIDATES.stop - 1} estão em uso por outros programas. "
        "Defina VARISPEED_PORT com o número de uma porta livre."
    )
