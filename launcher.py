"""VARISPEED — launcher gráfico/local sem terminal visível.

Este arquivo usa somente a biblioteca padrão do Python. Ele sobe uma pequena
página de inicialização em 127.0.0.1 (porta 8764), prepara o ambiente do backend e,
quando o FastAPI estiver saudável, a página redireciona para 127.0.0.1. O
backend principal escuta só neste computador, ou em 0.0.0.0 quando o acesso
pela rede está ligado nas Configurações (server/network_prefs.py).

No Windows, o ponto de entrada normal é VARISPEED.vbs, que executa este script
com a janela do console oculta. start-tempo.bat fica reservado para diagnóstico.
"""

from __future__ import annotations

import errno
import ipaddress
import json
import os
import platform
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import IO, Any

from server import app_logs, app_version, network_prefs, port_choice, ytdlp_update

ROOT = Path(__file__).resolve().parent
STARTUP_HOST = "127.0.0.1"
STARTUP_PORT = 8764
APP_HOST = "127.0.0.1"
# Valor provisório. _choose_port confere VARISPEED_PORT e mostra o erro na tela.
APP_PORT = port_choice.saved_port()
STARTUP_URL = f"http://{STARTUP_HOST}:{STARTUP_PORT}/"
APP_URL = f"http://{APP_HOST}:{APP_PORT}/"
HEALTH_URL = f"http://{APP_HOST}:{APP_PORT}/api/health"


LOG_DIR = app_logs.log_dir(ROOT)
LOG_FILE = LOG_DIR / "startup.log"
VENV_DIR = ROOT / ".venv"
# O download pronto traz o Python e o Node em runtime/, já com as
# dependências instaladas. Nesse caso não há .venv nem pip na primeira vez.
RUNTIME_DIR = ROOT / "runtime"
BUNDLED_PY = RUNTIME_DIR / "python" / ("python.exe" if os.name == "nt" else "bin/python3")
BUNDLED_NODE = RUNTIME_DIR / "node" / ("node.exe" if os.name == "nt" else "bin/node")
PORTABLE = BUNDLED_PY.is_file()
if PORTABLE:
    # Pacotes de outro Python 3.12 da mesma conta não podem entrar no do pacote.
    os.environ["PYTHONNOUSERSITE"] = "1"
VENV_PY = BUNDLED_PY if PORTABLE else VENV_DIR / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
REQ_FILE = ROOT / "server" / "requirements.txt"
# Outro clique no atalho pode estar abrindo a tela neste instante.
SCREEN_CLAIM_SECONDS = 2.5
# Depois que a página leu "pronto", folga para ela ir para o app.
TRANSITION_SECONDS = 12.0
# O navegador atrasa abas em segundo plano: a tela espera a página até este limite.
SCREEN_LIMIT_SECONDS = 10 * 60.0
# App já aberto, sem tela: folga para um segundo clique ainda encontrar o launcher.
LATE_CLICK_SECONDS = 4.0
# Uma primeira instalação com internet lenta demora, mas não tanto.
BOOTSTRAP_WAIT_SECONDS = 20 * 60.0

STEP_ORDER = [
    "python",
    "environment",
    "dependencies",
    "ytdlp",
    "ffmpeg",
    "server",
    "interface",
]
STEP_LABELS = {
    "python": "Python",
    "environment": "Ambiente local",
    "dependencies": "Dependências",
    "ytdlp": "yt-dlp",
    "ffmpeg": "FFmpeg",
    "server": "Servidor local",
    "interface": "Interface",
}


def _default_steps() -> dict[str, dict[str, str]]:
    return {key: {"label": STEP_LABELS[key], "state": "pending", "detail": ""} for key in STEP_ORDER}


