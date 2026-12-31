// Task Center: start tasks with a chosen agent, model and effort, follow
// them, and manage the projects in the coordinator folder: projects.yaml, plus
// projects.local.yaml for private ones, which Git must ignore.
// Each task is one JSON file in <coordinator folder>/tasks/.
//
// In a layout, props {"part": "button"} draw a sidebar button that opens the
// window and counts the tasks that need approval.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { closeOverlay, exec, home, pickFolder, props, readTextFile, run, setShared, shared, terminals, theme, watchFolder, writeTextFile } from "herdr";
import { AGENTS, addProject, argv, byFinished, mergeMaps, message, parseModels, parseTasks, parseYamlMaps, placeTask, projectName, taskTitle, timeLabel, validModel } from "./core.js";

const FOLDER = "task-center.folder";
const icon = (name) => svg(`mods/task-center/${name}.svg`);
const ROLES = [["coordinator", "Coordinator"], ["developer", "Developer"], ["tester", "Tester"], ["reviewer", "Reviewer"]];
const PAGES = [["new", "New Task"], ["approval", "Needs Approval"], ["running", "Running"], ["done", "Completed"], ["projects", "Projects"]];
const EMPTY = { approval: "Nothing needs your approval.", running: "No tasks are running.", done: "No completed tasks yet." };
const tilde = (path) => (path === home() || path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export default class TaskCenter extends View {
  init(_props, cx) {
    this.error = null;
    this.tasks = [];
    this.isButton = props()?.part === "button";
    if (this.isButton) {
      this.watchFolderChoice(cx);
      cx.timer.every(3000, (cx) => this.watchFolderChoice(cx));
      return;
    }
    this.page = "new";
    this.registry = null;
    this.installed = [];
    this.models = {}; // agent -> string[], or "loading"
    this.roles = {};
    this.project = null;
    this.workers = 1;
    this.open = null; // the field whose options show, e.g. "developer.model"
    this.task = TextareaState.new({ placeholder: "What needs to be done?", rows: 4 });
    this.task.on("change", (_e, cx) => cx.notify());
    this.filter = InputState.new({ placeholder: "Search or type a model" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.filter.on("submit", (_e, cx) => this.pickTyped(cx));
    this.attempt(cx, () => this.load(cx));
  }

  // The button follows the folder chosen in the window.
  watchFolderChoice(cx) {
    const folder = shared(FOLDER) ?? null;
    if (folder === this.folder) return;
    this.folder = folder;
    this.watching?.cancel();
    this.tasks = [];
    if (!folder) return;
    cx.spawn(async (cx) => {
      await this.loadTasks();
      cx.notify();
      this.follow(cx);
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
      this.page = "projects";
      return;
    }
    const names = Object.keys(AGENTS);
    const found = await exec("sh", ["-c", 'for b in "$@"; do command -v "$b" >/dev/null && echo "$b"; done; true', "sh", ...names.map((n) => AGENTS[n].bin)]);
    const bins = found.stdout.split("\n");
    this.installed = names.filter((n) => bins.includes(AGENTS[n].bin));
    try {
      await this.loadRegistry();
    } catch (e) {
      this.page = "projects";
      throw e;
    }
    const made = await exec("mkdir", ["-p", this.tasksDir()]);
    if (made.code) throw new Error(made.stderr.trim());
    await this.loadTasks();
    this.follow(cx);
    this.task.focus();
  }

  tasksDir() {
    return `${this.folder}/tasks`;
  }

  async loadRegistry() {
    const text = await readTextFile(`${this.folder}/projects.yaml`);
    if (text === null) throw new Error("This folder has no projects.yaml. Copy one from the example folder.");
    const local = parseYamlMaps((await readTextFile(`${this.folder}/projects.local.yaml`)) ?? "");
    const registry = mergeMaps(parseYamlMaps(text), local);
    const roles = {};
    for (const [role] of ROLES) {
      const d = registry.defaults?.[role];
      if (!AGENTS[d?.agent]) throw new Error(`projects.yaml: defaults.${role}.agent is not valid`);
      roles[role] = { agent: d.agent, model: d.model ?? "", effort: d.effort ?? "" };
    }
    registry.projects ??= {};
    this.privates = Object.keys(local.projects ?? {});
    this.registry = registry;
    if (!Object.keys(this.roles).length) this.roles = roles;
    if (!registry.projects[this.project]) this.setProject(Object.keys(registry.projects)[0] ?? null);
  }

  async loadTasks() {
    const r = await exec("sh", ["-c", 'for f in "$1"/*.json; do [ -f "$f" ] || continue; printf "\\036%s\\n" "$f"; cat "$f"; done; true', "sh", this.tasksDir()]);
    this.tasks = parseTasks(r.stdout);
  }

  // Reloads the tasks when a file changes, until another folder is chosen.
  follow(cx) {
    const folder = this.folder;
    cx.spawn(async (cx) => {
      while (this.folder === folder) {
        this.watching = watchFolder(this.tasksDir());
        await this.watching;
        if (this.folder !== folder) return;
        await this.loadTasks();
        cx.notify();
      }
    });
  }

  limit() {
    return Number(this.registry.projects[this.project]?.max_parallel_workers ?? this.registry.defaults.max_parallel_workers) || 1;
  }

  setProject(name) {
    this.project = name;
    this.workers = this.limit();
  }

  show(page, cx) {
    this.page = page;
    this.open = null;
    this.error = null;
    if (page === "new") this.task.focus();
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

  addProject(isPrivate, cx) {
    this.attempt(cx, async () => {
      const folder = await pickFolder({ prompt: "Add" });
      if (!folder) return;
      const git = await exec("git", ["-C", folder, "rev-parse", "--show-toplevel"]);
      if (git.code) throw new Error("That folder is not a Git repository.");
      const root = git.stdout.trim();
      const multi = (await readTextFile(`${root}/.gitmodules`)) !== null;
      const name = projectName(root);
      if (this.registry.projects[name]) throw new Error(`Project "${name}" already exists`);
      const yaml = isPrivate ? "projects.local.yaml" : "projects.yaml";
      if (isPrivate) await this.requireIgnored(yaml);
      const text = await readTextFile(`${this.folder}/${yaml}`);
      await writeTextFile(`${this.folder}/${yaml}`, addProject(text ?? "", { name, path: tilde(root), multi }), text);
      await this.loadRegistry();
    });
  }

  // Tasks

  terminal(task) {
    return task.terminal ? terminals().find((t) => t.address === task.terminal) : undefined;
  }

  // Changes fields of a task file, keeping what the agent wrote meanwhile.
  async update(file, fields) {
    for (let tries = 3; ; tries--) {
      const text = await readTextFile(file);
      try {
        await writeTextFile(file, `${JSON.stringify({ ...JSON.parse(text), ...fields }, null, 2)}\n`, text);
        return;
      } catch (e) {
        if (tries <= 1) throw e;
      }
    }
  }

  ready() {
    return Boolean(this.registry && this.project && this.task.value().trim() && ROLES.every(([r]) => this.installed.includes(this.roles[r].agent)));
  }

  start(cx) {
    if (!this.ready() || this.starting) return;
    this.starting = true;
    this.attempt(cx, async (cx) => {
      try {
        await this.requireIgnored("tasks/");
        const now = new Date();
        const id = now.toISOString().replace(/\D/g, "").slice(0, 17);
        const file = `${this.tasksDir()}/${id}.json`;
        const task = this.task.value().trim();
        const title = taskTitle(task);
        await writeTextFile(file, `${JSON.stringify({ title, project: this.project, created: now.toISOString(), state: "running", note: "", terminal: null }, null, 2)}\n`, null);
        const before = new Set(terminals().map((t) => t.address));
        const name = `${this.project}: ${title}`;
        run("tab.new", {
          name,
          folder: this.folder,
          argv: argv(this.roles.coordinator),
          task: message({ task, project: this.project, isPrivate: this.privates.includes(this.project), developer: this.roles.developer, tester: this.roles.tester, reviewer: this.roles.reviewer, workers: this.workers, file }),
        });
        this.task.set_value("");
        this.page = "running";
        await this.loadTasks();
        cx.notify();
        // tab.new does not return the terminal it starts.
        for (let i = 0; i < 40; i++) {
          const t = terminals().find((t) => !before.has(t.address) && t.labels?.where?.endsWith(` / ${name}`));
          if (t) {
            await this.update(file, { terminal: t.address });
            await this.loadTasks();
            return;
          }
          await cx.sleep(250);
        }
        throw new Error("The coordinator's terminal did not start.");
      } finally {
        this.starting = false;
      }
    });
  }

  markDone(task, cx) {
    this.attempt(cx, async () => {
      await this.update(task.file, { state: "done", finished: new Date().toISOString() });
      await this.loadTasks();
    });
  }

  // Pop-up fields

  toggle(field, cx) {
    this.open = this.open === field ? null : field;
    const [role, part] = field.split(".");
    if (this.open && part === "model") {
      this.filter.set_value("");
      this.filter.focus();
      this.loadModels(this.roles[role].agent, cx);
    }
    cx.notify();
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

  choose(field, value, cx) {
    const [role, part] = field.split(".");
    if (role === "project") this.setProject(value);
    else if (role === "workers") this.workers = value;
    else if (part === "agent") {
      // Models and efforts differ per agent.
      if (this.roles[role].agent !== value) this.roles[role] = { agent: value, model: "", effort: "" };
    } else this.roles[role][part] = value;
    this.open = null;
    this.task.focus();
    cx.notify();
  }

  pickTyped(cx) {
    const typed = this.filter.value().trim();
    if (this.open?.endsWith(".model") && typed && validModel(typed)) this.choose(this.open, typed, cx);
  }

  options(field) {
    const [role, part] = field.split(".");
    if (role === "project") return Object.keys(this.registry.projects).map((v) => [v, v]);
    if (role === "workers") return Array.from({ length: this.limit() }, (_, i) => [i + 1, String(i + 1)]);
    if (part === "agent") return this.installed.map((v) => [v, AGENTS[v].label]);
    const agent = AGENTS[this.roles[role].agent];
    if (part === "effort") return [["", "Default"], ...agent.efforts.map((v) => [v, v])];
    const typed = this.filter.value().trim();
    const loaded = this.models[this.roles[role].agent];
    const known = agent.models ?? (Array.isArray(loaded) ? loaded : []);
    const list = known.filter((m) => m.toLowerCase().includes(typed.toLowerCase())).map((v) => [v, v]);
    if (!typed) return [["", "Default"], ...list];
    return known.includes(typed) || !validModel(typed) ? list : [...list, [typed, `Use "${typed}"`]];
  }

  current(field) {
    const [role, part] = field.split(".");
    return role === "project" ? this.project : role === "workers" ? this.workers : this.roles[role][part];
  }

  // A pop-up button: the value and a small up-down chevron.
  field(t, field, text, enabled = true) {
    return h_flex().id(`tc-${field}`).min_w(0).h(24).px(7).gap(4).items_center().justify_end().rounded(6).text_size(12.5)
      .text_color(enabled ? t.foreground : t.dim)
      .when(this.open === field, (el) => el.bg(t.selected))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.toggle(field, cx)))
      .child(div().min_w(0).truncate().child(text))
      .when(enabled, (el) => el.child(icon("updown").size(11).flex_none().text_color(t.muted)));
  }

  // The open field's options, under its row.
  panel(t, prefix) {
    const field = this.open;
    if (!field || field.split(".")[0] !== prefix) return [];
    const model = field.endsWith(".model");
    const loading = model && this.models[this.roles[prefix].agent] === "loading";
    const current = this.current(field);
    return [v_flex().mx(8).mb(8).p(4).gap(2).rounded(8).bg(t.background).border_1().border_color(t.border)
      .when(model, (el) => el.child(Input.new(this.filter).h(26).px(8).items_center().rounded(5).bg(t.raised).text_size(12.5)))
      .child(v_flex().id(`tc-options-${field}`).max_h(156).min_h(0).overflow_y_scroll().children(
        this.options(field).map(([value, label]) =>
          h_flex().id(`tc-${field}-${value}`).flex_none().h(24).px(6).gap(6).items_center().rounded(5).text_size(12.5).cursor_pointer()
            .hover((s) => s.bg(t.accent).text_color(t.accent_foreground)).on_click((_e, cx) => this.choose(field, value, cx))
            .child(div().w(12).flex_none().when(value === current, (el) => el.child(icon("check").size(11))))
            .child(div().flex_1().min_w(0).truncate().child(label)))))
      .when(loading, (el) => el.child(div().px(8).py(3).text_size(11.5).text_color(t.dim).child("Loading models…")))];
  }

  // Building blocks

  row(t, prefix, label, fields) {
    return v_flex().flex_none()
      .child(h_flex().h(36).pl(12).pr(5).gap(2).items_center()
        .child(div().flex_1().text_size(13).child(label)).children(fields))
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

  // A two-line row with something at its right end.
  item(t, title, sub, right) {
    return h_flex().flex_none().px(12).py(8).gap(10).items_center()
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(13).child(title))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(sub)))
      .children(right);
  }

  // Pages

  newPage(t) {
    const role = ([key, label]) => {
      const { agent, model, effort } = this.roles[key];
      const { efforts, label: name } = AGENTS[agent];
      return this.row(t, key, label, [
        this.field(t, `${key}.agent`, this.installed.includes(agent) ? name : `${name} (not installed)`).w(118),
        this.field(t, `${key}.model`, model || "Default").w(136),
        this.field(t, `${key}.effort`, efforts ? effort || "Default" : "–", Boolean(efforts)).w(82),
      ]);
    };
    return [
      this.card(t, [Textarea.new(this.task).w_full().h(84).px(12).py(9).text_size(13)]),
      this.card(t, [
        this.row(t, "project", "Project", [this.field(t, "project", this.project ?? "Add a project first", Boolean(this.project))]),
        this.row(t, "workers", "Max workers", [this.field(t, "workers", String(this.workers))]),
      ]),
      this.card(t, ROLES.map(role)),
      h_flex().flex_none().justify_end().child(this.button(t, "tc-start", "Start", (_e, cx) => this.start(cx), { primary: true, enabled: this.ready() && !this.starting })),
    ];
  }

  tasksPage(t, placed) {
    const list = placed.filter((p) => p.page === this.page);
    if (this.page === "done") list.sort((a, b) => byFinished(a.task, b.task));
    if (!list.length) return [div().py(40).text_center().text_size(12.5).text_color(t.dim).child(EMPTY[this.page])];
    return [this.card(t, list.map(({ task, label, stopped, live }) => {
      const color = stopped || this.page === "approval" ? t.blocked : this.page === "done" ? t.done : label === "Working" ? t.working : t.idle;
      const closable = this.page !== "done" && !task.broken && (stopped || this.page === "approval");
      return this.item(t, task.title, [task.project, task.note || label].filter(Boolean).join(" · "), [
        h_flex().flex_none().gap(5).items_center().text_size(11.5).text_color(t.muted).child(div().size(7).rounded(4).bg(color)).child((this.page === "done" && timeLabel(task.finished)) || label),
        ...(closable ? [this.button(t, `tc-done-${task.id}`, "Mark Done", (_e, cx) => this.markDone(task, cx))] : []),
        ...(live ? [this.button(t, `tc-open-${task.id}`, "Open", () => run("agent.focus", { terminal: task.terminal }), { primary: this.page === "approval" })] : []),
      ]);
    }))];
  }

  projectsPage(t) {
    const folder = this.item(t, "Coordinator folder", this.folder ? tilde(this.folder) : "Choose the folder that holds projects.yaml", [
      this.button(t, "tc-folder", this.folder ? "Change…" : "Choose…", (_e, cx) => this.chooseFolder(cx), { primary: !this.folder }),
    ]);
    if (!this.registry) return [this.card(t, [folder])];
    const projects = Object.entries(this.registry.projects);
    const max = (p) => p.max_parallel_workers ?? this.registry.defaults.max_parallel_workers ?? 1;
    return [
      ...(projects.length ? [this.card(t, projects.map(([name, p]) => this.item(t, name, p.path ?? "", [
        div().flex_none().text_size(11.5).text_color(t.muted).child(`${this.privates.includes(name) ? "Private · " : ""}${max(p)} workers max`),
      ])))] : []),
      h_flex().flex_none().gap(8).justify_end()
        .child(this.button(t, "tc-add", "Add Project…", (_e, cx) => this.addProject(false, cx)))
        .child(this.button(t, "tc-add-private", "Add Private Project…", (_e, cx) => this.addProject(true, cx), { primary: true })),
      this.card(t, [folder]),
    ];
  }

  buttonView(t, placed) {
    const n = placed.filter((p) => p.page === "approval").length;
    const narrow = this.width && this.width < 160;
    return h_flex().id("tc-button-root").size_full().px(narrow ? 4 : 8).items_center()
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .child(h_flex().id("tc-button").w_full().h(28).px(narrow ? 0 : 8).gap(9).items_center().rounded(7).text_size(12.5)
        .when(Boolean(narrow), (el) => el.justify_center())
        .text_color(narrow && n ? t.blocked : t.muted).cursor_pointer().tooltip("Task Center")
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("mod.open", { name: "task-center" }))
        .child(icon("tasks").size(15).flex_none())
        .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child("Task Center")))
        .when(!narrow && n > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.blocked).child(String(n)))));
  }

  sidebar(t, placed) {
    const count = (page) => placed.filter((p) => p.page === page).length;
    return v_flex().w(176).flex_none().h_full().p(10).gap(2).bg(t.surface).border_r_1().border_color(t.border)
      .child(h_flex().h(22).mb(8).pl(4).items_center()
        .child(div().id("tc-close").size(12).rounded(6).bg(t.ansi1).cursor_pointer().hover((s) => s.opacity(0.7)).on_click(() => closeOverlay(props().overlay))))
      .children(PAGES.map(([page, label]) => {
        const n = page === "approval" || page === "running" ? count(page) : 0;
        const on = this.page === page;
        return h_flex().id(`tc-page-${page}`).h(28).px(9).items_center().rounded(6).text_size(13).cursor_pointer()
          .when(on, (el) => el.bg(t.accent).text_color(t.accent_foreground))
          .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => this.show(page, cx))
          .child(div().flex_1().child(label))
          .when(n > 0, (el) => el.child(div().text_size(11.5).text_color(on ? t.accent_foreground : page === "approval" ? t.blocked : t.muted).child(String(n))));
      }));
  }

  render() {
    const t = theme();
    const placed = this.tasks.map((task) => {
      const terminal = this.terminal(task);
      return { task, live: terminal?.state === "live", ...placeTask(task, terminal) };
    });
    if (this.isButton) return this.buttonView(t, placed);
    const body = this.page === "projects" ? this.projectsPage(t) : this.page === "new" ? (this.registry ? this.newPage(t) : []) : this.tasksPage(t, placed);
    return h_flex().id("task-center").size_full().bg(t.popover).text_color(t.foreground)
      .child(this.sidebar(t, placed))
      // A press here must not drag the window: it has text fields and buttons.
      .child(v_flex().id("tc-body").flex_1().min_w(0).h_full().p(16).gap(12).overflow_y_scroll()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(div().flex_none().text_size(15).font_semibold().child(PAGES.find(([p]) => p === this.page)[1]))
        .when(Boolean(this.error), (el) => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(this.error ?? "")))
        .children(body));
  }
}
