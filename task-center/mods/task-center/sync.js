// Optional sync of tasks between computers through a private repository.
//
// The Git folder lives outside the coordinator folder and works on its files
// directly. Its branch `main` is the last remote commit whose changes are here,
// so whatever differs from it is a local change. Nothing is ever deleted.
//
// Each task belongs to one computer (`machine`), and only that one pushes it.
// Resuming a task elsewhere moves it (`moved`); the latest move wins.
//
// Private projects are shared without their folder, which differs per computer:
// projects.local.yaml stays here, and tasks/projects.yaml lists all of them.

import { addBlocks, projectBlocks, withoutPath } from "./core.js";

const LOCAL = "projects.local.yaml";
const SHARED = "tasks/projects.yaml";
const MARKER = ".task-center";
// A synced repository must not be able to write any other file.
const TASK = /^tasks\/[\w-][\w.-]*\.(json|md)$/;
const recordOf = (path) => path.replace(/^(tasks\/[^.]+)\..*$/, "$1.json");
const parse = (text) => {
  try {
    const t = JSON.parse(text);
    return t && typeof t === "object" ? t : null;
  } catch {
    return null;
  }
};

export const repoName = (text) => text.trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? null;

// Which version of a task to keep when this computer changed it too.
export function pickTask(ours, theirs, me) {
  if (ours.machine?.id === theirs.machine?.id) return ours.machine?.id === me ? ours : theirs;
  return (ours.moved ?? "") > (theirs.moved ?? "") ? ours : theirs;
}