class StartupState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.booting = False
        self.ready = False
        self.error = False
        self.stage = "AGUARDANDO"
        self.message = "Preparando inicialização..."
        self.progress = 0
        self.app_url = APP_URL
        self.steps = _default_steps()
        self.logs: list[str] = []
        self.server_pid: int | None = None
        self.can_change_port = False
        self.screen_loaded = False
        self.ready_at = 0.0
        self.ready_read_at = 0.0

    def reset_for_retry(self) -> None:
        with self.lock:
            self.booting = True
            self.ready = False
            self.error = False
            self.can_change_port = False
            self.server_pid = None
            self.ready_read_at = 0.0
            self.stage = "INICIALIZANDO"
            self.message = "Preparando o VARISPEED..."
            self.progress = 0
            self.steps = _default_steps()
            self.logs = []

    def log(self, text: str) -> None:
        clean = str(text).rstrip()
        if not clean:
            return
        stamp = time.strftime("%H:%M:%S")
        line = f"[{stamp}] {clean}"
        with self.lock:
            self.logs.append(line)
            self.logs = self.logs[-80:]
        try:
            LOG_DIR.mkdir(parents=True, exist_ok=True)
            with LOG_FILE.open("a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        except OSError:
            pass

    def set_stage(self, stage: str, message: str) -> None:
        with self.lock:
            self.stage = stage.upper()
            self.message = message

    def set_step(self, key: str, state: str, detail: str = "") -> None:
        with self.lock:
            self.steps[key]["state"] = state
            self.steps[key]["detail"] = detail
            completed = sum(1 for k in STEP_ORDER if self.steps[k]["state"] in {"ok", "warn"})
            # O passo ativo representa trabalho real em andamento; a barra só
            # avança quando um marco de inicialização é concluído.
            self.progress = round((completed / len(STEP_ORDER)) * 100)

    def mark_ready(self, message: str = "Sistema pronto.") -> None:
        with self.lock:
            self.ready = True
            self.ready_at = time.monotonic()
            self.error = False
            self.booting = False
            self.stage = "SISTEMA PRONTO"
            self.message = message
            self.progress = 100

    def may_retire(self, wait: float) -> bool:
        """A tela já pode fechar? Só depois de a página saber que o app está pronto."""
        with self.lock:
            now = time.monotonic()
            if not self.ready:
                return False
            if self.ready_read_at:
                return now - self.ready_read_at >= TRANSITION_SECONDS
            return now - self.ready_at >= (SCREEN_LIMIT_SECONDS if self.screen_loaded else wait)

    def note_ready_read(self) -> None:
        """A página recebeu o aviso de que o app está pronto."""
        with self.lock:
            if self.ready and not self.ready_read_at:
                self.ready_read_at = time.monotonic()

    def mark_error(self, message: str, *, can_change_port: bool = False) -> None:
        with self.lock:
            self.ready = False
            self.error = True
            self.can_change_port = can_change_port
            self.booting = False
            self.stage = "FALHA NA INICIALIZAÇÃO"
            self.message = message

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            return {
                "booting": self.booting,
                "ready": self.ready,
                "error": self.error,
                "stage": self.stage,
                "message": self.message,
                "progress": self.progress,
                "app_url": self.app_url,
                "steps": [dict(key=k, **self.steps[k]) for k in STEP_ORDER],
                "logs": list(self.logs[-36:]),
                "server_pid": self.server_pid,
                "can_change_port": self.can_change_port,
            }


STATE = StartupState()
BOOT_LOCK = threading.Lock()
# Só endereços deste computador: um proxy configurado no sistema responderia no
# lugar do VARISPEED, e o servidor pareceria nunca ter subido.
LOCAL_HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))
APP_PROCESS: subprocess.Popen[Any] | None = None


def _use_port(port: int) -> None:
    global APP_PORT, APP_URL, HEALTH_URL
    APP_PORT = port
    APP_URL = f"http://{APP_HOST}:{port}/"
    HEALTH_URL = f"{APP_URL}api/health"
    with STATE.lock:
        STATE.app_url = APP_URL


def _choose_port(*, other: bool = False) -> None:
    """Usa a porta em que o VARISPEED já está ou a primeira que ninguém usa.

    Com other, a pessoa pediu outro endereço porque a porta guardada está ocupada.
    """
    choose = port_choice.next_port if other else port_choice.choose
    _use_port(choose(network_prefs.bind_host()))


def _try_lock(handle: IO[bytes]) -> bool:
    """Tenta a trava do sistema operacional, que some junto com o processo que a tinha."""
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        if exc.errno in {errno.EACCES, errno.EAGAIN, errno.EDEADLK}:
            return False
        raise
    return True


