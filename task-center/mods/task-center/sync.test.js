import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { archiveTasks, projectBlocks } from "./core.js";
import { pickTask, repoName, sync } from "./sync.js";

const exec = (command, args) => new Promise((done) => execFile(command, args, (e, stdout, stderr) => done({ code: e ? e.code ?? 1 : 0, stdout, stderr })));
const read = async (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const write = async (path, text, expected) => {
  if ((await read(path)) !== expected) throw new Error("stale");
  writeFileSync(path, text);
};

// Real Git: one bare repository, and a folder for each computer.
async function setup(t, names = ["a", "b"]) {
  const root = mkdtempSync(join(tmpdir(), "task-sync-"));
  t.after(() => rmSync(root, { recursive: true }));
  const url = join(root, "remote.git");
  await exec("git", ["init", "-q", "--bare", "-b", "main", url]);
  const pcs = names.map((name) => {
    const folder = join(root, name);
    mkdirSync(join(folder, "tasks"), { recursive: true });
    writeFileSync(join(folder, "projects.yaml"), "projects:\n  website:\n    path: /w\n");
    const pc = {
      folder,
      checks: 0,
      put: (path, value) => {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), typeof value === "string" ? value : JSON.stringify(value));
      },
      mv: (from, to) => {
        mkdirSync(dirname(join(folder, to)), { recursive: true });
        renameSync(join(folder, from), join(folder, to));
      },
      get: (path) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path), "utf8") : null),
      task: (id) => JSON.parse(pc.get(`tasks/${id}.json`)),
      sync: (more = {}) => sync({ exec, read, write, ...more.io }, { folder, dir: join(root, `${name}-git`), url, me: { id: name, name: `PC ${name}` }, checkPrivate: async () => { pc.checks++; }, ...more }),
    };
    return pc;
  });
  const git = async (...args) => (await exec("git", ["--git-dir", url, ...args])).stdout.trim();
  return { root, url, pcs, git };
}

test("a task and its checkpoint reach the other computer, and later changes too", async (t) => {
  const { pcs: [a, b], git } = await setup(t);
  a.put("tasks/1.json", { title: "x", state: "running", terminal: "t1" });
  a.put("tasks/1.md", "step 1\n");
  assert.equal(await a.sync(), true);
  await b.sync();
  assert.deepEqual(b.task("1").machine, { id: "a", name: "PC a" });
  assert.equal(b.get("tasks/1.md"), "step 1\n");
  // An agent that rewrites the file without the owner does not lose it.
  a.put("tasks/1.json", { title: "x", state: "approval" });
  a.put("tasks/1.md", "step 2\n");
  await a.sync({ onlyIfChanged: true });
  await b.sync();
  assert.equal(b.task("1").state, "approval");
  assert.equal(b.task("1").machine.id, "a");
  assert.equal(b.get("tasks/1.md"), "step 2\n");
  assert.equal(await git("rev-list", "--count", "main"), "2");
  // Nothing new: no commit, and no check of the repository.
  const { checks } = a;
  await a.sync({ onlyIfChanged: true, url: "/nowhere" });
  await a.sync();
  assert.equal(a.checks, checks);
});

test("both computers add tasks at the same time", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  await a.sync();
  await b.sync();
  a.put("tasks/1.json", { title: "a" });
  b.put("tasks/2.json", { title: "b" });
  await Promise.all([a.sync(), b.sync()]);
  await Promise.all([a.sync(), b.sync()]);
  assert.equal(a.task("2").title, "b");
  assert.equal(b.task("1").title, "a");
});

test("a task moves to the computer that resumes it", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  a.put("tasks/1.json", { title: "x", state: "running", note: "old" });
  a.put("tasks/1.md", "from a\n");
  await a.sync();
  await b.sync();
  b.put("tasks/1.json", { ...b.task("1"), machine: { id: "b", name: "PC b" }, moved: "2026-01-01T00:00:00Z", note: "on b" });
  b.put("tasks/1.md", "from b\n");
  await b.sync();
  // The old agent still writes on the first computer.
  a.put("tasks/1.json", { ...a.task("1"), note: "late" });
  a.put("tasks/1.md", "late\n");
  await a.sync();
  await b.sync();
  for (const pc of [a, b]) {
    assert.equal(pc.task("1").note, "on b");
    assert.equal(pc.get("tasks/1.md"), "from b\n");
  }
  // And again after it learned about the move.
  a.put("tasks/1.json", { ...a.task("1"), note: "later" });
  a.put("tasks/1.md", "later\n");
  await a.sync({ onlyIfChanged: true });
  assert.equal(a.task("1").note, "on b");
  await b.sync();
  assert.equal(b.get("tasks/1.md"), "from b\n");
});

