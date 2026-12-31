import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("paste-image.sh", import.meta.url));

// Runs the script where the clipboard tools are the fakes given, and no others:
// the real clipboard is never read.
function paste(t, fakes) {
  const home = mkdtempSync(`${tmpdir()}/tc-paste-`);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(`${home}/bin`);
  for (const tool of ["mkdir", "dirname", "rm", "cat"]) symlinkSync(existsSync(`/bin/${tool}`) ? `/bin/${tool}` : `/usr/bin/${tool}`, `${home}/bin/${tool}`);
  for (const [name, body] of Object.entries(fakes)) writeFileSync(`${home}/bin/${name}`, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const out = `${home}/images/1.png`;
  const printed = execFileSync("/bin/sh", [script, out], { env: { PATH: `${home}/bin` }, encoding: "utf8" }).trim();
  return { out, printed, saved: existsSync(out) ? readFileSync(out, "utf8") : null };
}

test("a failed tool leaves no file", (t) => {
  const failing = "printf partial; exit 1";
  for (const fakes of [{ "wl-paste": failing, xclip: failing }, { "wl-paste": failing }, { osascript: 'printf partial > "$2"; exit 1' }]) {
    const { printed, saved } = paste(t, fakes);
    assert.deepEqual([printed, saved], ["", null]);
  }
});

test("xclip's output replaces what wl-paste left", (t) => {
  const { out, printed, saved } = paste(t, { "wl-paste": "printf partial; exit 1", xclip: "printf image" });
  assert.deepEqual([printed, saved], [out, "image"]);
});

test("wl-paste and osascript save the image", (t) => {
  for (const fakes of [{ "wl-paste": "printf image", xclip: "printf other" }, { osascript: 'printf image > "$2"; echo "$2"' }]) {
    const { out, printed, saved } = paste(t, fakes);
    assert.deepEqual([printed, saved], [out, "image"]);
  }
});
