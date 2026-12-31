#!/bin/sh
# Prints the plan limits Codex saved in its sessions of the last 8 days, newest
# session first, one JSON object per line. Nothing else of a session is printed.
find "${CODEX_HOME:-$HOME/.codex}/sessions" -name 'rollout-*.jsonl' -mtime -8 -exec ls -t {} + 2>/dev/null | head -30 |
while IFS= read -r file; do
  # Long sessions can be very large; the last report is near the end.
  tail -c 1000000 "$file" | grep '"type":"token_count"' | grep '"limit_id":"codex"' | tail -1 |
    sed -nE 's/^\{"timestamp":"([^"]+)".*("rate_limits":\{([^{}]|\{[^{}]*\})*\}).*/{"at":"\1",\2}/p'
done
