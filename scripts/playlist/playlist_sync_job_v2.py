#!/usr/bin/env python3
"""Tache de synchronisation V2, initialement limitee a test."""

import fcntl
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE = Path("/home/kxsbpi/reveil")
SCRIPTS = BASE / "scripts/playlist"
STATE = BASE / "state/playlist_sync_test_v2.json"
LOCK = Path("/tmp/maison_sonore_sync_job_v2.lock")


def now():
    return datetime.now(timezone.utc).isoformat()


def save(status, phase, error=None):
    STATE.parent.mkdir(parents=True, exist_ok=True)

    previous = {}
    if STATE.is_file():
        try:
            previous = json.loads(
                STATE.read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            pass

    data = {
        "playlist_id": "test",
        "status": status,
        "phase": phase,
        "pid": os.getpid(),
        "started_at": (
            previous.get("started_at")
            if status not in {"running_initial"}
            else now()
        ),
        "finished_at": (
            now() if status in {"success", "error"} else None
        ),
        "error": error,
    }

    if status == "running_initial":
        data["status"] = "running"

    temp = STATE.with_name(
        f".{STATE.name}.{os.getpid()}.tmp"
    )

    temp.write_text(
        json.dumps(data, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    os.replace(temp, STATE)


def execute(command):
    process = subprocess.Popen(
        command,
        cwd=BASE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    output = []

    for line in process.stdout:
        line = line.rstrip()
        print(line, flush=True)
        output.append(line)

    code = process.wait()

    if code != 0:
        raise RuntimeError(
            f"Commande echouee ({code}): "
            + " | ".join(output[-5:])[-900:]
        )

    return output


def run():
    save("running_initial", "Inventaire et cache audio")

    lines = execute([
        sys.executable,
        str(SCRIPTS / "stage_mirror_v2.py"),
        "--playlist", "test",
    ])

    stages = [
        line.split("Miroir provisoire : ", 1)[1]
        for line in lines
        if line.startswith("Miroir provisoire : ")
    ]

    if not stages:
        raise RuntimeError("Chemin du miroir provisoire absent")

    stage = Path(stages[-1])

    expected_parent = (
        Path.home()
        / ".local/share/maison-sonore/mirror-stage"
    )

    if (
        not stage.is_dir()
        or stage.is_symlink()
        or stage.parent.resolve() != expected_parent.resolve()
        or not stage.name.startswith("test-")
    ):
        raise RuntimeError("Miroir provisoire inattendu")

    save("running", "Analyse loudness")

    execute([
        sys.executable,
        str(SCRIPTS / "analyze_stage_mirror_v2.py"),
        "--stage", str(stage),
    ])

    save("running", "Publication")

    execute([
        sys.executable,
        str(SCRIPTS / "publish_mirror_v2.py"),
        "--stage", str(stage),
        "--apply",
    ])

    save("success", "Synchronisation terminee")


def main():
    with LOCK.open("a+") as handle:
        try:
            fcntl.flock(
                handle,
                fcntl.LOCK_EX | fcntl.LOCK_NB,
            )
        except BlockingIOError:
            print("Synchronisation deja en cours", flush=True)
            return 2

        try:
            run()
            print("SYNC V2 : SUCCES", flush=True)
            return 0
        except Exception as exc:
            save("error", "Echec", str(exc))
            print(f"SYNC V2 : ERREUR : {exc}", flush=True)
            return 1


if __name__ == "__main__":
    raise SystemExit(main())
