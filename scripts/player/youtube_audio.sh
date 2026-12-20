# Sourced by play_url.sh and the silent deployment check.
# A pipe carries the short-lived URL into MPV without exposing it in argv or state.
start_youtube_mpv() {
  local dir="$BASE_DIR/scripts/player"
  local pattern='^https://www\.youtube\.com/watch\?v=([a-zA-Z0-9_-]{11})$'
  if [[ -S /run/maison-sonore-youtube/resolve.sock && -r "$dir/youtube_audio.lua" &&
        -r "$dir/youtube_resolver.py" && "$URL" =~ $pattern ]]; then
    local id="${BASH_REMATCH[1]}"
    MS_YOUTUBE_ID="$id" "${MPV_CMD[@]}" --input-terminal=no --really-quiet \
      --script="$dir/youtube_audio.lua" \
      '--script-opt=ytdl_hook-include=^www%.youtube%.com/' \
      '--script-opt=ytdl_hook-try_ytdl_first=no' "$URL" \
      9>&- < <(timeout 9 python3 "$dir/youtube_resolver.py" request "$id" 9>&-) \
      >> "$LOG_FILE" 2>&1 &
  else
    "${MPV_CMD[@]}" "$URL" 9>&- >> "$LOG_FILE" 2>&1 &
  fi
  MPV_PID=$!
}
