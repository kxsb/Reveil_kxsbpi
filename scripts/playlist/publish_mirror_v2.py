#!/usr/bin/env python3
"""Publication controlee d'un miroir. Version initiale : test uniquement."""

import argparse
import fcntl
import json
import math
import os
import re
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

BASE = Path("/home/kxsbpi/reveil")
MUSIC = Path("/home/kxsbpi/music")
STAGES = Path("/home/kxsbpi/.local/share/maison-sonore/mirror-stage")
BACKUPS = Path("/home/kxsbpi/.local/share/maison-sonore/mirror-backups/test")

TARGET = MUSIC / "playlists/test"
INDEX = BASE / "data/loudness_test.json"
CONFIG = BASE / "config/playlists.json"
PLAYER_LOCK = Path("/tmp/maison_sonore_player.lock")

AUDIO_EXT = {
    ".webm", ".m4a", ".opus", ".mp3", ".aac",
    ".ogg", ".oga", ".flac", ".wav",
}

ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
PLAYLIST_RE = re.compile(r"^[a-z0-9_-]{2,40}$")
PLAYLIST_ID = "test"


def fail(message):
    raise RuntimeError(message)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path, value):
    temp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with temp.open("w", encoding="utf-8") as stream:
            json.dump(value, stream, indent=2, ensure_ascii=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


# MIRROR_MULTI_PLAYLIST_V2_006
def configure_from_stage(stage):
    global PLAYLIST_ID, TARGET, INDEX, BACKUPS

    if stage.is_symlink() or not stage.is_dir():
        fail("Miroir provisoire invalide")

    if stage.parent.resolve() != STAGES.resolve():
        fail("Miroir hors du dossier autorise")

    manifest_file = stage / ".mirror_manifest.json"

    if manifest_file.is_symlink():
        fail("Manifest symbolique interdit")

    manifest = read_json(manifest_file)
    playlist_id = manifest.get("playlist_id")

    if (
        not isinstance(playlist_id, str)
        or not PLAYLIST_RE.fullmatch(playlist_id)
        or not stage.name.startswith(playlist_id + "-")
    ):
        fail("Identifiant de playlist invalide")

    config = read_json(CONFIG)
    playlist = config.get("playlists", {}).get(playlist_id)

    if not isinstance(playlist, dict):
        fail("Playlist inconnue dans la configuration")

    if playlist_id == "reveil":
        target = MUSIC / "reveil"
        index = BASE / "data/loudness_index.json"
    else:
        target = MUSIC / "playlists" / playlist_id
        index = BASE / "data" / f"loudness_{playlist_id}.json"

    if (
        Path(playlist.get("output_dir", "")) != target
        or Path(playlist.get("loudness_file", "")) != index
    ):
        fail("Chemins de playlist incompatibles")

    PLAYLIST_ID = playlist_id
    TARGET = target
    INDEX = index
    BACKUPS = (
        Path.home()
        / ".local/share/maison-sonore/mirror-backups"
        / playlist_id
    )


def validate(stage):
    if stage.is_symlink() or not stage.is_dir():
        fail("Stage absent ou lien symbolique")

    if stage.parent.resolve() != STAGES.resolve():
        fail("Stage en dehors du dossier autorise")

    if not stage.name.startswith(PLAYLIST_ID + "-"):
        fail("Stage non associe a test")

    config = read_json(CONFIG)["playlists"][PLAYLIST_ID]

    if Path(config["output_dir"]) != TARGET:
        fail("Chemin de la playlist test inattendu")

    if Path(config["loudness_file"]) != INDEX:
        fail("Chemin loudness inattendu")

    manifest = read_json(stage / ".mirror_manifest.json")
    loudness = read_json(stage / ".loudness_preview.json")

    if manifest.get("playlist_id") != PLAYLIST_ID:
        fail("Mauvais identifiant de playlist")

    if manifest.get("youtube_url") != config["url"]:
        fail("URL YouTube modifiee depuis la preparation")

    tracks = manifest.get("tracks")

    if not isinstance(tracks, list):
        fail("Manifest invalide")

    if len(tracks) != manifest.get("expected_count"):
        fail("Nombre de fichiers incomplet")

    if len(tracks) < int(config.get("min_audio_files", 3)):
        fail("Seuil minimum non respecte")

    indexed = loudness.get("tracks")

    if not isinstance(indexed, dict):
        fail("Index loudness invalide")

    if float(loudness["meta"]["target_lufs"]) != float(
        config.get("target_lufs", -18)
    ):
        fail("Cible loudness differente")

    names = set()
    video_ids = set()

    for number, item in enumerate(tracks, 1):
        if not isinstance(item, dict):
            fail("Entree du manifest invalide")

        name = item.get("filename")
        video_id = item.get("video_id")

        if (
            not isinstance(name, str)
            or not name
            or Path(name).name != name
            or not name.startswith(f"{number:02d} - ")
            or name in names
        ):
            fail(f"Nom ou ordre invalide : {name}")

        if (
            not isinstance(video_id, str)
            or not ID_RE.fullmatch(video_id)
            or video_id in video_ids
        ):
            fail("Identifiant YouTube invalide ou duplique")

        path = stage / name

        if (
            path.is_symlink()
            or not path.is_file()
            or path.suffix.lower() not in AUDIO_EXT
            or path.stat().st_size != item.get("bytes")
        ):
            fail(f"Audio invalide : {name}")

        analysis = indexed.get(name)

        if not isinstance(analysis, dict) or "error" in analysis:
            fail(f"Analyse loudness manquante : {name}")

        gain = analysis.get("recommended_gain_db")

        if (
            isinstance(gain, bool)
            or not isinstance(gain, (int, float))
            or not math.isfinite(gain)
            or abs(gain) > 8.0001
        ):
            fail(f"Gain loudness invalide : {name}")

        names.add(name)
        video_ids.add(video_id)

    actual = {
        p.name for p in stage.iterdir()
        if p.is_file() and p.suffix.lower() in AUDIO_EXT
    }

    if actual != names or set(indexed) != names:
        fail("Fichiers et index loudness incoherents")

    for p in stage.iterdir():
        if p.is_symlink():
            fail("Lien symbolique interdit dans le stage")

    if TARGET.is_symlink() or INDEX.is_symlink():
        fail("Cible ou index symbolique non autorise")

    if TARGET.exists() and not TARGET.is_dir():
        fail("Dossier cible invalide")

    return manifest, loudness


def mpv_uses_target():
    """Detection conservative des processus MPV en cours."""
    found = []

    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue

        try:
            if (entry / "comm").read_text().strip() != "mpv":
                continue

            raw = (entry / "cmdline").read_bytes()
            if not raw:
                fail("Commande MPV illisible")

            args = [
                x.decode("utf-8", "replace")
                for x in raw.split(b"\0") if x
            ]

            found.append((entry.name, args))

        except FileNotFoundError:
            continue
        except PermissionError:
            fail("Impossible d'inspecter un processus MPV")

    target_prefix = str(TARGET) + "/"

    for pid, args in found:
        if any(
            a == str(TARGET) or target_prefix in a
            for a in args
        ):
            fail(f"Publication interdite : MPV {pid} utilise test")

    return [pid for pid, _ in found]


def pending_transactions():
    if not BACKUPS.is_dir():
        return []

    pending = []

    for journal in BACKUPS.glob("*/transaction.json"):
        state = read_json(journal).get("status")
        if state not in {"completed", "rolled_back"}:
            pending.append(str(journal))

    return pending


def publish(stage, manifest, loudness):
    BACKUPS.mkdir(parents=True, exist_ok=True)

    if pending_transactions():
        fail("Transaction precedente incomplete : verification requise")

    if TARGET.parent.stat().st_dev != BACKUPS.stat().st_dev:
        fail("Sauvegarde et playlist sur volumes differents")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    backup = BACKUPS / stamp
    backup.mkdir(mode=0o700)

    old_dir = backup / "previous-playlist"
    old_index = backup / "previous-index.json"
    journal = backup / "transaction.json"

    release = None
    old_moved = False
    new_published = False
    index_changed = False

    with PLAYER_LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)

        # Nouvelle verification apres acquisition du verrou.
        validate(stage)
        mpv_uses_target()

        if INDEX.exists():
            shutil.copy2(INDEX, old_index)

        transaction = {
            "status": "preparing",
            "stage": str(stage),
            "target": str(TARGET),
            "index": str(INDEX),
            "backup": str(backup),
        }
        save_json(journal, transaction)

        try:
            release = Path(tempfile.mkdtemp(
                prefix=f".{PLAYLIST_ID}-release-",
                dir=TARGET.parent,
            ))

            # Copie des morceaux : la publication ne partage
            # pas les inodes du cache YouTube.
            for entry in manifest["tracks"]:
                name = entry["filename"]
                shutil.copy2(stage / name, release / name)

            shutil.copy2(
                stage / ".mirror_manifest.json",
                release / ".mirror_manifest.json",
            )

            os.chmod(release, 0o775)

            new_index = dict(loudness)
            new_index["meta"] = dict(loudness["meta"])
            new_index["meta"]["root"] = str(TARGET)

            # Le fichier temporaire est sur le volume de l'index.
            temp_index = INDEX.with_name(
                f".{INDEX.name}.publish-{os.getpid()}"
            )
            save_json(temp_index, new_index)

            transaction["status"] = "publishing"
            save_json(journal, transaction)

            if TARGET.exists():
                TARGET.rename(old_dir)
                old_moved = True

            release.rename(TARGET)
            new_published = True

            os.replace(temp_index, INDEX)
            index_changed = True

            transaction["status"] = "completed"
            save_json(journal, transaction)

        except Exception:
            # Restauration tant que le verrou lecteur est detenu.
            if new_published and TARGET.exists():
                TARGET.rename(release)

            if old_moved and old_dir.exists():
                old_dir.rename(TARGET)

            if index_changed:
                if old_index.exists():
                    shutil.copy2(old_index, INDEX)
                else:
                    INDEX.unlink(missing_ok=True)

            transaction["status"] = "rolled_back"
            save_json(journal, transaction)
            raise

        finally:
            if release is not None and release.exists():
                shutil.rmtree(release)

            if "temp_index" in locals():
                temp_index.unlink(missing_ok=True)

    print("PUBLICATION TERMINEE")
    print(f"Playlist : {TARGET}")
    print(f"Index : {INDEX}")
    print(f"Sauvegarde precedente : {backup}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    configure_from_stage(args.stage)
    manifest, loudness = validate(args.stage)

    with PLAYER_LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        pids = mpv_uses_target()

    print("=== PUBLICATION MIROIR V2 ===")
    print(f"Playlist : {PLAYLIST_ID}")
    print(f"Morceaux valides : {len(manifest['tracks'])}")
    print(f"MPV actif : {', '.join(pids) if pids else 'non'}")
    print(f"Dossier cible : {TARGET}")
    print(f"Index cible : {INDEX}")

    if not args.apply:
        print("MODE SIMULATION : aucune modification")
        return

    publish(args.stage, manifest, loudness)


if __name__ == "__main__":
    main()