def _lock_bootstrap() -> IO[bytes] | None:
    """Uma preparação por vez: dois processos na mesma .venv apagariam o trabalho um do outro.

    Fechar o arquivo devolvido solta a trava. None quer dizer que esta pasta não
    aceita travas, e a abertura segue sem ela.
    """
    path = ytdlp_update.storage_root() / "bootstrap.lock"
    handle: IO[bytes] | None = None
    deadline = time.monotonic() + BOOTSTRAP_WAIT_SECONDS
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = path.open("a+b")
        waiting = False
        while not _try_lock(handle):
            if not waiting:
                waiting = True
                STATE.set_stage("AGUARDANDO OUTRA ABERTURA", "Outra janela já está preparando o VARISPEED.")
                STATE.log("Outra abertura do VARISPEED está em andamento; aguardando.")
            if time.monotonic() > deadline:
                handle.close()
                raise RuntimeError("Outra abertura do VARISPEED não terminou. Reinicie o computador e tente de novo.")
            time.sleep(0.25)
        return handle
    except OSError as exc:
        STATE.log(f"Trava de inicialização indisponível: {exc}")
        if handle is not None:
            handle.close()
        return None


def _http_json(url: str, timeout: float = 0.65) -> dict[str, Any] | None:
    try:
        with LOCAL_HTTP.open(url, timeout=timeout) as response:
            if response.status != 200:
                return None
            return json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError, urllib.error.URLError, json.JSONDecodeError):
        return None


def _http_ok(url: str, timeout: float = 0.65) -> bool:
    try:
        with LOCAL_HTTP.open(url, timeout=timeout) as response:
            return response.status == 200
    except (OSError, urllib.error.URLError):
        return False


def _subprocess_flags() -> dict[str, Any]:
    if os.name == "nt":
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        return {"creationflags": flags}
    return {"start_new_session": True}


def _run(command: list[str], *, stream: bool = False) -> subprocess.CompletedProcess[str]:
    STATE.log("$ " + " ".join(command))
    if not stream:
        result = subprocess.run(
            command,
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            **_subprocess_flags(),
        )
        for line in result.stdout.splitlines()[-30:]:
            STATE.log(line)
        return result

    process = subprocess.Popen(
        command,
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        **_subprocess_flags(),
    )
    captured: list[str] = []
    assert process.stdout is not None
    for line in process.stdout:
        clean = line.rstrip()
        if clean:
            captured.append(clean)
            STATE.log(clean)
            # Pip não fornece um percentual global confiável. Exibimos a linha
            # real mais recente no detalhe, sem inventar porcentagem de download.
            with STATE.lock:
                STATE.steps["dependencies"]["detail"] = clean[-120:]
    code = process.wait()
    return subprocess.CompletedProcess(command, code, "\n".join(captured), "")


def _python_version(python: Path | str) -> tuple[int, int, int] | None:
    result = _run([str(python), "-c", "import sys; print('.'.join(map(str, sys.version_info[:3])))"])
    if result.returncode != 0:
        return None
    try:
        parts = result.stdout.strip().splitlines()[-1].split(".")
        return tuple(int(x) for x in parts[:3])  # type: ignore[return-value]
    except (ValueError, IndexError):
        return None


def _deps_ok() -> tuple[bool, str]:
    if not VENV_PY.exists():
        return False, ""
    code = (
        "import fastapi,uvicorn,yt_dlp; from importlib.metadata import version; "
        "v=tuple(map(int,yt_dlp.version.__version__.split('.')[:3])); "
        "assert v >= (2026,7,4); "
        "assert version('yt-dlp-ejs'); assert version('yt-dlp-getpot-wpc'); "
        "print(yt_dlp.version.__version__)"
    )
    result = _run([str(VENV_PY), "-c", code])
    if result.returncode != 0:
        return False, ""
    version = result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""
    return True, version


