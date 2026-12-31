import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { G, busy } from "./stub-herdr.js";
import TaskCenter from "../main.js";
import { walk, text } from "./el.js";
export { G, walk, text };
export const YAML = `defaults:\n  max_parallel_workers: 2\n  coordinator: {}\n`;
export const yaml = (names) => "defaults:\n" + ["coordinator","developer","tester","reviewer"].map((r) => `  ${r}:\n    agent: claude\n`).join("") + "projects:\n" + names.map((n) => `  ${n}:\n    path: "~/x/${n}"\n`).join("");
let jobs = [], timers = [];
export const cx = { notify() {}, spawn: (f) => jobs.push(Promise.resolve().then(() => f(cx)).catch((e) => { console.log("JOB ERROR", e); })), timer: { every: (ms, f) => timers.push([ms, f]) }, sleep: async () => {}, stop_propagation() {} };
export const idle = async () => { for (let quiet = 0; quiet < 20; ) { await new Promise((r) => setTimeout(r, 2)); quiet = busy.n ? 0 : quiet + 1; } };
export async function boot({ tasks = {}, names = ["alpha", "beta"], folder = true, settings, usage, terminals = [], props = {}, layout = null } = {}) {
  const home = mkdtempSync(`${tmpdir()}/tc-`);
  mkdirSync(`${home}/coord/tasks`, { recursive: true }); mkdirSync(`${home}/bin`); mkdirSync(`${home}/.claude`); mkdirSync(`${home}/.local/state/task-center/usage`, { recursive: true });
  writeFileSync(`${home}/bin/claude`, "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(`${home}/coord/projects.yaml`, yaml(names));
  for (const [id, t] of Object.entries(tasks)) writeFileSync(`${home}/coord/tasks/${id}.json`, typeof t === "string" ? t : JSON.stringify(t));
  if (settings !== undefined) writeFileSync(`${home}/.claude/settings.json`, settings);
  if (usage) writeFileSync(`${home}/.local/state/task-center/usage/claude-a.json`, JSON.stringify(usage) + "\n");
  Object.assign(G, { home, shared: folder ? { "task-center.folder": `${home}/coord` } : {}, props, layout, terminals, runs: [], writes: [], termFor: null });
  jobs = []; timers = [];
  const v = new TaskCenter(); v.init(props, cx); await idle();
  return v;
}
export const render = (v) => v.render();
export const byId = (v, id) => walk(render(v)).find((n) => n.a?.id === id);
export const ids = (v, prefix) => walk(render(v)).map((n) => n.a?.id).filter((i) => i?.startsWith(prefix));
export const click = async (v, id) => { const n = byId(v, id); if (!n?.a.on_click) throw new Error(`no clickable ${id}`); n.a.on_click({}, cx); await idle(); };
export const body = (v) => text(byId(v, "tc-body"));
