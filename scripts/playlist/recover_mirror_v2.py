#!/usr/bin/env python3
"""Recuperation d'une publication interrompue. Playlist test uniquement."""

import argparse
import fcntl
import hashlib
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

HOME = Path("/home/kxsbpi")

LIVE_BACKUPS = HOME / ".local/share/maison-sonore/mirror-backups/test"
LIVE_TARGET = HOME / "music/playlists/test"
LIVE_INDEX = HOME / "reveil/data/loudness_test.json"
LIVE_LOCK = Path("/tmp/maison_sonore_player.lock")


def fail(message):
    raise RuntimeError(message)


def digest_tree(folder):
    result = {}

    for p in folder.rglob("*"):
        if p.is_symlink():
            fail(f"Lien symbolique inattendu : {p}")

        if p.is_file():
            h = hashlib.sha256()

            with p.open("rb") as stream:
                for block in iter(
                    lambda: stream.read(1024 * 1024), b""
                ):
                    h.update(block)

            result[p.relative_to(folder).as_posix()] = h.hexdigest()

    return result


def atomic_json(path, obj):
    fd, name = tempfile.mkstemp(
        prefix=".journal-", dir=path.parent
    )

    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(obj, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())

        os.replace(name, path)

    finally:
        if os.path.exists(name):
            os.unlink(name)


def restore_index(source, target):
    fd, name = tempfile.mkstemp(
        prefix=".restore-index-", dir=target.parent
    )

    try:
        with os.fdopen(fd, "wb") as output, source.open("rb") as inp:
            shutil.copyfileobj(inp, output)
            output.flush()
            os.fsync(output.fileno())

        os.replace(name, target)

    finally:
        if os.path.exists(name):
            os.unlink(name)


def check_player(target):
    prefix = (str(target) + "/").encode()

    for process in Path("/proc").iterdir():
        if not process.name.isdecimal():
            continue

        try:
            if (process / "comm").read_text().strip() != "mpv":
                continue

            args = (process / "cmdline").read_bytes().split(b"\0")

        except FileNotFoundError:
            continue
        except PermissionError:
            fail("Impossible d'inspecter MPV")

        if any(prefix in arg for arg in args):
            fail(
                f"Restauration interdite : MPV "
                f"{process.name} utilise test"
            )


def recover(backups, target, index, apply):
    if any(p.is_symlink() for p in (backups, target, index)):
        fail("Lien symbolique interdit")

    if not backups.is_dir():
        print("Aucune sauvegarde de publication")
        return

    pending = []

    for journal in sorted(backups.glob("*/transaction.json")):
        if journal.is_symlink() or journal.parent.is_symlink():
            fail("Journal symbolique interdit")

        data = json.loads(journal.read_text(encoding="utf-8"))
        status = data.get("status")

        if status in {"completed", "rolled_back"}:
            continue

        if status not in {"preparing", "publishing", "recovering"}:
            fail(f"Statut inconnu : {status}")

        if (
            data.get("target") != str(target)
            or data.get("index") != str(index)
            or data.get("backup") != str(journal.parent)
        ):
            fail("Chemins de transaction inattendus")

        pending.append((journal, data))

    print(f"Transactions inachevees : {len(pending)}")

    if len(pending) > 1:
        fail("Plusieurs transactions en attente : controle manuel requis")

    if not pending:
        return

    journal, data = pending[0]

    backup = journal.parent
    previous = backup / "previous-playlist"
    previous_index = backup / "previous-index.json"
    quarantine = backup / "interrupted-release"

    print(f"Etat : {data['status']}")
    print(f"Sauvegarde : {backup}")

    if previous_index.is_symlink() or not previous_index.is_file():
        fail("Ancien index indisponible")

    if data["status"] == "preparing":
        if (
            previous.exists()
            or not target.is_dir()
            or not index.is_file()
            or previous_index.read_bytes() != index.read_bytes()
        ):
            fail("Etat preparing inattendu : controle manuel requis")

        print("Preparation interrompue avant publication")

        if apply:
            data["status"] = "rolled_back"
            data["recovered_at"] = datetime.now(
                timezone.utc
            ).isoformat()
            atomic_json(journal, data)

        return

    if previous.is_symlink() or not previous.is_dir():
        fail("Ancien miroir indisponible")

    if quarantine.is_symlink() or (
        quarantine.exists() and not quarantine.is_dir()
    ):
        fail("Quarantaine invalide")

    if target.exists() and not target.is_dir():
        fail("Cible invalide")

    if not target.parent.is_dir() or not index.parent.is_dir():
        fail("Dossiers cibles indisponibles")

    if previous.stat().st_dev != target.parent.stat().st_dev:
        fail("Volumes differents")

    restored = (
        target.is_dir()
        and digest_tree(target) == digest_tree(previous)
    )

    if quarantine.exists() and target.exists() and not restored:
        fail("Etat contradictoire : cible et quarantaine presentes")

    print("Ancien miroir recuperable : oui")
    print("Ancien index recuperable : oui")
    print(f"Miroir deja restaure : {'oui' if restored else 'non'}")

    if not apply:
        print("MODE SIMULATION : aucune modification")
        return

    data["status"] = "recovering"
    atomic_json(journal, data)

    if not restored:
        if target.exists():
            if quarantine.exists():
                fail("Quarantaine deja presente")

            target.rename(quarantine)

        temp = Path(tempfile.mkdtemp(
            prefix=".test-restore-",
            dir=target.parent,
        ))

        try:
            shutil.rmtree(temp)
            shutil.copytree(previous, temp)

            if digest_tree(temp) != digest_tree(previous):
                fail("Copie de restauration incoherente")

            temp.rename(target)

        finally:
            if temp.exists():
                shutil.rmtree(temp)

    restore_index(previous_index, index)

    data["status"] = "rolled_back"
    data["recovered_at"] = datetime.now(
        timezone.utc
    ).isoformat()

    atomic_json(journal, data)

    print("RECUPERATION TERMINEE")
    print("Ancien miroir et ancien index restaures")
    print(f"Version interrompue conservee : {quarantine}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)

    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--sandbox-root", type=Path)

    args = parser.parse_args()

    if args.sandbox_root:
        root = args.sandbox_root.resolve()

        if root == Path("/tmp") or Path("/tmp") not in root.parents:
            parser.error("Sandbox doit etre un sous-dossier de /tmp")

        backups = root / "backups"
        target = root / "music/playlists/test"
        index = root / "data/loudness_test.json"
        lock_file = root / "player.lock"

    else:
        backups = LIVE_BACKUPS
        target = LIVE_TARGET
        index = LIVE_INDEX
        lock_file = LIVE_LOCK

    with lock_file.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)

        check_player(target)
        recover(backups, target, index, args.apply)


if __name__ == "__main__":
    main()
