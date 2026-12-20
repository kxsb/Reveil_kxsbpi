"""Recherche YouTube : aucune lecture ni telechargement."""

import json
import re
import subprocess
from pathlib import Path
from threading import BoundedSemaphore

YTDLP = Path("/home/kxsbpi/.local/bin/yt-dlp")
DENO = Path("/home/kxsbpi/.deno/bin/deno")
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
SEARCH_SLOT = BoundedSemaphore(1)


class YouTubeSearchError(Exception):
    def __init__(self, code, message, status):
        super().__init__(message)
        self.code = code
        self.status = status


def search_youtube(query, offset=None):
    # Old clients expect five videos. Android fetches batches of 20 raw entries.
    legacy = offset is None
    if not legacy and not re.fullmatch(r"[0-9]{1,3}", str(offset)):
        raise YouTubeSearchError("invalid_offset", "Page invalide", 400)
    start = int(offset or 0)
    if start % 20 or start >= 200:
        raise YouTubeSearchError("invalid_offset", "Page invalide", 400)
    end = 10 if legacy else start + 21

    if not isinstance(query, str):
        query = ""

    query = query.strip()

    if not 2 <= len(query) <= 120 or any(ord(c) < 32 for c in query):
        raise YouTubeSearchError(
            "invalid_query", "Recherche : 2 a 120 caracteres", 400
        )

    if not YTDLP.is_file():
        raise YouTubeSearchError(
            "search_unavailable", "yt-dlp introuvable", 503
        )

    if not SEARCH_SLOT.acquire(blocking=False):
        raise YouTubeSearchError(
            "search_busy", "Une recherche est deja en cours", 429
        )

    try:
        try:
            proc = subprocess.run(
                [
                    str(YTDLP), "--ignore-config",
                    "--flat-playlist", "--skip-download",
                    "--dump-single-json", "--no-warnings",
                    "--socket-timeout", "6",
                    "--retries", "0",
                    "--js-runtimes", f"deno:{DENO}",
                    "--playlist-start", str(start + 1),
                    "--", f"ytsearch{end}:{query}",
                ],
                capture_output=True,
                text=True,
                timeout=12,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise YouTubeSearchError(
                "search_timeout",
                "Recherche YouTube trop longue",
                504,
            ) from exc
        except OSError as exc:
            raise YouTubeSearchError(
                "search_unavailable",
                "Impossible de lancer yt-dlp",
                503,
            ) from exc

        if proc.returncode:
            raise YouTubeSearchError(
                "search_failed",
                "Recherche YouTube indisponible",
                502,
            )

        try:
            payload = json.loads(proc.stdout)
            entries = payload["entries"]

            if not isinstance(entries, list):
                raise ValueError("Invalid entries")

        except (ValueError, KeyError, TypeError) as exc:
            raise YouTubeSearchError(
                "search_bad_response",
                "Reponse YouTube invalide",
                502,
            ) from exc

        results = []
        seen = set()

        for item in entries[:20]:
            if not isinstance(item, dict):
                continue

            video_id = item.get("id")
            title = item.get("title")

            if (
                not isinstance(video_id, str)
                or not VIDEO_ID.fullmatch(video_id)
                or video_id in seen
                or not isinstance(title, str)
                or not title.strip()
            ):
                continue

            seen.add(video_id)

            channel = item.get("channel") or item.get("uploader")
            duration = item.get("duration")

            results.append({
                "id": video_id,
                "title": title.strip(),
                "channel": (
                    channel if isinstance(channel, str) else ""
                ),
                "duration_seconds": (
                    int(duration)
                    if isinstance(duration, (int, float))
                    and not isinstance(duration, bool)
                    and 0 <= duration <= 31536000
                    else None
                ),
                "thumbnail": (
                    f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"
                ),
                "url": (
                    f"https://www.youtube.com/watch?v={video_id}"
                ),
            })

            if legacy and len(results) >= 5:
                break

        page = {"query": query, "results": results}
        if not legacy:
            page["next_offset"] = start + 20 if len(entries) > 20 and start < 180 else None
        return page

    finally:
        SEARCH_SLOT.release()
