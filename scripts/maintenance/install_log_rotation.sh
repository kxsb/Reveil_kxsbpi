#!/usr/bin/env bash
# Maison sonore / Pi 4. Lancer en tant que kxsbpi, sans sudo devant bash.
set -euo pipefail
umask 077
cd "$HOME/reveil"
data="$HOME/.local/share/maison-sonore/log002"
mkdir -p "$data"
exec 8>"$data/job.lock"
flock -n 8 || { echo "Une maintenance est déjà en cours."; exit 1; }

maintain() {
python3 - "$data" "$1" <<'PY'
from pathlib import Path
import gzip, hashlib, os, re, shutil, subprocess, sys, tempfile, time
data=Path(sys.argv[1])
check=sys.argv[2]=="check"
logs=Path.home()/"reveil/logs"
if not logs.is_dir() or logs.is_symlink():
    raise SystemExit("Répertoire logs inhabituel")
def valid(p):
    return not p.is_symlink() and p.is_file() and p.owner()=="kxsbpi" and p.stat().st_nlink==1

def opened(p):
    r=subprocess.run(["fuser","-s",str(p)],stderr=subprocess.PIPE)
    return r.returncode!=1 or bool(r.stderr)

def stamp(p):
    s=p.stat()
    return s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns

def compress(p):
    if not valid(p) or opened(p):
        print("Archive encore ouverte ou non vérifiable, report :",p.name,flush=True)
        return
    before=stamp(p)
    if shutil.disk_usage(logs).free < before[2]*1.02+512*1024**2:
        print("Marge disque insuffisante, compression reportée",flush=True)
        return
    dest=p.with_name(p.name+".gz")
    if os.path.lexists(dest):
        raise SystemExit("Archive déjà existante, original conservé")
    tmp=None
    try:
        h=hashlib.sha256()
        with tempfile.NamedTemporaryFile(dir=logs,prefix=".log002-",delete=False) as out:
            tmp=Path(out.name)
            with p.open("rb") as src, gzip.GzipFile(fileobj=out,mode="wb",compresslevel=1) as gz:
                while block:=src.read(1024**2):
                    h.update(block)
                    gz.write(block)
            out.flush()
            os.fsync(out.fileno())
        with gzip.open(tmp,"rb") as f:
            if hashlib.file_digest(f,"sha256").digest()!=h.digest():
                raise SystemExit("Échec du contrôle, original conservé")
        if opened(p) or stamp(p)!=before:
            print("Fichier modifié ou occupé, nouvelle tentative dans une heure.")
            return
        os.link(tmp,dest)
        fd=os.open(logs,os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
        p.unlink()
        print("Archive vérifiée :",dest,"gain en Mio :",round((before[2]-dest.stat().st_size)/2**20),flush=True)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)

player=logs/"player.log"
if not check:
    # Détacher une seule fois les gros historiques. Les anciens descripteurs
    # restent valides jusqu'à l'arrêt naturel de leurs propriétaires.
    if valid(player) and player.stat().st_size>=512*1024**2:
        name=logs/("player.history-"+str(time.time_ns())+".logsave")
        if os.path.lexists(name):
            raise SystemExit("Collision archive")
        player.rename(name)
        player.touch(mode=0o640,exist_ok=True)
        print("Historique isolé :",name,flush=True)
    for old in logs.glob("player.history-*.logsave"):
        compress(old)

rules=[]
for p in sorted(logs.glob("*.log")):
    if not re.fullmatch(r"[a-zA-Z0-9_-]+[.]log",p.name) or not valid(p):
        continue
    size,keep={"player.log":(10,5),"alarm.log":(5,5)}.get(p.name,(2,3))
    if not check:
        if p.stat().st_size<size*1024**2:
            continue
        if opened(p) or any(opened(a) for a in logs.glob(p.name+".[0-9]*")):
            print("Rotation différée :",p.name)
            continue
    rules.append(f'''{p} {{
    size {size}M
    rotate {keep}
    create 0640
    missingok
    notifempty
    compress
    delaycompress
    compressoptions -1
}}
''')
if rules:
    conf=data/"rotation.conf"
    conf.write_text("\n".join(rules))
    cmd=["/usr/sbin/logrotate","-s",str(data/"rotation.state"),str(conf)]
    if check:
        cmd.insert(1,"--debug")
    r=subprocess.run(cmd,capture_output=True,text=True)
    if r.returncode:
        raise SystemExit(r.stderr)
print("Configuration validée" if check else "Contrôle horaire terminé")
PY
}

if [[ "${1:-}" == "--rotate" ]]; then
    maintain rotate
    exit
fi
[[ "$(id -un)" == kxsbpi && "$HOME" == /home/kxsbpi ]]
test -x /usr/sbin/logrotate
command -v fuser >/dev/null
command -v gzip >/dev/null
/usr/bin/mpv --quiet --version >/dev/null
maintain check
sudo -v
mkdir -p "$HOME/maison-sonore-dev-backups"
backup=$(mktemp -d "$HOME/maison-sonore-dev-backups/LOG002_XXXXXXXX")
echo "Sauvegarde des scripts : $backup"
python3 - "$backup" <<'PY'
import os,re,shutil,subprocess,sys
from pathlib import Path
backup=Path(sys.argv[1])
changes={}
for name,n in (("play_reveil.sh",2),("play_file.sh",1),("play_url.sh",1)):
    p=Path("scripts/player")/name
    if not p.is_file() or p.is_symlink():
        raise SystemExit("Script manquant ou inhabituel : "+name)
    src=p.read_text()
    pattern=r"^([ \t]*)/usr/bin/mpv[ \t]*$"
    if len(re.findall(pattern,src,re.M))!=n:
        raise SystemExit("Structure inattendue : "+name)
    new=re.sub(pattern+r"(?!\n[ \t]*--quiet[ \t]*$)",r"\g<0>\n\1--quiet",src,flags=re.M)
    subprocess.run(["bash","-n"],input=new,text=True,check=True)
    if new!=src:
        changes[p]=new
for p in changes:
    shutil.copy2(p,backup/p.name)
for p,new in changes.items():
    temp=p.with_name(p.name+".log002.tmp")
    with temp.open("x") as f:
        f.write(new)
    shutil.copymode(p,temp)
    os.replace(temp,p)
    print("Progression désactivée :",p)
PY

install -m 700 "$0" "$data/maintenance.sh"
cat > "$backup/maison-sonore-logs.service" <<'UNIT'
[Unit]
Description=Maison sonore - rotation des journaux

[Service]
Type=oneshot
User=kxsbpi
WorkingDirectory=/home/kxsbpi/reveil
ExecStart=/bin/bash /home/kxsbpi/.local/share/maison-sonore/log002/maintenance.sh --rotate
Nice=15
IOSchedulingClass=idle
NoNewPrivileges=yes
UMask=0077
TimeoutStartSec=2h
UNIT
cat > "$backup/maison-sonore-logs.timer" <<'UNIT'
[Unit]
Description=Maison sonore - controle horaire des journaux

[Timer]
OnCalendar=hourly
Persistent=true

[Install]
WantedBy=timers.target
UNIT
sudo install -m 644 "$backup"/maison-sonore-logs.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
flock -u 8
sudo systemctl enable --now maison-sonore-logs.timer
sudo systemctl start --no-block maison-sonore-logs.service
systemctl list-timers maison-sonore-logs.timer --no-pager
echo "Traitement en arrière-plan. Suivi : sudo journalctl -u maison-sonore-logs.service -n 15 --no-pager"
