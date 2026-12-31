// Logic without UI or Herdr calls, so it can be tested with `node --test`.

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const HERMES_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// `models`: fixed suggestions. `list`: arguments that print the models.
// Any other model can be typed. No `efforts`: the agent has no such option
// (Cursor puts the effort in the model name).
export const AGENTS = {
  claude: { label: "Claude Code", bin: "claude", args: [], models: ["fable", "opus", "sonnet", "haiku"], efforts: CLAUDE_EFFORTS, effortFlag: "--effort" },
  cursor: { label: "Cursor", bin: "cursor-agent", args: [], list: ["--list-models"] },
  gemini: { label: "Gemini", bin: "gemini", args: [] },
  hermes: { label: "Hermes", bin: "hermes", args: ["chat"], efforts: HERMES_EFFORTS, effortFlag: "--reasoning" },
  // Only `opencode mini` accepts --model interactively.
  opencode: { label: "OpenCode", bin: "opencode", args: ["mini"], list: ["models"] },
};

export function argv({ agent, model, effort }) {
  const a = AGENTS[agent];
  if (!a) throw new Error(`Unknown agent: ${agent}`);
  return [a.bin, ...a.args, ...(model ? ["--model", model] : []), ...(effort && a.efforts ? [a.effortFlag, effort] : [])];
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
export const command = (choice) => argv(choice).map(quote).join(" ");

// A model is one word: it must not become extra arguments.
export const validModel = (s) => s === "" || /^[^\s-]\S*$/.test(s);

export function parseModels(agent, stdout) {
  const lines = stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\u200b-\u200d]/g, "").split(/\r?\n/).map((l) => l.trim());
  if (agent === "cursor") return lines.map((l) => l.match(/^(\S+) - /)?.[1]).filter(Boolean);
  return lines.filter((l) => /^[^\s/]+\/\S+$/.test(l));
}

// projects.yaml uses nested maps of plain scalars only; this reads just that.
export function parseYamlMaps(text) {
  const root = {};
  const stack = [{ indent: -1, map: root }];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/(^|\s)#.*$/, "").trimEnd();
    if (!line.trim()) continue;
    const m = line.match(/^( *)([\w.-]+):(?:\s+(.*))?$/);
    if (!m) throw new Error(`projects.yaml: unsupported line: ${raw.trim()}`);
    while (stack.at(-1).indent >= m[1].length) stack.pop();
    const value = m[3]?.replace(/^(["'])(.*)\1$/, "$2");
    if (value === undefined) {
      const map = {};
      stack.at(-1).map[m[2]] = map;
      stack.push({ indent: m[1].length, map });
    } else stack.at(-1).map[m[2]] = value;
  }
  return root;
}

// projects.local.yaml over projects.yaml: maps merge, local values win.
export function mergeMaps(base, local) {
  const out = { ...base };
  for (const [k, v] of Object.entries(local)) out[k] = v && typeof v === "object" && out[k] && typeof out[k] === "object" ? mergeMaps(out[k], v) : v;
  return out;
}

// Adds a project at the end of the `projects` map, leaving the rest of the file as it is.
export function addProject(text, { name, path, multi }) {
  const before = parseYamlMaps(text);
  if (before.projects?.[name]) throw new Error(`Project "${name}" already exists`);
  const lines = text.trimEnd().split("\n");
  let start = lines.findIndex((l) => /^projects:\s*(#.*)?$/.test(l));
  if (start < 0) start = lines.push("", "projects:") - 1;
  let end = start + 1;
  while (end < lines.length && !/^[^\s#]/.test(lines[end])) end++;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  const entry = [`  ${name}:`, `    path: "${path}"`, `    type: ${multi ? "multi-repository" : "repository"}`];
  if (multi) entry.push("    discovery:", "      source: git-submodules", "      recursive: true");
  if (end > start + 1) entry.unshift("");
  if (end < lines.length) entry.push("");
  lines.splice(end, 0, ...entry);
  const next = `${lines.join("\n").trimStart()}\n`;
  const after = parseYamlMaps(next);
  if (after.projects?.[name]?.path !== path) throw new Error("This folder name can't be written to projects.yaml");
  return next;
}

export const projectName = (folder) => folder.split("/").filter(Boolean).at(-1)?.toLowerCase().replace(/[^\w.-]+/g, "-") ?? "";

export const taskTitle = (task) => {
  const line = task.trim().split("\n")[0];
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

// Input: for each file, \x1e, its path, a newline, its text.
export function parseTasks(out) {
  return out.split("\x1e").slice(1).map((part) => {
    const cut = part.indexOf("\n");
    const file = part.slice(0, cut);
    const id = file.split("/").at(-1).replace(/\.json$/, "");
    try {
      const t = JSON.parse(part.slice(cut + 1));
      if (typeof t.title !== "string") throw new Error();
      return { ...t, id, file };
    } catch {
      return { id, file, title: id, project: "", state: "approval", note: "This task file can't be read", broken: true };
    }
  }).sort((a, b) => (a.id < b.id ? 1 : -1));
}

// Completed tasks, last finished first.
const finishedAt = (task) => Date.parse(task.finished ?? "") || Date.parse(task.created ?? "") || 0;
export const byFinished = (a, b) => finishedAt(b) - finishedAt(a);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function timeLabel(iso) {
  const d = new Date(iso ?? "");
  if (Number.isNaN(d.getTime())) return "";
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Where a task belongs, from its file and its terminal (undefined when gone).
export function placeTask(task, terminal) {
  const live = terminal?.state === "live";
  if (task.state === "done") return { page: "done", label: "Completed" };
  if (live && terminal.status === "blocked") return { page: "approval", label: "Waiting for you" };
  // The agent works again after an answer, whether or not it updated the file.
  if (task.state === "approval" && !(live && terminal.status === "working")) return { page: "approval", label: "Needs approval" };
  if (!live) return { page: "running", label: "Stopped", stopped: true };
  return { page: "running", label: terminal.status === "working" ? "Working" : "Idle" };
}

export function message({ task, project, isPrivate, developer, tester, reviewer, workers, file }) {
  return [
    `Project: ${project}`,
    ...(isPrivate ? ["This project is private: it is defined in projects.local.yaml. Never put its name, path, or details in another repository, issue, or pull request."] : []),
    `Developer command: ${command(developer)}`,
    `Tester command: ${command(tester)}`,
    `Reviewer command: ${command(reviewer)}`,
    `Max parallel workers: ${workers}`,
    `Task file: ${file}`,
    'Keep the task file current. Change only "state" and "note" (one short line): "running" while work goes on, "approval" whenever you wait for the user, "done" when the task is finished, with the result in "note" and the current UTC time in "finished" (ISO 8601).',
    "",
    "Task:",
    task.trim(),
  ].join("\n");
}
