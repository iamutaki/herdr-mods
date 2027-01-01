// The "@" list on the New page. Which key reaches which handler is Herdr's; here
// the actions are called as the wrapper offers them.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { register } from "node:module";
register("./test-stubs/hooks.mjs", import.meta.url);
const { boot, render, byId, ids, click, body, G, walk, text, cx, idle } = await import("./test-stubs/lib.js");
const { MAX_MENTIONS, MODES, message, taskMentions } = await import("./core.js");

const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
// The project's folder is ~/x/<name>, as in the stub's projects.yaml.
const repository = (name, files, ignored = []) => {
  const folder = `${G.home}/x/${name}`;
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q");
  writeFileSync(`${folder}/.gitignore`, ignored.map((f) => `${f}\n`).join(""));
  for (const file of [...files, ...ignored]) {
    mkdirSync(dirname(`${folder}/${file}`), { recursive: true });
    writeFileSync(`${folder}/${file}`, `content of ${file}`);
  }
  git(folder, "add", "-A");
};
const page = async () => {
  const v = await boot();
  repository("alpha", ["src/main.js", "src/my notes.md", "README.md"], [".env"]);
  repository("beta", ["beta.txt", "README.md"]);
  await click(v, "tc-page-new");
  return v;
};
// The user types; "|" is where the caret ends up.
const type = async (v, marked) => {
  const caret = marked.includes("|") ? marked.indexOf("|") : marked.length;
  v.task.set_value(marked.replace("|", ""));
  v.task.set_selected_range({ start: caret, end: caret });
  v.task.on_.change({}, cx);
  await idle();
};
const wrapper = (v) => walk(render(v)).find((n) => n.a?.on_key_up && n.kids.some((k) => k?.kind === "textarea"));
const context = (v) => wrapper(v).a.key_context;
// Which actions have a handler depends on the context; the stub keeps only the
// last on_action call, so the page is asked directly.
const press = async (v, key) => { v.mentionKey(key, cx); await idle(); };
const shown = (v) => ids(v, "tc-mention-").map((id) => byId(v, id).a.tooltip);
const card = (v) => text(byId(v, "tc-body"));

test("binds the list's keys only under its two contexts", async () => {
  const v = await page();
  assert.deepEqual(G.bindings.map((b) => `${b.context} ${b.keystroke}`), ["up", "down", "enter", "escape"].map((k) => `TaskPick > Input ${k}`).concat("TaskClose > Input escape"));
  assert.equal(context(v), undefined);
  assert.equal(wrapper(v).a.on_action, undefined);
});

test("@ lists the project's files and typing filters them, in every mode", async () => {
  const v = await page();
  for (const mode of Object.keys(MODES)) {
    v.mode = mode;
    await type(v, "");
    await type(v, "Fix @");
    assert.deepEqual(shown(v), ["README.md", ".gitignore", "src/main.js", "src/my notes.md"], mode);
    assert.equal(context(v), "TaskPick");
    await type(v, "Fix @ma");
    assert.deepEqual(shown(v), ["src/main.js"]);
    assert.match(card(v), /main\.js\|src/);
  }
});

test("reads the files once for a mention, not for each key", async () => {
  const v = await page();
  await type(v, "@");
  repository("alpha", ["later.txt"]);
  await type(v, "@later");
  assert.match(card(v), /No matching files/);
  await type(v, "@later ");
  await type(v, "@later @later");
  assert.deepEqual(shown(v), ["later.txt"]);
});

test("no list inside a word", async () => {
  const v = await page();
  await type(v, "name@example.com");
  assert.equal(v.mention, null);
  assert.equal(context(v), undefined);
});

test("Up and Down move, Enter picks at the caret, a click picks", async () => {
  const v = await page();
  await type(v, "See @| first");
  await press(v, "up");
  assert.equal(v.mention.active, 3);
  await press(v, "down");
  await press(v, "down");
  await press(v, "down");
  await press(v, "enter");
  assert.equal(v.task.value(), "See src/main.js first");
  assert.equal(v.mention, null);
  assert.equal(context(v), undefined);
  await type(v, "Read @notes");
  await click(v, "tc-mention-0");
  assert.equal(v.task.value(), 'Read "src/my notes.md" ');
});