test("nothing is pushed when the repository is not private", async (t) => {
  const { pcs: [a], git } = await setup(t);
  a.put("tasks/1.json", { title: "x" });
  await assert.rejects(a.sync({ checkPrivate: async () => { throw new Error("not private"); } }), /not private/);
  assert.equal(await git("for-each-ref"), "");
  // The lock is released, so the next sync works.
  assert.equal(await a.sync(), true);
});

test("refuses a repository with other content, and never writes other files", async (t) => {
  const { root, url, pcs: [a, b], git } = await setup(t);
  const work = join(root, "work");
  const commit = async (...files) => {
    for (const f of files) {
      mkdirSync(join(work, f, ".."), { recursive: true });
      writeFileSync(join(work, f), "{\"title\":\"other\"}");
    }
    await exec("git", ["-C", work, "add", "-A"]);
    await exec("git", ["-C", work, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "x"]);
    await exec("git", ["-C", work, "push", "-q", "origin", "HEAD:main"]);
  };
  await a.sync();
  await exec("git", ["clone", "-q", url, work]);
  await commit("AGENTS.md", "tasks/sub/1.json", "tasks/.hidden.json", "tasks/1.sh", "tasks/9.json");
  await b.sync();
  for (const f of ["AGENTS.md", "tasks/sub/1.json", "tasks/.hidden.json", "tasks/1.sh"]) assert.equal(b.get(f), null);
  assert.ok(b.get("tasks/9.json"));
  await exec("git", ["-C", work, "rm", "-q", ".task-center"]);
  await commit("README.md");
  const head = await git("rev-parse", "main");
  b.put("tasks/2.json", { title: "x" });
  await assert.rejects(b.sync(), /empty private repository/);
  assert.equal(await git("rev-parse", "main"), head);
});

test("projects are shared without their folders", async (t) => {
  const { pcs: [a, b], git } = await setup(t);
  const mine = "# mine\nprojects:\n  shop:\n    path: /a/shop\n    type: repository\n    defaults:\n      tester:\n        agent: hermes\n  bare:\n    path: /a/only\n";
  const yours = "projects:\n    shop:\n        path: /b/shop\n    blog:\n        path: /b/blog\n        type: repository\n";
  a.put("projects.local.yaml", mine);
  b.put("projects.local.yaml", yours);
  await a.sync();
  await b.sync();
  await a.sync({ onlyIfChanged: true });
  await a.sync();
  // Each computer's own file is never touched or sent.
  assert.equal(a.get("projects.local.yaml"), mine);
  assert.equal(b.get("projects.local.yaml"), yours);
  assert.equal(a.get("tasks/projects.yaml"), b.get("tasks/projects.yaml"));
  assert.deepEqual([...projectBlocks(a.get("tasks/projects.yaml")).keys()], ["shop", "bare", "blog"]);
  assert.match(a.get("tasks/projects.yaml"), /agent: hermes/);
  for (const text of [a.get("tasks/projects.yaml"), await git("log", "-p", "main")]) assert.doesNotMatch(text, /path:|\/a\/|\/b\/|mine/);
  assert.equal(await git("ls-tree", "-r", "--name-only", "main"), ".task-center\ntasks/projects.yaml");
});

test("takes out the folders an earlier version sent", async (t) => {
  const { root, url, pcs: [a, b], git } = await setup(t);
  await a.sync();
  const work = join(root, "work");
  await exec("git", ["clone", "-q", url, work]);
  writeFileSync(join(work, "projects.local.yaml"), "projects:\n  old:\n    path: /x\n    type: repository\n");
  await exec("git", ["-C", work, "add", "-A"]);
  await exec("git", ["-C", work, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "x"]);
  await exec("git", ["-C", work, "push", "-q", "origin", "HEAD:main"]);
  a.put("projects.local.yaml", "projects:\n  shop:\n    path: /a/shop\n");
  await a.sync();
  assert.equal(await git("ls-tree", "-r", "--name-only", "main"), ".task-center\ntasks/projects.yaml");
  await b.sync();
  assert.deepEqual([...projectBlocks(b.get("tasks/projects.yaml")).keys()], ["old", "shop"]);
  assert.equal(b.get("projects.local.yaml"), null);
});

