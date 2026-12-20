#!/usr/bin/env python3
import json
import sys
import urllib.request
from pathlib import Path

BASE = Path("/home/kxsbpi/reveil")
STATIONS_FILE = BASE / "config/radio_stations.json"


def load_stations():
    with STATIONS_FILE.open("r", encoding="utf-8") as f:
        return json.load(f)


def radiofrance_livemeta(station_id, station):
    meta_station_id = station.get("meta_station_id")
    url = f"https://api.radiofrance.fr/livemeta/pull/{meta_station_id}"

    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            data = json.load(r)

        levels = data.get("levels") or []
        if not levels:
            return empty_meta(station_id, station)

        level = levels[0]
        items = level.get("items") or []
        position = level.get("position", 0)

        if not items:
            return empty_meta(station_id, station)

        uid = items[position]
        step = (data.get("steps") or {}).get(uid) or {}

        return {
            "ok": True,
            "station_id": station_id,
            "station_label": station.get("label", station_id),
            "title": step.get("title", ""),
            "artist": step.get("authors", ""),
            "album": step.get("titreAlbum", ""),
            "year": step.get("anneeEditionMusique", ""),
            "visual": step.get("visual", ""),
        }

    except Exception:
        return empty_meta(station_id, station)

def icy_meta(station_id, station):
    stream_url = station.get("stream_url")

    if not stream_url:
        return empty_meta(station_id, station)

    try:
        import subprocess

        script_path = Path(__file__).parent / "radio_meta_icy.py"

        proc = subprocess.run(
            ["python3", str(script_path), stream_url],
            capture_output=True,
            text=True,
            timeout=10,
        )

        if proc.returncode != 0:
            return empty_meta(station_id, station)

        data = json.loads(proc.stdout)

        if not data.get("ok"):
            return empty_meta(station_id, station)

        return {
            "ok": True,
            "station_id": station_id,
            "station_label": station.get("label", station_id),
            "title": data.get("title", ""),
            "artist": data.get("artist", ""),
            "album": "",
            "year": "",
            "visual": "",
        }

    except Exception:
        return empty_meta(station_id, station)
        
def nts_show(data, channel):
    for row in data.get("results") or []:
        name = str(row.get("channel_name", "")).lower().replace("nts", "").strip()
        if name != channel:
            continue
        now = row.get("now") or {}
        title = now.get("broadcast_title")
        if isinstance(title, str) and title.strip():
            return title.strip()
        embeds = now.get("embeds") or {}
        for item in embeds if isinstance(embeds, list) else [embeds]:
            details = item.get("details") if isinstance(item, dict) else None
            name = details.get("name") if isinstance(details, dict) else details
            if isinstance(name, str) and name.strip():
                return name.strip()
    return ""


def nts_meta(station_id, station):
    result = empty_meta(station_id, station)
    result.update(ok=False, kind="show")
    try:
        channel = {"nts_1": "1", "nts_2": "2"}[station_id]
        request = urllib.request.Request(
            "https://www.nts.live/api/v2/live",
            headers={"Accept": "application/json", "User-Agent": "MaisonSonore/1.0"},
        )
        with urllib.request.urlopen(request, timeout=2) as response:
            title = nts_show(json.load(response), channel)
        if title:
            result.update(ok=True, title=title)
        else:
            result["error"] = "No current NTS broadcast for channel " + channel
    except Exception as exc:
        result["error"] = type(exc).__name__ + ": " + str(exc)[:120]
    return result


def nova_meta(station_id, station):
    url = "https://www.nova.fr/radio/endpoint/currentTrack/"

    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            data = json.load(r)

        return {
            "ok": True,
            "station_id": station_id,
            "station_label": station.get("label", station_id),
            "title": data.get("title", ""),
            "artist": data.get("artist", ""),
            "album": "",
            "year": "",
            "visual": "",
        }

    except Exception:
        return empty_meta(station_id, station)

def empty_meta(station_id, station):
    return {
        "ok": True,
        "station_id": station_id,
        "station_label": station.get("label", station_id),
        "title": "",
        "artist": "",
        "album": "",
        "year": "",
        "visual": "",
    }


# RADIO006 - metadata only. Never change playback or send station URLs to the app.
def live_field(value, station):
    import html
    import re
    if not isinstance(value, str):
        return ""
    text = " ".join(html.unescape(value).split())[:300]
    compact = lambda s: re.sub(r"[\W_]+", "", s.casefold())
    if not text or text.lower().startswith(("http:", "https:")):
        return ""
    if compact(text) in {"", "null", "unknown", "none", "na", "undefined",
                         "stream", "live", "unknownartistunknowntitle",
                         compact(station.get("label", ""))}:
        return ""
    return text


def stream_pair(raw, station):
    import re
    text = live_field(raw, station)
    parts = re.split(r"\s+[-\u2013\u2014]\s+", text, maxsplit=1)
    if len(parts) == 1:
        return "", text
    artist, title = (live_field(x, station) for x in parts)
    return artist, title


