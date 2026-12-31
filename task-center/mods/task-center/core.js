// Logic without UI or Herdr calls, so it can be tested with `node --test`.

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const HERMES_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// `models`: fixed suggestions. `list`: arguments that print the models.
// Any other model can be typed. No `efforts`: the agent has no such option
// (Cursor puts the effort in the model name). `prompt`: the flag for a first
// message; without it the message is the last argument. `icon`: one of Herdr's
// own; `tint` when it is a one-color glyph.
export const AGENTS = {
  claude: { label: "Claude Code", icon: "claude", bin: "claude", args: [], models: ["fable", "opus", "sonnet", "haiku"], efforts: CLAUDE_EFFORTS, effortFlag: "--effort" },
  cursor: { label: "Cursor", icon: "cursor", tint: true, bin: "cursor-agent", args: [], list: ["--list-models"] },
  gemini: { label: "Gemini", icon: "gemini", tint: true, bin: "gemini", args: [] },
  hermes: { label: "Hermes", icon: "hermes", tint: true, bin: "hermes", args: ["chat"], prompt: "-q", efforts: HERMES_EFFORTS, effortFlag: "--reasoning" },
  // Only `opencode mini` accepts --model interactively.
  opencode: { label: "OpenCode", icon: "opencode", tint: true, bin: "opencode", args: ["mini"], prompt: "--prompt", list: ["models"] },
};

export function argv({ agent, model, effort }) {
  const a = AGENTS[agent];
  if (!a) throw new Error(`Unknown agent: ${agent}`);
  return [a.bin, ...a.args, ...(model ? ["--model", model] : []), ...(effort && a.efforts ? [a.effortFlag, effort] : [])];
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
export const command = (choice) => argv(choice).map(quote).join(" ");

// How to start a worker, with <brief> where its first message goes.
export const workerCommand = (choice) => [command(choice), AGENTS[choice.agent].prompt, '"<brief>"'].filter(Boolean).join(" ");

// What `tab.new` needs to start an agent with its first message.
export function launch(choice, text) {
  const { prompt } = AGENTS[choice.agent];
  return prompt ? { argv: [...argv(choice), prompt, text] } : { argv: argv(choice), task: text };
}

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
      const options = Array.isArray(t.options) ? t.options.filter((o) => typeof o === "string" && o.trim()) : [];
      return { ...t, options, id, file };
    } catch {
      return { id, file, title: id, project: "", state: "approval", note: "This task file can't be read", options: [], broken: true };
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

// Quotes what the person saw, so the approval covers that and nothing else.
export const approval = (task) => `Approved: "${task.note || task.title}". This covers only what is quoted.`;

export const chosen = (task, option) => `Chosen: "${option}"${task.note ? `, for: "${task.note}"` : ""}. This covers only what is quoted.`;

// Where a task belongs, from its file and its terminal (undefined when gone).
export function placeTask(task, terminal) {
  const live = terminal?.state === "live";
  if (task.state === "done") return { page: "done", label: "Completed" };
  if (live && terminal.status === "error") return { page: "approval", label: "Agent error" };
  if (live && terminal.status === "blocked") return { page: "approval", label: "Waiting for you" };
  // The agent works again after an answer, whether or not it updated the file.
  if (task.state === "approval" && !(live && terminal.status === "working")) return { page: "approval", label: "Needs approval", canReply: live };
  if (!live) return { page: "running", label: "Stopped", stopped: true };
  return { page: "running", label: terminal.status === "working" ? "Working" : "Idle" };
}

export const checkpointFile = (file) => file.replace(/\.json$/, ".md");

// The coordinator's first message. `resumed`: it takes over from another agent.
export function message({ task, project, isPrivate, developer, tester, reviewer, fallbacks = {}, workers, file, resumed = false }) {
  const checkpoint = checkpointFile(file);
  const perWorker = checkpoint.replace(/\.md$/, ".<worker>.md");
  const role = (label, choice, fallback) => [
    `${label} command: ${workerCommand(choice)}`,
    ...(fallback ? [`${label} fallback: ${workerCommand(fallback)}`] : []),
  ];
  return [
    ...(resumed ? [
      "You take over a task that another agent did not finish.",
      `First read the checkpoint file and any worker checkpoints (${perWorker}). They can be out of date or missing: compare them with git status, the diff, and the tests. Continue in the same worktrees, and do not repeat finished work.`,
      "Approvals given to the previous agent do not carry over. Ask again before a push or pull request.",
      "",
    ] : []),
    `Project: ${project}`,
    ...(isPrivate ? ["This project is private: it is defined in projects.local.yaml. Never put its name, path, or details in another repository, issue, or pull request."] : []),
    ...role("Developer", developer, fallbacks.developer),
    ...role("Tester", tester, fallbacks.tester),
    ...role("Reviewer", reviewer, fallbacks.reviewer),
    `Max parallel workers: ${workers}`,
    `Task file: ${file}`,
    'Keep the task file current. Change only "state", "note", "options", and "finished". "state" is "running" while work goes on, "approval" whenever you wait for the user, or "done" when the task is finished. "note" says in one or two sentences what you need or what the result is. When the user must choose, set "options" to a list of short answers. Ask through this file and end your turn; do not open a question dialog. When done, set "finished" to the current UTC time (ISO 8601).',
    `Checkpoint file: ${checkpoint}`,
    `After each finished step, update the checkpoint so another agent can continue: goal, worktree and branch, done, remaining, decisions and why, last test results, next step. No secrets. Give each worker its own: ${perWorker}. If a worker stops early, start a new one from its checkpoint. Ask the user before you switch it to a fallback command.`,
    "",
    "Task:",
    task.trim(),
  ].join("\n");
}
