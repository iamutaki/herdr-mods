import test from "node:test";
import assert from "node:assert/strict";
import { placeTask } from "./core.js";
import { graph } from "./graph.js";

const ME = "me";
const elsewhere = (task) => (task.machine && task.machine.id !== ME ? task.machine.name || "another computer" : undefined);
const term = (address, extra) => ({ address, parent: null, state: "live", status: "working", report: { app: "claude-code" }, ...extra });
// Places the tasks as the view does.
const build = (tasks, terminals = []) => graph(tasks.map((task, i) => {
  const t = { id: `${i}`, title: `task ${i}`, project: "web", state: "running", terminal: null, ...task };
  return { task: t, ...placeTask(t, elsewhere(t) ? undefined : terminals.find((x) => x.address === t.terminal), elsewhere(t)) };
}), terminals, elsewhere);
const ids = (agent) => agent.tasks.map((p) => p.task.id);

test("links each task to its agent, project, and live direct workers", () => {
  const [a] = build([{ terminal: "t1" }], [term("t1"), term("t2", { parent: "t1", name: "builder" }),
    term("t3", { parent: "t1", name: null, status: "done", report: undefined, program: { key: "codex", agent: true } }),
    term("t4", { parent: "t2" }), term("t5", { parent: "t1", state: "finished" }), term("t6")]);
  assert.deepEqual([ids(a), a.agent, a.projects, a.lead.label], [["0"], "claude", ["web"], "Working"]);
  assert.deepEqual(a.workers, [
    { address: "t2", name: "builder", agent: "claude", status: { page: "running", label: "Working" } },
    { address: "t3", name: undefined, agent: "codex", status: { page: "running", label: "Idle" } },
  ]);
});
test("worker status words", () => {
  const states = ["working", "idle", "done", "blocked", "error", undefined];
  const [a] = build([{ terminal: "t1" }], [term("t1"), ...states.map((status, i) => term(`t${i + 2}`, { parent: "t1", status, report: undefined, program: { key: "shell", agent: false } }))]);
  assert.deepEqual(a.workers.map((w) => [w.status.page, w.status.label, w.agent]), [
    ["running", "Working", undefined], ["running", "Idle", undefined], ["running", "Idle", undefined],
    ["approval", "Waiting for you", undefined], ["approval", "Agent error", undefined], ["running", "Unknown", undefined],
  ]);
});
test("no unfinished tasks", () => assert.deepEqual(build([], [term("t1")]), []));
test("no workers", () => assert.deepEqual(build([{ terminal: "t1" }], [term("t1")])[0].workers, []));
test("a shared terminal makes one agent with each project once and its workers once", () => {
  const agents = build([{ terminal: "t1" }, { terminal: "t1", project: "app" }, { terminal: "t1" }], [term("t1"), term("t2", { parent: "t1" })]);
  assert.equal(agents.length, 1);
  assert.deepEqual([ids(agents[0]), agents[0].projects, agents[0].workers.length], [["0", "1", "2"], ["web", "app"], 1]);
});
test("the agent shows the task that needs the person, then Working, then the first", () => {
  const terminals = [term("t1")];
  const lead = (...states) => build(states.map((state) => ({ terminal: "t1", state })), terminals)[0].lead.task.id;
  assert.equal(lead("running", "approval"), "0"); // the agent works: both read Working
  terminals[0].status = "idle";
  assert.equal(lead("running", "approval"), "1");
  assert.equal(lead("running", "running"), "0");
  assert.equal(build([{ terminal: "t1", machine: { id: "o" } }, { terminal: "t1", machine: { id: "o" }, state: "approval" }])[0].lead.task.id, "1");
});
test("tasks without a terminal never share an agent", () => {
  assert.equal(build([{}, {}, { terminal: "" }, { terminal: "" }]).length, 4);
});
test("another computer: its own agent, never matched with terminals here", () => {
  const machine = { id: "other", name: "laptop" };
  const terminals = [term("t1", { report: { app: "codex" } }), term("t2", { parent: "t1" })];
  const [far, near, farther] = build([{ terminal: "t1", machine }, { terminal: "t1" }, { terminal: "t1", machine: { id: "third", name: "laptop" } }], terminals);
  assert.deepEqual([far.elsewhere, far.workers, far.agent, far.lead.label, far.projects], ["laptop", [], undefined, "On laptop", ["web"]]);
  assert.deepEqual([near.elsewhere, near.workers.length, near.agent], [undefined, 1, "codex"]);
  assert.equal(farther.workers.length, 0);
  assert.equal(build([{ terminal: "t1", machine: { id: ME } }], terminals)[0].workers.length, 1);
});
test("the chosen coordinator names the agent, before the terminal's program", () => {
  const [a] = build([{ terminal: "t1", roles: { coordinator: { agent: "opencode" } } }], [term("t1")]);
  assert.equal(a.agent, "opencode");
});
test("broken values in task files don't throw", () => {
  const agents = build([{ project: 5, terminal: 7, roles: "x" }, { project: undefined, terminal: {} }, { project: "", roles: { coordinator: null } }, { broken: true, project: "", state: "approval", terminal: undefined }], [term("t1")]);
  assert.deepEqual(agents.map((a) => [a.projects, a.workers, a.agent]), Array(4).fill([[], [], undefined]));
});