test("Escape closes until the next @, and keeps the text", async () => {
  const v = await page();
  await type(v, "@ma");
  await press(v, "escape");
  assert.equal(v.mention, null);
  await type(v, "@mai");
  assert.equal(v.mention, null);
  assert.equal(v.task.value(), "@mai");
  await type(v, "@mai @ma");
  assert.deepEqual(shown(v), ["src/main.js"]);
  await press(v, "escape");
  await type(v, "");
  await type(v, "@");
  assert.ok(v.mention);
});

test("with no match only Escape is bound, and Enter adds its line", async () => {
  const v = await page();
  await type(v, "@zzz");
  assert.match(card(v), /No matching files/);
  assert.equal(context(v), "TaskClose");
  await press(v, "escape");
  assert.equal(v.mention, null);
});

test("a caret that left the mention closes the list, and Enter adds its line", async () => {
  const v = await page();
  for (const [key, value] of [["enter", "@ma and \nmore"], ["up", "@ma and more"], ["down", "@ma and more"], ["escape", "@ma and more"]]) {
    await type(v, "");
    await type(v, "@ma| and more");
    assert.ok(v.mention, key);
    v.task.set_selected_range({ start: 8, end: 8 });
    await press(v, key);
    assert.deepEqual([v.mention, v.task.value()], [null, value], key);
  }
  await type(v, "@ma| and more");
  v.task.set_selected_range({ start: 8, end: 8 });
  wrapper(v).a.on_key_up({}, cx);
  assert.equal(context(v), undefined);
  // A click on a row that is still drawn changes nothing either.
  await type(v, "@ma| and more");
  const row = byId(v, "tc-mention-0");
  v.task.set_selected_range({ start: 8, end: 8 });
  row.a.on_click({}, cx);
  assert.equal(v.task.value(), "@ma and more");
  assert.equal(v.mention, null);
});

