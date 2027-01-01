"""Compatibilidade local de PO Token e desafios JavaScript do YouTube.

O VARISPEED usa o plugin ``yt-dlp-getpot-wpc`` somente quando o YouTube recusa
a conta sem ele. O plugin abre um Chromium isolado e minimizado para
executar o WebPoClient do próprio YouTube; cookies continuam sendo entregues
diretamente ao yt-dlp e nunca são copiados para esse navegador auxiliar.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import subprocess
import sys
import threading
from collections.abc import Callable
from contextlib import suppress
from functools import lru_cache
from importlib import metadata
from pathlib import Path
from typing import Any

from server.dedicated_auth import find_login_browser

MIN_NODE_MAJOR = 22
PROVIDER_DISTRIBUTION = "yt-dlp-getpot-wpc"
PROVIDER_MODULE = "yt_dlp_plugins.extractor.getpot_wpc"
# O perfil do navegador auxiliar é novo a cada vez. Sem a primeira opção, as
# extensões que outros programas registram no sistema abrem a página de
# boas-vindas nele, e a janela aparece na frente.
HELPER_BROWSER_ARGS = ("--disable-extensions", "--start-minimized")

HELPER_BROWSER_SECONDS = 20

_attempt = threading.local()
_helper_failed = threading.Event()


def _first_executable(candidates: list[str | None]) -> Path | None:
    for raw in candidates:
        if not raw:
            continue
        path = Path(raw).expanduser()
        if path.is_file():
            return path.resolve()
    return None


def _remember_found(lookup: Callable[[], Any]) -> Any:
    """Guarda só o que foi achado: o que falta pode ser instalado com o app aberto."""
    found: list[Any] = []

    def remembered() -> Any:
        if found:
            return found[0]
        result = lookup()
        if result[0] if isinstance(result, tuple) else result:
            found[:] = [result]
        return result

    remembered.cache_clear = found.clear  # type: ignore[attr-defined]
    return remembered


@_remember_found
def find_chromium_executable() -> tuple[Path | None, str]:
    override = os.getenv("VARISPEED_CHROMIUM_PATH", "").strip()
    local = Path(os.getenv("LOCALAPPDATA", ""))
    program_files = Path(os.getenv("PROGRAMFILES", ""))
    program_files_x86 = Path(os.getenv("PROGRAMFILES(X86)", ""))
    groups = (
        ("Chromium configurado", [override]),
        ("Google Chrome", [
            shutil.which("chrome"),
            str(program_files / "Google/Chrome/Application/chrome.exe"),
            str(program_files_x86 / "Google/Chrome/Application/chrome.exe"),
            str(local / "Google/Chrome/Application/chrome.exe"),
        ]),
        ("Microsoft Edge", [
            shutil.which("msedge"),
            str(program_files_x86 / "Microsoft/Edge/Application/msedge.exe"),
            str(program_files / "Microsoft/Edge/Application/msedge.exe"),
            str(local / "Microsoft/Edge/Application/msedge.exe"),
        ]),
        ("Brave", [
            shutil.which("brave"),
            str(program_files / "BraveSoftware/Brave-Browser/Application/brave.exe"),
            str(program_files_x86 / "BraveSoftware/Brave-Browser/Application/brave.exe"),
            str(local / "BraveSoftware/Brave-Browser/Application/brave.exe"),
        ]),
        ("Vivaldi", [
            shutil.which("vivaldi"),
            str(program_files / "Vivaldi/Application/vivaldi.exe"),
            str(local / "Vivaldi/Application/vivaldi.exe"),
        ]),
    )
    for label, candidates in groups:
        if path := _first_executable(candidates):
            return path, label
    # No Linux e no macOS os nomes e caminhos são outros: vale a busca do login.
    found = find_login_browser()
    if found and "firefox" not in found[0].name.lower():
        return found[0], {"Edge": "Microsoft Edge", "Chrome": "Google Chrome"}.get(found[1], found[1])
    return None, ""


@lru_cache(maxsize=4)
def _node_version(path: Path, _changed: float) -> int:
    """Versão do executável. Um Node antigo só roda de novo quando o arquivo muda."""
    flags: dict[str, Any] = {}
    if os.name == "nt":
        flags["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    result = subprocess.run(
        [str(path), "--version"],
        capture_output=True,
        text=True,
        timeout=3,
        check=False,
        **flags,
    )
    match = re.search(r"v?(\d+)", result.stdout or "")
    return int(match.group(1)) if match else 0


@_remember_found
def find_node_runtime() -> tuple[Path | None, str]:
    override = os.getenv("VARISPEED_NODE_PATH", "").strip()
    program_files = Path(os.getenv("PROGRAMFILES", ""))
    path = _first_executable([
        override,
        shutil.which("node"),
        str(program_files / "nodejs/node.exe"),
    ])
    if not path:
        return None, ""
    try:
        changed = path.stat().st_mtime if path.exists() else 0.0
        major = _node_version(path, changed)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None, ""
    if major < MIN_NODE_MAJOR:
        return None, ""
    return path, f"Node {major}"


@_remember_found
def provider_version() -> str:
    try:
        return metadata.version(PROVIDER_DISTRIBUTION)
    except metadata.PackageNotFoundError:
        return ""


def status() -> dict[str, Any]:
    browser, browser_label = find_chromium_executable()
    node, node_label = find_node_runtime()
    version = provider_version()
    ready = bool(version and browser and node)
    if not version:
        message = "O componente local de PO Token não está instalado."
    elif not browser:
        message = "Chrome, Edge, Brave ou Vivaldi não foi encontrado para gerar o PO Token."
    elif not node:
        message = f"Node.js {MIN_NODE_MAJOR} ou superior não foi encontrado para resolver os desafios do YouTube."
    else:
        message = "Compatibilidade de reprodução do YouTube pronta."
    return {
        "ready": ready,
        "provider": "wpc" if version else "",
        "provider_version": version,
        "browser": browser_label,
        "js_runtime": node_label,
        "message": message,
    }


def helper_browser_allowed() -> bool:
    """O navegador auxiliar ainda pode abrir. Depois de uma falha, só ao reiniciar o app."""
    return not _helper_failed.is_set() and bool(status()["ready"])


def prepare_helper_browser() -> None:
    """Começa uma tentativa com PO Token; chamar depois de criar o YoutubeDL.

    O plugin abre outro navegador sempre que encontra o anterior fechado, e espera 10 s
    por token quando o YouTube não entrega o componente que ele usa. Aqui cada tentativa
    abre um só, com prazo, e a primeira falha encerra o assunto.
    """
    _attempt.opened = False
    plugin = sys.modules.get(PROVIDER_MODULE)
    launch = getattr(plugin, "launch_browser", None)
    if launch is None or getattr(launch, "varispeed", False):
        return
    mint = plugin.mint_po_token

    async def in_time(work: Any) -> Any:
        try:
            return await asyncio.wait_for(work, HELPER_BROWSER_SECONDS)
        except Exception as exc:
            _helper_failed.set()
            raise plugin.PoTokenProviderError(f"O navegador auxiliar não respondeu: {exc!r}") from exc

    async def launch_once(config: Any) -> Any:
        if getattr(_attempt, "opened", False) or _helper_failed.is_set():
            _helper_failed.set()
            raise plugin.PoTokenProviderError("O navegador auxiliar foi fechado.")
        _attempt.opened = True
        for argument in HELPER_BROWSER_ARGS:
            config.add_argument(argument)
        before = _open_browsers()
        try:
            return await in_time(launch(config))
        except Exception:
            # Sem isto, um navegador que abriu e não respondeu ficaria aberto.
            for browser in _open_browsers() - before:
                with suppress(Exception):
                    browser.stop()
            raise

    async def mint_in_time(*args: Any, **kwargs: Any) -> Any:
        if _helper_failed.is_set():
            raise plugin.PoTokenProviderError("O navegador auxiliar já falhou.")
        return await in_time(mint(*args, **kwargs))

    launch_once.varispeed = True
    plugin.launch_browser = launch_once
    plugin.mint_po_token = mint_in_time


def _open_browsers() -> set[Any]:
    util = sys.modules.get("nodriver.core.util")
    return set(util.get_registered_instances()) if util else set()


def authenticated_youtube_options(*, playback_token: bool = False) -> dict[str, Any]:
    """Opções da tentativa com conta. O navegador auxiliar só entra com playback_token."""

    node, _ = find_node_runtime()
    runtime = {"js_runtimes": {"node": {"path": str(node)}}} if node else {}
    if not playback_token or not helper_browser_allowed():
        return runtime
    browser, _ = find_chromium_executable()
    return {
        "extractor_args": {
            # mweb solicita ao provider o token GVS ligado ao vídeo. O cliente
            # padrão continua intocado em toda extração pública/não autenticada.
            "youtube": {"player_client": ["mweb"]},
            "youtubepot-wpc": {"browser_path": [str(browser)]},
        },
        **runtime,
    }
