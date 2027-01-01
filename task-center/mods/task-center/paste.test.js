import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("paste-image.sh", import.meta.url));

// Runs the script where the clipboard tools are the fakes given, and no others:
// the real clipboard is never read.
function paste(t, fakes) {
  const home = mkdtempSync(`${tmpdir()}/tc-paste-`);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(`${home}/bin`);
  for (const tool of ["mkdir", "dirname", "rm", "cat", "awk"]) symlinkSync(existsSync(`/bin/${tool}`) ? `/bin/${tool}` : `/usr/bin/${tool}`, `${home}/bin/${tool}`);
  for (const [name, body] of Object.entries(fakes)) writeFileSync(`${home}/bin/${name}`, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const out = `${home}/images/1.png`;
  const printed = execFileSync("/bin/sh", [script, out], { env: { PATH: `${home}/bin` }, encoding: "utf8" }).replace(/\n$/, "");
  return { out, printed, saved: existsSync(out) ? readFileSync(out, "utf8") : null };
}

test("a failed tool leaves no file", (t) => {
  const failing = "printf partial; exit 1";
  for (const fakes of [{ "wl-paste": failing, xclip: failing }, { "wl-paste": failing }, { osascript: '[ "$1" = -l ] && exit 1; printf partial > "$2"; exit 1' }]) {
    const { printed, saved } = paste(t, fakes);
    assert.deepEqual([printed, saved], ["", null]);
  }
});

test("xclip's output replaces what wl-paste left", (t) => {
  const { out, printed, saved } = paste(t, { "wl-paste": "printf partial; exit 1", xclip: "printf image" });
  assert.deepEqual([printed, saved], [out, "image"]);
});

test("wl-paste and osascript save the image", (t) => {
  for (const fakes of [{ "wl-paste": "printf image", xclip: "printf other" }, { osascript: '[ "$1" = -l ] && exit 0; printf image > "$2"; echo "$2"' }]) {
    const { out, printed, saved } = paste(t, fakes);
    assert.deepEqual([printed, saved], [out, "image"]);
  }
});

test("copied files are printed, one a line, instead of an image", (t) => {
  const list = [
    "# a comment",
    "file:///home/x/two%20words%20.txt\\r",
    "file://localhost/home/x/%C3%A9t%C3%A9.pdf",
    "file:///home/x/100%25.log",
    "file:///home/x/a%0Ab",
    "file://otherhost/share/x",
    "https://example.com/x",
  ];
  const tool = `case "$*" in *uri-list*) printf '%b\\n' ${list.map((l) => `'${l}'`).join(" ")};; *) printf image;; esac`;
  for (const fakes of [{ "wl-paste": tool }, { "wl-paste": "exit 1", xclip: tool }]) {
    const { printed, saved } = paste(t, fakes);
    assert.deepEqual([printed.split("\n"), saved], [["/home/x/two words .txt", "/home/x/été.pdf", "/home/x/100%.log", "/home/x/a?b"], null]);
  }
  const { printed, saved } = paste(t, { osascript: '[ "$1" = -l ] && printf "/a b\\n/c\\n"' });
  assert.deepEqual([printed, saved], ["/a b\n/c", null]);
});

// The real script, reading a pasteboard of the test's own instead of the clipboard.
test("macOS gives every copied file's path", { skip: process.platform !== "darwin" }, (t) => {
  const dir = mkdtempSync(`${tmpdir()}/tc-pasteboard-`);
  const name = `task-center-test-${process.pid}`;
  const board = `ObjC.import("AppKit"); const board = $.NSPasteboard.pasteboardWithName("${name}");`;
  const jxa = (code) => execFileSync("osascript", ["-l", "JavaScript", "-e", `${board} ${code}`]);
  t.after(() => {
    jxa("board.releaseGlobally;");
    rmSync(dir, { recursive: true, force: true });
  });
  const files = ["two words.txt", "été.pdf", "100% #1?.log"].map((n) => `${realpathSync(dir)}/${n}`);
  for (const file of files) writeFileSync(file, "x");
  jxa(`board.clearContents; const urls = $.NSMutableArray.alloc.init; ${JSON.stringify(files)}.forEach((p) => urls.addObject($.NSURL.fileURLWithPath(p))); board.writeObjects(urls);`);
  const own = readFileSync(script, "utf8").replace("$.NSPasteboard.generalPasteboard", `$.NSPasteboard.pasteboardWithName("${name}")`);
  assert.ok(own.includes(name) && !own.includes("generalPasteboard"));
  writeFileSync(`${dir}/paste.sh`, own);
  const printed = execFileSync("/bin/sh", [`${dir}/paste.sh`, `${dir}/out.png`], { encoding: "utf8" });
  assert.deepEqual(printed.split("\n").map((p) => p.normalize("NFC")), [...files, ""]);
});

test("macOS: a copied file that is gone does not lose the others", { skip: process.platform !== "darwin" }, (t) => {
  const dir = realpathSync(mkdtempSync(`${tmpdir()}/tc-pasteboard-`));
  const name = `task-center-test-gone-${process.pid}`;
  const board = `ObjC.import("AppKit"); const board = $.NSPasteboard.pasteboardWithName("${name}");`;
  const jxa = (code) => execFileSync("osascript", ["-l", "JavaScript", "-e", `${board} ${code}`], { encoding: "utf8" }).trim();
  t.after(() => {
    jxa("board.releaseGlobally;");
    rmSync(dir, { recursive: true, force: true });
  });
  const [good, named, unnamed] = ["good.txt", "named.txt", "unnamed.txt"].map((n) => `${dir}/${n}`);
  for (const file of [good, named, unnamed]) writeFileSync(file, "x");
  // By id, as Finder gives them, with the name as text where it is known.
  const byId = (file) => jxa(`$.NSURL.fileURLWithPath(${JSON.stringify(file)}).fileReferenceURL.absoluteString.js`);
  const copied = [[byId(named), "named.txt"], [byId(unnamed)], [byId(good), "good.txt"]];
  assert.ok(copied.every(([url]) => url.startsWith("file:///.file/id=")));
  rmSync(named);
  rmSync(unnamed);
  const own = readFileSync(script, "utf8").replace("$.NSPasteboard.generalPasteboard", `$.NSPasteboard.pasteboardWithName("${name}")`);
  writeFileSync(`${dir}/paste.sh`, own);
  const run = (items) => {
    jxa(`board.clearContents; const items = $.NSMutableArray.alloc.init; ${JSON.stringify(items)}.forEach(([url, text]) => { const item = $.NSPasteboardItem.alloc.init; item.setStringForType(url, "public.file-url"); if (text) item.setStringForType(text, "public.utf8-plain-text"); items.addObject(item); }); board.writeObjects(items);`);
    return execFileSync("/bin/sh", [`${dir}/paste.sh`, `${dir}/out.png`], { encoding: "utf8" });
  };
  assert.equal(run(copied), `!named.txt\n!\n${good}\n`);
  // Only lost ones: still said, and no image is looked for.
  assert.equal(run(copied.slice(0, 2)), "!named.txt\n!\n");
  assert.ok(!existsSync(`${dir}/out.png`));
});
