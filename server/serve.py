"""Sobe o servidor com o terminal aberto (start-tempo.bat e start-tempo.sh).

Uso: python -m server.serve
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from server import app_version, network_prefs, port_choice


def main() -> int:
    host = network_prefs.bind_host()
    try:
        port = port_choice.choose(host)
    except port_choice.LibraryPortTakenError as exc:
        print(f"[VARISPEED] ERRO: {exc}")
        print("[VARISPEED] Para abrir em outro endereço, defina VARISPEED_PORT com o número de outra porta.")
        return 1
    except port_choice.PortBusyError as exc:
        print(f"[VARISPEED] ERRO: {exc}")
        return 1
    if not port_choice.is_free(port, host):
        port_choice.confirm(port)
        print(f"[VARISPEED] Já está aberto em http://127.0.0.1:{port}/")
        try:
            running = port_choice.health(port)
        except OSError:
            running = None
        current = app_version.fingerprint(Path(__file__).resolve().parent.parent)
        if isinstance(running, dict) and running.get("build") != current:
            print("[VARISPEED] É uma versão anterior. Desligue em Configurações > Sistema e rode este comando de novo.")
            return 1
        return 0
    print(f"\n[VARISPEED] Local: http://127.0.0.1:{port}/")
    if network_prefs.listens_on_lan(host):
        print("[VARISPEED] Acesso de outros aparelhos da rede: ligado.")
    print("[VARISPEED] Ctrl+C encerra o servidor.\n", flush=True)

    import uvicorn  # depois da mensagem: importar o servidor demora

    port_choice.confirm(port)
    # O servidor lê o próprio endereço destas variáveis.
    os.environ["VARISPEED_PORT"] = str(port)
    os.environ["VARISPEED_BIND_HOST"] = host
    # Ctrl+C não espera um download inteiro terminar.
    uvicorn.run("server.main:app", host=host, port=port, timeout_graceful_shutdown=2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