def _auto_update_ytdlp(current: str) -> str:
    """Atualiza o yt-dlp no máximo uma vez por dia. Sem rede ou com falha, segue
    com a versão instalada: abrir o app é mais importante que atualizar."""
    prefs = ytdlp_update.load_prefs()
    # As Configurações também consultam a versão e guardam o resultado. Se já se
    # sabe que há uma mais nova, não é preciso esperar a próxima consulta.
    latest = prefs["latest"] if prefs["auto"] and ytdlp_update.is_newer(prefs["latest"], current) else ""
    if not latest:
        if not ytdlp_update.auto_check_due(prefs):
            return current
        STATE.set_step("ytdlp", "active", "Procurando atualização")
        try:
            latest = ytdlp_update.latest_version(prefs["channel"], timeout=4)
        except Exception as exc:  # noqa: BLE001 - offline ou PyPI fora do ar
            STATE.log(f"Consulta de versão do yt-dlp falhou: {exc}")
            return current
        ytdlp_update.save_latest(prefs["channel"], latest)
    if not ytdlp_update.is_newer(latest, current) or not ytdlp_update.may_retry(prefs):
        return current
    try:
        ytdlp_update.save_prefs(tried_at=time.time())
    except OSError as exc:
        STATE.log(f"Não foi possível guardar a tentativa de atualização: {exc}")

    STATE.set_stage("ATUALIZANDO YT-DLP", f"Instalando yt-dlp {latest}...")
    STATE.set_step("ytdlp", "active", f"Atualizando para {latest}")
    ok, output = ytdlp_update.run_upgrade(VENV_PY, prefs["channel"], timeout=240)
    for line in output.splitlines():
        STATE.log(line)
    if not ok:
        STATE.log("Atualização do yt-dlp falhou; seguindo com a versão instalada.")
        return current
    return ytdlp_update.installed_version(VENV_PY) or current


def _start_backend() -> subprocess.Popen[Any]:
    global APP_PROCESS
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    server_log = (LOG_DIR / "server.log").open("a", encoding="utf-8")
    # Só este computador, a menos que o acesso pela rede esteja ligado.
    bind_host = network_prefs.bind_host()
    command = [
        str(VENV_PY),
        "-m",
        "uvicorn",
        "server.main:app",
        "--host",
        bind_host,
        "--port",
        str(APP_PORT),
        "--log-level",
        "warning",
    ]
    STATE.log("$ " + " ".join(command))
    # VARISPEED_MANAGED deixa o servidor se reiniciar sozinho depois de
    # atualizar o yt-dlp, porque o launcher já não estará por perto.
    env = {**os.environ, "VARISPEED_MANAGED": "1", "VARISPEED_BIND_HOST": bind_host, "VARISPEED_PORT": str(APP_PORT)}
    # Node embutido resolve os desafios de JavaScript do YouTube sem instalar nada.
    if BUNDLED_NODE.is_file() and not env.get("VARISPEED_NODE_PATH"):
        env["VARISPEED_NODE_PATH"] = str(BUNDLED_NODE)
    APP_PROCESS = subprocess.Popen(
        command,
        cwd=ROOT,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=server_log,
        stderr=subprocess.STDOUT,
        **_subprocess_flags(),
    )
    with STATE.lock:
        STATE.server_pid = APP_PROCESS.pid
    return APP_PROCESS


def _is_current(health: dict[str, Any]) -> bool:
    """O servidor em execução é da mesma versão que está no disco?"""
    return health.get("build") == app_version.fingerprint(ROOT)


def _stop_stale_backend() -> bool:
    """Desliga um servidor de versão anterior e espera a porta liberar."""
    request = urllib.request.Request(f"http://{APP_HOST}:{APP_PORT}/api/system/shutdown", data=b"", method="POST")
    try:
        with LOCAL_HTTP.open(request, timeout=2):  # noqa: S310 - endereço local fixo
            pass
    except Exception as exc:  # noqa: BLE001 - o servidor pode cair antes de responder
        STATE.log(f"Pedido de desligamento: {exc}")
    deadline = time.time() + 10
    while time.time() < deadline:
        if not _http_json(HEALTH_URL, timeout=0.4):
            time.sleep(0.4)  # folga para o sistema liberar a porta
            return True
        time.sleep(0.3)
    return False


def _create_venv() -> None:
    STATE.set_step("environment", "active", "Criando .venv")
    STATE.set_stage("CRIANDO AMBIENTE", "Criando ambiente Python local...")
    result = _run([sys.executable, "-m", "venv", str(VENV_DIR)])
    if result.returncode != 0 or not VENV_PY.exists():
        # Um .venv pela metade seria aceito na próxima abertura.
        shutil.rmtree(VENV_DIR, ignore_errors=True)
        STATE.set_step("environment", "error", "Falha ao criar .venv")
        raise RuntimeError("Não foi possível criar o ambiente Python local.")


