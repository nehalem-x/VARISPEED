"""Atalho do VARISPEED na Área de Trabalho do Windows.

O atalho é gravado direto pela interface do Windows (IShellLinkW), sem script
auxiliar: antivírus costumam marcar arquivos .vbs que criam atalhos.
"""

from __future__ import annotations

import ctypes
import os
import uuid
from pathlib import Path
from typing import Any

LINK_NAME = "VARISPEED.lnk"

_CLSID_SHELL_LINK = "00021401-0000-0000-C000-000000000046"
_IID_SHELL_LINK_W = "000214F9-0000-0000-C000-000000000046"
_IID_PERSIST_FILE = "0000010B-0000-0000-C000-000000000046"
_FOLDER_DESKTOP = "B4BFCC3A-DB2C-424C-B029-7FE99A87C641"
_INPROC_SERVER = 1
_APARTMENT_THREADED = 2

# Posição de cada método na tabela da interface, na ordem do shobjidl_core.h.
_QUERY_INTERFACE, _RELEASE = 0, 2
_SET_DESCRIPTION, _SET_WORKING_DIRECTORY, _SET_ARGUMENTS = 7, 9, 11
_SET_ICON_LOCATION, _SET_PATH = 17, 20
_PERSIST_SAVE = 6


class LauncherMissing(Exception):
    """A pasta do app está sem o arquivo que o atalho abriria."""


def available() -> bool:
    return os.name == "nt"


def _guid(text: str) -> Any:
    return ctypes.create_string_buffer(uuid.UUID(text).bytes_le, 16)


def _call(pointer: ctypes.c_void_p, index: int, types: tuple[Any, ...], *args: Any) -> None:
    """Chama um método COM pela posição. HRESULT de erro vira OSError."""
    table = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, *types)(table[index])(pointer, *args)


def _release(pointer: ctypes.c_void_p) -> None:
    if pointer:
        table = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(table[_RELEASE])(pointer)


def desktop_dir() -> Path:
    """A Área de Trabalho de verdade, mesmo quando o OneDrive a mudou de lugar."""
    found = ctypes.c_wchar_p()
    known_folder = ctypes.OleDLL("shell32").SHGetKnownFolderPath
    known_folder.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p)]
    free = ctypes.WinDLL("ole32").CoTaskMemFree
    free.argtypes, free.restype = [ctypes.c_void_p], None
    try:
        known_folder(_guid(_FOLDER_DESKTOP), 0, None, ctypes.byref(found))
        return Path(found.value or "")
    finally:
        free(found)


def _opener(root: Path) -> tuple[Path, Path]:
    """O download pronto abre direto com o Python dele; o código usa o VARISPEED.vbs."""
    bundled = root / "runtime" / "python" / "pythonw.exe"
    if bundled.is_file():
        return bundled, root / "launcher.py"
    windows = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    return windows / "System32" / "wscript.exe", root / "VARISPEED.vbs"


def create(root: Path, folder: Path | None = None) -> Path:
    """Cria ou refaz o atalho que abre o VARISPEED desta pasta."""
    program, launcher = _opener(root)
    if not launcher.is_file():
        raise LauncherMissing(launcher)
    icon = root / "assets" / "varispeed.ico"
    target = (folder or desktop_dir()) / LINK_NAME

    ole32 = ctypes.WinDLL("ole32")
    ole32.CoCreateInstance.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p),
    ]
    ole32.CoCreateInstance.restype = ctypes.HRESULT
    # Negativo: a thread já usa COM de outro modo, o que serve e não deve ser desfeito.
    initialized = ole32.CoInitializeEx(None, _APARTMENT_THREADED) >= 0
    link, file = ctypes.c_void_p(), ctypes.c_void_p()
    text = (ctypes.c_wchar_p,)
    try:
        ole32.CoCreateInstance(
            _guid(_CLSID_SHELL_LINK), None, _INPROC_SERVER, _guid(_IID_SHELL_LINK_W), ctypes.byref(link)
        )
        _call(link, _SET_PATH, text, str(program))
        _call(link, _SET_ARGUMENTS, text, f'"{launcher}"')
        _call(link, _SET_WORKING_DIRECTORY, text, str(root))
        _call(link, _SET_DESCRIPTION, text, "Iniciar VARISPEED")
        if icon.is_file():
            _call(link, _SET_ICON_LOCATION, (ctypes.c_wchar_p, ctypes.c_int), str(icon), 0)
        _call(
            link, _QUERY_INTERFACE, (ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)),
            _guid(_IID_PERSIST_FILE), ctypes.byref(file),
        )
        _call(file, _PERSIST_SAVE, (ctypes.c_wchar_p, ctypes.c_int), str(target), 1)
    finally:
        _release(file)
        _release(link)
        if initialized:
            ole32.CoUninitialize()
    return target