def current_mpv_pair(station):
    import socket
    paths = {station.get(k) for k in ("stream_url", "fallback_url") if station.get(k)}
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(0.08)
        sock.connect("/tmp/mpv_socket")
        with sock.makefile("rb") as src:
            def get(key, num):
                cmd = {"command": ["get_property", key], "request_id": num}
                sock.sendall((json.dumps(cmd) + "\n").encode())
                for _ in range(8):
                    answer = json.loads(src.readline(65536))
                    if answer.get("request_id") == num:
                        return answer.get("data")
            path = get("path", 1)
            if path not in paths:
                return "", ""
            tags = get("metadata", 2) or {}
            if get("path", 3) != path:
                return "", ""
    tags = {k.lower(): v for k, v in tags.items()}
    for key in ("icy-title", "streamtitle", "title"):
        artist, title = stream_pair(tags.get(key), station)
        if title:
            return artist or live_field(tags.get("artist"), station), title
    return "", ""


def read_icy_pair(url, station):
    import re
    req = urllib.request.Request(url, headers={
        "Icy-MetaData": "1", "User-Agent": "MaisonSonore/1.0", "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=1.35) as response:
        interval = int(response.headers.get("icy-metaint") or 0)
        if not 0 < interval <= 131072:
            return "", ""
        for _ in range(2):
            if len(response.read(interval)) != interval:
                break
            length = response.read(1)
            if not length:
                break
            if not length[0]:
                continue
            size = length[0] * 16
            block = response.read(size)
            if len(block) != size:
                break
            try:
                text = block.decode("utf-8")
            except UnicodeDecodeError:
                text = block.decode("cp1252", "replace")
            match = re.search(r"""StreamTitle\s*=\s*(['"])(.*?)\1\s*(?:;|\x00|$)""",
                              text, re.I | re.S)
            if match:
                pair = stream_pair(match.group(2), station)
                if pair[1]:
                    return pair
    return "", ""


def radio006(station_id, station):
    import queue
    import threading
    import time
    result = empty_meta(station_id, station)
    deadline = time.monotonic() + 2.15
    results = queue.Queue()

    def attempt(label, func):
        try:
            artist, title = func()
            results.put((label, artist, title, "empty" if not title else "ok"))
        except Exception as exc:
            results.put((label, "", "", type(exc).__name__))

    def start(label, func):
        threading.Thread(target=attempt, args=(label, func), daemon=True).start()

    def nova_api():
        url = "https://www.nova.fr/radio/endpoint/currentTrack/"
        with urllib.request.urlopen(url, timeout=1.1) as response:
            data = json.loads(response.read(65536))
        return live_field(data.get("artist"), station), live_field(data.get("title"), station)

    jobs = [("mpv", lambda: current_mpv_pair(station))]
    primary = station["stream_url"]
    jobs.append(("icy", lambda: read_icy_pair(primary, station)))
    fallback = station.get("fallback_url")
    if fallback and fallback != primary:
        jobs.append(("fallback", lambda: read_icy_pair(fallback, station)))
    if station_id == "nova":
        jobs.append(("nova-api", nova_api))
    diagnostics = {}
    pending = set()
    while jobs or pending:
        if time.monotonic() >= deadline:
            break
        if jobs:
            name, func = jobs.pop(0)
            start(name, func)
            pending.add(name)
        wait = deadline - time.monotonic()
        if jobs:
            wait = min(wait, 0.13 if name == "mpv" else 0.65)
        try:
            label, artist, title, status = results.get(timeout=max(0, wait))
        except queue.Empty:
            continue
        pending.discard(label)
        diagnostics[label] = status
        if title:
            return dict(result, title=title, artist=artist, source=label)
    diagnostics.update({label: "timeout" for label in pending})
    result["diagnostic"] = diagnostics
    result["ok"] = "empty" in (v for k, v in diagnostics.items() if k != "mpv")
    return result


def main():
    station_id = sys.argv[1] if len(sys.argv) > 1 else "fip"

    try:
        stations = load_stations()

        if station_id not in stations:
            raise ValueError(f"Station inconnue : {station_id}")

        station = stations[station_id]
        meta_type = station.get("meta_type")

        if station_id in ("nova", "nova_la_nuit", "tsf_jazz", "pulsar"):
            result = radio006(station_id, station)
        elif meta_type == "radiofrance_livemeta":
            result = radiofrance_livemeta(station_id, station)
        elif meta_type == "nts":
            result = nts_meta(station_id, station)
        elif meta_type == "nova":
            result = nova_meta(station_id, station)
        elif meta_type == "icy":
            result = icy_meta(station_id, station)
        else:
            result = empty_meta(station_id, station)

    except Exception as e:
        result = {
            "ok": False,
            "station_id": station_id,
            "error": str(e),
        }

    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()