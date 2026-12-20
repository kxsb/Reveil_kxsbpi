#!/usr/bin/env bash
# Activate only on this Pi. An absent socket selects the old MPV command.
set -euo pipefail
BASE_DIR=/home/kxsbpi/reveil
cd "$BASE_DIR/scripts/player"
unit=maison-sonore-youtube.service
socket=/run/maison-sonore-youtube/resolve.sock
export PATH="$HOME/.deno/bin:$HOME/.local/bin:$PATH"
test "$(id -un)" = kxsbpi
test -x "$HOME/.local/bin/yt-dlp"
"$HOME/.local/share/pipx/venvs/yt-dlp/bin/python" -c 'import yt_dlp'
bash -n play_url.sh
bash -n youtube_audio.sh
source ./youtube_audio.sh
LOG_FILE=$(mktemp)
trap 'rm -f "$LOG_FILE"' EXIT
URL='https://www.youtube.com/watch?v=oDVLnouh-mA'
MPV_CMD=(timeout 30 /usr/bin/mpv --no-video --ao=null --length=1
         --audio-format=float --audio-samplerate=48000
         '--ytdl-format=bestaudio[ext=m4a]/bestaudio/best')
sudo -v
sudo install -m 0644 "$unit" "/etc/systemd/system/$unit"
sudo systemctl daemon-reload
rollback() {
    echo "Contrôle échoué, retour au lecteur standard." >&2
    sudo systemctl disable --now "$unit" || true
    exit 1
}
sudo systemctl restart "$unit" || rollback
for _ in {1..100}; do
    [[ -S "$socket" ]] && break
    sleep .1
done
[[ -S "$socket" ]] || rollback
echo "Essai silencieux MPV, Peli-Culeo"
start_youtube_mpv
status=0
wait "$MPV_PID" || status=$?
grep -aE '^YouTube (direct 140|fallback resolver|fallback opening|playback-restart) [0-9]+ ms$' "$LOG_FILE" || true
if [[ $status != 0 ]] || ! grep -aq '^YouTube direct 140 ' "$LOG_FILE" ||
    grep -aq '^YouTube fallback' "$LOG_FILE" ||
    ! grep -aq '^YouTube playback-restart ' "$LOG_FILE"; then
    rollback
fi
sudo systemctl enable "$unit" || rollback
echo "Maison sonore : lecture YouTube rapide activée."