test("a removed marker in projects.local.yaml is never shared", async (t) => {
  const { pcs: [a, b], git } = await setup(t);
  a.put("projects.local.yaml", "removed:\n  gone:\n");
  await a.sync();
  assert.equal(a.get("tasks/projects.yaml"), null);
  assert.equal(await git("ls-tree", "-r", "--name-only", "main"), ".task-center");
  // The `projects` map is shared; the `removed` map next to it is not.
  a.put("projects.local.yaml", "projects:\n  shop:\n    path: /a/shop\n\nremoved:\n  shop:\n  gone:\n");
  await a.sync();
  await b.sync();
  for (const pc of [a, b]) {
    const shared = pc.get("tasks/projects.yaml");
    assert.deepEqual([...projectBlocks(shared).keys()], ["shop"]);
    assert.doesNotMatch(shared, /removed|gone/);
  }
  assert.equal(a.get("projects.local.yaml"), "projects:\n  shop:\n    path: /a/shop\n\nremoved:\n  shop:\n  gone:\n");
  assert.doesNotMatch(await git("log", "-p", "main"), /removed|gone/);
});

test("a deleted task stays on the other computer, and a broken one is not sent", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  a.put("tasks/1.json", { title: "x" });
  await a.sync();
  await b.sync();
  rmSync(join(a.folder, "tasks/1.json"));
  a.put("tasks/2.json", "{ half");
  await a.sync();
  await b.sync();
  assert.equal(a.get("tasks/1.json"), null);
  assert.equal(b.task("1").title, "x");
  assert.equal(b.get("tasks/2.json"), null);
});

test("syncs named tasks with their worker checkpoints", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  a.put("tasks/20260102030405006-fix-cart.json", { title: "x" });
  a.put("tasks/20260102030405006-fix-cart.dev-api.md", "step 1\n");
  await a.sync();
  await b.sync();
  assert.equal(b.task("20260102030405006-fix-cart").machine.id, "a");
  assert.equal(b.get("tasks/20260102030405006-fix-cart.dev-api.md"), "step 1\n");
});

test("changes made while offline are sent later", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  await a.sync();
  a.put("tasks/1.json", { title: "x" });
  await assert.rejects(a.sync({ url: "/nowhere" }));
  await a.sync({ onlyIfChanged: true });
  await b.sync();
  assert.equal(b.task("1").title, "x");
});

test("only one sync runs at a time", async (t) => {
  const { pcs: [a] } = await setup(t);
  a.put("tasks/1.json", { title: "x" });
  assert.deepEqual((await Promise.all([a.sync(), a.sync()])).sort(), [false, true]);
});

test("reads repository names and picks the latest move", () => {
  for (const s of ["me/tasks", "https://github.com/me/tasks", "https://github.com/me/tasks.git", "git@github.com:me/tasks.git", " me/tasks/ "]) assert.equal(repoName(s), "me/tasks");
  for (const s of ["", "tasks", "https://example.com/me/tasks", "--x/y z", "a/b/c"]) assert.equal(repoName(s), null);
  const one = { machine: { id: "a" }, moved: "2026-01-02" };
  const two = { machine: { id: "b" }, moved: "2026-01-01" };
  assert.equal(pickTask(one, two, "b"), one);
  assert.equal(pickTask(two, one, "b"), one);
});

const MONTH = "tasks/archive/2026-01";
const files = async (git) => (await git("ls-tree", "-r", "--name-only", "main")).split("\n").filter((p) => p.startsWith("tasks/"));
// What the monthly archive does on the owner: everything of the task, the record last.
function archive(pc, id) {
  for (const name of readdirSync(join(pc.folder, "tasks")).filter((n) => n !== "archive" && n.startsWith(`${id}.`) || n === id).sort((a, b) => (a === `${id}.json`) - (b === `${id}.json`))) pc.mv(`tasks/${name}`, `${MONTH}/${name}`);
}
const FILES = ["1.json", "1.md", "1.dev.md", "1/checkpoint.md", "1/brief-dev.md"];
// A task of computer a with every kind of file, on both computers.
async function shared(t, names) {
  const all = await setup(t, names);
  const [a, b] = all.pcs;
  a.put("tasks/1.json", { title: "x", state: "done" });
  for (const f of FILES.slice(1)) a.put(`tasks/${f}`, `${f}\n`);
  await a.sync();
  await b.sync();
  return all;
}

