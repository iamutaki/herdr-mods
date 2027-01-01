#!/bin/sh
# Prints the paths of the copied files, one a line. With none, saves the
# clipboard's image to the file $1 and prints its path. Prints nothing when there
# is neither. A line break in a file's name is printed as "?", so that it is
# reported as unreadable instead of being read as another path. A copied file
# that is gone is printed as "!" and its name, if the clipboard has one.
out=$1
mkdir -p "$(dirname "$out")" || exit 1
if command -v osascript >/dev/null; then
  files=$(osascript -l JavaScript 2>/dev/null <<'SCRIPT'
ObjC.import("AppKit");
const items = $.NSPasteboard.generalPasteboard.pasteboardItems;
const paths = [];
for (let i = 0; i < items.count; i++) {
  const url = items.objectAtIndex(i).stringForType("public.file-url");
  if (url.isNil()) continue;
  // Finder can give a file by its id; filePathURL gives its path, or nothing
  // when the file is gone.
  const file = $.NSURL.URLWithString(url).filePathURL;
  const name = items.objectAtIndex(i).stringForType("public.utf8-plain-text");
  const line = file.isNil() ? "!" + (name.isNil() ? "" : ObjC.unwrap(name)) : ObjC.unwrap(file.path);
  paths.push(line.replace(/[\r\n]/g, "?"));
}
paths.join("\n");
SCRIPT
  )
  if [ -n "$files" ]; then
    printf '%s\n' "$files"
    exit 0
  fi
  osascript - "$out" 2>/dev/null <<'SCRIPT' || rm -f "$out"
on run argv
  set imageData to the clipboard as «class PNGf»
  set target to open for access POSIX file (item 1 of argv) with write permission
  set eof target to 0
  write imageData to target
  close access target
  return item 1 of argv
end run
SCRIPT
else
  # Copied files come as a list of file:// addresses, with %xx for some bytes.
  files=$({ wl-paste --type text/uri-list 2>/dev/null || xclip -selection clipboard -t text/uri-list -o 2>/dev/null; } | LC_ALL=C awk '
    function hex(c) { return index("0123456789abcdef", tolower(c)) - 1 }
    sub(/^file:\/\/(localhost)?\//, "/") {
      sub(/\r$/, "")
      path = ""
      while (match($0, /%[0-9A-Fa-f][0-9A-Fa-f]/)) {
        byte = 16 * hex(substr($0, RSTART + 1, 1)) + hex(substr($0, RSTART + 2, 1))
        path = path substr($0, 1, RSTART - 1) (byte == 0 || byte == 10 || byte == 13 ? "?" : sprintf("%c", byte))
        $0 = substr($0, RSTART + 3)
      }
      print path $0
    }')
  if [ -n "$files" ]; then
    printf '%s\n' "$files"
    exit 0
  fi
  # Each tool writes the file anew, and only a whole image is kept.
  if { wl-paste --type image/png > "$out" 2>/dev/null && [ -s "$out" ]; } ||
    { xclip -selection clipboard -t image/png -o > "$out" 2>/dev/null && [ -s "$out" ]; }; then
    printf '%s\n' "$out"
  else
    rm -f "$out"
  fi
fi
exit 0
