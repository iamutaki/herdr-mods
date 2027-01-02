// Logic without UI or Herdr calls, so it can be tested with `node --test`.

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const HERMES_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// `models`: fixed suggestions. `list`: arguments that print the models.
// Any other model can be typed. No `efforts`: the agent has no such option
// (Cursor puts the effort in the model name). `prompt`: the flag for a first
// message; without it the message is the last argument. `icon`: one of Herdr's
// own; `tint` when it is a one-color glyph. `env`: the variable that gives the
// agent another account's folder, so a named account can be chosen for it;
// agents without one have no accounts.
export const AGENTS = {
  claude: { label: "Claude Code", icon: "claude", bin: "claude", args: [], env: "CLAUDE_CONFIG_DIR", models: ["fable", "opus", "sonnet", "haiku"], efforts: CLAUDE_EFFORTS, effortFlag: "--effort" },
  codex: { label: "Codex", icon: "codex", bin: "codex", args: ["--no-daemon"], env: "CODEX_HOME" },
  cursor: { label: "Cursor", icon: "cursor", tint: true, bin: "cursor-agent", args: [], env: "GROK_HOME", list: ["--list-models"] },
  gemini: { label: "Gemini", icon: "gemini", tint: true, bin: "gemini", args: [] },
  hermes: { label: "Hermes", icon: "hermes", tint: true, bin: "hermes", args: ["chat"], prompt: "-q", efforts: HERMES_EFFORTS, effortFlag: "--reasoning" },
  // Only `opencode mini` accepts --model interactively.
  opencode: { label: "OpenCode", icon: "opencode", tint: true, bin: "opencode", args: ["mini"], prompt: "--prompt", list: ["models"] },
};

// What a role's choice is made of. `account`: a named account by name (an
// agent that has `env`); none is Default.
export const CHOICE_KEYS = ["agent", "model", "effort", "account"];
export const sameChoice = (a, b) => CHOICE_KEYS.every((k) => (a?.[k] ?? "") === (b?.[k] ?? ""));

const ACCOUNT_NAME = /^(?!-)(?!__proto__$)[\w.-]+$/;

// The yaml key of each agent that can run on a named account.
const ACCOUNT_KEYS = { codex: "codex_accounts", claude: "claude_accounts", cursor: "cursor_accounts" };

// The lines under one top-level key: where a name the parser can't keep is looked for.
const keyBlock = (text, key) => {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^[\w.-]+:/.test(l) && l.startsWith(`${key}:`));
  const block = [];
  for (let i = at + 1; i < lines.length && !/^[\w.-]+:/.test(lines[i]); i++) block.push(lines[i]);
  return block.join("\n");
};

// Reads the `*_accounts` of projects.local.yaml: agent -> name -> folder, of
// the agents in `agents` (so that a broken entry of another key stands alone).
const readAccounts = (text, home, agents) => {
  let listed;
  try {
    listed = parseYamlMaps(text);
  } catch (e) {
    throw new Error(e.message.replace("projects.yaml", "projects.local.yaml"));
  }
  const invalid = (what) => new Error(`projects.local.yaml: ${what}`);
  const read = (agent) => {
    const key = ACCOUNT_KEYS[agent];
    const map = listed[key] ?? {};
    const label = AGENTS[agent].label;
    if (typeof map !== "object") throw invalid(`${key} must list a name and a folder on each line`);
    if (/^ +__proto__:/m.test(keyBlock(text, key))) throw invalid(`"__proto__" can't be the name of a ${label} account`);
    return Object.fromEntries(Object.entries(map).map(([name, folder]) => {
      if (name.toLowerCase() === "default") throw invalid(`${key}.${name}: this name looks like the Default choice; use another one`);
      if (!ACCOUNT_NAME.test(name)) throw invalid(`${key}.${name}: a name has letters, digits, ".", "_" and "-", and does not start with "-"`);
      if (typeof folder !== "string" || !/^(~\/|\/)/.test(folder) || /[\x00-\x1f\x7f-\x9f]/.test(folder)) throw invalid(`${key}.${name}: the folder must be an absolute path or start with "~/"`);
      return [name, folder.startsWith("~/") ? `${home}${folder.slice(1)}` : folder];
    }));
  };
  return Object.fromEntries(agents.map((agent) => [agent, read(agent)]));
};

// The named accounts of this computer, of every agent that has `env`.
export const accountsOf = (text, home) => readAccounts(text, home, Object.keys(ACCOUNT_KEYS));

// The Codex accounts alone: the Codex usage reading must not fail on another key.
export const codexAccounts = (text, home) => readAccounts(text, home, ["codex"]).codex;

// The folder of a choice's account, or "" for Default. Task files name
// accounts, but folders come only from `accounts`, this computer's own list.
// Every command goes through here, and so does the check before a start: an
// agent that is not one of AGENTS by its name, such as a list in a task file,
// is refused, and an agent without `env`, or a task file naming an account on
// one, has no accounts.
export function accountFolder(choice, accounts = {}) {
  const { agent, account } = choice ?? {};
  if (typeof agent !== "string" || !Object.hasOwn(AGENTS, agent)) throw new Error(`Unknown agent: ${typeof agent === "string" ? agent : JSON.stringify(agent)}`);
  const { env, label } = AGENTS[agent];
  if (!env || (account ?? "") === "") return "";
  const map = accounts?.[agent] ?? {};
  if (typeof account !== "string" || !Object.hasOwn(map, account)) throw new Error(`${label} account ${typeof account === "string" ? `"${account}"` : JSON.stringify(account)} is not set up on this computer. Add it under ${ACCOUNT_KEYS[agent]} in projects.local.yaml.`);
  return map[account];
}

