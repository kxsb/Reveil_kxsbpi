#!/usr/bin/env python3
"""Synchronisation quotidienne des playlists activees."""

import fcntl
import json
import subprocess
import sys
from datetime import datetime
from pathlib import Path

BASE = Path("/home/kxsbpi/reveil")
CONFIG = BASE / "config/playlists.json"
RUNNER = BASE / "scripts/playlist/playlist_sync_multi_v2.py"
LOCK = Path("/tmp/maison_sonore_auto_sync_v2.lock")


def in_use(folder):
    prefix = (str(folder).rstrip("/") + "/").encode()

    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit():
            continue

        try:
            if (proc / "comm").read_text().strip() != "mpv":
                continue

            args = (proc / "cmdline").read_bytes().split(b"\0")

            if any(prefix in arg for arg in args):
                return True

        except FileNotFoundError:
            continue
        except PermissionError:
            return True

    return False


def main():
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    playlists = config.get("playlists", {})

    print(
        "=== AUTO SYNC V2 ===",
        datetime.now().isoformat(),
        flush=True,
    )

    failures = 0

    for pid, cfg in playlists.items():
        if cfg.get("auto_sync", pid == "reveil") is not True:
            print(f"{pid}: auto desactive", flush=True)
            continue

        folder = Path(cfg["output_dir"])

        if in_use(folder):
            print(f"{pid}: reporte, lecture MPV active", flush=True)
            continue

        print(f"{pid}: synchronisation", flush=True)

        result = subprocess.run(
            [
                sys.executable,
                "-u",
                str(RUNNER),
                "--playlist",
                pid,
            ],
            cwd=BASE,
        )

        if result.returncode:
            failures += 1
            print(
                f"{pid}: echec ou synchronisation concurrente "
                f"({result.returncode})",
                flush=True,
            )
        else:
            print(f"{pid}: OK", flush=True)

    print("=== FIN AUTO SYNC V2 ===", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    with LOCK.open("a+") as lock:
        try:
            fcntl.flock(
                lock,
                fcntl.LOCK_EX | fcntl.LOCK_NB,
            )
        except BlockingIOError:
            raise SystemExit("Planificateur deja actif")

        raise SystemExit(main())