def _ensure_pip() -> None:
    """Sem pip o .venv não instala nada: recria uma vez. O pacote pronto fica como está."""
    if PORTABLE or _run([str(VENV_PY), "-m", "pip", "--version"]).returncode == 0:
        return
    STATE.log("Ambiente .venv sem pip; recriando.")
    shutil.rmtree(VENV_DIR, ignore_errors=True)
    _create_venv()
    STATE.set_step("environment", "ok", "Ambiente recriado")


def _bootstrap(other_port: bool = False) -> None:
    # Um "tentar de novo" pode chegar enquanto a tentativa anterior ainda se encerra.
    if not BOOT_LOCK.acquire(timeout=10):
        return
    started_process: subprocess.Popen[Any] | None = None
    install_lock: IO[bytes] | None = None
    try:
        STATE.reset_for_retry()
        STATE.log("VARISPEED launcher iniciado.")
        install_lock = _lock_bootstrap()

        # Nunca abre ao lado de outro programa na mesma porta nem fala com ele.
        _choose_port(other=other_port)
        if APP_PORT != port_choice.DEFAULT_PORT:
            STATE.log(f"VARISPEED na porta {APP_PORT}.")

        # Se o backend já estiver ativo, não cria uma segunda instância.
        existing = _http_json(HEALTH_URL)
        if existing and existing.get("ok") and not _is_current(existing):
            # Versão nova no disco: reiniciar em vez de reaproveitar o servidor
            # antigo, que continuaria com o código e a lista de arquivos de antes.
            STATE.log("O servidor em execução é de uma versão anterior; reiniciando.")
            STATE.set_step("server", "active", "Reiniciando versão anterior")
            if not _stop_stale_backend():
                STATE.set_step("server", "error", "A versão anterior não desligou")
                raise RuntimeError("O VARISPEED anterior não desligou. Feche-o em Configurações → Sistema e tente de novo.")
            existing = None
        if existing and existing.get("ok"):
            if not _http_ok(APP_URL):
                STATE.set_step("server", "ok", "Instância existente")
                STATE.set_step("interface", "error", "GET / falhou")
                raise RuntimeError(f"O VARISPEED já está aberto em {APP_URL}, mas a interface não respondeu.")
            for key in ("python", "environment", "dependencies", "ytdlp", "server", "interface"):
                STATE.set_step(key, "ok", "Instância existente")
            ffmpeg_ok = bool(existing.get("ffmpeg"))
            STATE.set_step("ffmpeg", "ok" if ffmpeg_ok else "warn", "Disponível" if ffmpeg_ok else "Não encontrado no PATH")
            port_choice.confirm(APP_PORT)
            STATE.mark_ready("VARISPEED já estava em execução.")
            STATE.log("Backend já estava ativo; nenhuma nova instância foi criada.")
            return

        STATE.set_stage("VERIFICANDO PYTHON", "Confirmando runtime Python 3.11 ou superior...")
        STATE.set_step("python", "active", "Verificando runtime")
        version = sys.version_info[:3]
        if version < (3, 11):
            STATE.set_step("python", "error", f"Python {platform.python_version()}")
            raise RuntimeError("É necessário Python 3.11 ou superior.")
        STATE.set_step("python", "ok", f"Python {platform.python_version()}")
        STATE.log(f"Python {platform.python_version()} detectado em {sys.executable}")

        STATE.set_stage("PREPARANDO AMBIENTE", "Verificando o ambiente Python local...")
        STATE.set_step("environment", "active", "Verificando .venv")
        venv_version = _python_version(VENV_PY) if VENV_PY.exists() else None
        if PORTABLE:
            if venv_version is None:
                STATE.set_step("environment", "error", "Python embutido não abriu")
                raise RuntimeError("O Python que vem com o VARISPEED não abriu. Baixe o VARISPEED de novo.")
            STATE.log(f"Python embutido em {VENV_PY}")
        elif venv_version is None or venv_version < (3, 11):
            if VENV_DIR.exists():
                STATE.log("Ambiente .venv incompleto/incompatível encontrado; recriando.")
                shutil.rmtree(VENV_DIR, ignore_errors=True)
            _create_venv()
            venv_version = _python_version(VENV_PY)
        STATE.set_step("environment", "ok", f"Python {'.'.join(map(str, venv_version or version))}")

        STATE.set_stage("VERIFICANDO DEPENDÊNCIAS", "Conferindo FastAPI, Uvicorn e yt-dlp...")
        STATE.set_step("dependencies", "active", "Verificando pacotes")
        deps_ok, ytdlp_version = _deps_ok()
        if not deps_ok:
            _ensure_pip()
            STATE.set_stage("INSTALANDO DEPENDÊNCIAS", "Preparando componentes necessários...")
            STATE.set_step("dependencies", "active", "pip install -r server/requirements.txt")
            command = [str(VENV_PY), "-m", "pip", "install", "-r", str(REQ_FILE)]
            if PORTABLE:
                # Uma versão nova extraída por cima da antiga mistura os pacotes das duas.
                command.append("--force-reinstall")
            result = _run(command, stream=True)
            if result.returncode != 0:
                STATE.set_step("dependencies", "error", "Falha no pip")
                raise RuntimeError(
                    "Não foi possível instalar o que falta. Confira a internet e abra o VARISPEED de novo.")
            deps_ok, ytdlp_version = _deps_ok()
            if not deps_ok:
                STATE.set_step("dependencies", "error", "Pacotes não validaram")
                raise RuntimeError("As dependências foram instaladas, mas não passaram na validação.")
        STATE.set_step("dependencies", "ok", "FastAPI / Uvicorn prontos")

        STATE.set_stage("VERIFICANDO YT-DLP", "Validando o importador de mídia...")
        STATE.set_step("ytdlp", "active", "Consultando versão")
        if not ytdlp_version:
            ok, ytdlp_version = _deps_ok()
            if not ok:
                STATE.set_step("ytdlp", "error", "Não disponível")
                raise RuntimeError("yt-dlp não está disponível no ambiente local.")
        ytdlp_version = _auto_update_ytdlp(ytdlp_version)
        STATE.set_step("ytdlp", "ok", f"yt-dlp {ytdlp_version}")

        STATE.set_stage("VERIFICANDO FFMPEG", "Procurando suporte opcional a formatos adicionais...")
        STATE.set_step("ffmpeg", "active", "Procurando no PATH")
        ffmpeg_path = shutil.which("ffmpeg")
        if ffmpeg_path:
            STATE.set_step("ffmpeg", "ok", "Disponível")
            STATE.log(f"FFmpeg encontrado: {ffmpeg_path}")
        else:
            STATE.set_step("ffmpeg", "warn", "Opcional — não encontrado")
            STATE.log("Aviso: FFmpeg não foi encontrado no PATH; alguns links podem exigir FFmpeg.")

        if not port_choice.is_free(APP_PORT, network_prefs.bind_host()):
            # Outro programa pode ter ocupado a porta enquanto o pip rodava.
            _choose_port(other=other_port)
        STATE.set_stage("INICIANDO SERVIDOR", "Subindo o backend local do VARISPEED...")
        STATE.set_step("server", "active", f"{APP_HOST}:{APP_PORT}")
        process = _start_backend()
        started_process = process
        deadline = time.monotonic() + 35
        health: dict[str, Any] | None = None
        while time.monotonic() < deadline:
            if process.poll() is not None:
                STATE.set_step("server", "error", f"Processo encerrou ({process.returncode})")
                raise RuntimeError("O servidor local encerrou durante a inicialização. Veja logs/server.log.")
            health = _http_json(HEALTH_URL, timeout=0.8)
            if health and health.get("ok"):
                break
            time.sleep(0.25)
        else:
            STATE.set_step("server", "error", "Timeout ao responder")
            raise RuntimeError("O servidor local não respondeu dentro do tempo esperado.")
        STATE.set_step("server", "ok", f"PID {process.pid}")

        STATE.set_stage("CARREGANDO INTERFACE", "Verificando os arquivos do aplicativo...")
        STATE.set_step("interface", "active", "GET /")
        if not _http_ok(APP_URL, timeout=1.2):
            STATE.set_step("interface", "error", "Interface não respondeu")
            raise RuntimeError("O backend iniciou, mas a interface não pôde ser carregada.")
        STATE.set_step("interface", "ok", "Interface disponível")

        port_choice.confirm(APP_PORT)
        STATE.mark_ready("Todos os componentes essenciais estão prontos.")
        STATE.log("Inicialização concluída. Interface pronta para uso.")
    except Exception as exc:
        # Se esta tentativa criou um backend que não chegou a ficar utilizável,
        # encerra somente esse processo antes de permitir retry. Nunca mata uma
        # instância preexistente detectada no começo do bootstrap.
        if started_process is not None and started_process.poll() is None:
            try:
                started_process.terminate()
                started_process.wait(timeout=3)
            except Exception:
                try:
                    started_process.kill()
                except Exception:
                    pass
        STATE.log(f"ERRO: {exc}")
        STATE.log(traceback.format_exc())
        STATE.mark_error(str(exc), can_change_port=isinstance(exc, port_choice.LibraryPortTakenError))
    finally:
        if install_lock is not None:
            install_lock.close()
        BOOT_LOCK.release()