export function argv(choice, accounts) {
  const folder = accountFolder(choice, accounts);
  const { agent, model, effort } = choice;
  const a = AGENTS[agent];
  return [...(folder ? ["env", `${a.env}=${folder}`] : []), a.bin, ...a.args, ...(model ? ["--model", model] : []), ...(effort && a.efforts ? [a.effortFlag, effort] : [])];
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
export const command = (choice, accounts) => argv(choice, accounts).map(quote).join(" ");

// How to start a worker, with <brief> where its first message goes.
export const workerCommand = (choice, accounts) => [command(choice, accounts), AGENTS[choice.agent].prompt, '"<brief>"'].filter(Boolean).join(" ");

// What `tab.new` needs to start an agent with its first message.
export function launch(choice, text, accounts) {
  const { prompt } = AGENTS[choice.agent];
  return prompt ? { argv: [...argv(choice, accounts), prompt, text] } : { argv: argv(choice, accounts), task: text };
}

// A model is one word: it must not become extra arguments.
export const validModel = (s) => s === "" || /^[^\s-]\S*$/.test(s);

// Agents write the task file: a saved choice as the fields could have made it,
// or undefined. An agent without efforts ignores a saved one; an account is
// kept only for an agent that can use one, and whether it is set up on this
// computer is checked where it is used.
export function savedChoice(saved) {
  const { agent, model, effort, account } = saved ?? {};
  if (typeof agent !== "string" || !Object.hasOwn(AGENTS, agent)) return;
  const { env, efforts } = AGENTS[agent];
  const choice = { agent, model: model ?? "", effort: efforts ? effort ?? "" : "", ...(env && account && { account }) };
  if (typeof choice.model !== "string" || !validModel(choice.model)) return;
  if (choice.effort !== "" && !efforts.includes(choice.effort)) return;
  if (typeof (choice.account ?? "") !== "string") return;
  return choice;
}

export function parseModels(agent, stdout) {
  const lines = stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\u200b-\u200d]/g, "").split(/\r?\n/).map((l) => l.trim());
  if (agent === "cursor") return lines.map((l) => l.match(/^(\S+) - /)?.[1]).filter(Boolean);
  return lines.filter((l) => /^[^\s/]+\/\S+$/.test(l));
}

// projects.yaml uses nested maps of plain scalars only; this reads just that.
export function parseYamlMaps(text) {
  return readYamlMaps(text.split(/\r?\n/));
}

