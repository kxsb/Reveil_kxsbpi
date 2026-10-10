"""API de gestion des playlists Maison Sonore."""

import fcntl
from pathlib import Path
from urllib.parse import urlparse, parse_qs

from flask import Blueprint, jsonify, request

from services.playlist_service import (
    read_playlist_config,
    save_playlist_config,
    validate_playlist_id,
    list_playlist_files,
)
from services.paths import BASE_DIR

playlist_admin_bp = Blueprint(
    "playlist_admin",
    __name__,
    url_prefix="/api/v1/playlists/manage",
)

CONFIG_LOCK = Path("/tmp/maison_sonore_playlist_config.lock")


def success(data, status=200):
    return jsonify({"ok": True, "data": data}), status


def failure(message, status=400):
    return jsonify({
        "ok": False,
        "error": {
            "code": "playlist_admin_error",
            "message": message,
        },
    }), status


def valid_url(url):
    if not isinstance(url, str) or len(url) > 2048:
        return False

    parsed = urlparse(url)

    if parsed.scheme != "https":
        return False

    if parsed.hostname not in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
    }:
        return False

    # Cette interface gere des playlists, pas des videos isolees.
    return bool(parse_qs(parsed.query).get("list"))


def public_item(pid, cfg):
    files, error = list_playlist_files(pid)

    return {
        "id": pid,
        "label": cfg.get("label", pid),
        "url": cfg.get("url", ""),
        "auto_sync": cfg.get("auto_sync", pid == "reveil"),
        "local_count": (
            len(files.get("files", []))
            if files and not error
            else 0
        ),
        "min_audio_files": cfg.get("min_audio_files", 3),
    }


def all_items():
    config = read_playlist_config()

    return [
        public_item(pid, cfg)
        for pid, cfg in sorted(
            config.get("playlists", {}).items()
        )
    ]


@playlist_admin_bp.after_request
def cors(response):
    origin = request.headers.get("Origin", "")

    if origin in {
        "http://localhost",
        "https://localhost",
        "capacitor://localhost",
    }:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = (
            "GET, POST, PUT, OPTIONS"
        )

    return response


@playlist_admin_bp.route("", methods=["GET"])
def get_playlists():
    return success({"playlists": all_items()})


def update_playlist(pid, create):
    body = request.get_json(silent=True)

    if not isinstance(body, dict):
        return failure("Corps JSON invalide")

    normalized, id_error = validate_playlist_id(pid)

    if id_error or normalized != pid:
        return failure("Identifiant invalide")

    with CONFIG_LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)

        config = read_playlist_config()
        playlists = config.setdefault("playlists", {})

        exists = pid in playlists

        if create and exists:
            return failure("Playlist deja existante", 409)

        if not create and not exists:
            return failure("Playlist inconnue", 404)

        previous = dict(playlists.get(pid, {}))

        label = body.get(
            "label",
            previous.get("label", pid),
        )
        url = body.get(
            "url",
            previous.get("url", ""),
        )

        if not isinstance(label, str):
            return failure("Nom invalide")

        label = label.strip()

        if not label or len(label) > 100:
            return failure("Nom invalide")

        if not valid_url(url):
            return failure("URL de playlist YouTube invalide")

        auto = body.get(
            "auto_sync",
            previous.get("auto_sync", pid == "reveil"),
        )

        if not isinstance(auto, bool):
            return failure("auto_sync doit etre un booleen")

        if create:
            previous = {
                "output_dir": (
                    f"/home/kxsbpi/music/playlists/{pid}"
                ),
                "loudness_file": str(
                    BASE_DIR / "data" / f"loudness_{pid}.json"
                ),
                "target_lufs": -18,
                "min_audio_files": 1,
            }

        previous.update({
            "label": label,
            "url": url,
            "auto_sync": auto,
        })

        playlists[pid] = previous
        save_playlist_config(config)

    return success({
        "playlist": public_item(pid, previous)
    }, 201 if create else 200)


