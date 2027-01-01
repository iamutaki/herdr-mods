import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { hasPath, indexFiles, listFiles, matchFiles, mentionAt, movedAt, replaceMention } from "./mention.js";

// "|" marks the caret.
const at = (marked) => {
  const caret = marked.indexOf("|");
  return mentionAt(marked.replace("|", ""), { start: caret, end: caret });
};
const picked = (marked, path) => {
  const text = marked.replace("|", "");
  const edit = replaceMention(text, at(marked), path);
  const next = text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
  return `${next.slice(0, edit.caret)}|${next.slice(edit.caret)}`;
};

test("finds a mention at the start of the text and after whitespace", () => {
  assert.deepEqual(at("@|"), { start: 0, end: 1, query: "" });
  assert.deepEqual(at("@ma|in"), { start: 0, end: 3, query: "ma" });
  assert.deepEqual(at("Read @src/ma|"), { start: 5, end: 12, query: "src/ma" });
  assert.deepEqual(at("Read\n@a|"), { start: 5, end: 7, query: "a" });
  assert.deepEqual(at("Read\t@icon@2x|"), { start: 5, end: 13, query: "icon@2x" });
  // UTF-16 offsets: the emoji counts as two.
  assert.deepEqual(at("😀 @é|"), { start: 3, end: 5, query: "é" });
});

test("finds no mention inside a word, past a space, or with a selection", () => {
  for (const text of ["name@example.com|", "a@|", "(@a|", "@a |", "@a b|", "|@a", "plain|", "|"]) assert.equal(at(text), null, text);
  assert.equal(mentionAt("@abc", { start: 1, end: 3 }), null);
});

test("replaces the mention and leaves the rest of the text", () => {
  assert.equal(picked("@ma|", "src/main.js"), "src/main.js |");
  assert.equal(picked("Fix @ma| today", "src/main.js"), "Fix src/main.js| today");
  assert.equal(picked("Fix @|\nthen test", "a.js"), "Fix a.js|\nthen test");
  // Only up to the caret is replaced.
  assert.equal(picked("See @ma|il", "main.js"), "See main.js |il");
  assert.equal(picked("😀 @r| é", "README.md"), "😀 README.md| é");
});

test("keeps a path with spaces together in quotes", () => {
  assert.equal(picked("Read @no|", "docs/my notes.md"), 'Read "docs/my notes.md" |');
});

test("keeps a picked path only while it is in the text as a whole", () => {
  for (const text of ["a.js", "see a.js now", "(a.js)", "Fix a.js.", "a.js, b", "a.js\n", '"my a.js"', '"see a.js"', '"a.js and b"']) assert.ok(hasPath(text, "a.js"), text);
  for (const text of ["", "data.js", "a.json", "a.js.bak", "src/a.js", "a.js/x"]) assert.ok(!hasPath(text, "a.js"), text);
  assert.ok(hasPath('Read "my a.js" first', "my a.js"));
  assert.ok(!hasPath("Read my a.js first", "my a.js"));
  assert.ok(hasPath("data.js and a.js", "a.js"));
  assert.ok(hasPath("README.md-nya", "README.md"));
  assert.ok(hasPath("a.js-old", "a.js"));
});

const names = (files, query, limit) => matchFiles(indexFiles(files), query, limit).map((m) => m.path);

test("ranks the start of the file name first, then the name, then the path", () => {
  const files = ["app/main.js", "domain.js", "main/readme.md", "src/deep/Main.swift", "other.txt"];
  assert.deepEqual(names(files, "MAIN"), ["app/main.js", "src/deep/Main.swift", "domain.js", "main/readme.md"]);
  assert.deepEqual(names(files, "deep/ma"), ["src/deep/Main.swift"]);
  assert.deepEqual(names(files, "nothing"), []);
});

test("shows at most 8 matches, shorter paths first", () => {
  const files = Array.from({ length: 30 }, (_, i) => `${"x".repeat(30 - i)}/file.js`);
  const shown = names(files, "file");
  assert.equal(shown.length, 8);
  assert.deepEqual(shown, files.slice(-8).reverse());
  assert.equal(names(files, "").length, 8);
  // Better matches win over shorter ones found earlier.
  assert.deepEqual(names(["a/b", "ab", "long/folder/b.js"], "b", 2), ["a/b", "long/folder/b.js"]);
});