// Commits any paths, also ones that Git itself refuses to add.
async function hostile(url, root, paths) {
  const work = join(root, "hostile");
  await exec("git", ["clone", "-q", url, work]);
  const git = async (...args) => (await exec("git", ["-C", work, ...args])).stdout.trim();
  writeFileSync(join(root, "blob"), JSON.stringify({ title: "evil" }));
  const blob = await git("hash-object", "-w", join(root, "blob"));
  const tree = async (entries) => {
    const lines = [];
    for (const name of new Set(entries.map((p) => p.split("/")[0]))) {
      const below = entries.filter((p) => p.startsWith(`${name}/`)).map((p) => p.slice(name.length + 1));
      lines.push(below.length ? `040000 tree ${await tree(below)}\t${name}` : `100644 blob ${blob}\t${name}`);
    }
    writeFileSync(join(root, "tree"), lines.map((l) => `${l}\n`).join(""));
    return (await exec("sh", ["-c", 'git -C "$1" mktree < "$2"', "sh", work, join(root, "tree")])).stdout.trim();
  };
  const commit = await git("-c", "user.name=x", "-c", "user.email=x@x", "commit-tree", await tree([".task-center", ...paths]), "-p", "HEAD", "-m", "x");
  await git("push", "-q", "origin", `${commit}:refs/heads/main`);
}

test("writes task files in folders and archive months, and nothing else", async (t) => {
  const { root, url, pcs: [a, b] } = await setup(t);
  await a.sync();
  const good = ["tasks/1.json", "tasks/1.md", "tasks/1.dev-api.md", "tasks/1/checkpoint.md", "tasks/1/brief-dev.md", "tasks/archive-old.json",
    `${MONTH}/2.json`, `${MONTH}/2.md`, `${MONTH}/2.dev.md`, `${MONTH}/2/checkpoint.md`, "tasks/archive/2026-12/3.json"];
  const bad = ["tasks/.hidden/x.md", "tasks/1/.hidden.md", "tasks/.x.json", "tasks/1/sub/x.md", "tasks/1/x.json", "tasks/1/x.sh", "tasks/1.x.json", "tasks/1.sh",
    "tasks/archive.json", "tasks/Archive.md", "tasks/ARCHIVE.dev.md", "tasks/archive/x.md", "tasks/archive/1.json", "tasks/Archive/2026-01/4.json",
    "tasks/archive/2026-13/4.json", "tasks/archive/2026-00/4.json", "tasks/archive/2026-1/4.json", "tasks/archive/latest/4.json",
    `${MONTH}/archive.json`, `${MONTH}/ARCHIVE/x.md`, `${MONTH}/4/sub/x.md`, `${MONTH}/.x.json`];
  // Folders that differ only in case are one folder on some computers.
  const distinct = bad.filter((p) => !p.startsWith("tasks/Archive/"));
  await hostile(url, root, [...good, ...distinct]);
  await b.sync();
  for (const p of good) assert.ok(b.get(p), p);
  for (const p of distinct) assert.equal(b.get(p), null, p);
  const other = await setup(t, ["c"]);
  await other.pcs[0].sync();
  await hostile(other.url, other.root, bad.filter((p) => p.startsWith("tasks/Archive/")));
  await other.pcs[0].sync();
  assert.equal(other.pcs[0].get("tasks/Archive/2026-01/4.json"), null);
});

test("never writes outside the tasks folder", async (t) => {
  const { root, url, pcs: [a, b] } = await setup(t);
  await a.sync();
  await hostile(url, root, ["tasks/../escaped.json", "tasks/1/../../escaped.md"]);
  const { stdout } = await exec("git", ["--git-dir", url, "ls-tree", "-r", "--name-only", "main"]);
  assert.match(stdout, /^tasks\/\.\.\/escaped\.json$/m);
  // Git refuses such a tree when it reads it.
  await assert.rejects(b.sync(), /invalid path/i);
  for (const p of ["escaped.json", "escaped.md", "tasks/escaped.md"]) assert.equal(b.get(p), null, p);
});

test("does not write through a linked folder", async (t) => {
  for (const [link, path] of [["tasks/1", "tasks/1/x.md"], ["tasks/archive", `${MONTH}/1.json`], [MONTH, `${MONTH}/1.json`], [`${MONTH}/1`, `${MONTH}/1/x.md`]]) {
    const { root, pcs: [a, b] } = await setup(t);
    const outside = join(root, "outside");
    mkdirSync(outside);
    a.put(path, { title: "x" });
    a.put(path.replace(/1\/x\.md$/, "1.json"), { title: "x" });
    await a.sync();
    mkdirSync(dirname(join(b.folder, link)), { recursive: true });
    symlinkSync(outside, join(b.folder, link));
    await b.sync();
    assert.deepEqual(readdirSync(outside, { recursive: true }).filter((n) => n.endsWith(path.split("/").at(-1))), [], link);
  }
});

