// Task Center: start tasks with a chosen agent, model and effort, follow
// them, and manage the projects in the coordinator folder: projects.yaml, plus
// projects.local.yaml for private ones, which Git must ignore.
// Each task is one JSON file in <coordinator folder>/tasks/.
//
// In a layout, props {"part": "button"} draw a sidebar button that opens the
// window and counts the tasks that need approval, and {"part": "panel"} docks
// the whole app. With a docked panel (node id "task-center"), the button shows
// and hides that instead.

import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, hc, home, layout, panes, pickFiles, pickFolder, props, readTextFile, run, setShared, settings, shared, terminals, theme, watchFolder, window, writeTextFile } from "herdr";
import { MAX_ATTACHMENTS, MAX_FILE_BYTES, fileName, AGENTS, MODES, addBlocks, addProject, addRemoved, approval, blockedWorker, byFinished, chosen, launch, mergeMaps, message, parseModels, parseTask, parseTasks, parseYamlMaps, perDay, placeTask, projectBlocks, projectDefaults, taskRoles, savedChoice, projectName, removeProject, removeRemoved, sameRoles, saveDefaults, saveWorkerDefaults, agentModels, taskAgents, taskId, taskTitle, tabName, timeLabel, validModel, withPath, question, replied, added, liveWorkers, imageName, isImage, checkpointFile, archiveTasks, continued, accountFolder, codexAccounts, accountsOf, sameChoice, MAX_MENTIONS } from "./core.js";
import { graph, layout as graphLayout } from "./graph.js";
import { hasPath, listFiles, matchFiles, mentionAt, movedAt, replaceMention } from "./mention.js";
import { repoName, sync } from "./sync.js";
import { readCodex, readCount, readHermes, readOpenCode, readUsage, setUsage, short, timeUntil, usageState } from "./usage.js";

