#!/usr/bin/env python3
"""Synchronisation V2 en arriere-plan, une playlist a la fois."""

import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE = Path("/home/kxsbpi/reveil")
SCRIPTS = BASE / "scripts/playlist"
CONFIG = BASE / "config/playlists.json"
LOCK = Path("/tmp/maison_sonore_sync_job_v2.lock")
STAGES = Path.home() / ".local/share/maison-sonore/mirror-stage"


def now():
    return datetime.now(timezone.utc).isoformat()


def save(state_file, data):
    state_file.parent.mkdir(parents=True, exist_ok=True)
    temp = state_file.with_name(
        f".{state_file.name}.{os.getpid()}.tmp"
    )
    try:
        with temp.open("w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, state_file)
    finally:
        temp.unlink(missing_ok=True)


def command(args):
    process = subprocess.Popen(
        args,
        cwd=BASE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    lines = []

    for line in process.stdout:
        line = line.rstrip()
        print(line, flush=True)
        lines.append(line)

    code = process.wait()

    if code:
        raise RuntimeError(
            f"Commande echouee ({code}) : "
            + " | ".join(lines[-5:])[-900:]
        )

    return lines


def run(playlist_id):
    state_file = (
        BASE / "state" / f"playlist_sync_{playlist_id}_v2.json"
    )

    started = now()

    def status(value, phase, error=None):
        save(state_file, {
            "playlist_id": playlist_id,
            "status": value,
            "phase": phase,
            "pid": os.getpid(),
            "started_at": started,
            "finished_at": now() if value != "running" else None,
            "error": error,
        })

    try:
        status("running", "Preparation du miroir")

        lines = command([
            sys.executable,
            "-u",
            str(SCRIPTS / "stage_mirror_v2.py"),
            "--playlist", playlist_id,
        ])

        paths = [
            line.split("Miroir provisoire : ", 1)[1]
            for line in lines
            if line.startswith("Miroir provisoire : ")
        ]

        if not paths:
            raise RuntimeError("Miroir provisoire introuvable")

        stage = Path(paths[-1])

        if (
            stage.is_symlink()
            or not stage.is_dir()
            or stage.parent.resolve() != STAGES.resolve()
            or not stage.name.startswith(playlist_id + "-")
        ):
            raise RuntimeError("Chemin du miroir invalide")

        status("running", "Analyse loudness")

        command([
            sys.executable,
            "-u",
            str(SCRIPTS / "analyze_stage_mirror_v2.py"),
            "--stage", str(stage),
        ])

        status("running", "Publication")

        command([
            sys.executable,
            "-u",
            str(SCRIPTS / "publish_mirror_v2.py"),
            "--stage", str(stage),
            "--apply",
        ])

        status("success", "Synchronisation terminee")
        print("SYNC V2 : SUCCES", flush=True)
        return 0

    except Exception as exc:
        status("error", "Echec", str(exc))
        print(f"SYNC V2 : ERREUR : {exc}", flush=True)
        return 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--playlist", required=True)
    args = parser.parse_args()

    playlist_id = args.playlist

    if not re.fullmatch(r"[a-z0-9_-]{2,40}", playlist_id):
        parser.error("Identifiant invalide")

    config = json.loads(CONFIG.read_text(encoding="utf-8"))

    if playlist_id not in config.get("playlists", {}):
        parser.error("Playlist inconnue")

    with LOCK.open("a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Une synchronisation V2 est deja en cours")
            return 2

        return run(playlist_id)


if __name__ == "__main__":
    raise SystemExit(main())