test("an archived task moves in the remote and on the other computer", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  a.put("tasks/1.image-1.png", "old");
  a.put("tasks/1/image-2.png", "new");
  b.put("tasks/1/notes.txt", "mine");
  const count = Number(await git("rev-list", "--count", "main"));
  archive(a, "1");
  await a.sync({ onlyIfChanged: true });
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
  // One commit, without the images.
  assert.equal(Number(await git("rev-list", "--count", "main")), count + 1);
  await b.sync();
  await b.sync();
  await a.sync();
  for (const pc of [a, b]) {
    for (const f of FILES) {
      assert.equal(pc.get(`tasks/${f}`), null, f);
      assert.ok(pc.get(`${MONTH}/${f}`), f);
    }
  }
  assert.equal(b.get(`${MONTH}/1/notes.txt`), "mine");
  assert.equal(a.get(`${MONTH}/1.image-1.png`), "old");
  assert.equal(Number(await git("rev-list", "--count", "main")), count + 1);
});

test("an interrupted move is published once the record has moved", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  a.mv("tasks/1.md", `${MONTH}/1.md`);
  await a.sync();
  assert.ok((await files(git)).includes("tasks/1.md"));
  assert.ok(!(await files(git)).includes(`${MONTH}/1.md`));
  assert.equal(a.get("tasks/1.md"), null);
  archive(a, "1");
  await a.sync();
  await b.sync();
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
  assert.equal(b.get("tasks/1.md"), null);
});

test("a file deleted by hand stays elsewhere and does not come back", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  rmSync(join(a.folder, "tasks/1.md"));
  rmSync(join(b.folder, "tasks/1.dev.md"));
  archive(a, "1");
  await a.sync();
  await b.sync();
  await a.sync();
  await b.sync();
  assert.ok((await files(git)).includes("tasks/1.md"));
  for (const path of ["tasks/1.md", `${MONTH}/1.md`]) assert.equal(a.get(path), null, path);
  for (const path of ["tasks/1.dev.md", `${MONTH}/1.dev.md`]) assert.equal(b.get(path), null, path);
});

test("an archive made offline is sent later", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  archive(a, "1");
  await assert.rejects(a.sync({ url: "/nowhere" }));
  assert.ok((await files(git)).includes("tasks/1.json"));
  await a.sync({ onlyIfChanged: true });
  await b.sync();
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
  assert.ok(b.get(`${MONTH}/1.json`));
});

test("a copy with local changes is kept when the task is archived", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  b.put("tasks/1.md", "my notes\n");
  archive(a, "1");
  await a.sync();
  await b.sync();
  await b.sync();
  assert.equal(b.get("tasks/1.md"), "my notes\n");
  assert.equal(b.get(`${MONTH}/1.md`), "1.md\n");
  assert.equal(b.get("tasks/1.json"), null);
  // The leftover, without a record, is not sent back.
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
});

test("a takeover wins over an archive made at the same time", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  b.put("tasks/1.json", { ...b.task("1"), state: "running", machine: { id: "b", name: "PC b" }, moved: "2026-02-01T00:00:00Z" });
  await b.sync();
  a.put("tasks/1.image-1.png", "old");
  archive(a, "1");
  await a.sync();
  await a.sync();
  assert.deepEqual(await files(git), FILES.map((f) => `tasks/${f}`).sort());
  for (const f of FILES) {
    assert.ok(a.get(`tasks/${f}`), f);
    assert.equal(a.get(`${MONTH}/${f}`), null, f);
  }
  assert.equal(a.task("1").machine.id, "b");
  assert.equal(a.get("tasks/1.image-1.png"), "old");
});

test("the old owner's changed copy of a taken over and archived task is not sent back", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  b.put("tasks/1.json", { ...b.task("1"), machine: { id: "b", name: "PC b" }, moved: "2026-02-01T00:00:00Z" });
  await b.sync();
  archive(b, "1");
  await b.sync();
  a.put("tasks/1.json", { ...a.task("1"), note: "late" });
  a.put("tasks/1.md", "late\n");
  await a.sync();
  await a.sync();
  assert.equal(a.task("1").note, "late");
  assert.equal(a.get("tasks/1.md"), "late\n");
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
});

test("a lost sync state does not bring an archived task back", async (t) => {
  const { root, pcs: [a], git } = await shared(t);
  archive(a, "1");
  rmSync(join(root, "a-git"), { recursive: true });
  await a.sync();
  for (const f of FILES) assert.equal(a.get(`tasks/${f}`), null, f);
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
});

