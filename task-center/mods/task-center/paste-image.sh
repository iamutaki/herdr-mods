#!/bin/sh
# Saves the clipboard's image to the file $1 and prints its path. When an image
# file was copied, prints that file's path. Prints nothing when there is none.
out=$1
mkdir -p "$(dirname "$out")" || exit 1
if command -v osascript >/dev/null; then
  osascript - "$out" 2>/dev/null <<'SCRIPT' || rm -f "$out"
on run argv
  try
    return POSIX path of (the clipboard as «class furl»)
  end try
  set imageData to the clipboard as «class PNGf»
  set target to open for access POSIX file (item 1 of argv) with write permission
  set eof target to 0
  write imageData to target
  close access target
  return item 1 of argv
end run
SCRIPT
else
  # Each tool writes the file anew, and only a whole image is kept.
  if { wl-paste --type image/png > "$out" 2>/dev/null && [ -s "$out" ]; } ||
    { xclip -selection clipboard -t image/png -o > "$out" 2>/dev/null && [ -s "$out" ]; }; then
    printf '%s\n' "$out"
  else
    rm -f "$out"
  fi
fi
exit 0