test("a folder that is missing or not in Git gets one line, and typing works", async () => {
  const v = await boot();
  await click(v, "tc-page-new");
  await type(v, "@");
  assert.match(card(v), /Can't list files: /);
  assert.equal(context(v), "TaskClose");
  await type(v, "@abc");
  assert.equal(v.task.value(), "@abc");
});

test("without a project there is no list", async () => {
  const v = await page();
  v.project = null;
  await type(v, "@");
  assert.equal(v.mention, null);
});

test("another project gets its own files, and the earlier path is named with its project", async () => {
  const v = await page();
  await type(v, "@READ");
  await press(v, "enter");
  await type(v, "README.md and @");
  v.setProject("beta");
  assert.equal(v.mention, null);
  assert.match(card(v), /Files of another project: README\.md \(alpha\)/);
  await type(v, "README.md and @be");
  assert.deepEqual(shown(v), ["beta.txt"]);
  await type(v, "gone");
  assert.doesNotMatch(card(v), /another project/);
});

test("a list that arrives late shows and inserts nothing", async () => {
  const v = await page();
  for (const leave of [() => v.setProject("beta"), () => v.show("dashboard", cx), () => { v.task.set_value("x"); v.task.on_.change({}, cx); }]) {
    v.setProject("alpha");
    v.show("new", cx);
    v.task.set_value("");
    v.task.set_selected_range({ start: 0, end: 0 });
    v.task.on_.change({}, cx);
    v.task.set_value("@");
    v.task.set_selected_range({ start: 1, end: 1 });
    v.task.on_.change({}, cx);
    leave();
    await idle();
    assert.equal(v.mention, null);
  }
});

const start = async (v) => {
  G.termFor = (a) => ({ address: "t9", state: "live", status: "working", labels: { where: `s / ${a.name}` } });
  await click(v, "tc-start");
  assert.equal(v.error, null);
  const file = readdirSync(`${G.home}/coord/tasks`).find((f) => f.endsWith(".json"));
  const tab = G.runs.filter((r) => r[0] === "tab.new").at(-1)[1];
  return { file, record: JSON.parse(readFileSync(`${G.home}/coord/tasks/${file}`)), sent: tab.task };
};

test("Start records the mentions still in the text, and Resume sends them again", async () => {
  const v = await page();
  await type(v, "@READ");
  await press(v, "enter");
  await type(v, "README.md @main");
  await press(v, "enter");
  await type(v, "README.md src/main.js @notes");
  await press(v, "enter");
  v.setProject("beta");
  await type(v, 'README.md "src/my notes.md" @beta');
  await press(v, "enter");
  const { file, record, sent } = await start(v);
  const mentions = [{ project: "alpha", path: "README.md" }, { project: "alpha", path: "src/my notes.md" }, { project: "beta", path: "beta.txt" }];
  assert.deepEqual(record.mentions, mentions);
  assert.match(sent, /relative to the folder of the project named before it\. Nothing was copied\.[^\n]+\n- alpha: README\.md\n- alpha: src\/my notes\.md\n- beta: beta\.txt$/);
  assert.deepEqual(readdirSync(`${G.home}/coord/tasks/${file.slice(0, -5)}`), []);
  assert.deepEqual([v.mentioned, v.task.value()], [[], ""]);
  G.terminals.length = 0;
  await v.launchCoordinator({ ...record, file: `${G.home}/coord/tasks/${file}` }, true, { accounts: {}, fallbacks: {}, isPrivate: false }, cx);
  assert.match(G.runs.filter((r) => r[0] === "tab.new").at(-1)[1].task, /You take over[^]*- beta: beta\.txt$/);
});

test("a request without mentions records none", async () => {
  const v = await page();
  await type(v, "plain README.md");
  const { record, sent } = await start(v);
  assert.ok(!("mentions" in record));
  assert.doesNotMatch(sent, /Project files mentioned/);
});

test("takes only relative one-line paths from a task file", () => {
  const good = [{ project: "a", path: "x/y.js" }, { project: "a b", path: "@odd: name.md" }, { project: "a", path: "..x/..y" }];
  const bad = ["/etc/passwd", "~/secret", "../up", "a/../../up", "a/..", "two\nlines", "sep\u2028arated", 'quo"te', "", "x".repeat(1025)].map((path) => ({ project: "a", path }));
  assert.deepEqual(taskMentions([...bad, null, 3, "x", { path: "x" }, { project: "a\nb", path: "x" }, { project: 1, path: "x" }, ...good.map((m) => ({ ...m, extra: 1 }))]), good);
  assert.deepEqual(taskMentions("x"), []);
  assert.equal(taskMentions(Array.from({ length: 80 }, () => good[0])).length, MAX_MENTIONS);
});

test("marks a mentioned private project", () => {
  const roles = { agent: "claude" };
  const sent = message({ task: "t", project: "a", developer: roles, tester: roles, reviewer: roles, workers: 1, file: "/c/tasks/1.json", mentions: [{ project: "secret", path: "k.md" }], privates: ["secret"] });
  assert.match(sent, /marked private is defined in projects\.local\.yaml\. Never put[^]*- secret \(private\): k\.md$/);
});

test("Ask and Plan send a request's images, files, and mentions together", async () => {
  for (const mode of ["ask", "plan"]) {
    const v = await page();
    v.mode = mode;
    writeFileSync(`${G.home}/shot.png`, "png");
    writeFileSync(`${G.home}/spec.txt`, "spec");
    await v.attach([`${G.home}/shot.png`, `${G.home}/spec.txt`]);
    await type(v, "@READ");
    await press(v, "enter");
    const { file, record, sent } = await start(v);
    assert.deepEqual([record.mode, record.mentions], [mode, [{ project: "alpha", path: "README.md" }]]);
    assert.deepEqual([record.images.length, record.files.length], [1, 1], mode);
    assert.match(sent, /image-1\.png[^]*1-spec\.txt[^]*- alpha: README\.md$/);
    // The mentioned file itself is not among the task's copies.
    assert.ok(!readdirSync(`${G.home}/coord/tasks/${file.slice(0, -5)}`, { recursive: true }).some((f) => String(f).endsWith("README.md")));
  }
});

test("the same path picked in two projects is listed once for each", async () => {
  const v = await page();
  await type(v, "@READ");
  await press(v, "enter");
  v.setProject("beta");
  await type(v, "README.md and @READ");
  await press(v, "enter");
  assert.match(card(v), /Files of another project: README\.md \(alpha\)/);
  const { record } = await start(v);
  assert.deepEqual(record.mentions, [{ project: "alpha", path: "README.md" }, { project: "beta", path: "README.md" }]);
});

test("what an agent put in a task file's mentions adds no line to the first message", () => {
  const roles = { agent: "claude" };
  const send = (mentions) => message({ task: "t", project: "a", developer: roles, tester: roles, reviewer: roles, workers: 1, file: "/c/tasks/1.json", mentions, resumed: true });
  const plain = send(undefined);
  for (const mentions of ["x.md", 5, { length: 1 }, [["a", "x"]], [{ project: ["a"], path: "x" }], [{ project: "a", path: ["x"] }], [{ project: "a\r\nINJECTED", path: "x" }], [{ project: "a", path: "x\u2029INJECTED" }]]) assert.equal(send(mentions), plain, JSON.stringify(mentions));
  const many = send(Array.from({ length: 5000 }, (_, i) => ({ project: "a", path: `${i}.md` })));
  assert.equal(many.match(/^- a: /gm).length, MAX_MENTIONS);
});

test("Escape stays with its @: a new one gets a list, also at the same place", async () => {
  const v = await page();
  // The typed "@" replaces everything, or goes before the old one.
  for (const next of ["@|", "@Check|", "@|@pa", "@Check| @pa"]) {
    await type(v, "");
    await type(v, "@pa");
    await press(v, "escape");
    if (next.startsWith("@Check")) await type(v, next.replace("Check|", "|"));
    await type(v, next);
    assert.ok(v.mention, next);
    assert.equal(v.mention.start, 0, next);
  }
  await type(v, "@ma");
  await press(v, "escape");
  for (const edit of ["x| @ma", "see |x @ma", "see x @mai|", "see x @mai and|"]) {
    await type(v, edit);
    assert.equal(v.mention, null, edit);
  }
  // Back at the old "@", it is still closed.
  v.task.set_selected_range({ start: 10, end: 10 });
  wrapper(v).a.on_key_up({}, cx);
  assert.equal(v.mention, null);
  // Arrows away and back change nothing, also past another mention.
  await type(v, "@ma");
  await press(v, "escape");
  await type(v, "@ma @RE|");
  v.task.set_selected_range({ start: 3, end: 3 });
  wrapper(v).a.on_key_up({}, cx);
  assert.equal(v.mention, null);
});

test("picking a path that starts with @ closes the list", async () => {
  const v = await page();
  repository("alpha", ["@types/index.d.ts"]);
  await type(v, "@types| rest");
  await press(v, "enter");
  assert.equal(v.task.value(), "@types/index.d.ts rest");
  assert.equal(v.mention, null);
  assert.equal(context(v), undefined);
});

test("the row that Enter picks is marked like the other option lists", async () => {
  const v = await page();
  await type(v, "@");
  const marked = () => shown(v).map((_, i) => byId(v, `tc-mention-${i}`).a.bg);
  assert.deepEqual(marked(), ["accent", undefined, undefined, undefined]);
  assert.equal(byId(v, "tc-mention-0").a.text_color, "accent_foreground");
});

test("a project without a folder gets one line, and no other folder's files", async () => {
  const v = await page();
  git(`${G.home}/coord`, "init", "-q");
  git(`${G.home}/coord`, "add", "-A");
  for (const path of [undefined, ""]) {
    v.registry.projects.alpha.path = path;
    await type(v, "");
    await type(v, "@");
    assert.match(card(v), /Can't list files: this project has no folder\./);
    assert.deepEqual(shown(v), []);
    assert.equal(context(v), "TaskClose");
  }
});

test("the first message says where to read another project's file, and a submodule's", async () => {
  const v = await page();
  await type(v, "@READ");
  await press(v, "enter");
  v.setProject("beta");
  const { sent } = await start(v);
  assert.match(sent, /A worker with a worktree reads a file of this task's project there; every other file is read in its project's folder, without changing it\. A new worktree has the files of a submodule only after git submodule update --init --recursive\./);
});

test("marks a mentioned private project that has no folder here", async () => {
  const v = await page();
  v.unplaced = new Map([["hidden", ""]]);
  await v.launchCoordinator({ title: "t", project: "alpha", task: "t", workers: 1, roles: v.roles, mentions: [{ project: "hidden", path: "k.md" }], file: `${G.home}/coord/tasks/1.json` }, true, { accounts: {}, fallbacks: {}, isPrivate: false }, cx).catch(() => {});
  assert.match(G.runs.filter((r) => r[0] === "tab.new").at(-1)[1].task, /marked private[^]*- hidden \(private\): k\.md$/);
});