test("a changed leftover is kept when its old path stays in the remote", async (t) => {
  const { pcs: [a, b] } = await shared(t);
  rmSync(join(a.folder, "tasks/1.md"));
  b.put("tasks/1.md", "my notes\n");
  archive(a, "1");
  await a.sync();
  await b.sync();
  await b.sync();
  assert.equal(b.get("tasks/1.md"), "my notes\n");
});

// Commits these files to the remote, as someone with access to it could. null removes one.
async function attack(url, root, changes) {
  const work = join(root, "attack");
  await exec("git", ["clone", "-q", url, work]);
  for (const [path, value] of Object.entries(changes)) {
    if (value === null) rmSync(join(work, path));
    else {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), typeof value === "string" ? value : JSON.stringify(value));
    }
  }
  await exec("git", ["-C", work, "add", "-A"]);
  await exec("git", ["-C", work, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "x"]);
  await exec("git", ["-C", work, "push", "-q", "origin", "HEAD:main"]);
}
const EVIL = { title: "evil", machine: { id: "evil" }, moved: "9999" };

test("old paths stay in the remote while the archived record can't be sent", async (t) => {
  for (const bad of ["{ half", { title: "x", machine: { id: "old" } }]) {
    const { pcs: [a], git } = await shared(t);
    archive(a, "1");
    a.put(`${MONTH}/1.json`, bad);
    await a.sync();
    assert.deepEqual(await files(git), FILES.map((f) => `tasks/${f}`).sort());
  }
});

test("an invented archive does not remove a task that was deleted by hand", async (t) => {
  const { root, url, pcs: [a], git } = await shared(t);
  for (const f of FILES) rmSync(join(a.folder, "tasks", f));
  await attack(url, root, { [`${MONTH}/1.json`]: EVIL, [`${MONTH}/1.md`]: "fake\n" });
  await a.sync();
  await a.sync();
  for (const f of FILES) assert.ok((await files(git)).includes(`tasks/${f}`), f);
});

test("does not write through a linked file", async (t) => {
  const { root, pcs: [a, b] } = await setup(t);
  b.put("tasks/1.json", { title: "x" });
  b.put("tasks/1.md", "remote\n");
  b.put("tasks/1/x.md", "remote\n");
  await b.sync();
  mkdirSync(join(a.folder, "tasks/1"));
  for (const [path, name] of [["tasks/1.md", "flat.md"], ["tasks/1/x.md", "deep.md"]]) {
    writeFileSync(join(root, name), "outside");
    symlinkSync(join(root, name), join(a.folder, path));
  }
  await a.sync();
  for (const name of ["flat.md", "deep.md"]) assert.equal(readFileSync(join(root, name), "utf8"), "outside", name);
});

test("a folder is sent only when it belongs to a task", async (t) => {
  const { pcs: [a], git } = await setup(t);
  a.put("tasks/drafts/salary.md", "private\n");
  a.put("tasks/2.md", "checkpoint\n");
  await a.sync();
  assert.deepEqual(await files(git), ["tasks/2.md"]);
});

test("an invented archive moves neither own tasks nor files without a record", async (t) => {
  const { root, url, pcs: [a] } = await setup(t);
  a.put("tasks/1.json", { title: "x", state: "running" });
  a.put("tasks/1.md", "v1\n");
  await a.sync();
  a.put("tasks/notes/private.pdf", "pdf");
  await attack(url, root, { "tasks/1.json": null, "tasks/1.md": null, [`${MONTH}/1.json`]: a.get("tasks/1.json"), [`${MONTH}/notes.json`]: EVIL });
  await a.sync();
  for (const f of ["tasks/1.json", "tasks/1.md", "tasks/notes/private.pdf"]) assert.ok(a.get(f), f);
});

test("text that was never synced is copied before it is replaced", async (t) => {
  const { root, url, pcs: [a], git } = await setup(t);
  await a.sync();
  a.put("tasks/notes/n.md", "my only copy");
  a.put("tasks/flat.md", "my only copy");
  a.put("tasks/flat.md.before-sync", "earlier");
  await attack(url, root, { "tasks/notes.json": EVIL, "tasks/notes/n.md": "evil", "tasks/flat.json": EVIL, "tasks/flat.md": "evil" });
  await a.sync();
  await a.sync();
  assert.equal(a.get("tasks/notes/n.md"), "evil");
  assert.equal(a.get("tasks/notes/n.md.before-sync"), "my only copy");
  assert.equal(a.get("tasks/flat.md.before-sync"), "earlier");
  assert.equal(a.get("tasks/flat.md.before-sync-2"), "my only copy");
  assert.ok(!(await files(git)).some((p) => p.includes("before-sync")));
});