function readYamlMaps(lines, positions) {
  const root = {};
  const stack = [{ indent: -1, map: root }];
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/(^|\s)#.*$/, "").trimEnd();
    if (!line.trim()) continue;
    const m = line.match(/^( *)([\w.-]+):(?:\s+(.*))?$/);
    if (!m) throw new Error(`projects.yaml: unsupported line: ${raw.trim()}`);
    while (stack.at(-1).indent >= m[1].length) stack.pop();
    const parent = stack.at(-1).map;
    // A writer needs unambiguous line numbers for the keys in each map.
    if (positions) {
      if (!positions.has(parent)) positions.set(parent, { pad: m[1], at: Object.create(null) });
      const { pad, at } = positions.get(parent);
      if (pad !== m[1] || at[m[2]] !== undefined || m[2] === "__proto__") throw new Error("projects.yaml: ambiguous map");
      at[m[2]] = i;
    }
    const value = m[3]?.replace(/^(["'])(.*)\1$/, "$2");
    if (value === undefined) {
      const map = {};
      parent[m[2]] = map;
      stack.push({ indent: m[1].length, map });
    } else parent[m[2]] = value;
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
  if (parseYamlMaps(text).projects?.[name]) throw new Error(`Project "${name}" already exists`);
  const entry = [`  ${name}:`, `    path: "${path}"`, `    type: ${multi ? "multi-repository" : "repository"}`];
  if (multi) entry.push("    discovery:", "      source: git-submodules", "      recursive: true");
  const next = insertProject(text, entry);
  if (parseYamlMaps(next).projects?.[name]?.path !== path) throw new Error("This folder name can't be written to projects.yaml");
  return next;
}

// Removes a project's block from the `projects` map, leaving the rest of the file as it is.
export function removeProject(text, name) {
  const before = parseYamlMaps(text);
  if (!before.projects?.[name]) return text;
  const lines = text.split("\n");
  const indent = (l) => l.length - l.trimStart().length;
  const root = lines.findIndex((l) => /^projects:\s*(#.*)?$/.test(l));
  const childIndent = indent(lines.slice(root + 1).find((l) => l.trim() && !l.trim().startsWith("#")));
  const at = lines.findIndex((l, i) => i > root && indent(l) === childIndent && l.trimStart().startsWith(`${name}:`));
  const blockEnd = (start) => {
    let end = start + 1;
    for (let i = start + 1; i < lines.length; i++) {
      if (!lines[i].trim() || lines[i].trim().startsWith("#")) continue;
      if (indent(lines[i]) <= indent(lines[start])) break;
      end = i + 1;
    }
    return end;
  };
  lines.splice(at, blockEnd(at) - at);
  const next = lines.join("\n");
  const after = parseYamlMaps(next);
  const kept = Object.fromEntries(Object.entries(before.projects).filter(([n]) => n !== name));
  if (after.projects?.[name] || JSON.stringify(after.projects ?? {}) !== JSON.stringify(kept)) throw new Error(`Project "${name}" can't be removed from this file`);
  return next;
}

// Remembers a removed project in projects.local.yaml; sync reads only that
// file's `projects` map, so its `removed` map never leaves this computer.
export function addRemoved(text, name) {
  if (parseYamlMaps(text).removed?.[name]) return text;
  const eol = text.includes("\r\n") ? "\r" : "";
  const lines = text.split("\n");
  const trailing = lines.at(-1) === "";
  if (trailing) lines.pop();
  const entry = [`  ${name}:${eol}`];
  const start = lines.findIndex((l) => /^removed:\s*(#.*)?$/.test(l));
  if (start < 0) {
    if (lines.length) {
      if (eol && !lines.at(-1).endsWith("\r")) lines[lines.length - 1] += "\r";
      lines.push(eol);
    }
    lines.push(`removed:${eol}`, ...entry);
  } else {
    let end = start + 1;
    while (end < lines.length && !/^[^\s#]/.test(lines[end])) end++;
    while (end > start + 1 && !lines[end - 1].trim()) end--;
    if (end > start + 1) entry.unshift(eol);
    if (end < lines.length) entry.push(eol);
    lines.splice(end, 0, ...entry);
  }
  if (trailing || !text) lines.push("");
  let next = lines.join("\n");
  if (!trailing && text && eol) next = next.replace(/\r$/, "");
  if (!parseYamlMaps(next).removed?.[name]) throw new Error(`Project "${name}" can't be marked as removed in projects.local.yaml`);
  return next;
}

export function removeRemoved(text, name) {
  if (!parseYamlMaps(text).removed?.[name]) return text;
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^removed:\s*(#.*)?$/.test(l));
  let at = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (!lines[i].trim() || lines[i].trim().startsWith("#")) continue;
    if (!lines[i].startsWith(" ")) break;
    if (lines[i].trim().replace(/(^|\s)#.*$/, "").trim() === `${name}:`) { at = i; break; }
  }
  if (at < 0) return text;
  lines.splice(at, 1);
  const next = lines.join("\n");
  if (parseYamlMaps(next).removed?.[name]) throw new Error(`The removed marker of "${name}" can't be cleared from projects.local.yaml`);
  return next;
}

function insertProject(text, block) {
  const entry = [...block];
  const lines = text.trimEnd().split("\n");
  let start = lines.findIndex((l) => /^projects:\s*(#.*)?$/.test(l));
  if (start < 0) start = lines.push("", "projects:") - 1;
  let end = start + 1;
  while (end < lines.length && !/^[^\s#]/.test(lines[end])) end++;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  if (end > start + 1) entry.unshift("");
  if (end < lines.length) entry.push("");
  lines.splice(end, 0, ...entry);
  return `${lines.join("\n").trimStart()}\n`;
}

// Each project's lines, by name, indented by two spaces.
export function projectBlocks(text) {
  const blocks = new Map();
  let inside = false;
  let depth = null;
  let block = null;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      inside = /^projects:\s*(#.*)?$/.test(line);
      continue;
    }
    if (!inside) continue;
    depth ??= indent;
    if (indent === depth) blocks.set(line.trim().split(":")[0], (block = []));
    block?.push(`  ${line.slice(depth)}`);
  }
  return blocks;
}

// A project's folder differs per computer, so it is taken out before a project
// is shared, and put in when a folder is chosen.
const childIndent = (block) => (block[1] ?? "    ").match(/^ */)[0];
export const withoutPath = (block) => block.filter((line) => !line.startsWith(`${childIndent(block)}path:`));
export const withPath = (block, path) => [block[0], `${childIndent(block)}path: "${path}"`, ...withoutPath(block).slice(1)];

export function addBlocks(text, blocks) {
  let next = text;
  for (const block of blocks.values()) next = insertProject(next, block);
  const names = Object.keys(parseYamlMaps(next).projects ?? {});
  if (![...blocks.keys()].every((n) => names.includes(n))) throw new Error("The synced projects can't be read");
  return next;
}

export const ROLE_KEYS = ["coordinator", "developer", "tester", "reviewer", "maintainer"];

// The roles and fallbacks a project starts with: its own `defaults`, then the general ones.
export function projectDefaults(registry, name, { skipUnreadable = false } = {}) {
  const roles = {};
  const fallbacks = {};
  const overrides = name == null ? undefined : registry.projects?.[name]?.defaults;
  const setChoice = (target, role, d, where) => {
    if (!AGENTS[d?.agent]) {
      if (skipUnreadable) return;
      throw new Error(`projects.yaml: ${where}.agent is not valid`);
    }
    // A default of an agent without `env` can't name an account.
    const account = AGENTS[d.agent].env ? d.account ?? "" : "";
    if (typeof account !== "string") {
      if (skipUnreadable) return;
      throw new Error(`projects.yaml: ${where}.account is not valid`);
    }
    target[role] = { agent: d.agent, model: d.model ?? "", effort: d.effort ?? "", ...(account && { account }) };
  };
  for (const role of ROLE_KEYS) {
    const general = registry.defaults?.[role];
    const own = overrides?.[role];
    // Files from before this role have no entry: it starts as a copy of the
    // Developer, so that Start needs no agent the project does not use.
    const copy = role === "maintainer" && general === undefined ? roles.developer : undefined;
    if (copy && own === undefined) {
      roles[role] = { ...copy };
      continue;
    }
    const where = `${own ? `${name}.` : ""}defaults.${role}`;
    // Another agent has other models and efforts, so its entry stands alone.
    setChoice(roles, role, own?.agent ? own : { ...(general ?? copy), ...own }, where);
    const fallback = own?.fallback ?? general?.fallback;
    if (fallback) setChoice(fallbacks, role, fallback, `${where}.fallback`);
  }
  return { roles, fallbacks };
}

// The roles a saved task resumes with: its own valid choices, else its
// project's. A task from before the Maintainer, with none configured either,
// takes its own Developer: the project's can name an account that the task
// never used.
export function taskRoles(registry, task) {
  const configured = registry.defaults?.maintainer !== undefined || registry.projects?.[task.project]?.defaults?.maintainer !== undefined;
  const { roles } = projectDefaults(registry, task.project);
  const developer = configured ? undefined : savedChoice(task.roles?.developer);
  if (developer) roles.maintainer = developer;
  for (const role of ROLE_KEYS) roles[role] = savedChoice(task.roles?.[role]) ?? roles[role];
  return roles;
}

export const sameRoles = (a, b) => ROLE_KEYS.every((r) => sameChoice(a[r], b[r]));

// Edit only the general choices. Projects and other defaults can have their own
// settings and comments, even inside a role.
export function saveWorkerDefaults(text, roles, fallbacks) {
  const breaks = text.match(/\r?\n/g) ?? [];
  const eol = breaks[0] ?? "\n";
  const lines = text.split(/\r?\n/);
  const positions = new Map();
  const root = readYamlMaps(lines, positions);
  const { defaults } = root;
  const invalid = () => new Error("These worker defaults can't be written to projects.yaml");
  for (const choices of [roles, fallbacks]) {
    if (!choices || typeof choices !== "object" || Array.isArray(choices)) throw invalid();
    if (Object.keys(choices).some((key) => !ROLE_KEYS.includes(key))) throw invalid();
  }
  const check = (choice, where, previous) => {
    const { agent, model = "", effort = "", account = "" } = choice ?? {};
    if (typeof agent !== "string" || !Object.hasOwn(AGENTS, agent)) throw new Error(`${where}.agent is not valid`);
    // The reader strips double quotes but does not decode YAML escapes.
    if (typeof model !== "string" || !validModel(model) || /["\\\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]/u.test(model)) throw new Error(`${where}.model is not valid`);
    const { efforts } = AGENTS[agent];
    // A disabled effort field may still contain a value from an older configuration.
    const keep = !efforts && previous?.agent === agent && previous.effort === effort;
    if (effort !== "" && !efforts?.includes(effort) && !keep) throw new Error(`${where}.effort is not valid`);
    if (account !== "" && (!AGENTS[agent].env || typeof account !== "string" || !ACCOUNT_NAME.test(account))) throw new Error(`${where}.account is not valid`);
    return { agent, model, effort, account };
  };
  // Keep the original indices until all edits are done, including removals.
  const remove = (i) => {
    const comment = lines[i].match(/\s(#.*)$/);
    lines[i] = comment ? lines[i].match(/^ */)[0] + comment[1] : null;
  };
  const write = (entry, choice, parent, pad) => {
    const { at } = positions.get(entry) ?? { at: {} };
    let last = parent;
    for (const [key, value] of Object.entries(choice)) {
      const i = at[key];
      const line = `${pad}${key}: "${value}"`;
      if (i === undefined) {
        if (value) lines[last] += eol + line;
        continue;
      }
      if (typeof entry[key] !== "string") throw invalid();
      if (!value) {
        remove(i);
        continue;
      }
      if (entry[key] !== value) lines[i] = line + (lines[i].match(/\s+#.*$/)?.[0] ?? "");
      last = Math.max(last, i);
    }
    return last;
  };
  const primary = {};
  const backup = {};
  for (const role of ROLE_KEYS) {
    const entry = defaults?.[role];
    // A file can be older than the Maintainer. Its block is added after the loop.
    if (role === "maintainer" && entry === undefined) continue;
    if (typeof entry?.agent !== "string") throw invalid();
    const { pad, at } = positions.get(entry);
    primary[role] = check(roles[role], role, entry);
    const last = write(entry, primary[role], at.agent, pad);
    const old = entry.fallback;
    if (at.fallback !== undefined && typeof old?.agent !== "string") throw invalid();
    if (Object.hasOwn(fallbacks, role)) {
      backup[role] = check(fallbacks[role], role + ".fallback", old);
      if (!old) lines[last] += eol + pad + "fallback:";
      write(old, backup[role], at.fallback ?? last, positions.get(old)?.pad ?? pad + "  ");
    } else if (old) {
      remove(at.fallback);
      for (const [key, i] of Object.entries(positions.get(old).at)) {
        if (!Object.hasOwn(primary[role], key) || typeof old[key] !== "string") throw invalid();
        remove(i);
      }
    }
  }
  if (defaults.maintainer === undefined) {
    // An effort that the Developer's entry keeps is kept in its copy too.
    primary.maintainer = check(roles.maintainer, "maintainer", defaults.developer);
    const fallback = Object.hasOwn(fallbacks, "maintainer") ? check(fallbacks.maintainer, "maintainer.fallback") : undefined;
    if (fallback) backup.maintainer = fallback;
    // Without a block the file gives the Developer's choice.
    if (fallback || !sameChoice(primary.maintainer, primary.developer)) {
      // The block goes first under `defaults`, whose line is never removed.
      const at = positions.get(root).at.defaults;
      const rolePad = positions.get(defaults).pad;
      const pad = positions.get(defaults.developer).pad;
      lines[at] += eol + rolePad + "maintainer:";
      write(undefined, primary.maintainer, at, pad);
      if (fallback) {
        lines[at] += eol + pad + "fallback:";
        write(undefined, fallback, at, pad + pad.slice(rolePad.length));
      }
    }
  }
  const next = lines.map((line, i) => line === null ? "" : (breaks[i - 1] ?? "") + line).join("");
  const after = projectDefaults(parseYamlMaps(next), null);
  if (!sameRoles(after.roles, primary) || !sameRoles(after.fallbacks, backup)) throw invalid();
  return next;
}

// Writes a project's `defaults`, leaving the rest of the file as it is.
export function saveDefaults(text, name, roles) {
  const before = parseYamlMaps(text).projects?.[name];
  if (!before) throw new Error(`Project "${name}" is not in this file`);
  const lines = text.trimEnd().split("\n");
  const indent = (l) => l.length - l.trimStart().length;
  // The line after a block: the next one that is not deeper, without trailing blanks and comments.
  const blockEnd = (start) => {
    let end = start + 1;
    for (let i = start + 1; i < lines.length; i++) {
      if (!lines[i].trim() || lines[i].trim().startsWith("#")) continue;
      if (indent(lines[i]) <= indent(lines[start])) break;
      end = i + 1;
    }
    return end;
  };
  const root = lines.findIndex((l) => l.startsWith("projects:"));
  const childIndent = indent(lines.slice(root + 1).find((l) => l.trim() && !l.trim().startsWith("#")));
  const at = lines.findIndex((l, i) => i > root && indent(l) === childIndent && l.trimStart().startsWith(`${name}:`));
  const pad = " ".repeat(indent(lines.slice(at + 1).find((l) => l.trim() && !l.trim().startsWith("#"))));
  const old = lines.findIndex((l, i) => i > at && i < blockEnd(at) && l.startsWith(`${pad}defaults:`));
  if (old >= 0) lines.splice(old, blockEnd(old) - old);
  const entry = [`${pad}defaults:`];
  const put = (depth, choice) => {
    for (const k of CHOICE_KEYS) if (choice[k]) entry.push(`${pad}${"  ".repeat(depth)}${k}: "${choice[k]}"`);
  };
  for (const role of ROLE_KEYS) {
    entry.push(`${pad}  ${role}:`);
    put(2, roles[role]);
    const fallback = before.defaults?.[role]?.fallback;
    if (fallback) {
      entry.push(`${pad}    fallback:`);
      put(3, fallback);
    }
  }
  lines.splice(blockEnd(at), 0, ...entry);
  const next = `${lines.join("\n")}\n`;
  const after = parseYamlMaps(next);
  if (after.projects?.[name]?.path !== before.path || !sameRoles(projectDefaults({ projects: after.projects }, name).roles, roles)) throw new Error("These defaults can't be written to the project file");
  return next;
}

export const projectName = (folder) => folder.split("/").filter(Boolean).at(-1)?.toLowerCase().replace(/[^\w.-]+/g, "-") ?? "";

export const taskTitle = (task) => {
  const line = task.trim().split("\n")[0].trimEnd();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

// Herdr trims tab names. Older task files can still have whitespace in the title.
export const tabName = ({ project, title }) => `${project}: ${title.trim()}`.trim();

// A task's file name: the UTC time, so that files sort by age, then its first words.
export function taskId(date, task) {
  const words = task.trim().split("\n")[0].normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word.slice(0, 40);
    if (next.length > 40) break;
    slug = next;
  }
  return [date.toISOString().replace(/\D/g, "").slice(0, 17), slug].filter(Boolean).join("-");
}

// The role whose worker reached its usage limit, or undefined. An agent writes it.
const limitedRole = (role) => (ROLE_KEYS.slice(1).includes(role) ? role : undefined);

export function parseTask(file, text) {
  const id = file.split("/").at(-1).replace(/\.json$/, "");
  const unreadable = () => ({ id, file, title: id, project: "", state: "approval", note: "This task file can't be read", options: [], broken: true });
  try {
    const t = JSON.parse(text);
    if (typeof t.title !== "string") throw new Error();
    if (t.note !== undefined && typeof t.note !== "string") {
      // Protect a shared terminal without giving the unreadable card a terminal to act on.
      const task = unreadable();
      if (typeof t.terminal === "string") {
        task.terminalUse = { terminal: t.terminal };
        if (typeof t.state === "string") task.terminalUse.state = t.state;
        if (typeof t.machine?.id === "string") task.terminalUse.machine = { id: t.machine.id };
      }
      return task;
    }
    if (t.project !== undefined && typeof t.project !== "string") t.project = "";
    const options = Array.isArray(t.options) ? t.options.filter((o) => typeof o === "string" && o.trim()) : [];
    if (!limitedRole(t.limited)) delete t.limited;
    return { ...t, options, id, file };
  } catch {
    return unreadable();
  }
}

// Input: for each file, \x1e, its path, a newline, its text.
export function parseTasks(out) {
  return out.split("\x1e").slice(1).map((part) => {
    const cut = part.indexOf("\n");
    const file = part.slice(0, cut);
    return parseTask(file, part.slice(cut + 1));
  }).sort((a, b) => (a.id < b.id ? 1 : -1));
}

// Completed tasks, last finished first.
const finishedAt = (task) => Date.parse(task.finished ?? "") || Date.parse(task.created ?? "") || 0;
export const byFinished = (a, b) => finishedAt(b) - finishedAt(a);

// How many of the completed tasks finished on each of the last days, oldest
// first: [{ day, count }], `day` being that day's local midnight.
export function perDay(done, now, days = 7) {
  const today = new Date(now);
  const midnight = (back) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  return Array.from({ length: days }, (_, i) => {
    const [day, next] = [midnight(days - 1 - i), midnight(days - 2 - i)];
    return { day, count: done.filter((task) => finishedAt(task) >= day && finishedAt(task) < next).length };
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function timeLabel(iso) {
  const d = new Date(iso ?? "");
  if (Number.isNaN(d.getTime())) return "";
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Quotes what the person saw, so the approval covers that and nothing else.
// The task is named too: several can wait in one terminal, even with the same note.
const named = (task) => `Task: "${task.title}" (${task.id}).`;
export const approval = (task) => `Approved: "${task.note || task.title}". This covers only what is quoted. ${named(task)}`;

export const chosen = (task, option) => `Chosen: "${option}"${task.note ? `, for: "${task.note}"` : ""}. This covers only what is quoted. ${named(task)}`;

export const replied = (task, text) => `${named(task)} Reply${task.note ? ` to "${task.note}"` : ""}: ${text}`;

export const added = (task, text) => `${named(task)} Extra context for the running work, not an approval of anything: ${text}`;

// The person's choice of who takes over the worker that reached its limit.
export const continued = (task, role, choice, accounts) => {
  const { label, efforts } = AGENTS[choice.agent];
  const picked = [label, choice.model || "default model", ...(efforts && choice.effort ? [`effort ${choice.effort}`] : []), ...(accountFolder(choice, accounts) ? [`account ${choice.account}`] : [])].join(", ");
  return `${named(task)} The ${role} reached its limit. Continue with ${picked}. End the old worker, then start the replacement from its checkpoint, in the same worktree, with exactly this command, and use it for the ${role} from now on: ${workerCommand(choice, accounts)}`;
};

// What a task asks. An answer belongs to one question and to no later one.
export const question = ({ state, note = "", options, limited }) => JSON.stringify([state, note, (Array.isArray(options) ? options : []).filter((o) => typeof o === "string" && o.trim()), ...(limitedRole(limited) ? [limited] : [])]);

// The live terminals started below `address`, at any depth, nearest first.
// `seen` grows while it is walked, and ends a cycle of parents.
export function liveWorkers(address, terminals) {
  const seen = new Set([address]);
  const found = [];
  for (const parent of seen) {
    for (const t of terminals) {
      if (t.parent !== parent || seen.has(t.address)) continue;
      seen.add(t.address);
      if (t.state === "live") found.push(t);
    }
  }
  return found;
}

// A worker that waits for a person.
export const blockedWorker = (address, terminals) => liveWorkers(address, terminals).find((t) => t.status === "blocked");

// What a terminal's status is called.
export const statusLabel = (status) => ({ working: "Working", idle: "Idle", done: "Idle", blocked: "Waiting for you", error: "Agent error" })[status] ?? "Unknown";

// Where a task belongs, from its file and its terminal (undefined when unverified).
// `elsewhere`: the name of the other computer the task runs on.
// `together`: other unfinished tasks run in the same terminal.
// `worker`: the terminal of a worker that shows a prompt.
// `gone`: the terminal is confirmed without its agent (a shell is left in the
// foreground, or Herdr no longer lists the terminal).
export function placeTask(task, terminal, elsewhere, together = false, starting = false, worker = undefined, gone = false) {
  const live = terminal?.state === "live";
  const page = task.state === "approval" ? "approval" : "running";
  if (task.state === "done") return { page: "done", label: "Completed" };
  // Only the file says a task failed, and no terminal state moves it.
  if (task.state === "failed") return { page: "failed", label: elsewhere ? `On ${elsewhere}` : "Failed" };
  if (elsewhere) return { page, label: `On ${elsewhere}` };
  if (!live) {
    if (starting) return { page, label: "Starting" };
    if (terminal?.state === "finished") return { page, label: "Stopped", stopped: true };
    return gone ? { page, label: "Unknown", gone: true } : { page, label: "Unknown" };
  }
  const label = statusLabel(terminal.status);
  if (terminal.status === "error" || terminal.status === "blocked") return { page: "approval", label };
  // The agent works again after an answer, whether or not it updated the file.
  // With several tasks in one terminal it may work on another one, so this one still waits.
  if (task.state === "approval" && (together || terminal.status !== "working")) return { page, label: "Needs approval", canReply: true };
  if (worker) return { page: "approval", label: "Worker waiting for you", worker };
  if (terminal.status === "working") return { page: "running", label };
  // A shell in the foreground means the agent's process is gone, and the shell it left is all that runs.
  return ["idle", "done"].includes(terminal.status) ? { page, label, idle: true } : { page, label, ...(terminal.program?.shell ? { gone: true } : {}) };
}

// What a new task can have: images and other files together, and each one's size.
export const MAX_ATTACHMENTS = 10;
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
const imageType = (path) => path.match(/\.(png|jpe?g|gif|webp)$/i)?.[1].toLowerCase();
export const isImage = (path) => Boolean(imageType(path));
// The name of a task's nth image, beside the task file.
export const imageName = (id, n, path) => `${id}/image-${n}.${imageType(path)}`;
// Beside the task file, or in the folder of the task.
export const isTaskImage = (name, id) => [`${id}.image-`, `${id}/image-`].some((start) => name.startsWith(start) && /^\d+\.(png|jpe?g|gif|webp)$/i.test(name.slice(start.length)));

// The image names of a task file. An agent writes that file too, so only names
// of that task's own images count.
export const taskImages = (images, id) => (Array.isArray(images) ? images.filter((n) => typeof n === "string" && isTaskImage(n, id)) : []);

const byteLength = (s) => [...s].reduce((n, c) => { const p = c.codePointAt(0); return n + (p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4); }, 0);
const cut = (s, bytes) => { let out = ""; for (const c of s) { if (byteLength(out + c) > bytes) break; out += c; } return out; };
// A file system allows 255 bytes in a name; the number before it takes a few.
const SAFE_BYTES = 200;

// A file's name with nothing a path or a list line can trip over, short enough
// to store, with its extension.
export function safeName(name) {
  const safe = name.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-") || "file";
  if (byteLength(safe) <= SAFE_BYTES) return safe;
  const dot = safe.lastIndexOf(".");
  // A very long "extension" is just part of the name.
  const ext = dot > 0 && byteLength(safe.slice(dot)) <= 32 ? safe.slice(dot) : "";
  return cut(safe.slice(0, safe.length - ext.length), SAFE_BYTES - byteLength(ext)) + ext;
}
// The name of a task's nth file that is not an image. In a folder of its own, so
// that no name can be a task file, checkpoint, or brief, which sync would send.
export const fileName = (id, n, path) => `${id}/files/${n}-${safeName(path.slice(path.lastIndexOf("/") + 1))}`;
const isTaskFile = (name, id) => {
  const start = `${id}/files/`;
  const rest = name.startsWith(start) ? name.slice(start.length) : "";
  return /^[1-9]\d*-[\p{L}\p{M}\p{N}._-]+$/u.test(rest) && byteLength(rest) <= 255;
};
// The file names of a task file, checked like its image names.
export const taskAttachments = (files, id) => (Array.isArray(files) ? files.filter((n) => typeof n === "string" && isTaskFile(n, id)) : []);

export const MAX_MENTIONS = 50;

// One line each, and nothing that ends the quotes around a path.
const oneLine = (s) => typeof s === "string" && s.length > 0 && s.length <= 1024 && !/[\p{Cc}\p{Zl}\p{Zp}"]/u.test(s);
// The mentioned files of a task file: [{ project, path }]. An agent writes that
// file too, so only a path that stays inside its project counts. Nothing reads it.
export const taskMentions = (mentions) => (Array.isArray(mentions) ? mentions : [])
  .filter((m) => oneLine(m?.project) && oneLine(m.path) && !/^(\/|~\/)/.test(m.path) && !m.path.split("/").includes(".."))
  .slice(0, MAX_MENTIONS)
  .map(({ project, path }) => ({ project, path }));

// Agents write task files: a value that is not text must not stop the page.
const knownAgent = (agent) => typeof agent === "string" && Object.hasOwn(AGENTS, agent);

// The agents chosen for a task, coordinator first: [{ agent, roles }], `roles`
// naming who does what. A task without a chosen coordinator was made by an agent
// itself: `app`, what runs in its terminal, is that coordinator.
export function taskAgents(task, app) {
  const own = app?.replace(/-(code|agent|cli)$/, "");
  const roles = knownAgent(task.roles?.coordinator?.agent) || !knownAgent(own)
    ? task.roles : { ...task.roles, coordinator: { agent: own } };
  const found = [];
  for (const role of ROLE_KEYS) {
    const { agent, model, account } = roles?.[role] ?? {};
    if (!knownAgent(agent)) continue;
    const detail = [typeof model === "string" ? model : "", AGENTS[agent].env && typeof account === "string" && account ? `account ${account}` : ""].filter(Boolean).join(", ");
    const text = `${role[0].toUpperCase()}${role.slice(1)}${detail ? ` (${detail})` : ""}`;
    const same = found.find((f) => f.agent === agent);
    if (same) same.roles.push(text);
    else found.push({ agent, roles: [text] });
  }
  return found;
}

// The models a task's roles set for each agent, each once, in role order, on one
// line: Map(agent, "opus, sonnet"). An agent without a model has no entry.
export function agentModels(task) {
  const found = new Map();
  for (const role of ROLE_KEYS) {
    const { agent, model } = task.roles?.[role] ?? {};
    const name = typeof model === "string" ? model.replace(/\s+/g, " ").trim() : "";
    if (knownAgent(agent) && name) found.set(agent, (found.get(agent) ?? new Set()).add(name));
  }
  return new Map([...found].map(([agent, names]) => [agent, [...names].join(", ")]));
}

// `flat`: a task from before tasks had folders keeps its files beside its record.
export const checkpointFile = (file, flat = false) => file.replace(/\.json$/, flat ? ".md" : "/checkpoint.md");

// What a new request can ask of the coordinator. `hint` is shown on the page,
// `rule` is added to the first message.
export const MODES = {
  ask: {
    label: "Ask",
    hint: "answer only, change no files",
    rule: 'Mode: Ask. This is a question: answer it. Change, commit, and push nothing in any project, and start no developers or other workers that change files (read-only help is fine). Write only the task file, the checkpoint file, and files in the task\'s own folder. Write the full answer in the checkpoint file under "Answer", summarize it in "note" and name that file there, and set "state" to "done" (with "finished"). This overrides anything above about worktrees, pushes, or pull requests.',
  },
  plan: {
    label: "Plan",
    hint: "you approve a plan first",
    rule: 'Mode: Plan. Until the user approves your plan, change no project files, create no branches, commit and push nothing, and start no developers. Write the full plan in the checkpoint file under "Plan", set "state" to "approval", let "note" summarize the plan and name that file (an approval covers only what "note" quotes), and end your turn. If the reply asks for changes, update the plan and ask again. After approval, carry out the plan as written; ask again before changing it materially. An approval given to a previous agent does not count: when you take over, ask again.',
  },
  task: { label: "Task", hint: "carry it out" },
};

// Agents write task files: anything that is not a mode means Task.
export const modeOf = (mode) => (typeof mode === "string" && Object.hasOwn(MODES, mode) ? mode : "task");

// The coordinator's first message. `resumed`: it takes over from another agent.
export function message({ task, project, isPrivate, developer, tester, reviewer, maintainer, fallbacks = {}, workers, file, images, files, mentions, privates = [], resumed = false, elsewhere, flat = false, mode, accounts }) {
  const { rule } = MODES[modeOf(mode)];
  const checkpoint = checkpointFile(file, flat);
  const base = file.replace(/\.json$/, "");
  const id = base.slice(base.lastIndexOf("/") + 1);
  const dir = file.slice(0, file.lastIndexOf("/"));
  const missing = elsewhere ? " They were not synced from the other computer: if they are missing here and you need them, ask the user." : "";
  const list = (heading, names) => (names.length ? ["", heading + missing, ...names.map((name) => `- ${dir}/${name}`)] : []);
  const perWorker = `${base}${flat ? "." : "/"}<worker>.md`;
  const mentioned = taskMentions(mentions);
  const role = (label, choice, fallback) => [
    `${label} command: ${workerCommand(choice, accounts)}`,
    ...(fallback ? [`${label} fallback: ${workerCommand(fallback, accounts)}`] : []),
  ];
  return [
    ...(resumed ? [
      "You take over a task that another agent did not finish.",
      `First read the checkpoint file and any worker checkpoints (${perWorker}). They can be out of date or missing: compare them with git status, the diff, and the tests. Continue in the same worktrees, and do not repeat finished work.`,
      // An Ask task, or a plan not yet approved, has no branch.
      ...(elsewhere ? [`The task ran on another computer, ${elsewhere}. Its worktrees are not here: ${rule ? "if the checkpoint names a branch, fetch it" : "fetch the branch named in the checkpoint"} and make a new worktree. If the remote does not have that branch, stop and ask the user to push it there.`] : []),
      "Approvals given to the previous agent do not carry over. Ask again before a push or pull request.",
      "",
    ] : []),
    `Project: ${project}`,
    ...(isPrivate ? ["This project is private: it is defined in projects.local.yaml. Never put its name, path, or details in another repository, issue, or pull request."] : []),
    ...role("Developer", developer, fallbacks.developer),
    ...role("Tester", tester, fallbacks.tester),
    ...role("Reviewer", reviewer, fallbacks.reviewer),
    ...(maintainer ? role("Maintainer", maintainer, fallbacks.maintainer) : []),
    `Max parallel workers: ${workers}`,
    `Task file: ${file}`,
    'Keep the task file current. Change only "state", "note", "options", "limited", and "finished". "state" is "running" while work goes on, "approval" whenever you wait for the user, "done" when the task is finished, or "failed" when you cannot finish it and no answer from the user would let it go on. "note" says in one or two sentences what you need or what the result is. For "failed", it says why; write that in the checkpoint too, because Resume replaces the note. A question to the user, a worker\'s usage limit, or a stopped worker is not a failure. When the user must choose, set "options" to a list of short answers. Ask through this file and end your turn; do not open a question dialog. When done, set "finished" to the current UTC time (ISO 8601).',
    `Checkpoint file: ${checkpoint}`,
    ...(flat ? [] : [`Worker briefs: ${base}/brief-<worker>.md`]),
    `After each finished step, update the checkpoint so another agent can continue: goal, worktree and branch, done, remaining, decisions and why, last test results, next step. No secrets. Give each worker its own: ${perWorker}. If a worker stops early, except on a usage limit, start a new one from its checkpoint. Never switch a worker to another agent or command unless the user chose it.`,
    'When a worker reaches a usage limit, set "state" to "approval", "limited" to "developer", "tester", "reviewer", or "maintainer", and "note" to what happened. "options" may hold choices that do not switch agents, such as waiting. Do not offer only the fallback command, because Task Center shows agent and model selectors and sends you the exact command. Then end the old worker, start the replacement with exactly that command from its checkpoint in the same worktree, and use it for that role from then on. Remove "limited" when you no longer ask about that limit.',
    "",
    ...(rule ? [rule, ""] : []),
    "Task:",
    task.trim(),
    ...list("Images that belong to the task. Open each one first, and give a worker the paths it needs.", taskImages(images, id)),
    ...list("Files that belong to the task. Read those you need, and give a worker the paths it needs.", taskAttachments(files, id)),
    ...(mentioned.length ? [
      "",
      "Project files mentioned in the task. Each path is relative to the folder of the project named before it. Nothing was copied. A worker with a worktree reads a file of this task's project there; every other file is read in its project's folder, without changing it. A new worktree has the files of a submodule only after git submodule update --init --recursive.",
      ...(mentioned.some((m) => privates.includes(m.project)) ? ["A project marked private is defined in projects.local.yaml. Never put its name, path, or details in another repository, issue, or pull request."] : []),
      ...mentioned.map((m) => `- ${m.project}${privates.includes(m.project) ? " (private)" : ""}: ${m.path}`),
    ] : []),
  ].join("\n");
}

// Task files in the tasks folder. `io`: exec and read, as in sync.js.
// Task files, worker files beside them or one folder deep, and the same in an
// archive month. `archive` is no task id, in any case: macOS and Windows ignore it.
export const TASK = /^tasks\/(?:archive\/\d{4}-(?:0[1-9]|1[0-2])\/)?(?![Aa][Rr][Cc][Hh][Ii][Vv][Ee][./])[\w-]+(?:\.json|(?:\.[\w.-]+)?\.md|\/[\w-][\w.-]*\.md)$/;
export const ARCHIVED = /^tasks\/archive\/[\d-]+\//;
export const unarchived = (path) => path.replace(ARCHIVED, "tasks/");
export const recordOf = (path) => path.replace(/^(tasks\/(?:archive\/[\d-]+\/)?[^./]+)[./].*$/, "$1.json");
// That task's record, files, images, and folder. Another id can start with the same text, as 1.x does with 1.
export function belongsTo(path, record, ids = []) {
  if (path === record) return true;
  const cut = record.lastIndexOf("/");
  const dir = record.slice(0, cut + 1);
  const id = record.slice(cut + 1, -5);
  if (!path.startsWith(dir)) return false;
  const name = path.slice(dir.length);
  if (name === id || name.startsWith(`${id}/`)) return true;
  if (name.includes("/")) return false;
  if (ids.some((other) => other.startsWith(`${id}.`) && name.startsWith(`${other}.`))) return false;
  return (TASK.test(path) && recordOf(path) === record) || isTaskImage(name, id);
}
// Archived task files by the path their record had before.
export const archivedRecords = (paths) => new Map([...paths].filter((p) => TASK.test(p) && ARCHIVED.test(p) && p.endsWith(".json")).map((p) => [unarchived(p), p]));
// Where a task file goes when its record is moved to `archived`.
export const beside = (path, archived) => path.replace("tasks/", archived.slice(0, archived.lastIndexOf("/") + 1));
// Every file in the tasks folder, as "tasks/…". Linked folders are not entered.
export async function taskFiles(io, folder) {
  const r = await io.exec("sh", ["-c", 'cd "$1/tasks" && find . -mindepth 1 -maxdepth 5 \\( -type f -print \\) -o \\( -type l -exec test -f {} \\; -print \\)', "sh", folder]);
  if (r.code) throw new Error(r.stderr.trim().split("\n").at(-1) || "The tasks folder can't be read");
  return r.stdout.split("\n").filter(Boolean).map((p) => `tasks/${p.slice(2)}`);
}

// Whether a task file, or a folder on the way to it, is a link.
export async function isLinked(io, folder, path) {
  const parts = path.split("/");
  for (let n = 2; n <= parts.length; n++) if (!(await io.exec("test", ["-L", `${folder}/${parts.slice(0, n).join("/")}`])).code) return true;
  return false;
}

// One lock for sync and, with sync on, for the archive move. A lock this old was left by a crash.
export const syncLock = (dir) => `${dir}/task-center.lock`;
export async function takeLock(io, lock) {
  await io.exec("find", [lock, "-maxdepth", "0", "-mmin", "+10", "-exec", "rmdir", "{}", ";"]);
  return !(await io.exec("mkdir", [lock])).code;
}

// The monthly archive

const DAY = 86400000;
export const ARCHIVE_DAYS = 30;

// The archive month of a task finished long enough ago, or null.
export function archiveMonth(task, now) {
  const at = typeof task.finished === "string" ? Date.parse(task.finished) : NaN;
  return task.state === "done" && now - at > ARCHIVE_DAYS * DAY ? new Date(at).toISOString().slice(0, 7) : null;
}

// Moves one task. The record goes last, so that an interrupted move is finished
// the next time. False when something is in the way.
async function moveTask(io, folder, record, month, files, ids) {
  const id = record.slice(6, -5);
  const to = `tasks/archive/${month}/${id}.json`;
  if (!TASK.test(to) || files.some((p) => ARCHIVED.test(p) && unarchived(p) === record)) return false;
  const items = files.filter((p) => p !== record && belongsTo(p, record, ids) && !p.slice(6).includes("/"));
  if (!(await io.exec("test", ["-d", `${folder}/tasks/${id}`])).code) items.push(`tasks/${id}`);
  const pairs = [];
  for (const from of [...items, record]) {
    const target = beside(from, to);
    if (await isLinked(io, folder, from) || await isLinked(io, folder, target) || !(await io.exec("test", ["-e", `${folder}/${target}`])).code) return false;
    pairs.push(`${folder}/${from}`, `${folder}/${target}`);
  }
  const script = 'mkdir -p "$1" || exit 1; shift; while [ $# -gt 0 ]; do [ ! -e "$2" ] && [ ! -L "$2" ] && mv -n "$1" "$2" && [ ! -e "$1" ] || exit 1; shift 2; done';
  return !(await io.exec("sh", ["-c", script, "sh", `${folder}/tasks/archive/${month}`, ...pairs])).code;
}

// Archives the old completed tasks of this computer, at most once a day. `state`:
// a path for this folder's lock and date. `sync`, when sync is on, resolves to
// true once synced. Resolves to true when a task moved.
export async function archiveTasks(io, { folder, state, me, isLive, sync, dir, now = Date.now() }) {
  const lock = `${state}.lock`;
  const stamp = `${state}.done`;
  await io.exec("mkdir", ["-p", state.slice(0, state.lastIndexOf("/"))]);
  // The window, panel, and button load together: one of them archives.
  if (!(await takeLock(io, lock))) return false;
  try {
    if ((await io.exec("find", [stamp, "-mmin", "-1440"])).stdout.trim()) return false;
    if (sync && !(await sync())) return false;
    // With sync on, move only while sync cannot run, then sync.
    const held = dir ? syncLock(dir) : null;
    if (held) {
      await io.exec("mkdir", ["-p", dir]);
      if (!(await takeLock(io, held))) return false;
    }
    let moved = false;
    try {
      const files = await taskFiles(io, folder);
      const records = files.filter((p) => /^tasks\/[^/]+\.json$/.test(p));
      const ids = records.map((p) => p.slice(6, -5));
      for (const record of records.filter((p) => TASK.test(p))) {
        let task;
        try {
          task = JSON.parse(await io.read(`${folder}/${record}`));
        } catch {
          continue;
        }
        const month = typeof task?.title === "string" ? archiveMonth(task, now) : null;
        if (!month || (task.machine && task.machine.id !== me) || isLive(task)) continue;
        if (await moveTask(io, folder, record, month, files, ids)) moved = true;
      }
    } finally {
      if (held) await io.exec("rmdir", [held]);
    }
    if (moved && sync) await sync();
    await io.exec("touch", [stamp]);
    return moved;
  } finally {
    await io.exec("rmdir", [lock]);
  }
}
