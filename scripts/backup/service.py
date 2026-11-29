"""Run the optional read-only HTTP panel alongside the existing backup scheduler."""

import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def run():
    from panel import PanelConfig

    # Validate before starting either child, so bad credentials fail visibly.
    PanelConfig()
    directory = Path(__file__).resolve().parent
    backup_env = {key: value for key, value in os.environ.items() if not key.startswith("PANEL_")}
    backup_env["PANEL_ENABLED"] = "false"
    panel_env = dict(os.environ, BACKUP_CACHE_DIR="/panel-cache", BACKUP_TEMP_DIR="/panel-cache")
    panel_env.pop("BACKUP_DB_PASSWORD", None)
    panel_env.pop("BACKUP_DB_PASSWORD_FILE", None)
    children = []
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    previous = {sig: signal.signal(sig, stop) for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        children.append(subprocess.Popen([sys.executable, str(directory / "panel.py")], env=panel_env))
        children.append(subprocess.Popen([sys.executable, str(directory / "runner.py"), "run"], env=backup_env))
        while not stopping:
            if any(child.poll() is not None for child in children):
                print("Backup scheduler or read-only panel exited; restarting the service", file=sys.stderr, flush=True)
                return 1
            time.sleep(0.5)
        return 0
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        deadline = time.monotonic() + 20
        for child in children:
            try:
                child.wait(timeout=max(0.1, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        for sig, handler in previous.items():
            signal.signal(sig, handler)