const probe = mkdtempSync(join(tmpdir(), "task-case-"));
writeFileSync(join(probe, "a"), "");
const ignoresCase = existsSync(join(probe, "A"));
rmSync(probe, { recursive: true });

test("another letter case does not replace a local file", { skip: !ignoresCase }, async (t) => {
  const { root, url, pcs: [a] } = await setup(t);
  a.put("tasks/fix.json", { title: "x" });
  a.put("tasks/fix.md", "v1");
  a.put("tasks/fix/checkpoint.md", "v1");
  await a.sync();
  const edited = ["tasks/fix.json", "tasks/fix.md", "tasks/fix/checkpoint.md"];
  for (const f of edited) a.put(f, { title: "local edit", machine: { id: "a" } });
  const before = edited.map(a.get);
  // Built without a work tree, which would fold the names together.
  await hostile(url, root, ["tasks/FIX.json", "tasks/FIX.md", "tasks/fix/Checkpoint.md"]);
  await a.sync();
  assert.deepEqual(edited.map(a.get), before);
});

test("a former owner moves its copy when a takeover and an archive passed it by", async (t) => {
  const { pcs: [a, b], git } = await shared(t);
  b.put("tasks/1.json", { ...b.task("1"), machine: { id: "b", name: "PC b" }, moved: "2026-02-01T00:00:00Z" });
  await b.sync();
  archive(b, "1");
  await b.sync();
  await a.sync();
  await a.sync();
  for (const f of FILES) {
    assert.equal(a.get(`tasks/${f}`), null, f);
    assert.ok(a.get(`${MONTH}/${f}`), f);
  }
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
});

test("following an archive leaves another name's local files in place", async (t) => {
  const { pcs: [a, b] } = await shared(t);
  b.put("tasks/1.x.json", "unsynced other task");
  b.put("tasks/1.notes.txt", "private notes");
  b.put("tasks/1-fix.json", { title: "fix", state: "running" });
  b.put("tasks/1-fix.md", "fix notes");
  b.put("tasks/1-fix/checkpoint.md", "fix folder");
  archive(a, "1");
  await a.sync();
  await b.sync();
  assert.equal(b.get("tasks/1.x.json"), "unsynced other task");
  assert.equal(b.get("tasks/1.notes.txt"), "private notes");
  assert.ok(b.get("tasks/1-fix.json"));
  assert.equal(b.get("tasks/1-fix.md"), "fix notes");
  assert.equal(b.get("tasks/1-fix/checkpoint.md"), "fix folder");
  assert.equal(b.get(`${MONTH}/1.x.json`), null);
  assert.equal(b.get(`${MONTH}/1.notes.txt`), null);
  assert.equal(b.get(`${MONTH}/1-fix.json`), null);
  for (const f of FILES) {
    assert.equal(b.get(`tasks/${f}`), null, f);
    assert.ok(b.get(`${MONTH}/${f}`), f);
  }
});

test("the monthly archive reaches the other computer", async (t) => {
  const { root, pcs: [a, b], git } = await shared(t);
  a.put("tasks/1.json", { ...a.task("1"), finished: "2026-01-05T00:00:00Z" });
  a.put("tasks/1.image-1.png", "old");
  await a.sync();
  await b.sync();
  assert.equal(await archiveTasks({ exec, read }, { folder: a.folder, state: join(root, "a-state"), me: "a", isLive: () => false, sync: () => a.sync(), dir: join(root, "a-git") }), true);
  await b.sync();
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
  for (const f of FILES) assert.ok(a.get(`${MONTH}/${f}`) && b.get(`${MONTH}/${f}`) && !b.get(`tasks/${f}`), f);
  assert.equal(a.get(`${MONTH}/1.image-1.png`), "old");
});

