#!/usr/bin/env python3
"""Maison Sonore - inventaire miroir V2, sans modification audio."""

import argparse
import json
import re
import subprocess
import unicodedata
from pathlib import Path
from urllib.parse import urlparse

BASE = Path("/home/kxsbpi/reveil")
CONFIG = BASE / "config/playlists.json"
CACHE = Path("/home/kxsbpi/music/cache/youtube")
YTDLP = Path("/home/kxsbpi/.local/bin/yt-dlp")
DENO = Path("/home/kxsbpi/.deno/bin/deno")

AUDIO_EXT = {
    ".webm", ".m4a", ".opus", ".mp3", ".aac",
    ".ogg", ".oga", ".flac", ".wav"
}

ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
NAME_RE = re.compile(r"^\d+ - (.*)$")


def title_key(value):
    value = unicodedata.normalize(
        "NFKC", str(value)
    ).casefold()
    return "".join(c for c in value if c.isalnum())


def inventory(url, minimum):
    parsed = urlparse(url)

    allowed = {
        "www.youtube.com", "youtube.com",
        "music.youtube.com", "m.youtube.com",
        "youtu.be"
    }

    if parsed.scheme != "https" or parsed.hostname not in allowed:
        raise ValueError("URL YouTube HTTPS invalide")

    cmd = [
        str(YTDLP),
        "--ignore-config",
        "--no-cache-dir",
        "--js-runtimes", f"deno:{DENO}",
        "--flat-playlist",
        "--yes-playlist",
        "--dump-single-json",
        "--skip-download",
        "--no-warnings",
        "--",
        url,
    ]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=120,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(
            "Delai YouTube depasse (120 s)"
        ) from exc

    if proc.returncode != 0:
        raise RuntimeError(
            "Inventaire YouTube echoue : "
            + proc.stderr[-500:]
        )

    try:
        data = json.loads(proc.stdout)
        entries = data.get("entries")
    except (ValueError, AttributeError) as exc:
        raise RuntimeError(
            "Reponse YouTube invalide"
        ) from exc

    count = len(entries) if isinstance(entries, list) else 0

    if not isinstance(entries, list) or count < minimum:
        raise RuntimeError(
            f"Inventaire incomplet : {count}, minimum {minimum}"
        )

    result = []
    seen = set()

    for index, item in enumerate(entries, 1):
        if not isinstance(item, dict):
            raise RuntimeError(f"Entree {index} invalide")

        video_id = item.get("id", "")
        title = item.get("title")

        if not isinstance(video_id, str) or not ID_RE.fullmatch(video_id):
            raise RuntimeError(
                f"ID YouTube invalide, position {index}"
            )

        if video_id in seen:
            raise RuntimeError(
                f"ID repete dans la playlist : {video_id}"
            )

        if not isinstance(title, str) or not title.strip():
            raise RuntimeError(
                f"Titre absent, position {index}"
            )

        if title.strip().casefold() in {
            "[deleted video]", "[private video]",
            "deleted video", "private video"
        }:
            raise RuntimeError(
                f"Video indisponible : {video_id}"
            )

        seen.add(video_id)
        result.append((index, video_id, title))

    return result


def inspect(playlist_id, cfg, details):
    folder = Path(cfg.get("output_dir", ""))
    minimum = int(cfg.get("min_audio_files", 3))

    if minimum < 1:
        raise ValueError("Seuil minimum invalide")

    if not folder.is_absolute() or str(folder) == "/":
        raise ValueError("Dossier cible invalide")

    entries = inventory(cfg.get("url", ""), minimum)

    local = sorted(
        (
            p for p in folder.iterdir()
            if p.is_file() and p.suffix.lower() in AUDIO_EXT
        ),
        key=lambda p: p.name,
    ) if folder.is_dir() else []

    by_title = {}

    for path in local:
        match = NAME_RE.match(path.stem)
        name = match.group(1) if match else path.stem
        by_title.setdefault(title_key(name), []).append(path)

    cached = 0
    matched = 0
    reordered = 0

    print(f"\n=== {playlist_id.upper()} ===", flush=True)
    print(
        f"YouTube : {len(entries)} | "
        f"Local : {len(local)} | "
        f"Seuil : {minimum}",
        flush=True
    )

    for index, video_id, title in entries:
        cache_files = [
            p for p in CACHE.glob(f"{video_id}.*")
            if p.is_file()
            and p.suffix.lower() in AUDIO_EXT
            and p.stat().st_size > 0
        ]

        if cache_files:
            cached += 1

        matches = by_title.get(title_key(title), [])
        hint = "non identifie"

        if len(matches) == 1:
            matched += 1
            old_number = matches[0].stem.split(" - ", 1)[0]

            if old_number.isdigit() and int(old_number) != index:
                reordered += 1
                hint = f"titre similaire, ancien n° {old_number}"
            else:
                hint = "titre similaire"

        elif len(matches) > 1:
            hint = "titres locaux ambigus"

        if details or index <= 5:
            print(
                f"{index:02d} | {video_id} | "
                f"cache={'oui' if cache_files else 'non'} | "
                f"{hint} | {title[:65]}"
            )

    if len(entries) > 5 and not details:
        print(
            f"... {len(entries) - 5} autres entrees "
            "(ajouter --details)"
        )

    print(
        f"Cache : {cached}/{len(entries)} | "
        f"Titres similaires : {matched}/{len(entries)}"
    )
    print(f"Deplacements suggeres : {reordered}")
    print(
        "ATTENTION : un titre similaire ne prouve "
        "pas une identite video."
    )
    print(
        "SIMULATION : aucun fichier audio modifie."
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)

    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--playlist")
    target.add_argument("--all", action="store_true")

    parser.add_argument("--details", action="store_true")
    args = parser.parse_args()

    if not YTDLP.is_file() or not DENO.is_file():
        parser.error("yt-dlp ou Deno introuvable")

    data = json.loads(CONFIG.read_text(encoding="utf-8"))
    playlists = data.get("playlists")

    if not isinstance(playlists, dict):
        parser.error("Configuration playlists invalide")

    ids = list(playlists) if args.all else [args.playlist]
    failures = 0

    for playlist_id in ids:
        if playlist_id not in playlists:
            print(f"ERREUR : playlist inconnue {playlist_id}")
            failures += 1
            continue

        try:
            inspect(
                playlist_id,
                playlists[playlist_id],
                args.details,
            )
        except (OSError, ValueError, RuntimeError, TypeError) as exc:
            print(f"ERREUR {playlist_id} : {exc}")
            failures += 1

    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    main()