test("gives a match its file name and folder", () => {
  assert.deepEqual(matchFiles(indexFiles(["a/b/c.js"]), "c"), [{ path: "a/b/c.js", name: "c.js", folder: "a/b" }]);
  assert.deepEqual(matchFiles(indexFiles(["c.js"]), "c"), [{ path: "c.js", name: "c.js", folder: "" }]);
});

const exec = (command, args) => new Promise((resolve) => execFile(command, args, { maxBuffer: 8 << 20 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));

const repository = (folder, files) => {
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q");
  write(folder, files);
  commit(folder);
};
const write = (folder, files) => {
  for (const name of files) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), "x");
  }
};
const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "protocol.file.allow=always", "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
const commit = (folder) => {
  git(folder, "add", "-A");
  git(folder, "commit", "-qm", "x");
};

test("lists tracked files, in nested submodules too, and nothing Git ignores", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mention-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, "main");
  repository(join(root, "deep"), ["deep.txt"]);
  repository(join(root, "sub"), ["sub.txt"]);
  git(join(root, "sub"), "submodule", "add", "-q", join(root, "deep"), "nested");
  commit(join(root, "sub"));
  repository(main, ["a.txt", "app/b c.txt", "quo\"te.txt", "new\nline.txt"]);
  git(main, "submodule", "add", "-q", join(root, "sub"), "inner");
  git(main, "submodule", "add", "-q", join(root, "deep"), "absent");
  git(main, "submodule", "update", "--init", "--recursive", "-q");
  writeFileSync(join(main, ".gitignore"), ".env\n");
  commit(main);
  git(main, "submodule", "deinit", "-q", "-f", "absent");
  write(main, [".env", "untracked.txt", "inner/nested/untracked.txt"]);
  const paths = async (folder) => (await listFiles(exec, folder)).map((f) => f.path).sort();
  assert.deepEqual(await paths(main), [".gitignore", ".gitmodules", "a.txt", "app/b c.txt", "inner/.gitmodules", "inner/nested/deep.txt", "inner/sub.txt"]);
  // Relative to the project's folder, also when that is a folder of the repository.
  assert.deepEqual(await paths(join(main, "app")), ["b c.txt"]);
});

test("lists a file in a merge conflict once", async () => {
  const stdout = ["100644 a", "100644 a", "100755 a", "120000 b", ""].join("\0");
  assert.deepEqual((await listFiles(async () => ({ code: 0, stdout }), "x")).map((f) => f.path), ["a", "b"]);
});

test("leaves out the half path where the output was cut", async () => {
  const stdout = ["100644 whole.js", "100644 src/ha"].join("\0");
  assert.deepEqual((await listFiles(async () => ({ code: 0, stdout }), "x")).map((f) => f.path), ["whole.js"]);
});

test("says in one line that a folder's files can't be listed", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mention-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const line = /^Error: Can't list files: [^\n]+$/;
  await assert.rejects(listFiles(exec, root), line);
  await assert.rejects(listFiles(exec, join(root, "missing")), line);
  await assert.rejects(listFiles(async () => { throw new Error("git is not installed"); }, root), line);
});

test("an edit around a picked path keeps it, and only a longer path or word does not", () => {
  for (const after of [":12", "#L3", "'s", "`", "'", "**", ">", "。"]) assert.ok(hasPath(`see a.js${after}`, "a.js"), after);
  for (const text of ["`a.js`", "'a.js'", '"a.js"', "**a.js**", "<a.js>", '`"my a.js"`:3']) assert.ok(hasPath(text, text.includes("my") ? "my a.js" : "a.js"), text);
  for (const text of ["a.jsx", "a.js_1", "x-a.js", "@a.js", '"my a.js".bak']) assert.ok(!hasPath(text, text.includes("my") ? "my a.js" : "a.js"), text);
});

test("follows the dismissed @ through edits, and forgets it when replaced", () => {
  // before, after, caret after the edit, where the "@" at 0 or `at` is then
  for (const [at, before, after, caret, moved] of [
    [0, "@ma", "@mai", 4, 0],
    [0, "@ma", "@@ma", 1, 1],
    [0, "@ma", "x @ma", 2, 2],
    [4, "see @ma", "@ma", 0, 0],
    [4, "see @ma", "see @ma more", 12, 4],
    [4, "see @ma", "see ", 4, null],
    [0, "@pa", "", 0, null],
    [0, "@pa", "@re", 3, null],
    [4, "see @pa", "other text", 10, null],
  ]) assert.equal(movedAt(at, before, after, caret), moved, `${before} -> ${after}`);
});
