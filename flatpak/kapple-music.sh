#!/bin/sh
if [ -z "${XDG_MUSIC_DIR:-}" ]; then
  resolved_music_dir="$(xdg-user-dir MUSIC 2>/dev/null || true)"
  if [ -n "$resolved_music_dir" ]; then
    export XDG_MUSIC_DIR="$resolved_music_dir"
  fi
fi
exec zypak-wrapper /app/lib/kapple-music/kapple-music --ozone-platform-hint=auto "$@"
