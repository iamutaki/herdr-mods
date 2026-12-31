import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectBlocks } from "./core.js";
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
      put: (path, value) => writeFileSync(join(folder, path), typeof value === "string" ? value : JSON.stringify(value)),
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
