#!/usr/bin/env python3
"""Analyse loudness d'un miroir provisoire, avec cache par contenu."""

import argparse
import fcntl
import hashlib
import json
import math
import os
import re
import tempfile
from pathlib import Path

import analyze_loudness as loud

ROOT = Path("/home/kxsbpi/.local/share/maison-sonore/mirror-stage")
CACHE = Path("/home/kxsbpi/.local/share/maison-sonore/loudness-cache")
CONFIG = Path("/home/kxsbpi/reveil/config/playlists.json")

EXT = {
    ".webm", ".m4a", ".opus", ".mp3", ".aac",
    ".ogg", ".oga", ".flac", ".wav"
}


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(
            lambda: stream.read(1024 * 1024), b""
        ):
            h.update(block)
    return h.hexdigest()


def atomic_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(
        prefix=".writing-", dir=path.parent
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(obj, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def checked_analysis(obj):
    if not isinstance(obj, dict) or "error" in obj:
        raise ValueError("Analyse manquante ou en erreur")

    gain = obj.get("recommended_gain_db")

    if (
        isinstance(gain, bool)
        or not isinstance(gain, (int, float))
        or not math.isfinite(gain)
    ):
        raise ValueError("Gain loudness invalide")

    return obj


def run(stage):
    if (
        stage.is_symlink()
        or stage.resolve().parent != ROOT.resolve()
        or not stage.is_dir()
    ):
        raise ValueError("Dossier provisoire invalide")

    manifest = json.loads(
        (stage / ".mirror_manifest.json").read_text(
            encoding="utf-8"
        )
    )

    playlist_id = manifest.get("playlist_id")

    if (
        not isinstance(playlist_id, str)
        or not re.fullmatch(r"[a-z0-9_-]{2,40}", playlist_id)
        or not stage.name.startswith(playlist_id + "-")
    ):
        raise ValueError("Identifiant de stage invalide")

    playlists = json.loads(
        CONFIG.read_text(encoding="utf-8")
    ).get("playlists", {})

    if playlist_id not in playlists:
        raise ValueError("Playlist inconnue")

    config = playlists[playlist_id]

    target = float(config.get("target_lufs", -18))
    max_gain = 8.0

    if not math.isfinite(target):
        raise ValueError("Cible LUFS invalide")

    entries = manifest.get("tracks")

    if (
        not isinstance(entries, list)
        or not entries
        or manifest.get("expected_count") != len(entries)
    ):
        raise ValueError("Manifest incomplet")

    existing = [
        p for p in stage.iterdir()
        if p.is_file() and p.suffix.lower() in EXT
    ]

    if len(existing) != len(entries):
        raise ValueError("Nombre de fichiers incoherent")

    analyzer_hash = sha256(Path(loud.__file__))
    tracks = {}
    reused = 0
    computed = 0

    CACHE.mkdir(parents=True, exist_ok=True)

    for index, item in enumerate(entries, 1):
        if (
            not isinstance(item, dict)
            or item.get("index") != index
        ):
            raise ValueError("Ordre du manifest invalide")

        name = item.get("filename")

        if (
            not isinstance(name, str)
            or Path(name).name != name
            or name in tracks
        ):
            raise ValueError("Nom de fichier invalide")

        audio = stage / name

        if (
            not audio.is_file()
            or audio.is_symlink()
            or audio.suffix.lower() not in EXT
            or audio.stat().st_size != item.get("bytes")
        ):
            raise ValueError(f"Fichier invalide : {name}")

        fingerprint = {
            "audio_sha256": sha256(audio),
            "analyzer_sha256": analyzer_hash,
            "target_lufs": target,
            "max_gain_abs": max_gain,
        }

        key = hashlib.sha256(
            json.dumps(
                fingerprint, sort_keys=True
            ).encode()
        ).hexdigest()

        cache_file = CACHE / f"{key}.json"
        analysis = None

        if cache_file.exists():
            try:
                payload = json.loads(
                    cache_file.read_text(encoding="utf-8")
                )

                if payload.get("fingerprint") == fingerprint:
                    analysis = checked_analysis(
                        payload.get("analysis")
                    )
            except (
                OSError, ValueError,
                TypeError, AttributeError
            ):
                analysis = None

        if analysis is None:
            print(
                f"[{index}/{len(entries)}] "
                f"Analyse FFmpeg : {name}",
                flush=True
            )

            analysis = checked_analysis(
                loud.analyze_file(
                    audio, target, max_gain
                )
            )

            atomic_json(
                cache_file,
                {
                    "fingerprint": fingerprint,
                    "analysis": analysis,
                }
            )
            computed += 1
        else:
            print(
                f"[{index}/{len(entries)}] "
                f"Cache loudness : {name}",
                flush=True
            )
            reused += 1

        tracks[name] = analysis

    preview = stage / ".loudness_preview.json"

    atomic_json(
        preview,
        {
            "meta": {
                "target_lufs": target,
                "max_gain_abs_db": max_gain,
                "root": str(stage),
                "path_mode": "relative",
            },
            "tracks": tracks,
        }
    )

    print(f"\nIndex provisoire : {preview}")
    print(
        f"FFmpeg : {computed} | "
        f"Cache : {reused} | "
        f"Total : {len(tracks)}"
    )
    print("Aucun index actif ni fichier audio modifie.")


def main():
    parser = argparse.ArgumentParser(
        description=__doc__
    )
    parser.add_argument(
        "--stage", type=Path, required=True
    )
    args = parser.parse_args()

    with open(
        "/tmp/maison_sonore_loudness_v2.lock",
        "w", encoding="utf-8"
    ) as lock:
        fcntl.flock(
            lock, fcntl.LOCK_EX | fcntl.LOCK_NB
        )
        run(args.stage)


if __name__ == "__main__":
    main()