const FOLDER = "task-center.folder";
const SYNC = "task-center.sync"; // { folder, repo } while sync is on
const SYNC_STATUS = "task-center.sync-status"; // { at, error }
const MACHINE = "task-center.machine"; // { id, name } of this computer
const TASK_SIZE = "task-center.task-size";
// Task file -> { asked, terminal, note, roles }: answers sent, but not yet saved there.
const UNSAVED = "task-center.unsaved";
const icon = (name) => svg(`mods/task-center/${name}.svg`);
// Herdr's own icons.
const chrome = (name) => svg(`mods/workspace-chrome/${name}.svg`);
// An agent's name and its model, side by side. Where both don't fit, the name is
// cut first: the icon says it too.
const nameAndModel = (name, model) => [
  div().min_w(0).truncate().child(name),
  ...(model ? [div().flex_none().max_w("100%").truncate().child(`· ${model}`)] : []),
];
const ROLES = [
  ["coordinator", "Coordinator", () => chrome("layers")],
  ["developer", "Developer", () => chrome("terminal")],
  ["tester", "Tester", () => icon("tasks")],
  ["reviewer", "Reviewer", () => chrome("search")],
  ["maintainer", "Maintainer", () => chrome("git-branch")],
];
// Page, label, icon, and the theme color of its tile.
const PAGES = [
  ["dashboard", "Dashboard", () => icon("home"), "muted"],
  ["usage", "Usage", () => icon("usage"), "ansi6"],
  ["new", "New", () => chrome("square-pen"), "ansi4"],
  ["approval", "Needs Approval", () => icon("bell"), "ansi1"],
  ["running", "Running", () => icon("play"), "ansi3"],
  ["failed", "Failed", () => chrome("x"), "ansi1"],
  ["done", "Completed", () => chrome("check"), "ansi2"],
  ["projects", "Projects", () => chrome("folder"), "ansi5"],
  ["workers", "Workers", () => chrome("layers"), "ansi4"],
  ["settings", "Settings", () => chrome("settings"), "muted"],
];
const DRAFT = {
  type: [["single", "Single repository"], ["multi", "With submodules"]],
  visibility: [["private", "Private"], ["public", "Public"]],
};
const matchesTab = (t, name) => typeof t.labels?.where === "string" && t.labels.where.trimEnd().endsWith(` / ${name}`);
const PANEL = "task-center";
const docked = (node) => node?.id === PANEL || Boolean(node?.children?.some(docked));
const RECENT_DAYS = "7"; // for agents that report no limits
// Installed agents that report no limits: the command that tells their recent
// use, and how to read it. Cursor and Gemini only have session files to count.
const countFiles = (folder, ...match) => ["sh", ["-c", 'cd "$HOME/$1" 2>/dev/null || { echo 0; exit; }; shift; find . "$@" | wc -l', "sh", folder, ...match, "-mtime", `-${RECENT_DAYS}`]];
const RECENT = {
  opencode: [["opencode", ["stats", "--days", RECENT_DAYS, "--json"]], readOpenCode],
  hermes: [["hermes", ["insights", "--days", RECENT_DAYS]], readHermes],
  cursor: [countFiles(".cursor/projects", "-path", "*/agent-transcripts/*", "-name", "*.jsonl", "-not", "-path", "*/subagents/*"), readCount],
  gemini: [countFiles(".gemini/tmp", "-path", "*/chats/*", "-name", "session-*"), readCount],
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LISTED = 3; // tasks per list on the dashboard
const SIDEBAR = 176;
const DOT = 5; // a message on a graph line
const CORNER = 4; // the radius of a graph line's corners
const DOT_PACE = 40; // ms of a dot's way there and back per pixel of its line, so that every dot moves at the same speed
// What passes on the line to a node: messages both ways, or one held up.
// A line through `points`, with its corners rounded.
const trace = (path, points) => {
  path.move_to(...points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i];
    const toward = ([x, y]) => {
      const length = Math.hypot(x - corner[0], y - corner[1]);
      const share = length && Math.min(CORNER, length / 2) / length;
      return [corner[0] + (x - corner[0]) * share, corner[1] + (y - corner[1]) * share];
    };
    path.line_to(...toward(points[i - 1])).curve_to(...toward(points[i + 1]), ...corner);
  }
  path.line_to(...points.at(-1));
};
const flowOf = ({ page, label }) => (page === "approval" ? "waiting" : label === "Working" ? "working" : undefined);
const KEPT_DAYS = "7"; // how long a pasted image without a draft is kept
// `why <path>` prints what keeps a file from being attached, or nothing.
const WHY = `why() { if [ -d "$1" ]; then echo folder; elif [ ! -e "$1" ]; then echo unreadable; elif [ ! -f "$1" ]; then echo special; elif [ ! -r "$1" ]; then echo unreadable; elif [ "$(($(wc -c < "$1")))" -gt ${MAX_FILE_BYTES} ]; then echo large; fi; }`;
const REFUSED = {
  folder: "is a folder. Only files can be attached.",
  special: "is not a regular file and can't be attached.",
  unreadable: "can't be read.",
  large: `is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
};
const baseName = (path) => path.replace(/\/+$/, "").split("/").at(-1);
const EMPTY = { approval: "Nothing needs your approval.", running: "No tasks are running.", failed: "No tasks have failed.", done: "No completed tasks yet." };
const tilde = (path) => (path === home() || path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

// The model list of a pop-up, filtered by what was typed; any one-word model
// is accepted.
const modelChoices = (known, typed) => {
  const list = known.filter((v) => v.toLowerCase().includes(typed.toLowerCase())).map((v) => [v, v]);
  if (!typed) return [["", "Default"], ...list];
  return known.includes(typed) || !validModel(typed) ? list : [...list, [typed, `Use "${typed}"`]];
};

// Whether the answer is to what the task file, `now`, still asks.
const answers = (sent, now) => Boolean(sent && now) && question(now) === sent.asked && now.terminal === sent.terminal;

export default class TaskCenter extends View {
  init(_props, cx) {
    this.error = null;
    this.tasks = [];
    this.history = new Map();
    // loadTasks uses these, in the sidebar button too.
    this.choice = {}; // task id -> { option, asked }: the option selected, and the question it answers
    this.replyTo = null; // { id, asked, stale }: the task being answered, the question it is for, and whether that changed since
    this.isButton = props()?.part === "button";
    this.isPanel = props()?.part === "panel";
    if (this.isButton) {
      this.watchFolderChoice(cx);
      cx.timer.every(3000, (cx) => this.watchFolderChoice(cx));
      this.keepSynced(cx);
      return;
    }
    // Opened as a window while a panel is docked: show the panel instead.
    this.redirect = !this.isPanel && docked(layout());
    if (this.redirect) {
      cx.spawn(async () => {
        run("layout.show", { id: PANEL });
        closeOverlay(props().overlay);
      });
      return;
    }
    this.page = "dashboard";
    this.registry = null;
    this.accounts = { codex: {}, claude: {}, cursor: {} }; // this computer's named accounts, per agent
    this.unplaced = new Map(); // synced projects without a folder here
    this.installed = [];
    this.models = {}; // agent -> string[], or "loading"
    this.roles = {};
    this.project = null;
    this.workers = 1;
    this.workerDraft = null; // shared defaults only, separate from the New page's choices
    this.mode = "task"; // of the new request, a key of MODES
    this.open = null; // the field whose options show, e.g. "developer.model"
    this.task = TextareaState.new({ placeholder: "What needs to be done?", rows: 4 });
    this.task.on("change", (_e, cx) => {
      this.followMention(cx);
      cx.notify();
    });
    // The "@" list under the text: { start, project, query, files, matches, active, error }.
    this.mention = null;
    this.dismissed = null; // the "@" whose list Escape closed: { at, text }, its place in the text last seen
    this.mentioned = []; // the picked paths: { project, path }
    // Only an open list has one of these key contexts. Two, because a bound key
    // without a handler is lost: with nothing to pick, only Escape is bound.
    cx.bind_keys([
      ...["up", "down", "enter", "escape"].map((key) => ({ keystroke: key, action: `tc-mention-${key}`, context: "TaskPick > Input" })),
      { keystroke: "escape", action: "tc-mention-escape", context: "TaskClose > Input" },
    ]);
    this.task.on("paste_other", (_e, cx) => this.pasteFiles(cx));
    this.attached = []; // to the new task: { path, pasted }, pasted ones being files of ours
    this.adding = new Set(); // the pastes and file checks still running
    this.dropOldPastes(cx);
    this.filter = InputState.new({ placeholder: "Search" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.filter.on("submit", (_e, cx) => this.pickFirst(cx));
    this.draft = null; // the project being added
    this.editing = null; // the project whose default agents are edited: { name, roles }, roles being the New page's ones to put back
    this.removing = null; // the project whose removal waits for confirmation: { name }
    // The agent form of a card: the task and action shown when it opened, or the
    // role of the worker that reached its limit.
    this.resuming = null;
    this.drag = null; // where a drag of the task text's lower edge began
    this.taskSize = shared(TASK_SIZE) ?? null; // the height chosen by dragging
    this.reply = InputState.new({ placeholder: "Reply to the agent" });
    this.reply.on("change", (_e, cx) => cx.notify());
    this.reply.on("submit", (_e, cx) => this.sendReply(cx));
    this.stopping = null; // the task whose Stop waits for confirmation: { file, terminal, state }
    this.killing = false; // a confirmed Stop is on its way
    this.contextTo = null; // the task getting extra context: { id, terminal }
    this.contextFor = null; // the id of the task the typed context is for, also while its field is closed
    this.context = InputState.new({ placeholder: "Extra context for the running agent" });
    this.context.on("change", (_e, cx) => cx.notify());
    this.context.on("submit", (_e, cx) => this.sendContext(cx));
    this.syncRepo = InputState.new({ placeholder: "owner/repository" });
    this.syncRepo.on("change", (_e, cx) => cx.notify());
    this.syncRepo.on("submit", (_e, cx) => this.turnSyncOn(cx));
    this.settingSync = false; // the sync form shows
    this.attempt(cx, () => this.load(cx));
    // Exiting a terminal does not necessarily change the task file.
    cx.timer.every(3000, (cx) => {
      // A terminal can change without a change to any task file.
      if (this.dropStaleStop()) cx.notify();
      if (window()?.visible) this.refreshHistory(cx);
    });
    this.keepSynced(cx);
    this.usage = null; // Claude Code's plan limits, or null when none are saved
    this.usageOn = null; // "on", "off", or "other"
    const usage = () => cx.spawn(async (cx) => {
      await this.loadUsage();
      cx.notify();
    });
    cx.timer.every(30000, () => { if (window()?.visible) usage(); });
    usage();
    this.codex = []; // what the default Codex home reports: one entry per account, last used first
    this.namedCodex = []; // the same for each named account, with its name
    this.claudeAccounts = []; // each named Claude account: { name, state, usage }
    this.recent = {}; // agent -> { sessions, tokens }, or null when it can't be read
    // Slower to read, so less often.
    cx.timer.every(300000, (cx) => { if (window()?.visible) this.loadOthers(cx); });
    this.loadOthers(cx);
  }

  // The button follows the folder chosen in the window.
  watchFolderChoice(cx) {
    const folder = shared(FOLDER) ?? null;
    if (folder === this.folder) return;
    this.folder = folder;
    this.watching?.cancel();
    this.watching = null;
    this.tasks = [];
    if (!folder) return;
    cx.spawn(async (cx) => {
      await this.follow(cx);
      cx.notify();
      await this.archive(cx);
    });
  }

  // Runs async work and shows what went wrong.
  attempt(cx, work) {
    cx.spawn(async (cx) => {
      this.error = null;
      try {
        await work(cx);
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  async load(cx) {
    this.folder = shared(FOLDER) ?? null;
    this.registry = null;
    this.tasks = [];
    this.watching?.cancel();
    this.watching = null;
    if (!this.folder) {
      this.page = "settings";
      return;
    }
    const names = Object.keys(AGENTS);
    const found = await exec("sh", ["-c", 'for b in "$@"; do command -v "$b" >/dev/null && echo "$b"; done; true', "sh", ...names.map((n) => AGENTS[n].bin)]);
    const bins = found.stdout.split("\n");
    this.installed = names.filter((n) => bins.includes(AGENTS[n].bin));
    try {
      await this.loadRegistry();
    } catch (e) {
      this.page = "settings";
      throw e;
    }
    const made = await exec("mkdir", ["-p", this.tasksDir()]);
    if (made.code) throw new Error(made.stderr.trim());
    await this.follow(cx);
    cx.spawn((cx) => this.archive(cx));
    // A docked panel must not take the keyboard when Herdr starts.
    if (!this.isPanel && this.page === "new") this.task.focus();
  }

  tasksDir() {
    return `${this.folder}/tasks`;
  }

  async sharedProjects() {
    const text = await readTextFile(`${this.folder}/projects.yaml`);
    if (text === null) throw new Error("This folder has no projects.yaml. Copy one from the example folder.");
    return text;
  }

  async readRegistry(text, previousText) {
    const localText = (await readTextFile(`${this.folder}/projects.local.yaml`)) ?? "";
    // Only from this file: a folder differs per computer, and projects.yaml is shared.
    const accounts = accountsOf(localText, home());
    const local = parseYamlMaps(localText);
    const source = parseYamlMaps(text);
    let previous = null;
    if (previousText !== undefined) {
      // Local overrides can hide an incompatible change on other computers.
      const original = parseYamlMaps(previousText);
      const shared = { skipUnreadable: true };
      for (const name of [null, ...Object.keys(source.projects ?? {})]) {
        const before = projectDefaults(original, name, shared);
        this.checkWorkerEfforts(name, before, projectDefaults(source, name, shared), "shared defaults");
      }
      previous = mergeMaps(original, local);
    }
    const registry = mergeMaps(source, local);
    registry.projects ??= {};
    // Reports a wrong agent now, not when the project is chosen.
    for (const name of [null, ...Object.keys(registry.projects)]) {
      const next = projectDefaults(registry, name);
      if (previous) this.checkWorkerEfforts(name, projectDefaults(previous, name), next);
    }
    // Synced from another computer, without a folder here yet. A project
    // removed here stays out, even when sync brings its entry back.
    const removed = new Set(Object.keys(local.removed ?? {}));
    const synced = this.syncOn() ? projectBlocks((await readTextFile(`${this.tasksDir()}/projects.yaml`)) ?? "") : new Map();
    const unplaced = new Map([...synced].filter(([name]) => !registry.projects[name] && !removed.has(name)));
    return { registry, local, unplaced, accounts };
  }

  async loadRegistry() {
    this.applyRegistry(await this.readRegistry(await this.sharedProjects()));
  }

  applyRegistry({ registry, local, unplaced, accounts }) {
    this.accounts = { codex: {}, claude: {}, cursor: {}, ...accounts };
    // A local entry without a path only adjusts a public project.
    this.localProjects = Object.keys(local.projects ?? {});
    this.privates = this.localProjects.filter((n) => local.projects[n].path);
    this.registry = registry;
    this.unplaced = unplaced;
    if (this.project === null || !registry.projects[this.project]) {
      const first = Object.keys(registry.projects)[0] ?? null;
      if (first !== this.project || !this.roles.coordinator) this.setProject(first);
    }
  }

  // Moves tasks completed long ago out of the way.
  async archive(cx) {
    // `herdr-app check` runs this code too.
    if (checking()) return;
    const { folder } = this;
    const s = this.syncOn();
    // The sync that runs at load, or another copy, can hold the sync for a while.
    const synced = async () => {
      for (let i = 0; i < 60 && this.folder === folder; i++) {
        // A failure shows under Settings from the regular sync; the next load tries again.
        try {
          if (await this.runSync(s.repo)) return true;
        } catch {
          return false;
        }
        await cx.sleep(1000);
      }
      return false;
    };
    // `terminals()` may still be empty when the mod loads.
    let live;
    try {
      const listed = await hc(["ls", "--json"]);
      if (listed.code) return;
      live = new Set(JSON.parse(listed.stdout).terminals.filter((t) => t.state === "live").map((t) => t.address));
    } catch {
      return;
    }
    try {
      const moved = await archiveTasks({ exec, read: readTextFile }, {
        folder,
        state: `${home()}/.local/state/task-center/archive/${folder.replace(/[^\w-]+/g, "-")}`,
        me: shared(MACHINE)?.id,
        isLive: (task) => Boolean(task.terminal && live.has(task.terminal)),
        sync: s && synced,
        dir: s && `${home()}/.local/state/task-center/${folder.replace(/[^\w-]+/g, "-")}--${s.repo.replace(/[^\w-]+/g, "-")}`,
      });
      if (!moved || this.folder !== folder) return;
      await this.loadTasks();
    } catch (e) {
      this.error = `Old tasks were not archived: ${e?.message ?? e}`;
    }
    cx.notify();
  }

  async loadTasks() {
    const r = await exec("sh", ["-c", '[ -r "$1" ] && [ -x "$1" ] || exit 1; [ -d "$1/archive" ] && echo archive; for f in "$1"/*.json; do [ -f "$f" ] || continue; printf "\\036%s\\n" "$f"; cat "$f"; done; true', "sh", this.tasksDir()]);
    this.tasks = parseTasks(r.stdout);
    this.hasArchive = r.stdout.startsWith("archive\n");
    // An answer that was prepared for another question must not come back for a later one.
    const asks = (id, asked) => this.tasks.some((task) => task.id === id && question(task) === asked);
    for (const [id, { asked }] of Object.entries(this.choice)) if (!asks(id, asked)) delete this.choice[id];
    if (this.replyTo && !asks(this.replyTo.id, this.replyTo.asked)) this.replyTo.stale = true;
    for (const [file, sent] of Object.entries(shared(UNSAVED) ?? {})) {
      if (r.code || !file.startsWith(`${this.tasksDir()}/`)) continue;
      const task = this.tasks.find((t) => t.file === file);
      // A file that can't be read for now may still ask the same.
      if (!task?.broken && !answers(sent, task)) this.setUnsaved(file);
    }
    if (this.resuming) {
      const current = this.tasks.find((task) => task.file === this.resuming.task.file);
      if (JSON.stringify(current) === JSON.stringify(this.resuming.task)) this.resuming.task = current;
      else this.resuming = null;
    }
    this.dropStaleStop();
  }

  // Arm the next watch before reading. Changes during the read will wake it
  // as soon as we finish, even if terminal history is still pending.
  async follow(cx) {
    const watch = watchFolder(this.tasksDir());
    this.watching = watch;
    await this.loadTasks();
    if (watch !== this.watching) return;
    if (!this.isButton) this.refreshHistory(cx);
    cx.spawn(async (cx) => {
      await watch;
      if (watch !== this.watching) return;
      await this.follow(cx);
      cx.notify();
      this.syncSoon(cx);
    });
  }

  refreshHistory(cx) {
    cx.spawn(async (cx) => {
      if (await this.checkHistory()) cx.notify();
    });
  }

  // Usage

  // Each known Claude Code folder: the default one, from this process's
  // CLAUDE_CONFIG_DIR, then each named account's. The accounts are read now:
  // the file can have changed since the projects were loaded. The settings
  // file itself, the real one, so that a link to it stays a link.
  async claudeSettings() {
    let accounts = {};
    try {
      accounts = accountsOf((await readTextFile(`${this.folder ?? shared(FOLDER)}/projects.local.yaml`)) ?? "", home()).claude;
    } catch {}
    const r = await exec("sh", ["-c", 'real() { realpath "$1" 2>/dev/null || printf "%s\\n" "$1"; }; real "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; for f in "$@"; do real "$f/settings.json"; done', "sh", ...Object.values(accounts)]);
    const [defaultFile, ...namedFiles] = r.stdout.split("\n").map((l) => l.trim());
    return [
      { name: null, folder: defaultFile?.replace(/\/settings\.json$/, "") ?? "", file: defaultFile ?? "" },
      ...Object.keys(accounts).map((name, i) => ({ name, folder: accounts[name], file: namedFiles[i] ?? `${accounts[name]}/settings.json` })),
    ];
  }

  async loadUsage() {
    const dir = `${home()}/.local/state/task-center/usage`;
    // An account that fails hides no other: every one is read apart.
    const read = async (at) => readUsage((await exec("sh", ["-c", 'cat "$1"/claude-*.json 2>/dev/null; true', "sh", at]).catch(() => null))?.stdout ?? "", Date.now());
    this.usage = await read(dir);
    const named = [];
    for (const { name, folder, file } of await this.claudeSettings()) {
      const state = await readTextFile(file).then((text) => usageState(text)).catch(() => "other");
      if (name === null) this.usageOn = state;
      else named.push({ name, folder, state, usage: await read(`${dir}/claude-${name}`) });
    }
    this.claudeAccounts = named;
  }

  loadOthers(cx) {
    if (checking()) return;
    const script = `${appHome()}/mods/task-center/codex-usage.sh`;
    const read = async (bin, args) => readCodex((await exec(bin, args).catch(() => null))?.stdout ?? "", Date.now());
    cx.spawn(async (cx) => {
      this.codex = await read("sh", [script]);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      // Read here: this can run before the projects are loaded. A wrong entry is reported there.
      let accounts = {};
      try {
        accounts = codexAccounts((await readTextFile(`${shared(FOLDER)}/projects.local.yaml`)) ?? "", home());
      } catch {}
      const named = Object.entries(accounts).map(async ([name, folder]) => (await read("env", [`CODEX_HOME=${folder}`, "sh", script])).map((a) => ({ ...a, name })));
      this.namedCodex = (await Promise.all(named)).flat();
      cx.notify();
    });
    if (this.page !== "usage") return;
    for (const [agent, [[bin, args], read]] of Object.entries(RECENT)) {
      if (!this.installed.includes(agent)) continue;
      cx.spawn(async (cx) => {
        const r = await exec(bin, args).catch(() => null);
        this.recent[agent] = r?.code === 0 ? read(r.stdout) : null;
        cx.notify();
      });
    }
  }

  switchUsage(on, cx) {
    this.attempt(cx, async () => {
      const script = `${appHome()}/mods/task-center/claude-usage.sh`;
      // Every folder is read and checked before any is written, so that a
      // wrong one leaves the others alone. The folder is named in the error.
      const pending = [];
      for (const { name, folder, file } of await this.claudeSettings()) {
        const where = tilde(folder);
        const text = await readTextFile(file).catch(() => { throw new Error(`Claude Code's settings.json can't be read: ${where}`); });
        let next;
        try {
          next = setUsage(text, on, script, name ?? "");
        } catch (e) {
          throw new Error(`${e.message}: ${where}`);
        }
        pending.push({ file, text, next });
      }
      for (const { file, text, next } of pending) {
        await writeTextFile(file, next, text).catch(() => { throw new Error(`Claude Code's settings.json can't be written: ${tilde(file.replace(/\/settings\.json$/, ""))}`); });
      }
      await this.loadUsage();
    });
  }

  // Claude Code's limits, of the default account. Only these show outside the
  // Usage page: a full account does not stop the tasks started here. Each
  // named account's own limits show only on the Usage page.
  claudeLimits() {
    return this.usageOn === "on" ? this.usage?.limits ?? [] : [];
  }

  usageColor(t, used) {
    return used >= 90 ? t.blocked : used >= 70 ? t.working : null;
  }

  usagePage(t) {
    const { usage, usageOn } = this;
    const named = this.claudeAccounts;
    const on = usageOn === "on";
    // All the known folders at once, but only the default account's lines are
    // the card's own: a named account's section shows its limits below them.
    const other = [usageOn, ...named.map((a) => a.state)].includes("other");
    const allOn = [usageOn, ...named.map((a) => a.state)].every((s) => s === "on");
    const limits = on ? usage?.limits ?? [] : [];
    const limit = (at, whose = "") => ({ key, label, used, resets }) => h_flex().id(`tc-limit-${whose}${key}`).flex_none().h(32).px(12).gap(10).items_center().text_size(12.5)
      .tooltip(`${resets ? `Resets ${timeLabel(resets)}` : "Reset. The next answer brings new numbers"}. Updated ${timeLabel(at)}.`)
      .child(div().w(48).flex_none().child(label))
      .child(div().flex_1().h(4).rounded(2).bg(t.raised).child(div().h(4).rounded(2).bg(this.usageColor(t, used) ?? t.accent).w(`${used}%`)))
      .child(h_flex().w(34).flex_none().justify_end().text_color(this.usageColor(t, used) ?? t.foreground).child(`${Math.floor(used)}%`))
      .child(h_flex().w(52).flex_none().justify_end().text_size(11.5).text_color(t.muted).child(resets ? timeUntil(resets - Date.now()) : "–"));
    const about = usageOn === null ? null
      : other ? "Claude Code already has another status line, so its limits can't be read."
      : !allOn ? "Adds a status line to Claude Code that shows your plan limits and saves them on this computer."
      : limits.length || named.some((a) => a.usage?.limits?.length) ? null : "Waiting for Claude Code's next answer. API keys have no limits to show.";
    const head = (picture, name, text) => h_flex().flex_none().h(34).px(12).gap(8).items_center().text_size(13)
      .child(picture).child(div().flex_1().child(name)).children(text ? [div().flex_none().text_size(11.5).text_color(t.muted).child(text)] : []);
    // One line for each Codex account, with its limits side by side.
    const account = (a, i) => h_flex().id(`tc-codex-${i}`).flex_none().h(30).px(12).gap(12).items_center().text_size(12)
      .tooltip([...a.limits.map((l) => `${l.label} ${l.resets ? `resets ${timeLabel(l.resets)}` : "was reset"}`), `Last used ${timeLabel(a.at)}`].join(". "))
      .child(div().w(38).flex_none().truncate().text_color(t.muted).child(a.plan || "Plan"))
      .children(a.limits.map((l) => h_flex().flex_1().flex_basis(0).min_w(0).gap(6).items_center()
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(l.label === "5-hour" ? "5h" : l.label === "Weekly" ? "Wk" : l.label))
        .child(div().flex_1().h(4).rounded(2).bg(t.raised).child(div().h(4).rounded(2).bg(this.usageColor(t, l.used) ?? t.accent).w(`${l.used}%`)))
        .child(h_flex().w(32).flex_none().justify_end().text_color(this.usageColor(t, l.used) ?? t.foreground).child(`${Math.floor(l.used)}%`))
        .children(this.compact() ? [] : [h_flex().w(44).flex_none().justify_end().text_size(11.5).text_color(t.muted).child(l.resets ? timeUntil(l.resets - Date.now()) : "–")])));
    // A named account gets its name on a line of its own, which has room for it.
    const codex = [...this.codex, ...this.namedCodex].map((a, i) => (!a.name ? account(a, i)
      : v_flex().flex_none().child(div().px(12).pt(6).truncate().text_size(12.5).child(a.name)).child(account(a, i))));
    const recent = Object.keys(RECENT).filter((agent) => this.installed.includes(agent));
    const recentText = (r) => (r === undefined ? "Loading…" : !r ? "No data" : !r.sessions ? "No recent use"
      : `${r.sessions} ${r.sessions === 1 ? "session" : "sessions"}${r.tokens === undefined ? "" : ` · ${short(r.tokens)} tokens`}`);
    return [...(!this.installed.includes("claude") && !on ? [] : [this.card(t, [
      h_flex().flex_none().h(36).pl(12).pr(6).gap(8).items_center().text_size(13)
        .child(this.agentIcon("claude")).child(div().flex_1().child("Claude Code"))
        .children(usageOn === null || other ? [] : [this.button(t, "tc-usage", allOn ? "Turn Off" : "Turn On", (_e, cx) => this.switchUsage(!allOn, cx), { primary: !allOn })]),
      ...limits.map(limit(usage?.at)),
      ...(about ? [div().px(12).py(7).text_size(11.5).line_height("16px").text_color(t.muted).child(about)] : []),
      // Each named Claude account: its name, then its own limits, like Codex.
      ...named.flatMap((a, i) => a.state === "other" ? [
        div().id(`tc-claude-${i}`).px(12).pt(6).truncate().text_size(12.5).child(a.name),
        div().px(12).py(7).text_size(11.5).line_height("16px").text_color(t.muted).child("Claude Code already has another status line, so its limits can't be read."),
      ] : a.state === "on" && a.usage?.limits?.length ? [
        div().id(`tc-claude-${i}`).px(12).pt(6).truncate().text_size(12.5).child(a.name),
        ...a.usage.limits.map(limit(a.usage.at, `${i}-`)),
      ] : []),
    ])]),
    ...(codex.length ? [this.card(t, [head(this.agentIcon("codex"), "Codex"), ...codex])] : []),
    ...(recent.length ? [this.card(t, [
      ...recent.map((agent) => head(this.agentIcon(agent), AGENTS[agent].label, recentText(this.recent[agent]))),
      div().px(12).py(7).text_size(11.5).text_color(t.muted).child(`Last ${RECENT_DAYS} days on this computer. These agents report no limits.`),
    ])] : [])];
  }

  // Dashboard

  dashboardPage(t, placed, terms) {
    const compact = this.compact();
    const narrow = this.narrow();
    const of = (page) => placed.filter((p) => p.page === page);
    const [approval, running, failed, done] = ["approval", "running", "failed", "done"].map(of);
    const stat = ([page, label, n, color]) => v_flex().id(`tc-stat-${page}`).flex_1().flex_basis(0).min_w(0).px(compact ? 6 : 10).py(8).gap(1).rounded(10).bg(t.surface).border_1().border_color(t.border)
      .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.show(page, cx))
      .child(div().text_size(17).font_semibold().text_color(n && color ? color : t.foreground).child(String(n)))
      .child(div().truncate().text_size(11).text_color(t.muted).child(label));
    const place = (p) => (p.label === "Working" ? p.task.project : this.taskPlace(p));
    const list = (page, label, items) => {
      const line = (p) => h_flex().id(`tc-dash-${p.task.id}`).flex_none().h(narrow ? 44 : 30).px(12).gap(8).items_center().text_size(12.5)
        .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.show(page, cx))
        .child(this.statusMark(t, p))
        .children(narrow
          ? [v_flex().flex_1().min_w(0).child(div().truncate().child(p.task.title)).child(div().truncate().text_size(11.5).text_color(t.muted).child(place(p)))]
          : [div().flex_1().min_w(0).truncate().child(p.task.title), div().flex_none().max_w("45%").truncate().text_size(11.5).text_color(t.muted).child(place(p))]);
      return v_flex().flex_none().gap(5)
        .child(h_flex().px(4).items_center().text_size(11.5).text_color(t.muted).child(div().flex_1().child(label))
          .children(items.length > LISTED ? [div().id(`tc-all-${page}`).text_color(t.accent).cursor_pointer().on_click((_e, cx) => this.show(page, cx)).child(`${narrow ? "All" : "Show all"} ${items.length}`)] : []))
        .child(items.length ? this.card(t, items.slice(0, LISTED).map(line)) : div().px(4).text_size(12).text_color(t.dim).child(EMPTY[page]));
    };
    const limits = this.claudeLimits();
    const stats = [
      ["approval", "Approval", approval.length, t.blocked],
      ["running", "Running", running.length],
      ["done", compact ? "Done" : "Completed", done.length],
      ["projects", "Projects", Object.keys(this.registry?.projects ?? {}).length],
    ].map(stat);
    const row = (items) => h_flex().flex_none().gap(compact ? 6 : 8).children(items);
    return [
      ...(narrow ? [v_flex().flex_none().gap(6).child(row(stats.slice(0, 2))).child(row(stats.slice(2)))] : [row(stats)]),
      this.graphSection(t, placed, terms),
      list("running", "Running", running),
      list("approval", "Needs Approval", approval),
      ...(failed.length ? [list("failed", "Failed", failed)] : []),
      this.doneChart(t, done.map((p) => p.task)),
      ...(limits.length ? [(narrow ? v_flex().gap(4) : h_flex().gap(10).items_center()).flex_none().px(4).text_size(11.5).text_color(t.muted)
        .child(div().when(!narrow, (el) => el.flex_1().min_w(0)).truncate().child("Plan limits"))
        .children(limits.length ? [h_flex().id("tc-dash-usage").flex_none().gap(8).items_center().cursor_pointer().on_click((_e, cx) => this.show("usage", cx))
          .child(this.agentIcon("claude"))
          .children(limits.map((l) => div().text_color(this.usageColor(t, l.used) ?? t.muted).child(`${narrow ? { "5-hour": "5h", Weekly: "Wk" }[l.label] : l.label} ${Math.floor(l.used)}%`)))] : [])] : []),
    ];
  }

  // The Coordinator in the middle, agents, workers, and one node for each
  // project, laid out in two dimensions: nodes over lines that are painted once.
  graphSection(t, placed, terms) {
    const agents = graph(placed.filter((p) => p.page === "approval" || p.page === "running"), terms, (task) => this.elsewhere(task));
    const nodes = new Map();
    const links = [];
    const add = (kind, node) => {
      if (!nodes.has(node.id)) nodes.set(node.id, { kind, node });
      return node.id;
    };
    const root = add("root", { id: "tc-graph-root", glyph: chrome("layers").size(13).flex_none().text_color(t.muted), name: "Coordinator", tip: this.folder ? tilde(this.folder) : undefined });
    for (const { tasks, lead, agent, model, projects, workers } of agents) {
      const from = add("agent", {
        id: `tc-graph-agent-${tasks[0].task.id}`,
        glyph: this.graphIcon(agent),
        name: tasks.length > 1 ? `${tasks.length} tasks` : lead.task.title,
        tip: tasks.map((p) => p.task.title).join(", "),
        who: AGENTS[agent]?.label,
        model,
        state: lead,
        flow: lead.live ? flowOf(lead) : undefined,
        onClick: (_e, cx) => this.show(lead.page, cx),
      });
      links.push([root, from]);
      for (const name of projects) links.push([from, add("project", { id: `tc-graph-project-${name}`, glyph: chrome("folder").size(13).flex_none().text_color(t.muted), name })]);
      for (const w of workers) {
        const id = add("worker", { id: `tc-graph-worker-${w.address}`, glyph: this.graphIcon(w.agent), name: w.name ?? AGENTS[w.agent]?.label ?? w.address, who: AGENTS[w.agent]?.label, model: w.model, state: w.status, flow: flowOf(w.status) });
        links.push([from, id]);
      }
    }
    // What the sidebar and the page's padding leave, before zoom.
    const width = (this.width ? this.width / (settings().zoom || 1) : 720) - SIDEBAR - 2 * (this.compact() ? 12 : 16);
    return v_flex().flex_none().gap(5)
      .child(h_flex().px(4).text_size(11.5).text_color(t.muted).child("Agents"))
      .child(!agents.length ? div().px(4).text_size(12).text_color(t.dim).child("Nothing is running or needs approval.") : this.graphView(t, nodes, links, width));
  }

  graphView(t, nodes, links, width) {
    const models = [...nodes.values()].some(({ node }) => node.model);
    const { at, height, nodeHeight, lines: routes } = graphLayout([...nodes].map(([id, { kind }]) => ({ id, kind })), links, width, models);
    // The Coordinator's lines are the widest, a project's have its border's color,
    // and an agent's to its workers are dashed.
    const kindOf = ([a, b]) => (nodes.get(a).kind === "root" ? "root" : nodes.get(b).kind);
    const lines = (kind, color, thickness, dash) => {
      const some = links.filter((link) => kindOf(link) === kind);
      if (!some.length) return [];
      const path = PathBuilder.stroke(thickness);
      if (dash) path.dash_array(dash);
      for (const ends of some) trace(path, routes.get(JSON.stringify(ends)).points);
      return [globalThis.window.paint_path(path.build(), color).absolute().top(0).left(0).size_full()];
    };
    return div().relative().flex_none().h(height)
      .children([...lines("worker", t.muted, 1, [3, 3]), ...lines("project", t.accent, 1.25), ...lines("root", t.muted, 2), ...this.graphFlow(t, nodes, links.filter((link) => kindOf(link) !== "project"), routes)])
      .children([...nodes].map(([id, { kind, node }]) => this.graphNode(t, node, width)
        .absolute().left(at.get(id).x).top(at.get(id).y).w(at.get(id).w).h(nodeHeight)
        .when(kind === "project", (el) => el.border_color(t.accent))));
  }

  // A dot on each line that carries messages: the Coordinator's and an agent's to
  // its workers. Each such link ends at the node whose status it shows.
  graphFlow(t, nodes, links, routes) {
    const zoom = settings().zoom || 1;
    const dot = (id, left, top, color) => div().id(id).absolute().left(left).top(top).size(DOT).rounded(DOT / 2).bg(color);
    return links.flatMap(([a, b]) => {
      const { flow } = nodes.get(b).node;
      if (!flow) return [];
      const { points, held } = routes.get(JSON.stringify([a, b]));
      const id = `tc-flow-${b.slice("tc-graph-".length)}`;
      if (flow === "waiting") return [dot(id, held[0] - DOT / 2, held[1] - DOT / 2, t.blocked).loop("opacity", { from: 0.3, to: 1, period: 1400 })];
      // A loop swings one property in a straight line, so each stretch has a box
      // that shows only that stretch, and a dot that moves along its direction for
      // the length of the whole line and back. Loops of one period are in step, so
      // where one box's dot leaves at a corner, the next one's enters.
      const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
      const total = lengths.reduce((sum, length) => sum + length, 0);
      const period = Math.round(total * DOT_PACE);
      let before = 0;
      return lengths.map((length, i) => {
        const [x, y] = points[i], [endX, endY] = points[i + 1];
        const across = y === endY;
        const [start, end] = across ? [x, endX] : [y, endY];
        const sign = Math.sign(end - start);
        // From the box's corner: where the dot is at the line's two ends.
        // Unlike `left` and `top`, the values of a loop are not zoomed.
        const first = (start - Math.min(start, end) - DOT / 2 - sign * before) * zoom;
        const last = first + sign * total * zoom;
        before += length;
        // Half a dot wider than the stretch on both sides, not past its ends: a
        // dot that has left at a corner would show there as a stray speck.
        const [side, cap] = across ? [0, DOT / 2] : [DOT / 2, 0];
        return div().absolute().left(Math.min(x, endX) - side).top(Math.min(y, endY) - cap)
          .w(Math.abs(endX - x) + 2 * side).h(Math.abs(endY - y) + 2 * cap).overflow_hidden()
          .child(dot(`${id}-${i}`, 0, 0, t.working).loop(across ? "left" : "top", { from: first, to: last, period, easing: "linear" }));
      });
    });
  }

  graphIcon(agent) {
    return agent ? this.agentIcon(agent) : chrome("terminal").size(13).flex_none();
  }

  // One or two short lines: the name, then who it is and how it is doing.
  graphNode(t, { id, glyph, name, tip = name, who, model, state, onClick }, graphWidth) {
    // Below a full node and its two margins, reserve the second line for the status.
    const tight = state && graphWidth < 204;
    return h_flex().id(id).flex_none().min_w(0).px(tight ? 4 : 8).gap(tight ? 4 : 7).items_center().rounded(8).bg(t.surface).border_1().border_color(t.border)
      .tooltip([tip, who, model, state?.label].filter(Boolean).join(" · "))
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .child(glyph)
      .child(v_flex().flex_1().min_w(0)
        // A line break in a title would run over the border of the node.
        .child(div().truncate().text_size(12).line_height("16px").child(name.replace(/\s+/g, " ")))
        .children(state ? [h_flex().min_w(0).gap(4).items_center().text_size(11).line_height("14px").text_color(t.muted)
          .child(this.statusMark(t, state))
          // The agent gets only the room the status leaves: the icon names it too.
          .child(div().min_w(0).truncate().child(state.label))
          .children(!who || tight ? [] : [model
            ? h_flex().flex_1().flex_basis(0).min_w(0).gap(4).children(nameAndModel(`· ${who}`, model))
            : div().flex_1().flex_basis(0).min_w(0).truncate().child(`· ${who}`)])] : []));
  }

  // Completed tasks of the last 7 days, one column a day.
  doneChart(t, done) {
    const days = perDay(done, Date.now());
    const most = Math.max(1, ...days.map((d) => d.count));
    const total = days.reduce((n, d) => n + d.count, 0);
    const column = ({ day, count }, i) => {
      const today = i === days.length - 1;
      return v_flex().id(`tc-day-${i}`).flex_1().flex_basis(0).min_w(0).gap(4).items_center()
        .tooltip(`${timeLabel(day).split(",")[0]}: ${count} completed`)
        .child(v_flex().h(58).w_full().items_center().justify_end().gap(3).border_b_1().border_color(t.border)
          .children(count ? [div().text_size(11).line_height("12px").text_color(t.foreground).child(String(count)),
            div().w(this.narrow() ? 12 : 20).h(Math.max(3, Math.round((count / most) * 40))).rounded_t(4).bg(t.accent)] : []))
        .child(div().text_size(10.5).text_color(today ? t.foreground : t.muted).child(this.narrow() ? WEEKDAYS[new Date(day).getDay()][0] : today ? "Today" : WEEKDAYS[new Date(day).getDay()]));
    };
    return v_flex().flex_none().gap(5)
      .child(h_flex().px(4).gap(8).text_size(11.5).text_color(t.muted).child(div().flex_1().min_w(0).truncate().child(this.narrow() ? "Completed, 7 days" : "Completed, last 7 days")).child(String(total)))
      .child(this.card(t, [h_flex().id("tc-done-chart").px(10).pt(8).pb(7).cursor_pointer().on_click((_e, cx) => this.show("done", cx)).children(days.map(column))]));
  }

  // What a task is doing: a spinner, or a dot that pulses when it waits for the person.
  statusMark(t, { page, label, stopped }) {
    if (label === "Working") return this.spinner(t.working);
    const waiting = page === "approval";
    return div().size(7).flex_none().rounded(4).bg(waiting || stopped || page === "failed" ? t.blocked : t.idle)
      .when(waiting, (el) => el.loop("opacity", { from: 0.3, to: 1, period: 1400 }));
  }

  // The project, and what the page doesn't already say about the state.
  taskPlace({ task, page, label, live }) {
    return [task.project, (page === "approval" && live) || label === "Failed" ? "" : label].filter(Boolean).join(" · ");
  }

  // Sync

  syncOn() {
    const s = shared(SYNC);
    return s && s.folder === this.folder ? s : null;
  }

  // The other computer a task runs on, or undefined.
  elsewhere(task) {
    return task.machine && task.machine.id !== shared(MACHINE)?.id ? task.machine.name || "another computer" : undefined;
  }

  // Fetches every two minutes while the window is visible.
  keepSynced(cx) {
    const pull = () => {
      const last = Date.parse(shared(SYNC_STATUS)?.at ?? "") || 0;
      if (this.syncOn() && Date.now() - last > 110000) cx.spawn(() => this.syncNow());
    };
    cx.timer.every(30000, () => { if (window()?.visible) pull(); });
    pull();
  }

  // Sends changes, a few seconds later so that several go together.
  syncSoon(cx) {
    if (!this.syncOn() || this.syncPlanned) return;
    this.syncPlanned = true;
    cx.spawn(async (cx) => {
      await cx.sleep(4000);
      this.syncPlanned = false;
      await this.syncNow({ onlyIfChanged: true });
    });
  }

  async checkPrivate(repo) {
    const r = await exec("gh", ["repo", "view", repo, "--json", "visibility", "--jq", ".visibility"]);
    if (r.code) throw new Error(`GitHub CLI can't open ${repo}: ${r.stderr.trim().split("\n").at(-1)}`);
    if (r.stdout.trim() !== "PRIVATE") throw new Error(`${repo} is not private. Nothing was sent.`);
  }

  async runSync(repo, options) {
    const { folder } = this;
    for (const name of ["tasks/", "projects.local.yaml"]) await this.requireIgnored(name);
    const slug = (text) => text.replace(/[^\w-]+/g, "-");
    return sync({ exec, read: readTextFile, write: writeTextFile }, {
      folder,
      dir: `${home()}/.local/state/task-center/${slug(folder)}--${slug(repo)}`,
      url: `https://github.com/${repo}.git`,
      me: shared(MACHINE),
      checkPrivate: () => this.checkPrivate(repo),
      ...options,
    });
  }

  // Resolves to true when synced. Problems show under Settings.
  async syncNow(options = {}) {
    const s = this.syncOn();
    // `herdr-app check` runs this code too.
    if (!s || checking()) return false;
    const before = shared(SYNC_STATUS);
    try {
      const done = await this.runSync(s.repo, options);
      if (done && (!options.onlyIfChanged || before?.error)) setShared(SYNC_STATUS, { at: new Date().toISOString(), error: null });
      return done;
    } catch (e) {
      setShared(SYNC_STATUS, { at: new Date().toISOString(), error: String(e?.message ?? e) });
      return false;
    }
  }

  turnSyncOn(cx) {
    const repo = repoName(this.syncRepo.value());
    if (!repo || this.syncing) return;
    this.syncing = true;
    this.attempt(cx, async () => {
      try {
        await this.checkPrivate(repo);
        if (!shared(MACHINE)) {
          const name = (await exec("hostname", ["-s"])).stdout.trim() || "Computer";
          setShared(MACHINE, { id: Math.random().toString(36).slice(2, 12), name });
        }
        await this.runSync(repo);
        setShared(SYNC_STATUS, { at: new Date().toISOString(), error: null });
        setShared(SYNC, { folder: this.folder, repo });
        this.settingSync = false;
        await this.loadRegistry();
      } finally {
        this.syncing = false;
      }
    });
  }

  syncByHand(cx) {
    if (this.syncing) return;
    this.syncing = true;
    this.attempt(cx, async () => {
      try {
        await this.syncNow();
        await this.loadRegistry();
      } finally {
        this.syncing = false;
      }
    });
  }

  syncCard(t) {
    const s = this.syncOn();
    if (s) {
      const { at, error } = shared(SYNC_STATUS) ?? {};
      return this.card(t, [
        this.item(t, icon("sync"), "Sync", s.repo, [
          this.button(t, "tc-sync-off", "Turn Off", (_e, cx) => { setShared(SYNC, null); cx.notify(); }),
          this.button(t, "tc-sync-now", this.syncing ? "Syncing…" : "Sync Now", (_e, cx) => this.syncByHand(cx), { enabled: !this.syncing }),
        ]),
        div().px(12).py(8).text_size(11.5).text_color(error ? t.blocked : t.muted).child(error || `Last synced ${timeLabel(at)}`),
      ]);
    }
    if (!this.settingSync) {
      return this.card(t, [this.item(t, icon("sync"), "Sync", "Off. Tasks stay on this computer.", [
        this.button(t, "tc-sync-set", "Set Up…", (_e, cx) => { this.settingSync = true; this.syncRepo.focus(); cx.notify(); }),
      ])]);
    }
    return this.card(t, [v_flex().px(12).py(10).gap(8)
      .child(div().text_size(13).child("Sync with a private GitHub repository"))
      .child(Input.new(this.syncRepo).w_full().h(26).px(8).items_center().rounded(6).bg(t.raised).text_size(12.5))
      .child(div().text_size(11.5).line_height("16px").text_color(t.muted).child("Create an empty private repository first. Tasks, checkpoints, and private projects without their folders are then pushed to it automatically, until you turn sync off."))
      .child(h_flex().gap(6).justify_end()
        .child(this.button(t, "tc-sync-cancel", "Cancel", (_e, cx) => { this.settingSync = false; this.error = null; cx.notify(); }))
        .child(this.button(t, "tc-sync-on", this.syncing ? "Turning On…" : "Turn On", (_e, cx) => this.turnSyncOn(cx), { primary: true, enabled: Boolean(repoName(this.syncRepo.value())) && !this.syncing })))]);
  }

  limit(project = this.project) {
    return Number(this.registry.projects[project]?.max_parallel_workers ?? this.registry.defaults.max_parallel_workers) || 1;
  }

  setProject(name) {
    // Its files are another project's.
    if (name !== this.project) this.mention = null;
    this.project = name;
    this.workers = this.limit();
    this.roles = projectDefaults(this.registry, name).roles;
  }

  // Never seed the shared file from the registry, which includes private overrides.
  editWorkers(text) {
    const source = parseYamlMaps(text);
    this.workerDraft = { text, original: projectDefaults(source, null), ...projectDefaults(source, null) };
  }

  // An override can keep its effort while inheriting a different agent.
  checkWorkerEfforts(name, before, after, defaults = "local defaults") {
    for (const [role, label] of ROLES) {
      for (const group of ["roles", "fallbacks"]) {
        const old = before[group][role];
        const choice = after[group][role];
        if (!choice?.effort || (old?.agent === choice.agent && old.effort === choice.effort)) continue;
        const agent = AGENTS[choice.agent];
        if (agent.efforts?.includes(choice.effort)) continue;
        const where = name === null ? defaults : `project "${name}"`;
        const field = group === "roles" ? label : `${label} fallback`;
        throw new Error(`${field} in ${where} would use an effort unsupported by ${agent.label}. Change the agent or clear the effort override before saving.`);
      }
    }
  }

  saveWorkers(cx) {
    if (this.savingWorkers) return;
    const { text, roles, fallbacks } = this.workerDraft;
    this.open = null;
    this.savingWorkers = true;
    cx.notify();
    this.attempt(cx, async () => {
      try {
        if (await this.sharedProjects() !== text) throw new Error("projects.yaml changed. Cancel to reload it before saving.");
        const next = saveWorkerDefaults(text, roles, fallbacks);
        // A local fallback may rely on an agent about to be removed.
        const prepared = await this.readRegistry(next, text);
        const before = projectDefaults(this.registry, this.project).roles;
        await writeTextFile(`${this.folder}/projects.yaml`, next, text);
        this.editWorkers(next);
        this.applyRegistry(prepared);
        const after = projectDefaults(this.registry, this.project).roles;
        // Refresh inherited choices individually, leaving a customized role intact.
        for (const [role] of ROLES) {
          if (sameChoice(this.roles[role], before[role])) this.roles[role] = after[role];
        }
      } finally {
        this.savingWorkers = false;
      }
    });
  }

  // Remembers the chosen agents for this project, in the file that defines it.
  saveProjectDefaults(project, cx) {
    const { roles } = this;
    this.attempt(cx, async () => {
      const isPrivate = this.privates.includes(project);
      const file = `${this.folder}/${isPrivate ? "projects.local.yaml" : "projects.yaml"}`;
      if (isPrivate) await this.requireIgnored("projects.local.yaml");
      const text = await readTextFile(file);
      await writeTextFile(file, saveDefaults(text ?? "", project, roles), text);
      this.stopEditing();
      await this.loadRegistry();
      // The New page shows this project's agents.
      if (this.project === project) this.roles = projectDefaults(this.registry, project).roles;
    });
  }

  // The default agents of a project, edited in its row. `roles` holds them meanwhile.
  editDefaults(name, cx) {
    const same = this.editing?.name === name;
    this.stopEditing();
    if (!same) {
      this.editing = { name, roles: this.roles };
      this.roles = projectDefaults(this.registry, name).roles;
    }
    cx.notify();
  }

  stopEditing() {
    if (this.editing) this.roles = this.editing.roles;
    this.editing = null;
    this.removing = null;
    this.open = null;
  }

  // Asks in the row before removing the project; its folder and tasks stay.
  toggleRemove(name, cx) {
    const same = this.removing?.name === name;
    this.stopEditing();
    if (!same) this.removing = { name };
    cx.notify();
  }

  // A project with an entry of its own here can come back through sync, and
  // with sync on, so can any name the shared registry gains later.
  removeRemembered(name) {
    return this.localProjects.includes(name) || Boolean(this.syncOn());
  }

  removeProject(name, cx) {
    this.attempt(cx, async () => {
      const sharedFile = `${this.folder}/projects.yaml`;
      const localFile = `${this.folder}/projects.local.yaml`;
      const sharedText = await readTextFile(sharedFile);
      const localText = await readTextFile(localFile);
      const inShared = Boolean(parseYamlMaps(sharedText ?? "").projects?.[name]);
      const inLocal = Boolean(parseYamlMaps(localText ?? "").projects?.[name]);
      const remembered = inLocal || this.removeRemembered(name);
      // Both files are computed, and the ignore guard checked, before either is written.
      const sharedNext = inShared ? removeProject(sharedText ?? "", name) : sharedText;
      const localNext = remembered ? addRemoved(inLocal ? removeProject(localText ?? "", name) : localText ?? "", name) : localText;
      if (remembered) await this.requireIgnored("projects.local.yaml");
      if (sharedNext !== sharedText) await writeTextFile(sharedFile, sharedNext, sharedText);
      if (localNext !== localText) await writeTextFile(localFile, localNext, localText);
      this.removing = null;
      await this.loadRegistry();
    });
  }

  show(page, cx) {
    if (this.savingWorkers) return;
    this.workerDraft = null;
    this.stopEditing();
    // Its choice is in this.roles, which other pages replace.
    this.resuming = this.stopping = null;
    // Without projects these pages are empty: go where that can be fixed.
    const lost = !this.registry && ["dashboard", "new", "approval", "running", "failed", "done", "projects", "workers"].includes(page);
    if (lost) page = "settings";
    this.page = page;
    this.open = null;
    this.mention = null;
    this.draft = null;
    if (!lost) this.error = null;
    if (page === "new") this.task.focus();
    if (page === "usage") this.loadOthers(cx);
    if (page === "workers") this.attempt(cx, async () => {
      const text = await this.sharedProjects();
      if (this.page === "workers") this.editWorkers(text);
    });
    // Sync can have brought new ones.
    if (page === "projects" && this.registry) this.attempt(cx, () => this.loadRegistry());
    cx.notify();
  }

  // Projects

  chooseFolder(cx) {
    this.attempt(cx, async (cx) => {
      const folder = await pickFolder({ prompt: "Choose" });
      if (!folder) return;
      setShared(FOLDER, folder);
      this.roles = {};
      this.project = null;
      await this.load(cx);
    });
  }

  // Private data must not end up in the coordinator's repository.
  async requireIgnored(name) {
    const r = await exec("git", ["-C", this.folder, "check-ignore", "-q", name]);
    // 1: not ignored. 128: the folder is not a repository.
    if (r.code === 1) throw new Error(`Add "${name}" to .gitignore in the coordinator folder first, so it can't be published.`);
  }

  // Picks a folder and shows its settings; saveProject writes them.
  pickProject(cx) {
    this.attempt(cx, async () => {
      const folder = await pickFolder({ prompt: "Choose" });
      if (!folder) return;
      const git = await exec("git", ["-C", folder, "rev-parse", "--show-toplevel"]);
      if (git.code) throw new Error("That folder is not a Git repository.");
      const root = git.stdout.trim();
      const name = projectName(root);
      if (this.registry.projects[name]) throw new Error(`Project "${name}" already exists`);
      const multi = (await readTextFile(`${root}/.gitmodules`)) !== null;
      this.draft = { root, name, type: multi ? "multi" : "single", visibility: "private" };
    });
  }

  // Sets the folder of a synced project on this computer.
  placeProject(name, cx) {
    this.attempt(cx, async () => {
      const folder = await pickFolder({ prompt: "Choose" });
      if (!folder) return;
      const git = await exec("git", ["-C", folder, "rev-parse", "--show-toplevel"]);
      if (git.code) throw new Error("That folder is not a Git repository.");
      await this.requireIgnored("projects.local.yaml");
      const file = `${this.folder}/projects.local.yaml`;
      const text = await readTextFile(file);
      await writeTextFile(file, addBlocks(text ?? "", new Map([[name, withPath(this.unplaced.get(name), tilde(git.stdout.trim()))]])), text);
      await this.loadRegistry();
    });
  }

  saveProject(cx) {
    const { root, name, type, visibility } = this.draft;
    this.attempt(cx, async () => {
      const isPrivate = visibility === "private";
      const sharedFile = `${this.folder}/projects.yaml`;
      const localFile = `${this.folder}/projects.local.yaml`;
      const sharedText = await readTextFile(sharedFile);
      const localText = await readTextFile(localFile);
      const block = { name, path: tilde(root), multi: type === "multi" };
      // Both changes are computed first: a private add and its marker clear are
      // one write, and a public add clears the marker only in a guarded write.
      const sharedNext = isPrivate ? sharedText : addProject(sharedText ?? "", block);
      const localNext = isPrivate ? removeRemoved(addProject(localText ?? "", block), name)
        : localText === null ? null : removeRemoved(localText, name);
      if (isPrivate || localNext !== localText) await this.requireIgnored("projects.local.yaml");
      if (sharedNext !== sharedText) await writeTextFile(sharedFile, sharedNext, sharedText);
      if (localNext !== localText) await writeTextFile(localFile, localNext, localText);
      this.draft = null;
      await this.loadRegistry();
    });
  }

  // Tasks

  // Herdr drops exited terminals from terminals(). Batch missing local addresses
  // outside render, retry inconclusive results slowly, and recheck before acting.
  async checkHistory(recheck) {
    if (checking()) return;
    const visible = new Set(terminals().map((t) => t.address));
    const missing = new Set();
    for (const task of this.tasks) {
      const id = task.terminal;
      if (task.state !== "done" && typeof id === "string" && id && !this.elsewhere(task) && !visible.has(id)) missing.add(id);
    }
    for (const id of this.history.keys()) if (!missing.has(id)) this.history.delete(id);
    const now = Date.now();
    const due = [...missing].filter((id) => recheck ? id === recheck : !(this.history.get(id)?.until > now));
    if (!due.length) return;
    const pending = { until: now + 30000 };
    for (const id of due) this.history.set(id, pending);
    // `null` until the lookup answered: a failed or invalid one is not evidence of an exit.
    let rows = null;
    try {
      const r = await hc(["ls", "--all"]);
      const list = !r.code && (r.terminals ?? JSON.parse(r.stdout).terminals);
      if (Array.isArray(list)) rows = list;
    } catch {} // A failed lookup is not evidence of an exit.
    for (const id of due) {
      if (this.history.get(id) !== pending) continue;
      const matches = (rows ?? []).filter((t) => t?.address === id);
      const finished = matches.length === 1 && matches[0].state === "finished";
      // An answer that lists no such terminal is evidence it is gone.
      this.history.set(id, { finished, present: matches.length > 0, gone: rows !== null && !matches.length, until: finished ? Infinity : pending.until });
    }
    return true;
  }

  // `terms`, here and below: the terminals render() read, as the host rebuilds
  // the list on each call and Herdr interrupts a slow render. Everyone else
  // leaves it out and gets a fresh list. Never keep it: an interrupted render
  // skips `finally`, so a kept list would stay and decide later actions.
  terminal(task, terms = terminals()) {
    // Another computer's terminal address can match one here.
    if (!task.terminal || this.elsewhere(task)) return;
    const found = terms.filter((t) => t.address === task.terminal);
    if (found.length) return found.length === 1 ? found[0] : undefined;
    if (this.history.get(task.terminal)?.finished) return { state: "finished" };
  }

  // Herdr has no such terminal, live or finished: its agent cannot come back.
  gone(task, terms = terminals()) {
    return !this.terminal(task, terms) && this.history.get(task.terminal)?.gone === true;
  }

  sameTask(task, current) {
    return task.file === `${this.tasksDir()}/${task.id}.json` && JSON.stringify(current) === JSON.stringify(task);
  }

  // Changes fields of a task file, keeping what the agent wrote meanwhile.
  // `change`: the fields, or a function of the file's content that returns them.
  async update(file, change) {
    for (let tries = 3; ; tries--) {
      const text = await readTextFile(file);
      const record = JSON.parse(text);
      const fields = typeof change === "function" ? change(record) : change;
      if (fields.terminal && record.terminal && record.terminal !== fields.terminal) throw new Error("The task already has a different terminal.");
      try {
        await writeTextFile(file, `${JSON.stringify({ ...record, ...fields }, null, 2)}\n`, text);
        return;
      } catch (e) {
        if (tries <= 1) throw e;
      }
    }
  }

  // Shared, so that no other view, or a reopened window, sends the answer again.
  setUnsaved(file, sent) {
    const all = { ...shared(UNSAVED) };
    if (sent) all[file] = sent;
    else if (file in all) delete all[file];
    else return;
    setShared(UNSAVED, all);
  }

  // The answer sent to what the task asks now, if it is still to be saved.
  unsaved(task) {
    const sent = shared(UNSAVED)?.[task.file];
    return answers(sent, task) ? sent : undefined;
  }

  ready() {
    return Boolean(this.registry && this.project && this.task.value().trim() && ROLES.every(([r]) => this.installed.includes(this.roles[r].agent)));
  }

  // The "@" list

  // Opens, filters, or closes it to match the text and the caret.
  followMention(cx) {
    const text = this.task.value();
    const range = this.task.selected_range();
    const at = this.project && mentionAt(text, range);
    if (this.dismissed && this.dismissed.text !== text) {
      const moved = movedAt(this.dismissed.at, this.dismissed.text, text, range.end);
      // After an edit, a bare "@" at the caret can be a new one.
      this.dismissed = moved === null || (at?.query === "" && at.start === moved) ? null : { at: moved, text };
    }
    if (!at || at.start === this.dismissed?.at) {
      if (this.mention) cx.notify();
      this.mention = null;
      return;
    }
    let mention = this.mention;
    if (mention?.start !== at.start || mention.project !== this.project) {
      mention = this.mention = { start: at.start, project: this.project, query: at.query, files: null, matches: [], active: 0, error: null };
      this.listMention(cx, mention);
    } else if (mention.query !== at.query) {
      Object.assign(mention, { query: at.query, matches: matchFiles(mention.files ?? [], at.query), active: 0 });
    } else return;
    cx.notify();
  }

  // Reads the files once for a mention. One that has closed meanwhile is ignored.
  listMention(cx, mention) {
    const path = String(this.registry.projects[mention.project]?.path ?? "");
    // Not the coordinator folder's files in their place.
    if (!path) {
      mention.error = "Can't list files: this project has no folder.";
      return;
    }
    const folder = /^~(\/|$)/.test(path) ? `${home()}${path.slice(1)}` : path.startsWith("/") ? path : `${this.folder}/${path}`;
    cx.spawn(async (cx) => {
      try {
        const files = await listFiles(exec, folder);
        Object.assign(mention, { files, matches: matchFiles(files, mention.query) });
      } catch (e) {
        mention.error = String(e?.message ?? e);
      }
      if (this.mention === mention) cx.notify();
    });
  }

  mentionKey(key, cx) {
    const mention = this.mention;
    // The caret can have moved without a change.
    this.followMention(cx);
    const open = mention && this.mention === mention;
    // With nothing to pick, Enter still adds its line. The key can't be handed
    // back to the text area: cx.propagate() reports an unknown command.
    if (!open || !mention.matches.length) {
      if (key === "enter") return this.task.replace("\n");
    }
    if (!open) return;
    const { matches, active } = mention;
    if (key === "escape") {
      this.dismissed = { at: mention.start, text: this.task.value() };
      this.mention = null;
    } else if (!matches.length) return;
    else if (key === "enter") this.pickMention(matches[active].path, cx);
    else mention.active = (active + (key === "up" ? matches.length - 1 : 1)) % matches.length;
    cx.notify();
  }

  // Puts the path in the place of what was typed, if that is still at the caret.
  pickMention(path, cx) {
    const mention = this.mention;
    this.mention = null;
    cx.notify();
    const text = this.task.value();
    const at = mentionAt(text, this.task.selected_range());
    if (!mention || at?.start !== mention.start || mention.project !== this.project) return;
    const { start, end, insert } = replaceMention(text, at, path);
    // A path that left the text must not give this one its project.
    this.mentioned = this.mentioned.filter((m) => m.path !== path || (m.project !== mention.project && hasPath(text, path)));
    this.mentioned.push({ project: mention.project, path });
    // A path such as "@types/x" before a space is itself a mention at the caret.
    const next = text.slice(0, start) + insert + text.slice(end);
    const left = mentionAt(next, { start: start + insert.length, end: start + insert.length });
    if (left) this.dismissed = { at: left.start, text: next };
    this.task.set_selected_range({ start, end });
    this.task.replace(insert);
  }

  mentionList(t) {
    const mention = this.mention;
    if (!mention) return [];
    const line = (text) => div().flex_none().px(12).py(4).text_size(11.5).text_color(t.muted).child(text);
    if (mention.error) return [line(mention.error)];
    if (!mention.files) return [line("Listing files…")];
    if (!mention.matches.length) return [line("No matching files")];
    return [v_flex().flex_none().px(4).py(2).children(mention.matches.map((match, i) => h_flex().id(`tc-mention-${i}`).flex_none().h(22).px(8).gap(8).items_center().rounded(6).text_size(12).cursor_pointer()
      .when(i === mention.active, (el) => el.bg(t.accent).text_color(t.accent_foreground))
      .tooltip(match.path)
      .on_click((_e, cx) => this.pickMention(match.path, cx))
      .child(div().flex_none().max_w("75%").truncate().child(match.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(i === mention.active ? t.accent_foreground : t.muted).child(match.folder))))];
  }

  // Paths picked in another project stay in the text; say whose they are.
  otherMentions(t) {
    const text = this.task.value();
    const others = this.mentioned.filter((m) => m.project !== this.project && hasPath(text, m.path));
    if (!others.length) return [];
    return [div().flex_none().px(12).py(4).text_size(11.5).text_color(t.working).child(`Files of another project: ${others.map((m) => `${m.path} (${m.project})`).join(", ")}`)];
  }

  // The text, and the keys of its open list.
  taskText(t) {
    let box = v_flex().flex_none()
      .on_key_up((_e, cx) => this.followMention(cx))
      .on_mouse_up("left", (_e, cx) => this.followMention(cx))
      .child(Textarea.new(this.task).w_full().h(this.taskHeight()).px(12).py(9).text_size(13));
    if (this.mention) {
      box = box.key_context(this.mention.matches.length ? "TaskPick" : "TaskClose");
      for (const key of ["up", "down", "enter", "escape"]) box = box.on_action(`tc-mention-${key}`, (_e, cx) => this.mentionKey(key, cx));
    }
    return box;
  }

  // Adds what can be attached, and names what can't.
  async attach(paths, pasted = false, problems = []) {
    const { stdout } = await exec("sh", ["-c", `${WHY}; for f; do echo "$(why "$f")"; done`, "sh", ...paths]);
    const why = stdout.split("\n");
    problems.push(...paths.flatMap((path, i) => (why[i] ? [`${baseName(path)} ${REFUSED[why[i]]}`] : [])));
    const added = [...new Set(paths.filter((path, i) => !why[i]))].filter((path) => !this.attached.some((a) => a.path === path));
    const room = MAX_ATTACHMENTS - this.attached.length;
    this.attached.push(...added.slice(0, room).map((path) => ({ path, pasted })));
    if (added.length > room) problems.push(`A task can have up to ${MAX_ATTACHMENTS} attachments.`);
    if (problems.length) throw new Error(problems.join(" "));
  }

  // Start waits for what is still being added, and stops if that fails.
  track(cx, adding) {
    this.adding.add(adding);
    const settled = () => this.adding.delete(adding);
    adding.then(settled, settled);
    this.attempt(cx, () => adding);
  }

  pickAttachments(cx) {
    this.attempt(cx, async (cx) => {
      const paths = await pickFiles({ prompt: "Add", multiple: true });
      if (paths?.length) this.track(cx, this.attach(paths));
    });
  }

  pastedDir() {
    return `${home()}/.local/state/task-center/images`;
  }

  // Removes the copies that closed or reloaded drafts left behind. An open draft,
  // here or in another window, keeps its own ones new.
  dropOldPastes(cx) {
    cx.timer.every(3600000, () => {
      const mine = this.attached.filter((i) => i.pasted).map((i) => i.path);
      if (mine.length) exec("touch", ["-c", ...mine]);
    });
    if (checking()) return;
    cx.spawn(() => exec("sh", ["-c", '[ ! -d "$1" ] || find "$1" -maxdepth 1 -type f -name "*.png" -mtime "+$2" -exec rm -f {} +', "sh", this.pastedDir(), KEPT_DAYS]));
  }

  // The text area reports a paste without text: an image, or copied files.
  pasteFiles(cx) {
    const out = `${this.pastedDir()}/${Date.now()}.png`;
    const pasted = exec("sh", [`${appHome()}/mods/task-center/paste-image.sh`, out]).catch(async (e) => {
      // The script did not get to clean up.
      await exec("rm", ["-f", out]).catch(() => {});
      throw e;
    }).then(async ({ stdout }) => {
      // One path a line. A path can contain, and end in, spaces. "!" starts
      // the line of a copied file that is gone.
      const lines = stdout.split("\n").filter(Boolean);
      const paths = lines.filter((line) => !line.startsWith("!"));
      const gone = lines.filter((line) => line.startsWith("!")).map((line) => `${baseName(line.slice(1)) || "A copied file"} can't be found. Copy it again.`);
      if (!lines.length) throw new Error("The clipboard has no file or image that can be read.");
      try {
        await this.attach(paths, paths[0] === out, gone);
      } finally {
        // A copy that was not added has no other use.
        if (paths[0] === out && !this.attached.some((a) => a.path === out)) await exec("rm", ["-f", out]);
      }
    });
    this.track(cx, pasted);
  }

  removeAttached(item, cx) {
    this.attached = this.attached.filter((a) => a !== item);
    if (item.pasted) exec("rm", ["-f", item.path]);
    cx.notify();
  }

  // Copies the attachments into the task's folder, so they stay with the task.
  // Returns their names, and adds every file it may have made to `copies`.
  async keepFiles(id, attached, copies) {
    const images = [];
    const files = [];
    for (const { path } of attached) {
      const image = isImage(path);
      const name = image ? imageName(id, images.length + 1, path) : fileName(id, files.length + 1, path);
      const to = `${this.tasksDir()}/${name}`;
      const source = `The ${image ? "image" : "file"} ${baseName(path)}`;
      copies.push(to);
      // A large file on a slow disk needs longer than exec's usual 30 seconds.
      const r = await exec("sh", ["-c", `${WHY}; w=$(why "$1"); [ -z "$w" ] || { echo "$w"; exit 3; }; mkdir -p "\${2%/*}" && cp "$1" "$2"`, "sh", path, to], { timeout: 600000 })
        .catch((e) => { throw new Error(`${source} can't be saved in the tasks folder: ${e?.message ?? e}`); });
      if (r.code === 3) throw new Error(`${source} ${REFUSED[r.stdout.trim()]}`);
      if (r.code) throw new Error(`${source} can't be saved in the tasks folder: ${r.stderr.trim()}`);
      (image ? images : files).push(name);
    }
    return { images, files };
  }

  // Fails before anything changes when a choice can't be used here, and
  // returns the accounts it checked: build the commands from these only.
  // `choices`: [who it is for, choice, what else the person can do about it].
  async requireAccounts(choices) {
    // Read now: the file can have changed since the projects were loaded.
    const accounts = accountsOf((await readTextFile(`${this.folder}/projects.local.yaml`)) ?? "", home());
    this.accounts = accounts;
    for (const [who, choice, advice = ""] of choices) {
      let folder;
      try {
        folder = accountFolder(choice, accounts);
      } catch (e) {
        throw new Error(`${who}: ${e.message}${advice}`);
      }
      // The agents create a missing folder silently, so this is what keeps a
      // start from an unsigned account. Never another account or Default.
      if (folder && (await exec("test", ["-d", folder])).code) throw new Error(`${who}: the folder of ${AGENTS[choice.agent].label} account "${choice.account}" does not exist: ${tilde(folder)}`);
    }
    return accounts;
  }

  // What goes into a coordinator's start besides the task, checked: its own
  // command, and the worker and fallback commands of its first message.
  // `choosable`: the roles whose account the person can change right there.
  async requireStart(roles, project, choosable) {
    // Taken before waiting: a reload can replace them meanwhile.
    const { fallbacks } = projectDefaults(this.registry, project);
    const isPrivate = this.privates.includes(project);
    const accounts = await this.requireAccounts(ROLES.flatMap(([role, label]) => [
      [label, roles[role], choosable.includes(role) ? " Or choose another account." : ""],
      ...(role !== "coordinator" && fallbacks[role] ? [[`${label} fallback`, fallbacks[role], " Or change the fallback: a general one in Workers, a project's in its file (then open Projects)."]] : []),
    ]));
    return { accounts, fallbacks, isPrivate };
  }

  // The named accounts among [who, choice]: { label -> "Developer work, ..." },
  // one line per agent, so that a mixed page still names every agent's.
  accountNames(choices) {
    const lists = {};
    for (const [who, c] of choices) {
      const agent = c?.agent;
      if (!Object.hasOwn(AGENTS, agent ?? "") || !AGENTS[agent].env || typeof c.account !== "string" || !c.account) continue;
      (lists[AGENTS[agent].label] ??= []).push(`${who} ${c.account}`);
    }
    return lists;
  }

  start(cx) {
    if (!this.ready() || this.starting) return;
    this.starting = true;
    // What the page says now: it can change while the task is being saved.
    const text = this.task.value();
    const { project, workers, mode } = this;
    const adding = [...this.adding];
    const mentions = this.mentioned.filter((m) => hasPath(text, m.path)).slice(0, MAX_MENTIONS);
    const roles = Object.fromEntries(ROLES.map(([role]) => [role, { ...this.roles[role] }]));
    this.attempt(cx, async (cx) => {
      try {
        // A failed one stops the start: the task would lack that attachment.
        await Promise.all(adding);
        const draft = [...this.attached];
        const checked = await this.requireStart(roles, project, ROLES.map(([role]) => role));
        await this.requireIgnored("tasks/");
        const now = new Date();
        const task = text.trim();
        const id = taskId(now, task);
        const file = `${this.tasksDir()}/${id}.json`;
        this.starting = file;
        const copies = [];
        let record;
        const folder = file.replace(/\.json$/, "");
        const made = await exec("mkdir", [folder]);
        if (made.code) throw new Error(`The task can't be saved in the tasks folder: ${made.stderr.trim()}`);
        try {
          const { images, files } = await this.keepFiles(id, draft, copies);
          // What it takes to start the task again later.
          record = { title: taskTitle(task), project, created: now.toISOString(), state: "running", note: "", terminal: null, task, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}), ...(mentions.length ? { mentions } : {}), mode, workers, roles };
          await writeTextFile(file, `${JSON.stringify(record, null, 2)}\n`, null).catch((e) => {
            throw new Error(`The task can't be saved in the tasks folder: ${e?.message ?? e}`);
          });
        } catch (e) {
          if (copies.length) await exec("rm", ["-f", ...copies]);
          await exec("rmdir", [`${folder}/files`, folder]);
          throw e;
        }
        if (this.task.value() === text) {
          this.task.set_value("");
          Object.assign(this, { mention: null, dismissed: null, mentioned: [] });
        }
        // The next request is not an Ask by accident, unless another mode was picked meanwhile.
        if (this.mode === mode) this.mode = "task";
        this.attached = this.attached.filter((a) => !draft.includes(a));
        for (const item of draft) if (item.pasted) await exec("rm", ["-f", item.path]);
        await this.launchCoordinator({ ...record, file }, false, checked, cx);
      } finally {
        this.starting = false;
      }
    });
  }

  // What `tab.new` needs to start the coordinator. It throws if a worker command
  // in the first message can't be written. `checked`: what requireStart returned.
  coordinatorTab({ title, project, task, mode, images, files, mentions, workers, roles, file, elsewhere, flat = false }, resumed, { accounts, fallbacks, isPrivate }) {
    return {
      name: tabName({ project, title }),
      folder: this.folder,
      ...launch(roles.coordinator, message({ ...roles, task, mode, images, files, mentions, privates: [...this.privates, ...this.unplaced.keys()], project, workers, file, resumed, elsewhere, flat, isPrivate, fallbacks, accounts }), accounts),
    };
  }

  // Opens a tab with the coordinator and records its terminal in the task file.
  // `checked`: what requireStart returned. `tab`: when it was prepared earlier.
  async launchCoordinator(record, resumed, checked, cx, tab = this.coordinatorTab(record, resumed, checked)) {
    const before = new Set(terminals().map((t) => t.address));
    const { file } = record;
    const { name } = tab;
    run("tab.new", tab);
    this.page = "running";
    await this.loadTasks();
    cx.notify();
    // tab.new does not return the terminal it starts.
    for (let i = 0; i < 40; i++) {
      const roots = terminals().filter((t) => !t.parent && !before.has(t.address) && matchesTab(t, name));
      if (roots.length > 1) break;
      const [root] = roots;
      if (typeof root?.address === "string" && root.address && root.state === "live") {
        await this.update(file, { terminal: root.address });
        await this.loadTasks();
        return;
      }
      await cx.sleep(250);
    }
    throw new Error("Could not identify the coordinator's terminal. Check Herdr before starting another agent.");
  }

  together(task) {
    if (!task.terminal) return false;
    return this.tasks.some((other) => {
      const use = other.broken && !other.terminal ? other.terminalUse : other;
      return other.id !== task.id && use?.terminal === task.terminal && !["done", "failed"].includes(use.state) && !this.elsewhere(use);
    });
  }

  // Only a task's own live terminal is ever ended: not a worker's, a shared one
  // or a person's own shell.
  owns(task, terminal) {
    return terminal?.state === "live" && !terminal.parent && Boolean(task.roles?.coordinator) && !this.together(task) && matchesTab(terminal, tabName(task));
  }

  // Never replace a working agent.
  resumeMode(task, terms = terminals()) {
    if (!this.registry || task.broken || task.state === "done" || this.starting === task.file) return;
    if (this.elsewhere(task)) return "remote";
    const old = this.terminal(task, terms);
    if (old?.state === "finished") return "stopped";
    if (old?.state === "live") return ["idle", "done", "blocked", "error"].includes(old.status) && this.owns(task, old) ? "replace" : undefined;
    if (this.canRecover(task, terms)) return "recover";
  }

  // A same-name tab is a reason to wait, never proof of ownership.
  canRecover(task, terms = terminals()) {
    const name = tabName(task);
    return !this.history.get(task.terminal)?.present && !terms.some((t) => t.address === task.terminal || (t.state !== "finished" && matchesTab(t, name)));
  }

  toggleResume(task, mode, cx) {
    if (this.starting || !this.tasks.includes(task) || !mode || mode !== this.resumeMode(task)) return;
    this.resuming = this.resuming?.task === task && !this.resuming.role ? null : { task, mode };
    this.replyTo = this.stopping = this.contextTo = null;
    this.open = null;
    this.roles.resume = { ...taskRoles(this.registry, task).coordinator };
    cx.notify();
  }

  // The agents for the worker that reached its limit, starting with its own.
  toggleSwitch(task, cx) {
    const role = task.limited;
    if (!this.registry || !this.tasks.includes(task) || !role) return;
    this.resuming = this.resuming?.task === task && this.resuming.role ? null : { task, role };
    this.replyTo = this.stopping = this.contextTo = null;
    this.open = null;
    this.roles.resume = savedChoice(task.roles?.[role]) ?? projectDefaults(this.registry, task.project).roles[role];
    cx.notify();
  }

  // Tells the coordinator who takes over, and keeps that choice for the role.
  continueWorker(form, cx) {
    if (form !== this.resuming) return;
    const { task, role } = form;
    const choice = { ...this.roles.resume };
    if (!this.installed.includes(choice.agent)) return;
    // A fallback can name an effort that its agent does not have.
    if (!AGENTS[choice.agent].efforts) choice.effort = "";
    const name = `${role[0].toUpperCase()}${role.slice(1)}`;
    const account = choice.account && AGENTS[choice.agent].env ? `, account ${choice.account}` : "";
    const note = `${name} continues with ${AGENTS[choice.agent].label} (${choice.model || "default model"}${account})`;
    const said = async () => continued(task, role, choice, await this.requireAccounts([[name, choice, " Or choose another account."]]));
    this.answer(task, said, note, cx, { [role]: choice });
  }

  resume(form, cx, confirmed = false) {
    if (this.starting || !form || form !== this.resuming) return;
    const { task, mode } = form;
    const coordinator = { ...this.roles.resume };
    if (!this.installed.includes(coordinator.agent) || (mode === "recover" && !confirmed)) return;
    this.starting = true;
    this.resuming = null;
    this.attempt(cx, async (cx) => {
      try {
        const elsewhere = this.elsewhere(task);
        if (elsewhere && this.syncOn()) {
          if (!(await this.syncNow())) throw new Error("The task could not be synced. Try again.");
          await this.loadRegistry();
        }
        if (!this.registry.projects[task.project]) throw new Error(`Choose a folder for "${task.project}" under Projects first.`);
        const fields = { task: task.task ?? task.title, workers: task.workers ?? this.limit(task.project), roles: { ...taskRoles(this.registry, task), coordinator } };
        const checked = await this.requireStart(fields.roles, task.project, ["coordinator"]);
        // Older tasks keep a flat checkpoint. Finish preparing the folder
        // before the final checks or any change to the task.
        const flat = !(await exec("test", ["-f", checkpointFile(task.file, true)])).code;
        if (mode !== this.resumeMode(task)) throw new Error("The terminal changed. Check it again before resuming.");
        if (!flat) {
          const made = await exec("mkdir", ["-p", task.file.replace(/\.json$/, "")]);
          if (made.code) throw new Error(made.stderr.trim());
        }
        if (!elsewhere && mode !== "replace" && task.terminal) await this.checkHistory(task.terminal);
        const text = await readTextFile(task.file);
        // Read all users of a live terminal last, with no history lookup or
        // other asynchronous work between this snapshot and the kill.
        if (mode === "replace") await this.loadTasks();
        const current = this.tasks.find((t) => t.file === task.file);
        if (!this.sameTask(task, current) || !this.sameTask(task, parseTask(task.file, text)) || mode !== this.resumeMode(task)) {
          await this.loadTasks();
          throw new Error("The task or its terminal changed. Check it again before resuming.");
        }
        // Built before anything is stopped or saved, so that an error leaves both.
        const prepared = { ...task, ...fields, elsewhere, flat };
        const tab = this.coordinatorTab(prepared, true, checked);
        if (mode === "replace") {
          const r = await hc(["kill", task.terminal]);
          if (r.code !== 0) throw new Error(`The old agent could not be stopped: ${(r.stderr || r.stdout || "").trim()}`);
        }
        this.starting = task.file;
        const record = { ...JSON.parse(text), ...fields, state: "running", note: `Resumed with ${AGENTS[coordinator.agent].label}`, options: [], limited: undefined, terminal: null, ...(elsewhere ? { machine: shared(MACHINE), moved: new Date().toISOString() } : {}) };
        // A concurrent change must cancel this launch, not be overwritten by a retry.
        const saved = `${JSON.stringify(record, null, 2)}\n`;
        await writeTextFile(task.file, saved, text);
        if (mode === "recover" && !this.canRecover(task)) {
          // Restore the question only if nobody has changed our write.
          await writeTextFile(task.file, text, saved);
          throw new Error("A possible coordinator appeared. Check Herdr before recovering.");
        }
        await this.launchCoordinator(prepared, true, checked, cx, tab);
      } finally {
        this.starting = false;
      }
    });
  }

  // The option selected for what the task asks now.
  chosenOption(task) {
    const choice = this.choice[task.id];
    return choice?.asked === question(task) ? choice.option : undefined;
  }

  // Sends the person's answer to the agent, once, and moves the task on.
  // `task` as it was shown: the answer is not sent when the file asks something else by now.
  // `roles`: the choices to keep with the task. `text` can be a function that
  // checks something first and resolves to the text.
  answer(task, text, note, cx, roles) {
    if (this.answering) return;
    this.answering = true;
    this.attempt(cx, async () => {
      try {
        const said = typeof text === "function" ? await text() : text;
        const file = await readTextFile(task.file);
        let now = null;
        try {
          now = JSON.parse(file);
        } catch {}
        const sent = { asked: question(task), terminal: task.terminal, note, roles };
        if (!answers(sent, now)) {
          await this.loadTasks();
          throw new Error(`"${task.title}" changed before your answer was sent. Read it again, then answer.`);
        }
        // This view may not show yet that another one sent it.
        if (this.unsaved(task)) throw new Error(`An answer to "${task.title}" was already sent, but the task file could not be saved.`);
        const r = await hc(["send", task.terminal, said]);
        if (r.code) throw new Error(`The answer was not sent: ${(r.stderr || r.stdout).trim()}`);
        this.replyTo = null;
        // Recorded before saving: the window can close, or the save fail.
        this.setUnsaved(task.file, sent);
        await this.recordAnswer(task, sent);
      } finally {
        this.answering = false;
      }
    });
  }

  // The agent may have moved on during hc send or between write attempts.
  async recordAnswer(task, sent) {
    const { note, roles } = sent;
    const changed = new Error(`"${task.title}" changed after your answer was sent, so it was not saved over. Read it again.`);
    try {
      await this.update(task.file, (record) => {
        if (!answers(sent, record)) throw changed;
        return { ...(roles && { roles: { ...record.roles, ...roles } }), state: "running", note, options: [], limited: undefined };
      });
    } catch (e) {
      if (e !== changed) throw new Error(`The answer was sent, but the task file could not be saved: ${e?.message ?? e}`);
      await this.loadTasks();
      throw changed;
    }
    delete this.choice[task.id];
    await this.loadTasks();
  }

  // Retry only the save, even if the window has been reopened.
  saveAnswer(task, cx) {
    if (this.answering) return;
    this.answering = true;
    this.attempt(cx, async () => {
      try {
        const sent = shared(UNSAVED)?.[task.file];
        if (sent) await this.recordAnswer(task, sent);
        else await this.loadTasks();
      } finally {
        this.answering = false;
      }
    });
  }

  toggleReply(task, cx) {
    const { id, stale } = this.replyTo ?? {};
    // After the question changed, pressing Reply again takes the text over to the new one.
    const keep = id === task.id && stale;
    this.replyTo = id === task.id && !stale ? null : { id: task.id, asked: question(task), stale: false };
    this.resuming = this.stopping = this.contextTo = null;
    if (!keep) this.reply.set_value("");
    if (this.replyTo) this.reply.focus();
    cx.notify();
  }

  sendReply(cx) {
    if (!this.replyTo) return;
    const { id, asked, stale } = this.replyTo;
    const task = this.tasks.find((t) => t.id === id);
    const text = this.reply.value().trim();
    if (stale || !task || question(task) !== asked) {
      this.error = `Not sent: ${task ? `"${task.title}"` : "the task"} changed while you were typing. Your text is kept.`;
      cx.notify();
    } else if (text) this.answer(task, replied(task, text), "Answered, continuing", cx);
  }

  // Stop is offered also to a working agent, and to a shell an agent left behind.
  canStop(task, terms = terminals()) {
    return !this.starting && !task.broken && task.state !== "done" && !this.elsewhere(task) && this.owns(task, this.terminal(task, terms));
  }

  // Whether `task`, as it is now, is still what the Stop confirmation was opened for.
  stillStops(form, task, terms = terminals()) {
    return Boolean(task) && task.terminal === form.terminal && task.state === form.state && this.canStop(task, terms);
  }

  // The open Stop confirmation of this task, unless it no longer applies.
  confirming(task, terms = terminals()) {
    const form = this.stopping;
    return task && form?.file === task.file && this.stillStops(form, task, terms) ? form : null;
  }

  // So that it does not come back when the task qualifies again.
  dropStaleStop() {
    if (!this.stopping || this.confirming(this.tasks.find((t) => t.file === this.stopping.file))) return false;
    this.stopping = null;
    return true;
  }

  toggleStop(task, cx) {
    if (this.killing || !this.canStop(task)) return;
    this.stopping = this.confirming(task) ? null : { file: task.file, terminal: task.terminal, state: task.state };
    this.replyTo = this.resuming = this.contextTo = this.open = null;
    cx.notify();
  }

  stop(form, cx) {
    if (this.killing || form !== this.stopping) return;
    this.killing = true;
    this.stopping = null;
    this.attempt(cx, async () => {
      try {
        await this.loadTasks();
        // Nothing asynchronous between this check and the kill.
        const task = this.tasks.find((t) => t.file === form.file);
        if (!this.stillStops(form, task)) throw new Error("The task or its terminal changed, so nothing was stopped. Check it again.");
        const r = await hc(["kill", form.terminal]);
        if (r.code !== 0) throw new Error(`The agent could not be stopped: ${(r.stderr || r.stdout || "").trim()}`);
        // Show Stopped now, not after the next history lookup.
        this.history.set(form.terminal, { finished: true, present: true, until: Infinity });
      } finally {
        this.killing = false;
      }
    });
  }

  // Only an agent that reports a status: a plain shell would run the text as a command.
  takesContext({ task, page, live, canReply }, terms = terminals()) {
    return page === "running" && live && !canReply && !task.broken && this.starting !== task.file && ["working", "idle", "done"].includes(this.terminal(task, terms)?.status);
  }

  toggleContext(task, cx) {
    // Pressing again after the task moved aims the field at its new terminal.
    const open = this.contextTo?.id === task.id && this.contextTo.terminal === task.terminal;
    this.contextTo = open ? null : { id: task.id, terminal: task.terminal };
    this.replyTo = this.resuming = this.stopping = this.open = null;
    if (this.contextFor !== task.id) this.context.set_value("");
    this.contextFor = task.id;
    if (this.contextTo) this.context.focus();
    cx.notify();
  }

  // A changed note is no reason to refuse: a working agent updates it all the time.
  sendContext(cx) {
    const to = this.contextTo;
    const text = this.context.value().trim();
    if (!to || !text || this.answering) return;
    this.answering = true;
    this.attempt(cx, async () => {
      try {
        await this.loadTasks();
        const task = this.tasks.find((t) => t.id === to.id);
        const takes = Boolean(task) && this.takesContext(this.placement(task));
        if (!takes || task.terminal !== to.terminal) {
          const why = takes ? "moved to another terminal. Press Add Context… again to take your text over." : "can no longer take context. Your text is kept.";
          throw new Error(`Not sent: ${task ? `"${task.title}"` : "the task"} ${why}`);
        }
        const r = await hc(["send", to.terminal, added(task, text)]);
        if (r.code) throw new Error(`The context was not sent: ${(r.stderr || r.stdout).trim()}`);
        // What was typed during the send, here or for another task, stays.
        if (this.contextFor !== to.id || this.context.value().trim() !== text) return;
        this.context.set_value("");
        if (this.contextTo?.id === to.id) this.contextTo = null;
      } finally {
        this.answering = false;
      }
    });
  }

  close() {
    if (this.isPanel) run("layout.hide", { id: PANEL });
    else closeOverlay(props().overlay);
  }

  openTerminal(address, cx) {
    this.attempt(cx, async () => {
      // agent.focus shows nothing for a terminal without a pane, as a worker often is.
      await run(panes().some((p) => p.terminal === address) ? "agent.focus" : "terminal.peek", { terminal: address });
      // The window would cover the terminal it just showed.
      if (!this.isPanel) this.close();
    });
  }

  // Opens the task's terminal, or the worker's that waits. Dimmed when that terminal is already in front,
  // where it would seem to do nothing.
  openButton(t, task, terminal = task.terminal) {
    const front = focused();
    const inView = this.isPanel && [front?.shown, front?.terminal].includes(terminal);
    return div().id(`tc-open-${task.id}`).size(24).flex_none().flex().items_center().justify_center().rounded(6)
      .accessibility_label("Open terminal").tooltip(inView ? "Its terminal is already open" : "Open terminal")
      .when(inView, (el) => el.opacity(0.35))
      .when(!inView, (el) => el.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => this.openTerminal(terminal, cx)))
      .child(icon("chevron").size(16).text_color(t.muted));
  }

  placement(task, terms = terminals()) {
    const terminal = this.terminal(task, terms);
    const live = terminal?.state === "live";
    const worker = live ? blockedWorker(task.terminal, terms)?.address : undefined;
    return { task, live, ...placeTask(task, terminal, this.elsewhere(task), this.together(task), this.starting === task.file, worker, this.gone(task, terms)) };
  }

  canFinish({ task, page, stopped, idle, gone }) {
    return !this.starting && !task.broken && !this.elsewhere(task) && (page === "approval" || page === "failed" || Boolean(stopped) || Boolean(idle) || Boolean(gone));
  }

  markDone(task, cx) {
    this.attempt(cx, async () => {
      try {
        if (task.terminal && !this.elsewhere(task)) await this.checkHistory(task.terminal);
        const text = await readTextFile(task.file);
        if (!this.sameTask(task, parseTask(task.file, text)) || !this.canFinish(this.placement(task))) {
          throw new Error("The task or its terminal changed. Check it again before marking it done.");
        }
        const record = { ...JSON.parse(text), state: "done", finished: new Date().toISOString() };
        await writeTextFile(task.file, `${JSON.stringify(record, null, 2)}\n`, text);
      } finally {
        await this.loadTasks();
      }
    });
  }

  // Pop-up fields

  toggle(field, cx) {
    this.open = this.open === field ? null : field;
    if (this.open && this.searchable(field)) {
      this.filter.set_value("");
      this.filter.focus();
      if (field !== "project") for (const agent of this.fieldAgents(field)) this.loadModels(agent, cx);
    }
    cx.notify();
  }

  pickerRole(key) {
    if (key.startsWith("fallback-")) return this.workerDraft.fallbacks[key.slice("fallback-".length)];
    return (this.workerDraft?.roles ?? this.roles)[key];
  }

  // Changing agents clears the previous agent's model and effort.
  setAgent(key, agent) {
    if (this.pickerRole(key)?.agent === agent) return;
    const choice = { agent, model: "", effort: "" };
    if (key.startsWith("fallback-")) {
      const role = key.slice("fallback-".length);
      if (agent) this.workerDraft.fallbacks[role] = choice;
      else delete this.workerDraft.fallbacks[role];
    } else {
      const roles = this.workerDraft?.roles ?? this.roles;
      roles[key] = choice;
    }
  }

  // Default account is kept as no account at all, as in older files.
  setPart(role, part, value) {
    if (part === "account" && !value) delete role.account;
    else role[part] = value;
  }

  // The agents of these choices that can have a named account.
  accountAgents(choices) {
    return [...new Set(choices.filter((c) => Object.hasOwn(AGENTS, c?.agent ?? "") && AGENTS[c.agent].env).map((c) => c.agent))];
  }

  // Whether the Account field shows for these choices: their agent has accounts
  // set up here, or a saved choice already names one.
  hasAccounts(choices) {
    return this.accountAgents(choices).some((agent) => Object.keys(this.accounts[agent] ?? {}).length > 0 || choices.some((c) => c?.agent === agent && (c.account ?? "") !== ""));
  }

  // The Account field, or null when it does not show. `value`: "" for Default,
  // null when the roles differ. A task file can hold anything else: only text is
  // shown, and the rest is not Default either.
  accountField(t, key, choices, value) {
    if (!this.hasAccounts(choices)) return null;
    const agents = this.accountAgents(choices);
    // One agent, or the row is about several (All roles): the account must
    // then be set up for each of them.
    const label = agents.length === 1 ? `${AGENTS[agents[0]].label} account` : "Account";
    const name = typeof value === "string" ? value : "";
    const known = value === null || value === "" || (name !== "" && agents.every((agent) => Object.hasOwn(this.accounts[agent] ?? {}, name)));
    // The warning comes first, so that a long name can't push it out of sight.
    const text = value === null ? "Mixed accounts" : value === "" ? "Default account" : known ? name : name ? `Not set up: ${name}` : "Not set up";
    return this.field(t, `${key}.account`, text).when(!known, (el) => el.text_color(t.blocked))
      .tooltip(`${label}: ${value === null ? "Mixed" : value === "" ? "Default" : name || "not readable"}${known ? "" : ". Not set up on this computer."}`);
  }

  // The agents a role field is about: one agent, or those of all the roles.
  fieldAgents(field) {
    const role = field.split(".")[0];
    return role === "all" ? this.allAgents() : [this.pickerRole(role).agent];
  }

  // Fields whose list can be long.
  searchable(field) {
    return field === "project" || field.endsWith(".model");
  }

  loadModels(agent, cx) {
    const { bin, list } = AGENTS[agent];
    if (!list || this.models[agent]) return;
    this.models[agent] = "loading";
    cx.spawn(async (cx) => {
      const r = await exec(bin, list).catch(() => null);
      this.models[agent] = r?.code === 0 ? parseModels(agent, r.stdout) : [];
      cx.notify();
    });
  }

  // The agents of all roles, in order, without repeats.
  allAgents() {
    return [...new Set(ROLES.map(([key]) => this.pickerRole(key).agent))];
  }

  // The value the roles share for one part, or null when they differ.
  // Effort only counts where the agent has that option, and the account where
  // the agent has a named account of its own.
  allShared(part) {
    const roles = ROLES.map(([key]) => this.pickerRole(key)).filter((r) => (part === "effort" ? AGENTS[r.agent].efforts : part !== "account" || AGENTS[r.agent].env));
    const value = (r) => r[part] ?? "";
    return roles.length && roles.every((r) => value(r) === value(roles[0])) ? value(roles[0]) : null;
  }

  // Sets one part of every role at once: the control of the "All roles" row.
  // A role whose agent changes gets the rest reset; an effort lands only on
  // agents that have that option, and an account only on agents that have one.
  setAllRoles(part, value) {
    for (const [key] of ROLES) {
      const role = this.pickerRole(key);
      if (part === "agent") this.setAgent(key, value);
      else if (part === "model" || (part === "account" ? Boolean(AGENTS[role.agent]?.env) : AGENTS[role.agent].efforts)) this.setPart(role, part, value);
    }
  }

  choose(field, value, cx) {
    const [role, part] = field.split(".");
    if (DRAFT[role]) this.draft[role] = value;
    else if (role === "project") this.setProject(value);
    else if (role === "workers") this.workers = value;
    else if (role === "mode") this.mode = value;
    else if (role === "all") this.setAllRoles(part, value);
    else if (part === "agent") this.setAgent(role, value);
    else this.setPart(this.pickerRole(role), part, value);
    this.open = null;
    if (this.page === "new") this.task.focus();
    cx.notify();
  }

  // Enter in the search box.
  pickFirst(cx) {
    const first = this.open && this.filter.value().trim() ? this.options(this.open)[0] : null;
    if (first) this.choose(this.open, first[0], cx);
  }

  options(field) {
    const [role, part] = field.split(".");
    if (DRAFT[role]) return DRAFT[role];
    if (role === "mode") return Object.entries(MODES).map(([key, { label, hint }]) => [key, `${label}: ${hint}`]);
    const typed = this.filter.value().trim();
    if (role === "project") return Object.keys(this.registry.projects).filter((v) => v.toLowerCase().includes(typed.toLowerCase())).map((v) => [v, v]);
    if (role === "workers") return Array.from({ length: this.limit() }, (_, i) => [i + 1, String(i + 1)]);
    if (part === "agent") {
      const agents = this.installed.map((v) => [v, AGENTS[v].label]);
      return role.startsWith("fallback-") ? [["", "None"], ...agents] : agents;
    }
    if (part === "account") {
      // A name must be set up for every agent the field is about, so that
      // picking it can't put a missing account on any role.
      const lists = this.fieldAgents(field).filter((agent) => AGENTS[agent]?.env).map((agent) => Object.keys(this.accounts[agent] ?? {}));
      return [["", "Default"], ...(lists.length ? lists.reduce((a, b) => a.filter((v) => b.includes(v))) : []).map((name) => [name, name])];
    }
    // "all" offers what the roles' agents have in common; a model is the union,
    // because it is only a typed word.
    const agents = this.fieldAgents(field);
    if (part === "effort") {
      const lists = agents.map((a) => AGENTS[a].efforts).filter(Boolean);
      return [["", "Default"], ...(lists.reduce((a, b) => a.filter((v) => b.includes(v)), lists[0] ?? [])).map((v) => [v, v])];
    }
    const known = [...new Set(agents.flatMap((a) => AGENTS[a].models ?? (Array.isArray(this.models[a]) ? this.models[a] : [])))];
    return modelChoices(known, typed);
  }

  current(field) {
    const [role, part] = field.split(".");
    if (DRAFT[role]) return this.draft[role];
    if (role === "all") return this.allShared(part);
    if (role === "mode") return this.mode;
    return role === "project" ? this.project : role === "workers" ? this.workers : this.pickerRole(role)?.[part] ?? "";
  }

  // A pop-up button: the value and a small up-down chevron.
  field(t, field, text, enabled = true, glyph = null) {
    return h_flex().id(`tc-${field}`).min_w(0).h(24).px(7).gap(4).items_center().justify_end().rounded(6).text_size(12.5)
      .text_color(enabled ? t.foreground : t.dim)
      .when(this.open === field, (el) => el.bg(t.selected))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.toggle(field, cx)))
      .child(h_flex().min_w(0).gap(4).items_center().children(glyph ? [glyph] : []).child(div().min_w(0).truncate().child(text)))
      .when(enabled, (el) => el.child(icon("updown").size(11).flex_none().text_color(t.muted)));
  }

  // The open field's options, under its row.
  panel(t, prefix) {
    const field = this.open;
    if (!field || field.split(".")[0] !== prefix) return [];
    const search = this.searchable(field);
    const options = this.options(field);
    const loading = field.endsWith(".model") && this.fieldAgents(field).some((a) => this.models[a] === "loading");
    const current = this.current(field);
    return [v_flex().mx(8).mb(8).p(4).gap(2).rounded(8).bg(t.background).border_1().border_color(t.border)
      .when(search, (el) => el.child(h_flex().h(26).px(7).gap(6).items_center().rounded(5).bg(t.raised)
        .child(chrome("search").size(12).flex_none().text_color(t.dim))
        .child(Input.new(this.filter).flex_1().h(26).items_center().text_size(12.5))))
      .child(v_flex().id(`tc-options-${field}`).max_h(156).min_h(0).overflow_y_scroll().children(
        options.map(([value, label]) =>
          h_flex().id(`tc-${field}-${value}`).flex_none().h(24).px(6).gap(6).items_center().rounded(5).text_size(12.5).cursor_pointer()
            .hover((s) => s.bg(t.accent).text_color(t.accent_foreground)).on_click((_e, cx) => this.choose(field, value, cx))
            .child(div().w(12).flex_none().when(value === current, (el) => el.child(icon("check").size(11))))
            .children(field.endsWith(".agent") && value ? [this.agentIcon(value)] : [])
            .child(div().flex_1().min_w(0).truncate().child(label)))))
      .when(!options.length && !loading, (el) => el.child(div().px(8).py(3).text_size(11.5).text_color(t.dim).child("No matches")))
      .when(loading, (el) => el.child(div().px(8).py(3).text_size(11.5).text_color(t.dim).child("Loading models…")))];
  }

  // Building blocks

  agentIcon(agent) {
    const { icon: name, tint } = AGENTS[agent] ?? { icon: agent };
    return (tint ? svg(`icons/${name}.svg`) : image(`icons/${name}.svg`)).size(13).flex_none();
  }

  // The agents of a task, each with its icon, name, and models, on as many lines
  // as they need. The roles are in the tooltip.
  taskAgentLabels(t, task, terms) {
    const agents = taskAgents(task, this.terminal(task, terms)?.app);
    if (!agents.length) return [];
    const models = agentModels(task);
    return [h_flex().id(`tc-agents-of-${task.id}`).flex_none().min_w(0).flex_wrap().gap_x(10).gap_y(2).text_size(11.5).text_color(t.foreground)
      .tooltip(agents.map(({ agent, roles }) => `${AGENTS[agent].label}: ${roles.join(", ")}`).join(". "))
      .children(agents.map(({ agent }) => h_flex().min_w(0).max_w("100%").gap(4).items_center()
        .child(this.agentIcon(agent))
        .child(h_flex().min_w(0).gap(4).text_color(t.muted).children(nameAndModel(AGENTS[agent].label, models.get(agent))))))];
  }

  // A small glyph on a colored tile, as in a settings sidebar.
  // Turns while an agent works.
  spinner(color) {
    return chrome("spinner").size(12).flex_none().text_color(color).spin(900);
  }

  // How many tasks wait for the person: a badge that pulses until they are answered.
  waitingBadge(t, n) {
    return h_flex().h(16).min_w(16).px(5).flex_none().items_center().justify_center().rounded(8).bg(t.blocked).text_color(t.background)
      .text_size(10.5).font_semibold().loop("opacity", { from: 0.45, to: 1, period: 1400 }).child(String(n));
  }

  tile(t, glyph, color) {
    return div().size(20).flex_none().flex().items_center().justify_center().rounded(5).bg(t[color]).text_color(t.background).child(glyph.size(12));
  }

  row(t, prefix, label, fields, glyph, below = []) {
    return v_flex().flex_none()
      .child(h_flex().h(36).pl(12).pr(5).gap(2).items_center()
        .child(glyph.size(14).flex_none().mr(7).text_color(t.muted))
        .child(div().flex_1().text_size(13).child(label)).children(fields))
      .children(below)
      .children(this.panel(t, prefix));
  }

  // Rows in one rounded card, split by hairlines.
  card(t, rows) {
    return v_flex().flex_none().rounded(10).bg(t.surface).border_1().border_color(t.border).children(
      rows.flatMap((row, i) => (i ? [div().h(1).ml(12).bg(t.border), row] : [row])));
  }

  button(t, id, label, onClick, { primary = false, enabled = true } = {}) {
    return div().id(id).flex_none().h(24).px(11).flex().items_center().rounded(6).text_size(12).font_medium()
      .bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : t.foreground)
      .when(!enabled, (el) => el.opacity(0.4))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click(onClick))
      .child(label);
  }

  // One line, or up to two in a narrow panel.
  title(text) {
    return div().text_size(13).when(!this.compact(), (el) => el.truncate()).when(this.compact(), (el) => el.line_height("17px").max_h(34).overflow_hidden()).child(text);
  }

  // A two-line row with something at its right end.
  item(t, glyph, title, sub, right, picture = null, below = []) {
    return h_flex().flex_none().px(12).py(8).gap(10).items_center()
      .children(glyph ? [glyph.size(15).flex_none().text_color(t.muted)] : picture ? [picture] : [])
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(this.title(title))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(sub))
        .children(below))
      .children(right);
  }

  // A folder of the Settings page, or a project row of either Projects list.
  // Its buttons go under the text when there is no room beside it; project
  // rows pass `stack` so any compact panel keeps the name and subtext whole.
  folderRow(t, glyph, title, sub, buttons, stack = this.narrow()) {
    if (!stack) return this.item(t, glyph, title, sub, buttons);
    return v_flex().flex_none().px(12).py(8).gap(4)
      .child(div().text_size(13).line_height("17px").child(title))
      .child(div().text_size(11.5).line_height("15px").text_color(t.muted).child(sub))
      .child(h_flex().pt(2).gap(6).flex_wrap().children(buttons));
  }

  // Pages

  // One control for the agent, model, and effort of all roles. It says
  // "Mixed" whenever they differ. Fallbacks are always chosen individually.
  allRow(t) {
    const agent = this.allShared("agent");
    const efforts = ROLES.some(([key]) => AGENTS[this.pickerRole(key).agent].efforts);
    const shown = (part) => { const value = this.allShared(part); return value === null ? "Mixed" : value || "Default"; };
    const fields = [
      this.field(t, "all.agent", agent === null ? "Mixed" : this.installed.includes(agent) ? AGENTS[agent].label : `${AGENTS[agent].label} (not installed)`, true, agent === null ? null : this.agentIcon(agent)),
      this.field(t, "all.model", shown("model")),
      this.field(t, "all.effort", efforts ? shown("effort") : "–", efforts),
    ];
    const account = this.accountField(t, "all", ROLES.map(([key]) => this.pickerRole(key)), this.allShared("account"));
    return this.roleFields(t, "all", "All roles", chrome("layers"), fields, account, efforts);
  }

  // The shared control above the role rows.
  roleRows(t) {
    return [this.allRow(t), ...ROLES.map((role) => this.roleRow(t, role))];
  }

  // Agent, model, and effort of one role.
  roleRow(t, [key, label, glyph]) {
    const { agent, model, effort, account } = this.pickerRole(key) ?? {};
    const { efforts, label: name } = AGENTS[agent] ?? {};
    const fields = [
      this.field(t, `${key}.agent`, !agent ? "None" : this.installed.includes(agent) ? name : `${name} (not installed)`, true, agent ? this.agentIcon(agent) : null),
      this.field(t, `${key}.model`, agent ? model || "Default" : "–", Boolean(agent)),
      this.field(t, `${key}.effort`, efforts ? effort || "Default" : "–", Boolean(efforts)),
    ];
    return this.roleFields(t, key, label, glyph(), fields, this.accountField(t, key, [this.pickerRole(key)], account ?? ""), Boolean(efforts));
  }

  // `account` takes the place of the effort, which Codex does not have. With
  // `efforts` too, as "All roles" can have both, it gets a line of its own.
  roleFields(t, key, label, glyph, fields, account, efforts) {
    const [agent, model] = fields;
    const third = account && !efforts ? account : fields[2];
    const extra = account && efforts ? account : null;
    const line = (el) => h_flex().pl(28).pr(5).gap(2).child(el.flex_1().justify_between());
    // With an Account column, the fields beside their label need a wider page.
    const accounts = this.anyAccounts();
    if (!this.compact() && !(accounts && this.width && this.width < 700)) {
      const widths = accounts ? [122, 118, 122] : [130, 136, 82];
      return this.row(t, key, label, [agent, model, third].map((el, i) => el.w(widths[i])), glyph,
        extra ? [h_flex().pr(5).pb(5).justify_end().child(extra.w(122))] : []);
    }
    const title = h_flex().h(30).pl(12).gap(9).items_center().text_size(13).child(glyph.size(14).flex_none().text_color(t.muted)).child(label);
    if (this.page === "workers") {
      const row = v_flex().flex_none().pb(5);
      if (this.narrow()) {
        return row.child(title)
          .child(v_flex().px(4).children([agent, model, third, ...(extra ? [extra] : [])].map((el) => el.w_full().justify_between())))
          .children(this.panel(t, key));
      }
      return row.child(h_flex().pr(5).items_center().justify_between().child(title).child(agent.w(130)))
        .child(h_flex().pl(28).pr(5).gap(2).child(model.flex_1().justify_between()).child(third === account ? third.flex_1().justify_between() : third.w(90)))
        .children(extra ? [line(extra)] : [])
        .children(this.panel(t, key));
    }
    // A third of the line is too little for an account's name.
    const inRow = third === account ? [agent, model] : [agent, model, third];
    return v_flex().flex_none().pb(5)
      .child(title)
      .child(h_flex().pl(28).pr(5).gap(2).children(inRow.map((el, i) => el.flex_grow([5, 4, 3][i]).flex_basis(0).justify_between())))
      .children(account ? [line(account)] : [])
      .children(this.panel(t, key));
  }

  // Whether any row on this page has an Account field: the columns stay aligned.
  anyAccounts() {
    const roles = ROLES.map(([key]) => this.pickerRole(key));
    const fallbacks = this.workerDraft ? ROLES.map(([key]) => this.pickerRole(`fallback-${key}`)) : [];
    return this.hasAccounts([...roles, ...fallbacks]);
  }

  workersPage(t) {
    if (!this.workerDraft) return [];
    if (this.savingWorkers) return [div().text_size(12).text_color(t.muted).child("Saving…")];
    const { roles, fallbacks, original } = this.workerDraft;
    const changed = !sameRoles(roles, original.roles) || !sameRoles(fallbacks, original.fallbacks);
    const hint = (text) => div().flex_none().text_size(12).line_height("16px").text_color(t.muted).child(text);
    return [
      hint("Set the agent, model, and effort in projects.yaml. Project and local settings take precedence."),
      this.card(t, this.roleRows(t)),
      div().flex_none().text_size(13).font_semibold().child("Fallbacks"),
      hint("Use Fallback fills the form without switching agents. Choose None to remove a fallback."),
      this.card(t, ROLES.map(([key, label, glyph]) => this.roleRow(t, [`fallback-${key}`, label, glyph]))),
      h_flex().flex_none().gap(8).flex_wrap().justify_end()
        .child(this.button(t, "tc-workers-cancel", "Cancel", (_e, cx) => this.show("workers", cx)))
        .child(this.button(t, "tc-workers-save", "Save", (_e, cx) => this.saveWorkers(cx), { primary: true, enabled: changed })),
    ];
  }

  // The attachments of the new task, and the button that adds one.
  attachStrip(t) {
    const one = (item, i) => {
      // A line break in a name would leave the chip.
      const name = item.pasted ? "Pasted image" : baseName(item.path).replace(/[\r\n\u2028\u2029]+/g, " ");
      return h_flex().id(`tc-file-${i}`).h(24).min_w(0).max_w(this.narrow() ? "100%" : 180).pl(6).pr(5).gap(6).items_center().rounded(6).bg(t.raised).text_size(11.5)
        .tooltip(item.pasted ? "Pasted image" : tilde(item.path))
        .child(icon(isImage(item.path) ? "image" : "file").size(13).flex_none().text_color(t.muted))
        .child(div().min_w(0).truncate().child(name))
        .child(div().id(`tc-file-remove-${i}`).size(14).flex_none().flex().items_center().justify_center().rounded(7).text_color(t.muted).cursor_pointer()
          .accessibility_label(`Remove ${name}`).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.removeAttached(item, cx)).child("×"));
    };
    return h_flex().flex_none().px(8).pt(2).gap(6).items_center().flex_wrap()
      .children(this.attached.map(one))
      .children(this.attached.length < MAX_ATTACHMENTS ? [h_flex().id("tc-file-add").h(24).px(5).gap(5).items_center().rounded(6).text_size(11.5).text_color(t.muted).cursor_pointer()
        .tooltip("You can also paste an image or a copied file, or drop files on the text").hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.pickAttachments(cx)).child(icon("file").size(13).flex_none()).child("Add File…")] : []);
  }

  newPage(t) {
    const fallbacks = this.project ? projectDefaults(this.registry, this.project).fallbacks : {};
    const backups = this.accountNames(ROLES.slice(1).map(([key, label]) => [label, fallbacks[key]]));
    return [
      this.card(t, [v_flex()
        .on_drop((e, cx) => this.track(cx, this.attach(e.paths)))
        .child(this.taskText(t))
        .children(this.mentionList(t))
        .children(this.otherMentions(t))
        .child(this.attachStrip(t))
        .child(this.grip(t))]),
      this.card(t, [
        this.row(t, "mode", "Mode", [this.field(t, "mode", MODES[this.mode].label)], chrome("square-pen")),
        this.row(t, "project", "Project", [this.field(t, "project", this.project ?? "Add a project first", Boolean(this.project))], chrome("folder")),
        this.row(t, "workers", "Max workers", [this.field(t, "workers", String(this.workers))], chrome("layers")),
      ]),
      this.card(t, this.roleRows(t)),
      ...Object.entries(backups).map(([label, names]) => div().flex_none().px(4).text_size(11.5).text_color(t.muted).child(`${label} accounts of fallbacks: ${names.join(", ")}.`)),
      h_flex().flex_none().gap(8).justify_end()
        .children(this.project && !sameRoles(this.roles, projectDefaults(this.registry, this.project).roles) ? [this.button(t, "tc-default", "Save as Project Default", (_e, cx) => this.saveProjectDefaults(this.project, cx))] : [])
        .child(this.button(t, "tc-start", "Start", (_e, cx) => this.start(cx), { primary: true, enabled: this.ready() && !this.starting })),
    ];
  }

  tasksPage(t, placed, terms) {
    const list = placed.filter((p) => p.page === this.page);
    if (this.page === "done") list.sort((a, b) => byFinished(a.task, b.task));
    const older = this.page === "done" && this.hasArchive ? [h_flex().id("tc-archive").flex_none().px(4).text_size(11.5).text_color(t.accent).cursor_pointer()
      .on_click((_e, cx) => this.openFolder(`${this.tasksDir()}/archive`, cx))
      .child(div().min_w(0).truncate().child("Open the archive folder"))] : [];
    if (!list.length) return [v_flex().py(56).gap(10).items_center().text_size(12.5).text_color(t.dim)
      .child(PAGES.find(([p]) => p === this.page)[2]().size(26)).child(EMPTY[this.page]), ...older];
    if (this.page !== "done") return list.map((p) => this.taskCard(t, p, terms));
    return [this.card(t, list.map(({ task, label, live }) => {
      const when = timeLabel(task.finished) || label;
      const compact = this.compact();
      // Too narrow for the dot and time beside the text: each gets its own line.
      if (this.narrow()) {
        const line = (text) => div().truncate().text_size(11.5).text_color(t.muted).child(text);
        return v_flex().flex_none().px(12).py(8).gap(2)
          .child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).child(this.title(task.title))).children(live ? [this.openButton(t, task).mr(-6)] : []))
          .child(line(when))
          .children([task.project, task.note].filter(Boolean).map(line))
          .children(this.taskAgentLabels(t, task, terms));
      }
      return this.item(t, null, task.title, [compact && when, task.project, task.note || (compact ? "" : label)].filter(Boolean).join(" · "), [
        ...(compact ? [] : [h_flex().flex_none().gap(5).items_center().text_size(11.5).text_color(t.muted).child(div().size(7).rounded(4).bg(t.done)).child(when)]),
        ...(live ? [this.openButton(t, task)] : []),
      ], null, this.taskAgentLabels(t, task, terms));
    })), ...older];
  }

  // Why there may be nothing else to choose, or what to type.
  agentHint(agent) {
    const { label, models, list } = AGENTS[agent];
    if (!this.installed.length) return "No supported agent is installed. Install one to continue.";
    if (!this.installed.includes(agent)) return `${label} is not installed. Choose an installed agent.`;
    const typed = !models && (!list || this.models[agent]?.length === 0);
    if (this.installed.length === 1) return `Only ${label} is installed. ${typed ? "Type a model name in the model field" : "Choose another model"}, or install another agent to switch.`;
    if (typed) return `${label} lists no models: a model name can be typed in the model field.`;
  }

  // The agent, model, and effort form, to resume the coordinator or, with a
  // `role`, to continue the worker that reached its limit.
  resumeForm(t, form) {
    const { task, mode, role } = form;
    const recover = mode === "recover";
    const { agent, model, effort, account } = this.roles.resume;
    const { efforts, label: name } = AGENTS[agent];
    const fallback = projectDefaults(this.registry, task.project).fallbacks[role ?? "coordinator"];
    const hint = this.agentHint(agent);
    const installed = this.installed.includes(agent);
    const fields = [
      this.field(t, "resume.agent", this.installed.includes(agent) ? name : `${name} (not installed)`, true, this.agentIcon(agent)),
      this.field(t, "resume.model", model || "Default"),
      this.field(t, "resume.effort", efforts ? effort || "Default" : "–", Boolean(efforts)),
    ];
    // Codex and Cursor have no effort: their account takes that place, and a
    // line of its own when compact. With an effort, as in Claude Code, the
    // effort stays in the row and the account gets a line of its own at every
    // width.
    const accounts = this.accountField(t, "resume", [this.roles.resume], account ?? "");
    const below = accounts && (efforts || this.compact()) ? accounts : null;
    const inRow = accounts && !efforts
      ? below ? fields.slice(0, 2) : [fields[0], fields[1], accounts]
      : fields;
    const grow = accounts && !efforts ? [4, 4, 4] : [5, 4, 3];
    // The form shows the coordinator only; the others can have accounts too.
    const defaults = role ? null : projectDefaults(this.registry, task.project);
    const roles = role ? null : taskRoles(this.registry, task);
    const others = role ? {} : this.accountNames(ROLES.slice(1).flatMap(([key, label]) => [
      [label, roles[key]], [`${label} fallback`, defaults.fallbacks[key]],
    ]));
    return v_flex().py(7).gap(6)
      .child(h_flex().px(5).gap(2).children(inRow.map((el, i) => el.flex_grow(grow[i]).flex_basis(0).justify_between())))
      .children(below ? [h_flex().px(5).child(accounts.flex_1().justify_between())] : [])
      .children(this.panel(t, "resume"))
      .children(Object.entries(others).map(([label, names]) => div().px(12).text_size(11.5).text_color(t.muted).child(`Other ${label} accounts: ${names.join(", ")}.`)))
      .child(div().px(12).text_size(11.5).text_color(t.muted).child(role
        ? `The ${role} continues from its checkpoint with this choice, and keeps it for the rest of the task.`
        : recover
        ? "Check Herdr first. Only continue if you have confirmed that the previous agent and its workers have stopped."
        : this.elsewhere(task) ? `Stop its agent on ${this.elsewhere(task)} first, and push its branch there: sync does not send code.`
        : `Continues from the last checkpoint.${mode === "replace" ? " The current agent and its workers are stopped first." : ""}`))
      .children(hint ? [div().px(12).text_size(11.5).text_color(t.muted).child(hint)] : [])
      .child(h_flex().px(8).gap(6).justify_end()
        .children(fallback ? [this.button(t, `tc-fallback-${task.id}`, "Use Fallback", (_e, cx) => { this.roles.resume = { ...fallback }; this.open = null; cx.notify(); })] : [])
        .child(role
          ? this.button(t, `tc-continue-${task.id}`, "Continue", (_e, cx) => this.continueWorker(form, cx), { primary: true, enabled: !this.answering && installed })
          : this.button(t, `tc-${recover ? "recover" : "resume"}-go-${task.id}`, recover ? "I checked, resume" : "Resume", (_e, cx) => this.resume(form, cx, recover), { primary: true, enabled: !this.starting && installed })));
  }

  // A task with everything it says, and what can be done about it.
  taskCard(t, placed, terms) {
    const { task, page, label, live, stopped, worker, idle } = placed;
    // An answer that was sent is only to be saved, not given again.
    const unsaved = this.unsaved(task);
    const canReply = placed.canReply && !unsaved;
    const place = () => div().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(this.taskPlace(placed));
    const waiting = page === "approval";
    const elsewhere = this.elsewhere(task);
    const mode = this.resumeMode(task, terms);
    const recover = mode === "recover";
    const form = this.resuming;
    const replying = canReply && this.replyTo?.id === task.id;
    const free = !this.answering;
    const choice = this.chosenOption(task);
    const choosing = canReply && task.options.length > 0;
    // A worker reached its limit: Approve would not say who continues.
    const limited = canReply && Boolean(task.limited);
    const advice = mode ? " Resume… can continue with another agent or model, for example after a usage limit." : "";
    const canFinish = this.canFinish(placed);
    const canStop = this.canStop(task, terms);
    const stopping = this.confirming(task, terms);
    const canContext = this.takesContext(placed, terms);
    // Typed text keeps the field open when the task stops taking context.
    const adding = !canReply && this.contextTo?.id === task.id && (canContext || Boolean(this.context.value().trim()));
    const hasActions = canFinish || canStop || canContext || mode || canReply || unsaved;
    const failed = page === "failed";
    const detail = task.note || (failed ? "No reason was given." : placed.canReply ? "The agent is waiting for you. Open it to see why." : label);
    return this.card(t, [
      v_flex().px(12).py(10).gap(4)
        .child(h_flex().gap(8).items_center()
          .child(this.statusMark(t, placed))
          // Too narrow for one line: the project goes under the title.
          .children(this.compact()
            ? [v_flex().flex_1().min_w(0).child(this.title(task.title).font_medium()).child(place())]
            : [div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(task.title), div().flex_none().text_size(11.5).text_color(t.muted).child(this.taskPlace(placed))])
          .children(live ? [this.openButton(t, task, worker).mr(-6)] : []))
        .children(this.taskAgentLabels(t, task, terms))
        .child(div().text_size(12.5).line_height("18px").text_color(t.muted).child(detail))
        .when(label === "Unknown" && !task.broken, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(placed.gone
          // The agent is confirmed gone: what is left of its terminal can be ended.
          ? (live ? "Its agent is gone; only the shell it left is running. Mark it done, or stop the shell."
            : "Its terminal is gone from Herdr. Mark it done, or Recover… to start it again.")
          : live ? "Open the terminal to check what the agent is doing." : "The agent may still be running. Check its terminal and workers in Herdr before recovering.")))
        .when(waiting && (elsewhere || stopped), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(elsewhere ? `Answer it on ${elsewhere}, or resume it here.` : "Its terminal is closed. Resume it to continue.")))
        .when(Boolean(unsaved), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child("Your answer was sent, but the task file could not be saved. Saving again does not send it.")))
        .when(waiting && live && !placed.canReply, (el) => el.child(div().text_size(11.5).text_color(t.dim)
          .child(`${label === "Agent error" ? "The agent reported an error. Open it." : `${worker ? "A worker" : "The agent"} shows a prompt. Answer it in its terminal.`}${advice}`)))
        .when(page === "running" && Boolean(idle), (el) => el.child(div().text_size(11.5).text_color(t.dim).child("The agent is not working. Check its terminal, then mark it done or resume."))),
      ...(choosing ? [v_flex().p(5).gap(1).children(task.options.map((option, i) =>
        h_flex().id(`tc-option-${task.id}-${i}`).px(7).py(6).gap(8).items_center().rounded(6).text_size(12.5).cursor_pointer()
          .hover((s) => s.bg(t.hover)).when(choice === option, (el) => el.bg(t.selected))
          .on_click((_e, cx) => { this.choice[task.id] = { option, asked: question(task) }; cx.notify(); })
          .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(7).border_1().border_color(choice === option ? t.accent : t.input)
            .when(choice === option, (el) => el.child(div().size(7).rounded(4).bg(t.accent))))
          .child(div().flex_1().min_w(0).child(option))))] : []),
      ...(hasActions ? [h_flex().px(8).py(7).gap(6).items_center().flex_wrap()
        .children(!canFinish ? [] : [this.button(t, `tc-done-${task.id}`, "Mark Done", (_e, cx) => this.markDone(task, cx))])
        .children(canStop ? [this.button(t, `tc-stop-${task.id}`, "Stop…", (_e, cx) => this.toggleStop(task, cx), { enabled: !this.killing })] : [])
        .child(div().flex_1())
        .children(mode ? [this.button(t, `tc-${recover ? "recover" : "resume"}-${task.id}`, recover ? "Recover…" : "Resume…", (_e, cx) => this.toggleResume(task, mode, cx), { primary: Boolean(stopped) || failed, enabled: !this.starting })] : [])
        .children(canContext ? [this.button(t, `tc-context-${task.id}`, "Add Context…", (_e, cx) => this.toggleContext(task, cx))] : [])
        .children(canReply ? [
          this.button(t, `tc-reply-${task.id}`, "Reply…", (_e, cx) => this.toggleReply(task, cx)),
          // Nothing to approve unless the agent said what it wants.
          ...(choosing ? [this.button(t, `tc-choose-${task.id}`, "Send Choice", (_e, cx) => this.answer(task, chosen(task, choice), `Chosen: ${choice}`, cx), { primary: !limited, enabled: Boolean(choice) && free })]
          : limited ? [] : [this.button(t, `tc-approve-${task.id}`, "Approve", (_e, cx) => this.answer(task, approval(task), "Approved, continuing", cx), { primary: true, enabled: Boolean(task.note) && free })]),
          ...(limited ? [this.button(t, `tc-switch-${task.id}`, "Choose Agent…", (_e, cx) => this.toggleSwitch(task, cx), { primary: true })] : []),
        ] : [])
        .children(unsaved ? [this.button(t, `tc-save-${task.id}`, "Save Again", (_e, cx) => this.saveAnswer(task, cx), { primary: true, enabled: free })] : [])] : []),
      ...(replying && this.replyTo.stale ? [div().px(12).py(7).text_size(11.5).line_height("16px").text_color(t.blocked)
        .child("The question changed while you were typing. Press Reply… to answer this one with your text.")] : []),
      ...(replying ? [h_flex().px(8).py(7).gap(6).items_center()
        .child(Input.new(this.reply).flex_1().h(26).px(8).items_center().rounded(6).bg(t.raised).text_size(12.5))
        .child(this.button(t, `tc-send-${task.id}`, "Send", (_e, cx) => this.sendReply(cx), { primary: true, enabled: Boolean(this.reply.value().trim()) && free && !this.replyTo.stale }))] : []),
      ...(adding ? [h_flex().px(8).py(7).gap(6).items_center()
        .child(Input.new(this.context).flex_1().h(26).px(8).items_center().rounded(6).bg(t.raised).text_size(12.5))
        .child(this.button(t, `tc-context-send-${task.id}`, "Send", (_e, cx) => this.sendContext(cx), { primary: true, enabled: Boolean(this.context.value().trim()) && free }))] : []),
      ...(stopping ? [this.stopRow(t, task, stopping, terms)] : []),
      ...(form?.task === task && (form.role ? limited : mode && form.mode === mode) ? [this.resumeForm(t, form)] : []),
    ]);
  }

  // In the card, before anything is stopped.
  stopRow(t, task, form, terms) {
    const workers = liveWorkers(form.terminal, terms).length;
    return v_flex().px(12).py(8).gap(6)
      .child(div().text_size(12).line_height("17px").child(`Stop the agent of this task? It and its running workers${workers ? ` (${workers} now)` : ""} are stopped. Work after the last checkpoint can be lost, except what is saved in the worktree.`))
      .child(h_flex().gap(6).justify_end().flex_wrap()
        .child(this.button(t, `tc-stop-cancel-${task.id}`, "Cancel", (_e, cx) => { this.stopping = null; cx.notify(); }))
        .child(this.button(t, `tc-stop-go-${task.id}`, "Stop", (_e, cx) => this.stop(form, cx), { primary: true })));
  }

  draftForm(t) {
    const text = (key) => DRAFT[key].find(([v]) => v === this.draft[key])[1];
    const isPrivate = this.draft.visibility === "private";
    return [
      this.card(t, [
        this.item(t, chrome("folder-plus"), this.draft.name, tilde(this.draft.root), []),
        this.row(t, "type", "Repository type", [this.field(t, "type", text("type"))], chrome("git-branch")),
        this.row(t, "visibility", "Visibility", [this.field(t, "visibility", text("visibility"))], isPrivate ? icon("lock") : chrome("monitor")),
      ]),
      h_flex().flex_none().gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted)
          .child(isPrivate ? "Saved to projects.local.yaml, which Git ignores." : "Saved to projects.yaml, which can be published."))
        .child(this.button(t, "tc-draft-cancel", "Cancel", (_e, cx) => { this.draft = null; this.open = null; cx.notify(); }))
        .child(this.button(t, "tc-draft-add", "Add", (_e, cx) => this.saveProject(cx), { primary: true })),
    ];
  }

  projectsPage(t) {
    if (!this.registry) return [];
    const projects = Object.entries(this.registry.projects);
    const max = (p) => p.max_parallel_workers ?? this.registry.defaults.max_parallel_workers ?? 1;
    const confirm = (name) => (this.removing?.name === name ? [this.removeRow(t, name)] : []);
    return [
      ...(projects.length ? [this.card(t, projects.flatMap(([name, p]) => [
        this.folderRow(t, this.privates.includes(name) ? icon("lock") : chrome("folder"), name, p.path ?? "", [
          ...(this.compact() ? [] : [div().flex_none().text_size(11.5).text_color(t.muted).child(`${this.privates.includes(name) ? "Private · " : ""}${max(p)} workers max`)]),
          this.button(t, `tc-agents-${name}`, "Agents…", (_e, cx) => this.editDefaults(name, cx)),
          this.button(t, `tc-remove-${name}`, "Remove…", (_e, cx) => this.toggleRemove(name, cx)),
        ], this.compact()),
        ...(this.editing?.name === name ? [...this.roleRows(t),
          h_flex().px(12).py(7).gap(6).items_center()
            .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).child("New tasks start with these."))
            .child(this.button(t, "tc-agents-cancel", "Cancel", (_e, cx) => { this.stopEditing(); cx.notify(); }))
            .child(this.button(t, "tc-agents-save", "Save", (_e, cx) => this.saveProjectDefaults(name, cx), { primary: true, enabled: !sameRoles(this.roles, projectDefaults(this.registry, name).roles) }))] : []),
        ...confirm(name),
      ]))] : []),
      ...(this.unplaced.size ? [this.card(t, [...this.unplaced.keys()].flatMap((name) => [
        this.folderRow(t, icon("lock"), name, "No folder on this computer", [
          this.button(t, `tc-place-${name}`, "Choose Folder…", (_e, cx) => this.placeProject(name, cx)),
          this.button(t, `tc-remove-${name}`, "Remove…", (_e, cx) => this.toggleRemove(name, cx)),
        ], this.compact()),
        ...confirm(name),
      ]))] : []),
      ...(this.draft ? this.draftForm(t) : [
        h_flex().flex_none().justify_end().child(this.button(t, "tc-add", "Add Project…", (_e, cx) => this.pickProject(cx), { primary: true })),
      ]),
    ];
  }

  // Under the project's row, before anything is written.
  removeRow(t, name) {
    const unfinished = this.tasks.filter((task) => task.project === name && task.state !== "done").length;
    return v_flex().px(12).py(8).gap(6)
      .child(div().text_size(12).line_height("17px").child(`Remove "${name}" from the list of projects? Only its entry goes: the folder and the task files stay.`))
      .when(unfinished > 0, (el) => el.child(div().text_size(11.5).text_color(t.muted).child(`${unfinished} unfinished task(s) still name it; they stay in the lists.`)))
      .when(this.removeRemembered(name), (el) => el.child(div().text_size(11.5).text_color(t.muted).child("It won't come back through sync on this computer.")))
      .child(h_flex().gap(6).justify_end().flex_wrap()
        .child(this.button(t, "tc-confirm-cancel", "Cancel", (_e, cx) => { this.removing = null; cx.notify(); }))
        .child(this.button(t, `tc-confirm-go-${name}`, "Remove", (_e, cx) => this.removeProject(name, cx), { primary: true })));
  }

  settingsPage(t) {
    return [
      this.card(t, [
        this.folderRow(t, chrome("folder"), "Coordinator folder", this.folder ? tilde(this.folder) : "Choose the folder that holds projects.yaml", [
          ...(this.folder ? [this.button(t, "tc-folder-show", "Open", (_e, cx) => this.openFolder(this.folder, cx))] : []),
          this.button(t, "tc-folder", this.folder ? "Change…" : "Choose…", (_e, cx) => this.chooseFolder(cx), { primary: !this.folder }),
        ]),
        ...(this.folder ? [this.folderRow(t, icon("tasks"), "Tasks folder", tilde(this.tasksDir()), [
          this.button(t, "tc-tasks-show", "Open", (_e, cx) => this.openFolder(this.tasksDir(), cx)),
        ])] : []),
      ]),
      ...(this.registry ? [this.syncCard(t)] : []),
    ];
  }

  // In the system's file manager.
  openFolder(path, cx) {
    this.attempt(cx, async () => {
      const r = await exec("sh", ["-c", '[ -d "$1" ] || exit 3; if command -v open >/dev/null; then open "$1"; else xdg-open "$1"; fi', "sh", path]);
      if (r.code === 3) throw new Error(`The folder does not exist: ${tilde(path)}`);
      if (r.code) throw new Error(`The folder can't be opened: ${tilde(path)}`);
    });
  }

  buttonView(t, placed) {
    const n = placed.filter((p) => p.page === "approval").length;
    const working = placed.some((p) => p.label === "Working");
    const narrow = this.width && this.width < 160;
    return h_flex().id("tc-button-root").size_full().px(narrow ? 4 : 8).items_center()
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .child(h_flex().id("tc-button").w_full().h(28).px(narrow ? 0 : 8).gap(9).items_center().rounded(7).text_size(12.5)
        .when(Boolean(narrow), (el) => el.justify_center())
        .text_color(narrow && n ? t.blocked : t.muted).cursor_pointer().tooltip("Task Center")
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => (docked(layout()) ? run("layout.toggle", { id: PANEL }) : run("mod.open", { name: "task-center" })))
        .child(narrow && n ? icon("tasks").size(15).flex_none().loop("opacity", { from: 0.35, to: 1, period: 1400 }) : icon("tasks").size(15).flex_none())
        .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child("Task Center")))
        .when(!narrow && working, (el) => el.child(this.spinner(t.working)))
        .when(!narrow && n > 0, (el) => el.child(this.waitingBadge(t, n))));
  }

  compact() {
    return Boolean(this.width) && this.width < 640;
  }

  // A docked panel can be this small: the sidebar leaves less than 300 px.
  narrow() {
    return Boolean(this.width) && this.width < 470;
  }

  // The height chosen by dragging, or what the rest of the New page leaves.
  taskHeight() {
    if (this.taskSize) return this.taskSize;
    const rest = this.compact() ? 567 : 464;
    return Math.max(130, Math.min(320, (this.height ?? 0) / (settings().zoom || 1) - rest));
  }

  dragTo(y, cx) {
    this.taskSize = Math.round(Math.max(80, Math.min(700, this.drag.height + (y - this.drag.y) / (settings().zoom || 1))));
    cx.notify();
  }

  endDrag(cx) {
    this.drag = null;
    setShared(TASK_SIZE, this.taskSize);
    cx.notify();
  }

  // The lower edge of the task text: drag to resize, double-click for the automatic height.
  grip(t) {
    return h_flex().id("tc-grip").h(10).flex_none().items_center().justify_center().cursor_ns_resize()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        if (e.click_count === 2) {
          this.taskSize = null;
          this.endDrag(cx);
        } else {
          this.drag = { y: e.position.y, height: this.taskHeight() };
        }
      })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button === "left") this.dragTo(e.position.y, cx);
        else this.endDrag(cx);
      })
      .on_window_mouse_up("left", (_e, cx) => { if (this.drag) this.endDrag(cx); })
      .child(div().w(28).h(3).rounded(2).bg(t.border));
  }

  sidebar(t, placed) {
    const count = (page) => placed.filter((p) => p.page === page).length;
    const working = placed.some((p) => p.label === "Working");
    // The fullest limit, shown once it matters.
    const high = Math.max(0, ...this.claudeLimits().map((l) => l.used));
    return v_flex().w(SIDEBAR).flex_none().h_full().p(10).gap(2).bg(t.surface).border_r_1().border_color(t.border)
      .child(h_flex().h(22).mb(8).pl(4).items_center()
        .child(div().id("tc-close").size(12).rounded(6).bg(t.ansi1).cursor_pointer().hover((s) => s.opacity(0.7)).on_click(() => this.close())))
      .children(PAGES.map(([page, label, glyph, color]) => {
        const n = ["approval", "running", "failed"].includes(page) ? count(page) : 0;
        const on = this.page === page;
        return h_flex().id(`tc-page-${page}`).h(30).px(6).gap(8).items_center().rounded(6).text_size(13).cursor_pointer()
          .when(on, (el) => el.bg(t.accent).text_color(t.accent_foreground))
          .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => this.show(page, cx))
          .child(this.tile(t, glyph(), color))
          .child(div().flex_1().child(label))
          .when(page === "running" && working, (el) => el.child(this.spinner(on ? t.accent_foreground : t.working)))
          .when(page === "usage" && high >= 70, (el) => el.child(div().text_size(11.5).text_color(on ? t.accent_foreground : high >= 90 ? t.blocked : t.working).child(`${Math.floor(high)}%`)))
          .when(n > 0, (el) => el.child(page === "approval" ? this.waitingBadge(t, n) : div().text_size(11.5).text_color(on ? t.accent_foreground : t.muted).child(String(n))));
      }));
  }

  render() {
    if (this.redirect) return div();
    const t = theme();
    const terms = terminals();
    const placed = this.tasks.map((task) => this.placement(task, terms));
    if (this.isButton) return this.buttonView(t, placed);
    const body = this.page === "dashboard" ? (this.registry ? this.dashboardPage(t, placed, terms) : []) : this.page === "usage" ? this.usagePage(t) : this.page === "projects" ? this.projectsPage(t) : this.page === "workers" ? this.workersPage(t) : this.page === "settings" ? this.settingsPage(t) : this.page === "new" ? (this.registry ? this.newPage(t) : []) : this.tasksPage(t, placed, terms);
    const compact = this.compact();
    return h_flex().id("task-center").size_full().bg(this.isPanel ? t.background : t.popover).text_color(t.foreground)
      .on_size_change((size, cx) => { this.width = size.width; this.height = size.height; cx.notify(); })
      .child(this.sidebar(t, placed))
      // A press here must not drag the window: it has text fields and buttons.
      .child(v_flex().id("tc-body").flex_1().min_w(0).h_full().overflow_y_scroll()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        // Padding on the scroll area itself would make every page scroll by that much.
        .child(v_flex().flex_none().p(compact ? 12 : 16).gap(12)
        .child(h_flex().flex_none().h(24).items_center()
          .child(div().flex_1().text_size(15).font_semibold().child(PAGES.find(([p]) => p === this.page)[1]))
          .children(this.page === "dashboard" && this.registry ? [this.button(t, "tc-dash-new", "New", (_e, cx) => this.show("new", cx), { primary: true })] : []))
        .when(Boolean(this.error), (el) => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(this.error ?? "")))
        .children(body)));
  }
}
