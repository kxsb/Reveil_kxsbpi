from services import alarm_schedule as multi
import re
from datetime import datetime, timedelta

from services.paths import REVEIL_FILE, WEB_LOG_FILE

ALLOWED_SIMPLE_MODES = ["playlist", "random", "fip"]
TIME_RE = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
STATION_RE = re.compile(r"^[a-zA-Z0-9_-]+$")
SOURCE_ID_RE = STATION_RE


def _log(msg):
    line = f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n"
    WEB_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with WEB_LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(line)


def read_alarm():
    if multi.FILE.exists():
        t, mode = parse_alarm()
        return (t + " " + mode.replace(":", " ")) if t else "non réglé"
    try:
        if not REVEIL_FILE.exists():
            return "non réglé"
        return REVEIL_FILE.read_text(encoding="utf-8").strip() or "non réglé"
    except Exception as e:
        _log(f"Erreur lecture réveil : {e}")
        return "non réglé"


def _normalize_alarm_source(mode):
    """
    Convertit la valeur venant de l'interface en format fichier.

    UI:
      random
      playlist
      random:reveil
      playlist:reveil
      random:test
      playlist:test
      radio:fip

    Fichier:
      HH:MM random
      HH:MM playlist
      HH:MM random test
      HH:MM playlist test
      HH:MM radio fip
    """
    mode = (mode or "").strip()

    # Compat ancienne UI.
    if mode in ALLOWED_SIMPLE_MODES:
        if mode == "fip":
            return "radio", "fip"
        return mode, ""

    if ":" in mode:
        kind, source_id = mode.split(":", 1)
        kind = kind.strip()
        source_id = source_id.strip()

        if kind in ["playlist", "random"]:
            if SOURCE_ID_RE.match(source_id):
                # Compat historique : reveil reste sans troisième champ.
                if source_id == "reveil":
                    return kind, ""
                return kind, source_id

            _log(f"Playlist invalide refusée : {source_id}")
            return "random", ""

        if kind == "radio":
            if SOURCE_ID_RE.match(source_id):
                return "radio", source_id

            _log(f"Station radio invalide refusée : {source_id}")
            return "random", ""

    _log(f"Mode invalide remplacé par random : {mode}")
    return "random", ""

def write_alarm(time_value, mode):
    with multi.locked():
        if multi.FILE.exists():
            # A single-alarm edit must not overwrite a weekly plan.
            doc = multi.load()
            if len(doc["alarms"]) != 1 or not doc["enabled"]:
                return False
            a = doc["alarms"][0]
            if not a["enabled"] or a["days"] != multi.WEEK or not TIME_RE.fullmatch(time_value):
                return False
            kind, source = _normalize_alarm_source(mode)
            a.update(time=time_value, mode=kind + (":" + source if source else ""))
            multi.save(doc)
            return True
        return _write_daily(time_value, mode)


def _write_daily(time_value, mode):
    if not TIME_RE.match(time_value):
        _log(f"Heure invalide refusée : {time_value}")
        return False

    normalized_mode, station_id = _normalize_alarm_source(mode)

    REVEIL_FILE.parent.mkdir(parents=True, exist_ok=True)

    if station_id:
        content = f"{time_value} {normalized_mode} {station_id}\n"
        log_value = f"{time_value} {normalized_mode} {station_id}"
    else:
        content = f"{time_value} {normalized_mode}\n"
        log_value = f"{time_value} {normalized_mode}"

    tmp = REVEIL_FILE.with_name(f".{REVEIL_FILE.name}.tmp")
    tmp.write_text(content, encoding="utf-8")
    tmp.replace(REVEIL_FILE)

    _log(f"Réveil réglé : {log_value}")
    return True

def parse_alarm():
    if multi.FILE.exists():
        state = multi.schedule()
        a = next((a for a in state["alarms"] if a["id"] == state["next_id"]), None)
        return (a["time"], a["mode"]) if a else ("", "random")
    raw = read_alarm()
    parts = raw.split()

    if len(parts) >= 3 and TIME_RE.match(parts[0]):
        mode = parts[1]
        source_id = parts[2] if SOURCE_ID_RE.match(parts[2]) else ""

        if mode == "radio":
            return parts[0], f"radio:{source_id or 'fip'}"

        if mode in ["playlist", "random"]:
            if source_id:
                return parts[0], f"{mode}:{source_id}"
            return parts[0], mode

    if len(parts) >= 2 and TIME_RE.match(parts[0]):
        mode = parts[1]

        # Compat legacy.
        if mode == "fip":
            return parts[0], "radio:fip"

        if mode in ALLOWED_SIMPLE_MODES:
            return parts[0], mode

    if TIME_RE.match(raw):
        return raw, "random"

    return "", "random"

def next_alarm_label():
    if multi.FILE.exists():
        return multi.schedule()["next_alarm"]
    alarm_time, _alarm_mode = parse_alarm()

    if not TIME_RE.match(alarm_time):
        return "Aucun réveil programmé"

    now = datetime.now()
    hour, minute = map(int, alarm_time.split(":"))

    target = now.replace(hour=hour, minute=minute, second=0, microsecond=0)

    if target <= now:
        target += timedelta(days=1)

    delta = target - now
    total_minutes = int(delta.total_seconds() // 60)

    hours = total_minutes // 60
    minutes = total_minutes % 60

    if hours == 0:
        return f"Dans {minutes} min"

    if minutes == 0:
        return f"Dans {hours} h"

    return f"Dans {hours} h {minutes} min"
