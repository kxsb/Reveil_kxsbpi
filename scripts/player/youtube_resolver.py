"""Resolve a single YouTube track in the existing pipx environment."""
import json
import os
from pathlib import Path
import re
import socket
import socketserver
import sys
import time
from urllib.parse import urlsplit

SOCKET = "/run/maison-sonore-youtube/resolve.sock"
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LIMIT = 32768


class Quiet:
    # Never send signed media URLs or headers to the journal.
    def debug(self, msg):
        pass

    warning = error = debug


def resolve(ydl, video_id):
    if not VIDEO_ID.fullmatch(video_id):
        return None
    raw = ydl.extract_info("https://www.youtube.com/watch?v=" + video_id,
                           download=False, process=False)
    if raw.get("id") != video_id or raw.get("_type", "video") != "video":
        return None
    if raw.get("live_status") in ("is_live", "is_upcoming", "post_live"):
        return None
    # Empty per-language lists are invalid for yt-dlp's subtitle table.
    raw.pop("automatic_captions", None)
    raw.pop("subtitles", None)
    info = ydl.process_ie_result(raw, download=False)
    url = info.get("url") or ""
    host = urlsplit(url).hostname or ""
    if not (str(info.get("format_id")) == "140" and info.get("vcodec") == "none"
            and info.get("acodec") == "mp4a.40.2" and info.get("protocol") == "https"
            and url.startswith("https://") and host.endswith(".googlevideo.com")):
        return None
    headers = info.get("http_headers") or {}
    return {"id": video_id, "url": url, "agent": headers.get("User-Agent") or "",
            "referrer": headers.get("Referer") or "", "title": info.get("title") or ""}


class Handler(socketserver.StreamRequestHandler):
    timeout = 2

    def handle(self):
        line = self.rfile.readline(14)
        if not re.fullmatch(rb"[A-Za-z0-9_-]{11}\n", line):
            return
        start = time.monotonic()
        try:
            result = resolve(self.server.ydl, line[:-1].decode("ascii"))
            data = json.dumps(result, ensure_ascii=False).encode("utf-8")
        except Exception as exc:
            print("Extraction failed", type(exc).__name__, flush=True)
            data = b"null"
        if len(data) > LIMIT:
            data = b"null"
        print("Resolved" if data != b"null" else "Fallback",
              round((time.monotonic() - start) * 1000), "ms", flush=True)
        try:
            self.wfile.write(data + b"\n")
        except OSError:
            pass  # The player was stopped or a different title was selected.


def serve():
    import yt_dlp

    opts = {
        "format": "bestaudio[ext=m4a]/bestaudio",
        "noplaylist": True, "skip_download": True, "quiet": True, "logger": Quiet(),
        "socket_timeout": 4, "extractor_retries": 0, "retries": 0,
        "js_runtimes": {"deno": {"path": str(Path.home() / ".deno/bin/deno")}},
        "extractor_args": {"youtube": {"player_client": ["visionos"],
                                       "skip": ["hls", "dash", "translated_subs"]}},
    }
    # One instance, one request at a time. No audio or media URL cache.
    with yt_dlp.YoutubeDL(opts) as ydl:
        ie = ydl.get_info_extractor("Youtube")
        if isinstance(getattr(ie, "_SUBTITLE_FORMATS", None), (tuple, list)):
            ie._SUBTITLE_FORMATS = ()
        os.umask(0o077)
        Path(SOCKET).unlink(missing_ok=True)
        with socketserver.UnixStreamServer(SOCKET, Handler) as server:
            server.ydl = ydl
            server.serve_forever()


def request(video_id):
    if not VIDEO_ID.fullmatch(video_id):
        return
    try:
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(8)
            sock.connect(SOCKET)
            sock.sendall((video_id + "\n").encode("ascii"))
            with sock.makefile("rb") as stream:
                line = stream.readline(LIMIT + 2)
            if line.endswith(b"\n") and len(line) <= LIMIT + 1:
                sys.stdout.buffer.write(line)
    except OSError:
        pass  # EOF selects mpv's normal yt-dlp hook.


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    elif len(sys.argv) == 3 and sys.argv[1] == "request":
        request(sys.argv[2])
    else:
        raise SystemExit(2)