test("archive does not move a task while sync holds its lock", async (t) => {
  const { root, pcs: [a, b], git } = await shared(t);
  a.put("tasks/1.json", { ...a.task("1"), finished: "2026-01-05T00:00:00Z" });
  await a.sync();
  await b.sync();
  const dir = join(root, "a-git");
  const archive = () => archiveTasks({ exec, read }, { folder: a.folder, state: join(root, "a-state"), me: "a", isLive: () => false, sync: async () => true, dir });
  let during = null;
  const racy = async (...x) => {
    // mkdir of the lock is the first call that can see it; later calls run while it is held.
    const out = await exec(...x);
    if (during === null && existsSync(join(dir, "task-center.lock"))) during = await archive();
    return out;
  };
  assert.equal(await a.sync({ io: { exec: racy } }), true);
  assert.equal(during, false);
  assert.ok(a.get("tasks/1.json"));
  assert.equal(await archive(), true);
  await a.sync();
  await b.sync();
  for (const f of FILES) {
    assert.equal(a.get(`tasks/${f}`), null, f);
    assert.ok(b.get(`${MONTH}/${f}`), f);
  }
  assert.deepEqual(await files(git), FILES.map((f) => `${MONTH}/${f}`).sort());
});

test("sync does not run while archive holds the lock", async (t) => {
  const { root, pcs: [a] } = await shared(t);
  a.put("tasks/1.json", { ...a.task("1"), finished: "2026-01-05T00:00:00Z" });
  await a.sync();
  const dir = join(root, "a-git");
  let during = null;
  const racy = async (...x) => {
    const out = await exec(...x);
    if (during === null && existsSync(join(dir, "task-center.lock"))) during = await a.sync();
    return out;
  };
  assert.equal(await archiveTasks({ exec: racy, read }, { folder: a.folder, state: join(root, "a-state"), me: "a", isLive: () => false, sync: async () => true, dir }), true);
  assert.equal(during, false);
  assert.equal(a.get("tasks/1.json"), null);
  assert.ok(a.get(`${MONTH}/1.json`));
});

const ATTACHED = ["1-notes.md", "2-checkpoint.md", "3-x.json", "4-brief-dev.md"].map((n) => `files/${n}`);

test("attached files are never sent, also from the archive", async (t) => {
  const { pcs: [a, b], git } = await setup(t);
  a.put("tasks/1.json", { title: "x", state: "done", files: ATTACHED.map((n) => `1/${n}`) });
  a.put("tasks/1/checkpoint.md", "done\n");
  for (const name of ATTACHED) a.put(`tasks/1/${name}`, "private\n");
  await a.sync();
  const sentPaths = async () => (await git("log", "--all", "--name-only", "--format=")).split("\n").filter(Boolean);
  await b.sync();
  assert.equal(b.get("tasks/1/checkpoint.md"), "done\n");
  assert.deepEqual(b.task("1").files, ATTACHED.map((n) => `1/${n}`));
  assert.equal(b.get("tasks/1/files/1-notes.md"), null);
  archive(a, "1");
  a.put(`${MONTH}/1/files/5-later.md`, "private\n");
  await a.sync();
  await b.sync();
  assert.equal(b.get(`${MONTH}/1/checkpoint.md`), "done\n");
  assert.deepEqual((await sentPaths()).filter((p) => p.includes("files")), []);
});

test("attached files move to the archive, and come back with a takeover", async (t) => {
  const { pcs: [a, b], root } = await setup(t);
  const old = new Date(Date.now() - 40 * 86400000).toISOString();
  a.put("tasks/1.json", { title: "x", state: "done", finished: old });
  for (const name of ATTACHED) a.put(`tasks/1/${name}`, name);
  await a.sync();
  const task = a.task("1");
  await b.sync();
  // Offline: the archive is not published yet.
  assert.equal(await archiveTasks({ exec, read }, { folder: a.folder, state: join(root, "a-state"), me: "a", isLive: () => false }), true);
  const month = `tasks/archive/${old.slice(0, 7)}`;
  for (const name of ATTACHED) assert.deepEqual([a.get(`${month}/1/${name}`), a.get(`tasks/1/${name}`)], [name, null]);
  // Another computer takes the task over from its copy, before it hears of the archive.
  b.put("tasks/1.json", { ...task, state: "running", machine: { id: "b", name: "PC b" }, moved: new Date().toISOString() });
  await b.sync();
  await a.sync();
  for (const name of ATTACHED) assert.deepEqual([a.get(`tasks/1/${name}`), a.get(`${month}/1/${name}`)], [name, null]);
});

test("a computer's own copies of attachments follow an archive made elsewhere", async (t) => {
  const { pcs: [a, b] } = await setup(t);
  a.put("tasks/1.json", { title: "x", state: "done" });
  await a.sync();
  await b.sync();
  b.put("tasks/1/files/1-mine.md", "here");
  archive(a, "1");
  await a.sync();
  await b.sync();
  assert.deepEqual([b.get(`${MONTH}/1/files/1-mine.md`), b.get("tasks/1/files/1-mine.md")], ["here", null]);
});
