"""Minute scheduler, using the Pi's local clock and an atomic, locked schedule."""
import fcntl
import hashlib
import json
import os
import re
import subprocess
import tempfile
import uuid
from contextlib import contextmanager
from datetime import datetime, date, timedelta
from services.paths import REVEIL_FILE, PLAY_SCRIPT

FILE = REVEIL_FILE.with_name("alarms.json")
LOCK = FILE.with_suffix(".lock")
CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
MODE = re.compile(r"(?:(?:playlist|random)(?::[a-zA-Z0-9_-]+)?|radio:[a-zA-Z0-9_-]+)")
WEEK = list(range(7))
DAY = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]


class Conflict(ValueError):
    pass


@contextmanager
def locked():
    with LOCK.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def load():
    if FILE.exists():
        return json.loads(FILE.read_text())
    rows = []
    if REVEIL_FILE.exists():
        lines = [s.split("#")[0].strip() for s in REVEIL_FILE.read_text().splitlines()]
        values = [s for s in lines if s]
        if values:
            if len(values) != 1:
                raise ValueError("Plusieurs lignes dans reveil.conf")
            clock, *rest = values[0].split()
            mode = ":".join(rest) or "playlist"
            if mode in ("radio", "fip"):
                mode = "radio:fip"
            if not CLOCK.fullmatch(clock) or not MODE.fullmatch(mode):
                raise ValueError("Vérifier le réveil existant dans reveil.conf")
            rows.append(dict(id="legacy", enabled=True, time=clock, mode=mode, days=WEEK, date=None))
    return dict(enabled=True, alarms=rows, last=None)


def save(doc):
    with tempfile.NamedTemporaryFile(mode="w", dir=FILE.parent, delete=False) as tmp:
        try:
            json.dump(doc, tmp, indent=2)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            os.replace(tmp.name, FILE)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)


def minute(now):
    return now.strftime("%Y-%m-%d %H:%M")


def matches(a, day):
    return day.weekday() in a["days"] if a["days"] else a["date"] == day.isoformat()


def first_date(clock, now):
    return (now.date() + timedelta(days=int(clock <= now.strftime("%H:%M")))).isoformat()


def expire(doc, now):
    for a in doc["alarms"]:
        if not a["days"] and a["date"] + " " + a["time"] < minute(now):
            a["enabled"] = False


def upcoming(doc, now):
    if not doc["enabled"]:
        return None, None, None
    for offset in range(8):
        day = now.date() + timedelta(days=offset)
        for a in sorted(doc["alarms"], key=lambda a: a["time"]):
            if not a["enabled"] or not matches(a, day):
                continue
            key = day.isoformat() + " " + a["time"]
            if key >= minute(now) and doc.get("last") != key:
                when = ["Aujourd’hui", "Demain"][offset] if offset < 2 else DAY[day.weekday()]
                return a, when + " à " + a["time"], datetime.fromisoformat(key)
    return None, None, None


def view(doc, now):
    row, label, target = upcoming(doc, now)
    remaining = None
    if target is not None:
        from math import ceil
        remaining = max(0, ceil((target.timestamp() - now.timestamp()) / 60))
    data = dict(enabled=doc["enabled"], alarms=doc["alarms"])
    rev = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    return dict(data, revision=rev, today=now.date().isoformat(), clock=now.strftime("%H:%M"),
                remaining_minutes=remaining, next_id=row["id"] if row else None,
                next_alarm=label or ("Aucun réveil actif" if doc["enabled"] else "Réveils suspendus"))


def overlap(a, b):
    if a["time"] != b["time"] or not a["enabled"] or not b["enabled"]:
        return False
    if a["days"] and b["days"]:
        return bool(set(a["days"]) & set(b["days"]))
    if a["days"]:
        a, b = b, a
    return matches(b, date.fromisoformat(a["date"]))


def validate(a, source_ok):
    if not isinstance(a["time"], str) or not CLOCK.fullmatch(a["time"]):
        raise ValueError("Heure invalide")
    mode = a["mode"]
    if not isinstance(mode, str) or not MODE.fullmatch(mode) or not source_ok(mode):
        raise ValueError("Source indisponible")
    days = a["days"]
    if not isinstance(days, list) or any(type(d) is not int or d not in WEEK for d in days) or len(set(days)) != len(days):
        raise ValueError("Jours invalides")
    days.sort()


def edit(doc, req, now, source_ok):
    if req.get("revision") != view(doc, now)["revision"]:
        raise Conflict("Liste modifiée. Actualise les réveils.")
    op = req.get("op")
    if op in ("master", "toggle", "save") and type(req.get("enabled")) is not bool:
        raise ValueError("Activation invalide")
    if op == "master":
        doc["enabled"] = req["enabled"]
        return
    rows = doc["alarms"]
    a = next((i for i in rows if i["id"] == req.get("id")), None)
    if a is None:
        if op != "save" or req.get("id") is not None:
            raise ValueError("Réveil inconnu")
        a = dict(id=uuid.uuid4().hex)
        rows.append(a)
    if op == "delete":
        rows.remove(a)
        return
    if op == "save":
        a.update(time=req.get("time"), mode=req.get("mode"), days=req.get("days"))
        if req.get("repeat") not in ("once", "weekly") or bool(a["days"]) != (req["repeat"] == "weekly"):
            raise ValueError("Sélectionne au moins un jour")
        validate(a, source_ok)
    elif op == "toggle":
        if req["enabled"]:
            validate(a, source_ok)
    else:
        raise ValueError("Commande inconnue")
    a["enabled"] = req["enabled"]
    a["date"] = None if a["days"] else first_date(a["time"], now)
    if any(b is not a and overlap(a, b) for b in rows):
        raise Conflict("Un autre réveil est déjà actif à cette heure ce jour-là.")


def schedule(req=None, source_ok=None, now=None):
    with locked():
        now = now or datetime.now()
        doc = load()
        expire(doc, now)
        if req is not None:
            edit(doc, req, now, source_ok)
            save(doc)
        return view(doc, now)


def tick(now=None):
    with locked():
        now = now or datetime.now()
        doc = load()
        before = json.dumps(doc)
        expire(doc, now)
        key = minute(now)
        if doc["enabled"] and doc.get("last") != key:
            for a in doc["alarms"]:
                if not a["enabled"] or a["time"] != key[-5:] or not matches(a, now.date()):
                    continue
                if not MODE.fullmatch(a["mode"]):
                    raise ValueError("Source invalide")
                mode, _, source = a["mode"].partition(":")
                proc = subprocess.Popen(["/bin/bash", str(PLAY_SCRIPT), mode, source or "reveil", "alarm"],
                                        stdin=subprocess.DEVNULL, start_new_session=True)
                doc["last"] = key
                if not a["days"]:
                    a["enabled"] = False
                print(key, "ALARM TRIGGER", a["id"], a["mode"], proc.pid, flush=True)
                break
        if before != json.dumps(doc):
            save(doc)


if __name__ == "__main__":
    tick()