// io: exec(command, args, options), read(path), write(path, text, expected).
// checkPrivate() throws unless the repository is private; it runs before every push.
// Returns false when another copy of the mod is syncing.
export async function sync(io, { folder, dir, url, me, checkPrivate, onlyIfChanged = false }) {
  const run = async (command, args, options) => {
    const r = await io.exec(command, args, options);
    if (r.code) throw new Error((r.stderr || r.stdout).trim().split("\n").at(-1) || `${command} failed`);
    return r.stdout;
  };
  const gitArgs = (args) => ["GIT_TERMINAL_PROMPT=0", "git", "-C", folder, "--git-dir", dir, "--work-tree", folder,
    "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", "-c", "core.quotePath=false",
    "-c", "http.lowSpeedLimit=1", "-c", "http.lowSpeedTime=20",
    "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
    "-c", "user.name=Task Center", "-c", "user.email=task-center@localhost", ...args];
  const git = (...args) => run("env", gitArgs(args), { timeout: 60000 });
  const full = (path) => `${folder}/${path}`;

  const commitOf = async (ref) => (await io.exec("env", gitArgs(["rev-parse", "-q", "--verify", `${ref}^{commit}`]))).stdout.trim() || null;
  const filesOf = async (commit) => {
    const files = new Map();
    if (!commit) return files;
    for (const line of (await git("ls-tree", "-r", commit)).split("\n")) {
      const m = line.match(/^\d+ blob (\w+)\t(.*)$/);
      if (m) files.set(m[2], m[1]);
    }
    return files;
  };
  const show = (hash) => git("cat-file", "blob", hash);
  const store = async (text) => (await run("sh", ["-c", 'text=$1; shift; printf %s "$text" | "$@"', "sh", text, "env", ...gitArgs(["hash-object", "-w", "--stdin"])])).trim();
  const localFiles = async () => {
    const list = await run("sh", ["-c", 'cd "$1" && for f in tasks/*.json tasks/*.md; do if [ -f "$f" ]; then printf "%s\\n" "$f"; fi; done', "sh", folder]);
    const paths = list.split("\n").filter((p) => TASK.test(p));
    if (!paths.length) return new Map();
    const hashes = (await git("hash-object", "--no-filters", "--", ...paths)).trim().split("\n");
    return new Map(paths.map((p, i) => [p, hashes[i]]));
  };
  const record = async (path) => parse((await io.read(full(recordOf(path)))) ?? "");
  const isMine = async (path) => {
    const text = await io.read(full(recordOf(path)));
    // A checkpoint without a task file was made here. A half-written task waits.
    return text === null ? true : parse(text)?.machine?.id === me.id;
  };
  const shareable = (text) => new Map([...projectBlocks(text ?? "")].map(([name, block]) => [name, withoutPath(block)]));
  const blocksOf = async (files) => (files.has(SHARED) ? shareable(await show(files.get(SHARED))) : new Map());

  // True when done, false to start again because something changed meanwhile.
  const round = async () => {
    let base = await commitOf("refs/heads/main");
    let known = await filesOf(base);

    // New tasks belong to this computer.
    for (const [path, hash] of await localFiles()) {
      if (!path.endsWith(".json") || known.get(path) === hash) continue;
      const text = await io.read(full(path));
      const task = parse(text ?? "");
      if (!task || task.machine) continue;
      const before = known.has(path) ? parse(await show(known.get(path))) : null;
      await io.write(full(path), `${JSON.stringify({ ...task, machine: before?.machine ?? me, ...(before?.moved ? { moved: before.moved } : {}) }, null, 2)}\n`, text);
    }

    const local = await localFiles();
    const projects = shareable(await io.read(full(LOCAL)));
    const changed = [...local].some(([p, hash]) => known.get(p) !== hash);
    const knownProjects = await blocksOf(known);
    if (onlyIfChanged && base && !changed && !known.has(LOCAL) && [...projects.keys()].every((n) => knownProjects.has(n))) return true;

    await git("fetch", "-q", "--no-tags", "--prune", url, "+refs/heads/*:refs/remotes/origin/*");
    const remote = await commitOf("refs/remotes/origin/main");
    const theirs = await filesOf(remote);
    if (remote && !theirs.has(MARKER)) throw new Error("Use an empty private repository. This one holds other files.");
    if (!remote && base) {
      base = null;
      known = new Map();
    }

    // Take over what changed elsewhere, task files before their checkpoints.
    const incoming = [...theirs.keys()].filter((p) => TASK.test(p)).sort((a, b) => b.endsWith(".json") - a.endsWith(".json"));
    for (const path of incoming) {
      const hash = theirs.get(path);
      if (local.get(path) === hash) continue;
      // Deleted here on purpose.
      if (!local.has(path) && known.get(path) === hash) continue;
      const text = await show(hash);
      const current = await io.read(full(path));
      if (local.has(path) && known.get(path) !== local.get(path)) {
        if (path.endsWith(".json")) {
          const ours = parse(current ?? "");
          const other = parse(text);
          if (!ours || !other || pickTask(ours, other, me.id) === ours) continue;
        } else if (await isMine(path)) continue;
      } else if (path.endsWith(".json") && !parse(text)) continue;
      if (current !== text) await io.write(full(path), text, current);
    }

    // Projects are only added: their settings can differ per computer.
    const theirProjects = await blocksOf(theirs);
    // Earlier versions sent projects.local.yaml, with folders. It is taken out again.
    const sentBefore = theirs.has(LOCAL) ? shareable(await show(theirs.get(LOCAL))) : new Map();
    const missing = new Map([...sentBefore, ...projects].filter(([name]) => !theirProjects.has(name)));
    const list = addBlocks(theirs.has(SHARED) ? await show(theirs.get(SHARED)) : "", missing);
    const listed = await io.read(full(SHARED));
    if (listed !== list && (missing.size || theirProjects.size)) await io.write(full(SHARED), list, listed);
    if (remote) await git("update-ref", "refs/heads/main", remote);

    // Push this computer's own changes on top.
    const own = [];
    for (const [path, hash] of await localFiles()) {
      if (theirs.get(path) !== hash && await isMine(path) && (!path.endsWith(".json") || await record(path))) own.push(path);
    }
    await (remote ? git("read-tree", remote) : git("read-tree", "--empty"));
    if (own.length) await git("add", "-f", "--", ...own);
    const entries = [];
    if (missing.size) entries.push([SHARED, list]);
    if (theirs.has(LOCAL)) await git("update-index", "--force-remove", LOCAL);
    if (!remote) entries.push([MARKER, "Task Center syncs its tasks here.\n"]);
    for (const [path, text] of entries) await git("update-index", "--add", "--cacheinfo", `100644,${await store(text)},${path}`);
    const tree = (await git("write-tree")).trim();
    if (remote && tree === (await git("rev-parse", `${remote}^{tree}`)).trim()) return true;

    await checkPrivate();
    const commit = (await git("commit-tree", tree, ...(remote ? ["-p", remote] : []), "-m", `Update tasks from ${me.name}`)).trim();
    const pushed = await io.exec("env", gitArgs(["push", "-q", url, `${commit}:refs/heads/main`]), { timeout: 60000 });
    if (pushed.code) {
      if (/rejected|cannot lock ref/.test(pushed.stderr)) return false;
      throw new Error(pushed.stderr.trim().split("\n").at(-1) || "The push failed");
    }
    await git("update-ref", "refs/heads/main", commit);
    return true;
  };

  await run("mkdir", ["-p", dir, `${folder}/tasks`]);
  const lock = `${dir}/task-center.lock`;
  // A lock this old was left by a crash.
  await io.exec("find", [lock, "-maxdepth", "0", "-mmin", "+10", "-exec", "rmdir", "{}", ";"]);
  if ((await io.exec("mkdir", [lock])).code) return false;
  try {
    await git("init", "-q");
    for (let tries = 0; tries < 4; tries++) if (await round()) return true;
    throw new Error("The tasks keep changing. Sync tries again later.");
  } finally {
    await io.exec("rmdir", [lock]);
  }
}