@playlist_admin_bp.route("", methods=["POST"])
def create_playlist():
    body = request.get_json(silent=True) or {}

    if not isinstance(body, dict):
        return failure("Corps JSON invalide")

    pid = body.get("id", "")

    if not isinstance(pid, str):
        return failure("Identifiant invalide")

    return update_playlist(pid, create=True)


@playlist_admin_bp.route("/<playlist_id>", methods=["PUT"])
def edit_playlist(playlist_id):
    return update_playlist(playlist_id, create=False)



# PLAYLIST_SYNC_MULTI_V2_007

import json
import re
import subprocess
import sys
import fcntl

SYNC_RUNNER = BASE_DIR / "scripts/playlist/playlist_sync_multi_v2.py"
SYNC_API_LOCK = Path("/tmp/maison_sonore_sync_api_v2.lock")


def permitted_playlist(playlist_id):
    if not re.fullmatch(r"[a-z0-9_-]{2,40}", playlist_id):
        return False

    config = read_playlist_config()
    return playlist_id in config.get("playlists", {})


def sync_paths(playlist_id):
    state = BASE_DIR / "state" / (
        f"playlist_sync_{playlist_id}_v2.json"
    )
    log = BASE_DIR / "logs" / (
        f"playlist_sync_{playlist_id}_v2.log"
    )
    return state, log


def sync_state(playlist_id):
    state_file, log_file = sync_paths(playlist_id)

    if state_file.is_file():
        try:
            state = json.loads(
                state_file.read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            state = {
                "status": "error",
                "phase": "Etat illisible",
            }
    else:
        state = {
            "status": "idle",
            "phase": "Jamais synchronisee avec V2",
        }

    if state.get("status") == "running":
        pid = state.get("pid")

        if not running_job(pid):
            state["status"] = "error"
            state["error"] = "Processus interrompu"

    if log_file.is_file():
        with log_file.open(
            "r", encoding="utf-8", errors="replace"
        ) as stream:
            state["log_tail"] = stream.readlines()[-12:]

    return state


def running_job(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False

    try:
        command = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return False

    return (
        b"playlist_sync_multi_v2.py" in command
        or b"playlist_sync_job_v2.py" in command
    )


def any_sync_running():
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue

        try:
            command = (entry / "cmdline").read_bytes()
        except OSError:
            continue

        if (
            b"playlist_sync_multi_v2.py" in command
            or b"playlist_sync_job_v2.py" in command
        ):
            return True

    return False


@playlist_admin_bp.route(
    "/<playlist_id>/sync/status",
    methods=["GET"],
)
def playlist_sync_status(playlist_id):
    if not permitted_playlist(playlist_id):
        return failure("Playlist inconnue", 404)

    return success(sync_state(playlist_id))


@playlist_admin_bp.route(
    "/<playlist_id>/sync",
    methods=["POST"],
)
def playlist_sync_start(playlist_id):
    if not permitted_playlist(playlist_id):
        return failure("Playlist inconnue", 404)

    if not SYNC_RUNNER.is_file():
        return failure("Lanceur V2 introuvable", 503)

    with SYNC_API_LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)

        if any_sync_running():
            return failure(
                "Une synchronisation est deja en cours",
                409,
            )

        _, log_file = sync_paths(playlist_id)
        log_file.parent.mkdir(parents=True, exist_ok=True)

        try:
            with log_file.open("w", encoding="utf-8") as output:
                process = subprocess.Popen(
                    [
                        sys.executable,
                        "-u",
                        str(SYNC_RUNNER),
                        "--playlist",
                        playlist_id,
                    ],
                    cwd=str(BASE_DIR),
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
        except OSError as exc:
            return failure(str(exc), 500)

    return success({
        "status": "started",
        "pid": process.pid,
        "playlist_id": playlist_id,
    }, 202)
