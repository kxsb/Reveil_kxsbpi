#!/usr/bin/env python3
"""Preparation securisee d'un miroir, sans publication."""

import argparse
import fcntl
import json
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import sync_mirror_v2 as audit

CACHE = Path("/home/kxsbpi/music/cache/youtube")
STAGE_ROOT = Path(
    "/home/kxsbpi/.local/share/maison-sonore/mirror-stage"
)
AUDIO_EXT = audit.AUDIO_EXT


def check_audio(path):
    if (
        not path.is_file()
        or path.is_symlink()
        or path.suffix.lower() not in AUDIO_EXT
        or path.stat().st_size < 1024
    ):
        raise RuntimeError(f"Fichier audio invalide : {path}")

    proc = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-select_streams", "a:0",
            "-show_entries", "stream=codec_type",
            "-of", "default=nw=1:nk=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        timeout=60,
    )

    if proc.returncode or "audio" not in proc.stdout.splitlines():
        raise RuntimeError(
            f"FFprobe refuse {path.name}: {proc.stderr[-250:]}"
        )


def cached_file(video_id):
    files = sorted(
        p for p in CACHE.glob(f"{video_id}.*")
        if p.is_file() and p.suffix.lower() in AUDIO_EXT
    )

    if len(files) > 1:
        raise RuntimeError(
            f"Plusieurs fichiers en cache : {video_id}"
        )

    if files:
        check_audio(files[0])
        return files[0]

    return None


def download_one(video_id):
    with tempfile.TemporaryDirectory(
        prefix=f".download-{video_id}-",
        dir=CACHE,
    ) as work:

        cmd = [
            str(audit.YTDLP),
            "--ignore-config",
            "--no-playlist",
            "--abort-on-error",
            "--no-progress",
            "--js-runtimes", f"deno:{audit.DENO}",
            "--retries", "2",
            "--fragment-retries", "2",
            "--socket-timeout", "25",
            "-f", "bestaudio/best",
            "-o", str(Path(work) / "%(id)s.%(ext)s"),
            "--",
            f"https://www.youtube.com/watch?v={video_id}",
        ]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=480,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(
                f"Telechargement trop long : {video_id}"
            ) from exc

        if proc.returncode:
            raise RuntimeError(
                f"Echec {video_id}: {proc.stderr[-900:]}"
            )

        files = sorted(
            p for p in Path(work).iterdir()
            if (
                p.is_file()
                and p.name.startswith(video_id + ".")
                and p.suffix.lower() in AUDIO_EXT
            )
        )

        if len(files) != 1:
            raise RuntimeError(
                f"Fichiers inattendus pour {video_id}: "
                f"{len(files)}"
            )

        check_audio(files[0])

        destination = CACHE / files[0].name

        if destination.exists():
            raise RuntimeError(
                f"Collision dans le cache : {destination}"
            )

        os.replace(files[0], destination)

        return destination


def safe_title(title):
    title = re.sub(
        r'[\/\\\x00-\x1f<>:"|?*]+', " ", title
    )
    title = " ".join(title.split()).strip(" .")
    title = (
        title.encode("utf-8")[:160]
        .decode("utf-8", errors="ignore")
        .strip(" .")
    )
    return title or "Sans titre"


def prepare(playlist_id):
    config = json.loads(
        audit.CONFIG.read_text(encoding="utf-8")
    )

    playlist = config.get("playlists", {}).get(playlist_id)

    if not isinstance(playlist, dict):
        raise RuntimeError("Playlist inconnue")

    minimum = int(playlist.get("min_audio_files", 3))

    if minimum < 1:
        raise RuntimeError("Seuil minimum invalide")

    entries = audit.inventory(
        playlist.get("url", ""),
        minimum,
    )

    print(
        f"Inventaire YouTube : {len(entries)} videos",
        flush=True,
    )

    CACHE.mkdir(parents=True, exist_ok=True)
    STAGE_ROOT.mkdir(parents=True, exist_ok=True)

    stage = Path(
        tempfile.mkdtemp(
            prefix=f"{playlist_id}-",
            dir=STAGE_ROOT,
        )
    )

    print(f"Miroir provisoire : {stage}", flush=True)

    tracks = []
    downloads = 0
    hits = 0

    try:
        for number, video_id, title in entries:
            audio = cached_file(video_id)

            if audio is None:
                print(
                    f"[{number}/{len(entries)}] "
                    f"Telechargement {video_id}",
                    flush=True,
                )
                audio = download_one(video_id)
                downloads += 1
            else:
                print(
                    f"[{number}/{len(entries)}] "
                    f"Cache {video_id}",
                    flush=True,
                )
                hits += 1

            filename = (
                f"{number:02d} - "
                f"{safe_title(title)}{audio.suffix}"
            )

            destination = stage / filename

            if destination.exists():
                raise RuntimeError(
                    f"Collision de nom : {filename}"
                )

            try:
                os.link(audio, destination)
            except OSError:
                shutil.copy2(audio, destination)

            check_audio(destination)

            tracks.append({
                "index": number,
                "video_id": video_id,
                "title": title,
                "filename": filename,
                "bytes": destination.stat().st_size,
            })

        if len(tracks) != len(entries):
            raise RuntimeError("Miroir incomplet")

        manifest = {
            "schema": 1,
            "created_at": datetime.now(
                timezone.utc
            ).isoformat(),
            "playlist_id": playlist_id,
            "youtube_url": playlist["url"],
            "expected_count": len(entries),
            "cache_hits": hits,
            "downloads": downloads,
            "tracks": tracks,
        }

        (stage / ".mirror_manifest.json").write_text(
            json.dumps(
                manifest,
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

        print()
        print("=== PREPARATION REUSSIE ===")
        print(f"Morceaux : {len(tracks)}")
        print(f"Cache reutilise : {hits}")
        print(f"Telechargements : {downloads}")
        print(f"Miroir provisoire : {stage}")
        print("AUCUNE PUBLICATION EFFECTUEE")

    except Exception:
        # Suppression du seul miroir provisoire cree ici.
        # Le cache et les playlists actives sont conserves.
        shutil.rmtree(stage)
        raise


def main():
    parser = argparse.ArgumentParser(
        description=__doc__
    )

    parser.add_argument(
        "--playlist",
        required=True,
    )

    args = parser.parse_args()

    if not re.fullmatch(r"[a-z0-9_-]{2,40}", args.playlist):
        parser.error("Identifiant de playlist invalide")

    config = json.loads(
        audit.CONFIG.read_text(encoding="utf-8")
    )
    if args.playlist not in config.get("playlists", {}):
        parser.error("Playlist inconnue")

    with open(
        "/tmp/maison_sonore_mirror_v2.lock",
        "w",
        encoding="utf-8",
    ) as lock:

        try:
            fcntl.flock(
                lock,
                fcntl.LOCK_EX | fcntl.LOCK_NB,
            )
        except BlockingIOError as exc:
            raise SystemExit(
                "Preparation V2 deja en cours"
            ) from exc

        prepare(args.playlist)


if __name__ == "__main__":
    main()
