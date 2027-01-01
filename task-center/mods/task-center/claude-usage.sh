#!/bin/sh
# Claude Code status line: saves the plan limits for Task Center and prints them.
# Claude Code passes its session as JSON on stdin. Only `rate_limits` is kept,
# one file per session, because an idle session can report older numbers.
# Changes are also added to history-claude-<month>.jsonl, kept for about 3 months.
# An optional claude-<name> argument, written by Task Center for a named
# account, keeps that account's reports in a folder of their own.
base="${TASK_CENTER_USAGE:-$HOME/.local/state/task-center/usage}"
dir="$base"
case "$1" in
  "") ;;
  claude-?*[!A-Za-z0-9._-]*) exit 0 ;;
  claude-?*) dir="$base/$1" ;;
  *) exit 0 ;;
esac
input=$(tr -d '\n')
session=$(printf %s "$input" | grep -oE '"session_id" *: *"[A-Za-z0-9-]+"' | head -1 | sed -E 's/.*"([A-Za-z0-9-]+)"$/\1/')
limits=$(printf %s "$input" | grep -oE '"rate_limits" *: *\{([^{}]|\{[^{}]*\})*\}' | head -1)
[ -n "$session" ] && [ -n "$limits" ] || exit 0

mkdir -p "$dir" && file="$dir/claude-$session.json" && line="{\"at\":$(date +%s),$limits}"
# Idle sessions repeat their own last report, and several sessions report the
# same change: neither adds a line.
history="$dir/history-claude-$(date +%Y-%m).jsonl"
grep -qF "$limits" "$file" 2>/dev/null || tail -n 1 "$history" 2>/dev/null | grep -qF "$limits" ||
  printf '%s\n' "$line" >> "$history"
printf '%s\n' "$line" > "$file.$$" && mv "$file.$$" "$file"
find "$dir" -type f -name 'claude-*' -mtime +8 -delete 2>/dev/null
find "$dir" -type f -name 'history-claude-*' -mtime +92 -delete 2>/dev/null

used() {
  printf %s "$limits" | sed -nE "s/.*\"$1\" *: *\{[^}]*\"used_percentage\" *: *([0-9]+).*/$2 \1%/p"
}
five=$(used five_hour 5h)
week=$(used seven_day week)
printf '%s\n' "$five${five:+${week:+ · }}$week"