def _retry(*, other_port: bool = False) -> bool:
    with STATE.lock:
        if STATE.booting or (other_port and not STATE.can_change_port):
            return False
        STATE.reset_for_retry()
    threading.Thread(target=_bootstrap, args=(other_port,), name="varispeed-bootstrap-retry", daemon=True).start()
    return True


def _is_this_computer(host_header: str) -> bool:
    """A tela só atende por localhost ou 127.0.0.1; o domínio de um site fica de fora."""
    name = network_prefs.host_name(host_header)
    try:
        return name == "localhost" or ipaddress.ip_address(name).is_loopback
    except ValueError:
        return False


class StartupHandler(BaseHTTPRequestHandler):
    server_version = "VARISPEEDStartup/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_bytes(self, data: bytes, content_type: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def _send_file(self, path: Path, content_type: str) -> None:
        try:
            data = path.read_bytes()
        except OSError:
            self._send_bytes(b"not found", "text/plain; charset=utf-8", HTTPStatus.NOT_FOUND)
            return
        self._send_bytes(data, content_type)

    def _refuse_unknown_host(self) -> bool:
        if _is_this_computer(self.headers.get("Host") or ""):
            return False
        self._send_bytes(b"misdirected request", "text/plain; charset=utf-8", HTTPStatus.MISDIRECTED_REQUEST)
        return True

    def do_GET(self) -> None:  # noqa: N802
        if self._refuse_unknown_host():
            return
        path, _, query = self.path.partition("?")
        if path in {"/", "/startup.html"}:
            with STATE.lock:
                STATE.screen_loaded = True
            self._send_file(ROOT / "startup.html", "text/html; charset=utf-8")
            return
        if path == "/startup.css":
            self._send_file(ROOT / "startup.css", "text/css; charset=utf-8")
            return
        if path == "/startup.js":
            self._send_file(ROOT / "startup.js", "application/javascript; charset=utf-8")
            return
        if path == "/motion.js":
            self._send_file(ROOT / "motion.js", "application/javascript; charset=utf-8")
            return
        if path == "/dots.js":
            self._send_file(ROOT / "dots.js", "application/javascript; charset=utf-8")
            return
        if path == "/assets/favicon.png":
            self._send_file(ROOT / "assets" / "favicon.png", "image/png")
            return
        if path in {"/assets/fonts/space-grotesk.woff2", "/assets/fonts/jetbrains-mono.woff2"}:
            self._send_file(ROOT / path.lstrip("/"), "font/woff2")
            return
        if path == "/status":
            state = STATE.snapshot()
            body = json.dumps(state, ensure_ascii=False).encode("utf-8")
            self._send_bytes(body, "application/json; charset=utf-8")
            # Só a página conta como leitura; outro launcher também consulta aqui.
            if state["ready"] and query == "screen=1":
                STATE.note_ready_read()
            return
        self._send_bytes(b"not found", "text/plain; charset=utf-8", HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:  # noqa: N802
        if self._refuse_unknown_host():
            return
        path = self.path.split("?", 1)[0]
        if path in {"/retry", "/other-address"}:
            # Só a própria tela de inicialização pode pedir para tentar de novo;
            # um site qualquer no navegador não dispara venv, pip e servidor.
            origin = (self.headers.get("Origin") or "").rstrip("/").lower()
            if origin not in {"", f"http://{STARTUP_HOST}:{STARTUP_PORT}", f"http://localhost:{STARTUP_PORT}"}:
                self._send_bytes(b"forbidden", "text/plain; charset=utf-8", HTTPStatus.FORBIDDEN)
                return
            started = _retry(other_port=path == "/other-address")
            body = json.dumps({"ok": True, "started": started}).encode("utf-8")
            self._send_bytes(body, "application/json; charset=utf-8")
            return
        self._send_bytes(b"not found", "text/plain; charset=utf-8", HTTPStatus.NOT_FOUND)


def _running_launcher() -> dict[str, Any] | None:
    """Estado de outro launcher do VARISPEED que já está com a tela aberta."""
    data = _http_json(f"http://{STARTUP_HOST}:{STARTUP_PORT}/status", timeout=0.35)
    return data if isinstance(data, dict) and isinstance(data.get("steps"), list) and "stage" in data else None


class StartupServer(ThreadingHTTPServer):
    # No Windows, reutilizar endereço deixaria abrir em cima de outro programa.
    allow_reuse_address = os.name != "nt"


def _startup_server() -> StartupServer | None:
    try:
        if port_choice.is_free(STARTUP_PORT):
            return StartupServer((STARTUP_HOST, STARTUP_PORT), StartupHandler)
    except OSError:
        pass
    return None


def _claim_startup_screen() -> tuple[StartupServer | None, dict[str, Any] | None]:
    """Abre a tela na porta 8764 ou devolve o estado do launcher que já a abriu.

    Com dois cliques seguidos, o segundo pode encontrar a porta ocupada antes de o
    primeiro responder. Por isso ele insiste um pouco, e só usa uma porta
    qualquer se a 8764 for mesmo de outro programa.
    """
    global STARTUP_PORT, STARTUP_URL
    deadline = time.monotonic() + SCREEN_CLAIM_SECONDS
    while True:
        if server := _startup_server():
            return server, None
        if status := _running_launcher():
            return None, status
        if time.monotonic() >= deadline:
            break
        time.sleep(0.15)
    server = StartupServer((STARTUP_HOST, 0), StartupHandler)
    STARTUP_PORT = server.server_address[1]
    STARTUP_URL = f"http://{STARTUP_HOST}:{STARTUP_PORT}/"
    return server, None


def _serves_current_app(url: str) -> bool:
    health = _http_json(f"{url}api/health", timeout=0.45)
    # Um servidor antigo passa pela tela de inicialização, que o reinicia.
    return port_choice.is_varispeed(health) and _is_current(health or {}) and _http_ok(url, timeout=0.55)


def _join_running_launcher(status: dict[str, Any]) -> None:
    """Segundo clique: aproveita a tela, ou o app, do launcher que já está aberto."""
    app_url = str(status.get("app_url") or "")
    if status.get("ready"):
        if app_url.startswith(f"http://{APP_HOST}:") and _serves_current_app(app_url):
            webbrowser.open(app_url, new=1)
            return
        # O app foi desligado depois de pronto: pede para aquele launcher abrir de novo.
        request = urllib.request.Request(f"{STARTUP_URL}retry", data=b"", method="POST")
        try:
            with LOCAL_HTTP.open(request, timeout=2):  # noqa: S310 - endereço local fixo
                pass
        except OSError:
            pass
    webbrowser.open(STARTUP_URL, new=1)


def _open_running_app() -> bool:
    """App já pronto e da mesma versão: abre direto, sem tela."""
    try:
        port = port_choice.fixed_port() or port_choice.saved_port()
    except port_choice.PortBusyError:
        return False  # a tela de inicialização mostra o motivo
    if not _serves_current_app(f"http://{APP_HOST}:{port}/"):
        return False
    _use_port(port)
    port_choice.confirm(port)
    STATE.mark_ready("VARISPEED já estava em execução.")
    webbrowser.open(APP_URL, new=1)
    return True


def main() -> int:
    server, status = _claim_startup_screen()
    if server is None:
        _join_running_launcher(status or {})
        return 0

    # A tela responde antes das consultas demoradas, para um segundo clique achá-la.
    threading.Thread(target=server.serve_forever, args=(0.25,), name="varispeed-startup", daemon=True).start()
    try:
        wait = LATE_CLICK_SECONDS
        if not _open_running_app():
            wait = SCREEN_LIMIT_SECONDS
            threading.Thread(target=_bootstrap, name="varispeed-bootstrap", daemon=True).start()
            webbrowser.open(STARTUP_URL, new=1)
        # Em erro, a tela continua aberta para mostrar detalhes e tentar de novo.
        while not STATE.may_retire(wait):
            time.sleep(0.25)
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
