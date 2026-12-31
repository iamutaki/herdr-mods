#!/bin/sh
# Claude Code status line: saves the plan limits for Task Center and prints them.
# Claude Code passes its session as JSON on stdin. Only `rate_limits` is kept,
# one file per session, because an idle session can report older numbers.
dir="${TASK_CENTER_USAGE:-$HOME/.local/state/task-center/usage}"
input=$(tr -d '\n')
session=$(printf %s "$input" | grep -oE '"session_id" *: *"[A-Za-z0-9-]+"' | head -1 | sed -E 's/.*"([A-Za-z0-9-]+)"$/\1/')
limits=$(printf %s "$input" | grep -oE '"rate_limits" *: *\{([^{}]|\{[^{}]*\})*\}' | head -1)
[ -n "$session" ] && [ -n "$limits" ] || exit 0

mkdir -p "$dir" && file="$dir/claude-$session.json" &&
  printf '{"at":%s,%s}\n' "$(date +%s)" "$limits" > "$file.$$" && mv "$file.$$" "$file"
find "$dir" -name 'claude-*' -mtime +8 -delete 2>/dev/null

used() {
  printf %s "$limits" | sed -nE "s/.*\"$1\" *: *\{[^}]*\"used_percentage\" *: *([0-9]+).*/$2 \1%/p"
}
five=$(used five_hour 5h)
week=$(used seven_day week)
printf '%s\n' "$five${five:+${week:+ · }}$week"
