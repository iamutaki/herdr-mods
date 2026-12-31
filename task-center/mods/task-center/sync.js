// Optional sync of tasks between computers through a private repository.
//
// The Git folder lives outside the coordinator folder and works on its files
// directly. Its branch `main` is the last remote commit whose changes are here,
// so whatever differs from it is a local change. Nothing is ever deleted; a task
// moved to the archive is moved in the remote and on the other computers too.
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
// Task files, worker files beside them or one folder deep, and the same in an
// archive month. `archive` is no task id, in any case: macOS and Windows ignore it.
const TASK = /^tasks\/(?:archive\/\d{4}-(?:0[1-9]|1[0-2])\/)?(?![Aa][Rr][Cc][Hh][Ii][Vv][Ee][./])[\w-]+(?:\.json|(?:\.[\w.-]+)?\.md|\/[\w-][\w.-]*\.md)$/;
const ARCHIVED = /^tasks\/archive\/[\d-]+\//;
const unarchived = (path) => path.replace(ARCHIVED, "tasks/");
const recordOf = (path) => path.replace(/^(tasks\/(?:archive\/[\d-]+\/)?[^./]+)[./].*$/, "$1.json");
const belongsTo = (path, record) => path.startsWith(record.slice(0, -4)) || path.startsWith(`${record.slice(0, -5)}/`);
// Archived task files by the path their record had before.
const archivedRecords = (paths) => new Map([...paths].filter((p) => TASK.test(p) && ARCHIVED.test(p) && p.endsWith(".json")).map((p) => [unarchived(p), p]));
// Where a task file goes when its record is moved to `archived`.
const beside = (path, archived) => path.replace("tasks/", archived.slice(0, archived.lastIndexOf("/") + 1));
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
  // Every file in the tasks folder. Linked folders are not entered.
  const allFiles = async () => (await run("sh", ["-c", 'cd "$1/tasks" && find . -mindepth 1 -maxdepth 4 \\( -type f -print \\) -o \\( -type l -exec test -f {} \\; -print \\)', "sh", folder]))
    .split("\n").filter(Boolean).map((p) => `tasks/${p.slice(2)}`);
  const localFiles = async () => {
    const paths = (await allFiles()).filter((p) => TASK.test(p));
    if (!paths.length) return new Map();
    const hashes = (await git("hash-object", "--no-filters", "--", ...paths)).trim().split("\n");
    return new Map(paths.map((p, i) => [p, hashes[i]]));
  };
  // Whether a task file, or a folder on the way to it, is a link.
  const linked = async (path) => {
    const parts = path.split("/");
    for (let n = 2; n <= parts.length; n++) if (!(await io.exec("test", ["-L", full(parts.slice(0, n).join("/"))])).code) return true;
    return false;
  };
  // Never overwrites.
  const move = async (from, to) => {
    if (!(await linked(to))) await run("sh", ["-c", 'mkdir -p "${2%/*}" && { [ -e "$2" ] || [ -L "$2" ] || mv -n "$1" "$2"; }', "sh", full(from), full(to)]);
  };
  // A copy beside the file, without replacing an earlier one.
  const keep = (path) => run("sh", ["-c", 'c="$1.before-sync"; n=1; while [ -e "$c" ] && ! cmp -s "$1" "$c"; do n=$((n+1)); c="$1.before-sync-$n"; done; [ -e "$c" ] || cp "$1" "$c"', "sh", full(path)]);
  const record = async (path) => parse((await io.read(full(recordOf(path)))) ?? "");
  const isMine = async (path, archived) => {
    const text = await io.read(full(recordOf(path)));
    // A checkpoint without a task file was made here, unless its task was archived.
    // An archived record arrives last. A half-written task waits.
    return text === null ? !ARCHIVED.test(path) && !archived.has(recordOf(path)) : parse(text)?.machine?.id === me.id;
  };
  // Left behind when its task was archived.
  const isLeftover = async (path, archived) => archived.has(recordOf(path)) && (await io.read(full(recordOf(path)))) === null;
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

    let local = await localFiles();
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

    const ownerThere = async (path) => (theirs.has(path) ? parse(await show(theirs.get(path)))?.machine?.id : undefined);
    const archivedThere = archivedRecords(theirs.keys());
    const all = await allFiles();
    // Another computer took over a task that was archived here: it comes back.
    for (const [rec] of archivedRecords(all.filter((p) => ARCHIVED.test(p)).map((p) => recordOf(p)))) {
      const owner = await ownerThere(rec);
      if (!owner || owner === me.id || archivedThere.has(rec)) continue;
      for (const path of all) if (ARCHIVED.test(path) && belongsTo(unarchived(path), rec)) await move(path, unarchived(path));
    }
    // Another computer archived a task: the copy here moves too, except files changed here.
    for (const [rec, to] of archivedThere) {
      if (theirs.has(rec)) continue;
      const unchanged = (p) => local.get(p) === known.get(p) || local.get(p) === theirs.get(beside(p, to));
      // A changed record keeps its whole copy where it is.
      // Nor are files without their record, or a task of this computer, unless the archived record wins.
      if (!local.has(rec) || !unchanged(rec)) continue;
      const ours = await record(rec);
      if (ours?.machine?.id === me.id && pickTask(ours, parse(await show(theirs.get(to))) ?? ours, me.id) === ours) continue;
      // The record last, so that an interrupted move is finished the next time.
      for (const path of all.filter((p) => !ARCHIVED.test(p) && belongsTo(p, rec)).sort((a, b) => (a === rec) - (b === rec))) {
        if (!TASK.test(path) || unchanged(path)) await move(path, beside(path, to));
      }
    }
    local = await localFiles();
    const archivedHere = archivedRecords(local.keys());
    const archived = new Map([...archivedThere, ...archivedHere]);
    // Old paths of this computer's own archived tasks: they leave the remote.
    const moved = new Set();
    for (const path of theirs.keys()) {
      const rec = recordOf(path);
      const to = archivedHere.get(rec);
      if (TASK.test(path) && to && !local.has(rec) && local.has(beside(path, to)) && await ownerThere(rec) === me.id) moved.add(path);
    }

    // Take over what changed elsewhere, task files before their checkpoints.
    const incoming = [...theirs.keys()].filter((p) => TASK.test(p)).sort((a, b) => b.endsWith(".json") - a.endsWith(".json"));
    for (const path of incoming) {
      const hash = theirs.get(path);
      if (local.get(path) === hash || moved.has(path) || await linked(path)) continue;
      // Deleted here on purpose, also when it was archived elsewhere since.
      const before = unarchived(path);
      if (!local.has(path) && (known.get(path) === hash || (!local.has(before) && known.get(before) === hash))) continue;
      const text = await show(hash);
      const current = await io.read(full(path));
      if (local.has(path) && known.get(path) !== local.get(path)) {
        if (path.endsWith(".json")) {
          const ours = parse(current ?? "");
          const other = parse(text);
          if (!ours || !other || pickTask(ours, other, me.id) === ours) continue;
        } else if (await isMine(path, archived) || await isLeftover(path, archived)) continue;
      } else if (path.endsWith(".json") && !parse(text)) continue;
      // A file that is here but not listed differs only in letter case.
      if (current === text || (current !== null && !local.has(path))) continue;
      await run("mkdir", ["-p", full(path.slice(0, path.lastIndexOf("/")))]);
      // Never synced, so Git has no copy of it. The copy's name is never sent.
      if (current !== null && !known.has(path) && known.get(unarchived(path)) !== local.get(path)) await keep(path);
      await io.write(full(path), text, current);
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

    // A copy kept here of a task that another computer took over and archived.
    const superseded = async (path) => {
      const rec = recordOf(path);
      const to = archivedThere.get(rec);
      const ours = to && !theirs.has(rec) ? await record(path) : null;
      return Boolean(ours) && pickTask(ours, parse(await show(theirs.get(to))) ?? ours, me.id) !== ours;
    };

    // Push this computer's own changes on top.
    const own = [];
    const now = await localFiles();
    for (const [path, hash] of now) {
      if (theirs.get(path) !== hash && await isMine(path, archived) && !(await superseded(path)) && (!(path.endsWith(".json") || unarchived(path).slice(6).includes("/")) || await record(path))) own.push(path);
    }
    await (remote ? git("read-tree", remote) : git("read-tree", "--empty"));
    if (own.length) await git("add", "-f", "--", ...own);
    // An old path leaves only when its copy, under this computer's record, is in this commit or already there.
    const gone = [];
    for (const path of moved) {
      const to = archivedHere.get(recordOf(path));
      const copy = beside(path, to);
      if (await isMine(to, archived) && (own.includes(copy) || (theirs.has(copy) && theirs.get(copy) === now.get(copy)))) gone.push(path);
    }
    if (gone.length) await git("update-index", "--force-remove", "--", ...gone);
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
