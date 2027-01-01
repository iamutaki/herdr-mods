import test from "node:test";
import assert from "node:assert/strict";
import { placeTask } from "./core.js";
import { graph, layout, passesUnder } from "./graph.js";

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
test("the agent shows the task that needs the person, else the first", () => {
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

// A graph as main.js links it. `shape`: one [projects, workers] for each agent.
function linked(shape) {
  const nodes = [{ id: "tc-graph-root", kind: "root" }], links = [], seen = new Set();
  let w = 0;
  shape.forEach(([projects, workers], a) => {
    const agent = `a${String(a).padStart(3, "0")}`;
    nodes.push({ id: agent, kind: "agent" });
    links.push(["tc-graph-root", agent]);
    for (const p of projects) {
      if (!seen.has(p)) nodes.push({ id: `p-${p}`, kind: "project" });
      seen.add(p);
      links.push([agent, `p-${p}`]);
    }
    for (let i = 0; i < workers; i++) {
      const worker = `w${String(w++).padStart(3, "0")}`;
      nodes.push({ id: worker, kind: "worker" });
      links.push([agent, worker]);
      if (projects.length === 1) links.push([worker, `p-${projects[0]}`]);
    }
  });
  return { nodes, links };
}
// Each node's box, by id.
const boxes = ({ at, nodeHeight }) => new Map([...at].map(([id, { x, y, w }]) => [id, { id, x, y, w, h: nodeHeight, cx: x + w / 2, cy: y + nodeHeight / 2 }]));
// Whole boxes, none over another, and the Coordinator in the middle.
function sound({ nodes, links }, width) {
  const result = layout(nodes, links, width);
  const all = [...boxes(result).values()];
  const what = `${nodes.length} nodes at ${width}`;
  assert.equal(all.length, nodes.length, what);
  for (const [i, a] of all.entries()) {
    assert.ok(a.x >= -0.01 && a.x + a.w <= width + 0.01 && a.y >= 0 && a.y + a.h <= result.height, `${what}: ${a.id} outside`);
    for (const b of all.slice(i + 1)) assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y || b.y + b.h <= a.y, `${what}: ${a.id} over ${b.id}`);
  }
  const root = boxes(result).get("tc-graph-root");
  assert.ok(Math.abs(root.cx - width / 2) < 0.01, `${what}: off center`);
  const rows = (keep) => new Set(all.filter(keep).map((n) => n.cy)).size;
  assert.ok(Math.abs(rows((n) => n.cy < root.cy) - rows((n) => n.cy > root.cy)) <= 1, `${what}: not in the middle row`);
  return result;
}

test("layout: no overlap, inside the width, and centred, for many graphs and widths", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const names = ["web", "app", "api", "docs"];
  for (let run = 0; run < 150; run++) {
    const shape = Array.from({ length: random(run % 10 ? 9 : 40) }, () => [names.filter((_n, i) => random(8) < (i ? 1 : 4)), random(4)]);
    for (const width of [240, 250, 340, 360, 420, 504, 512, 700, 900]) sound(linked(shape), width);
  }
});

test("layout: only ids, links, and width count, in any order", () => {
  const { nodes, links } = linked([[["web"], 2], [["web", "app"], 1], [["api"], 0]]);
  const first = layout(nodes, links, 504);
  assert.equal(layout([...nodes].reverse(), links.map(([a, b]) => [b, a]).reverse(), 504), first); // kept
  layout(nodes, links, 300);
  assert.deepEqual(layout([...nodes].reverse(), links.map(([a, b]) => [b, a]).reverse(), 504), first);
});

test("layout: nodes lie around the Coordinator, on both sides of it", () => {
  for (const width of [250, 504, 900]) {
    const at = boxes(layout(...Object.values(linked([[["web"], 1], [["web"], 1], [["web"], 1]])), width));
    const root = at.get("tc-graph-root");
    assert.ok([...at.values()].some((n) => n.cy < root.cy) && [...at.values()].some((n) => n.cy > root.cy), `${width}`);
  }
});

test("layout: projects that share nothing keep to their own side of the Coordinator", () => {
  for (const shape of [[[["web"], 2], [["web"], 2], [["app"], 2], [["app"], 2]], [[["web"], 1], [["web"], 1], [["app"], 1], [["app"], 1], [["api"], 1]]]) {
    const at = boxes(layout(...Object.values(linked(shape)), 504));
    const root = at.get("tc-graph-root");
    const side = (project) => {
      const agents = shape.flatMap(([[p]], a) => (p === project ? [at.get(`a00${a}`)] : []));
      return new Set([at.get(`p-${project}`), ...agents].map((n) => Math.sign(n.cy - root.cy)).filter(Boolean));
    };
    const [web, app] = [side("web"), side("app")];
    assert.deepEqual([web.size, app.size, [...web][0] !== [...app][0]], [1, 1, true], JSON.stringify(shape));
  }
});

// The lines of `result` that run under a node they do not end at.
function hidden({ links }, result) {
  const at = boxes(result);
  return links.flatMap(([a, b]) => [...at.values()].filter((n) => n.id !== a && n.id !== b && passesUnder(at.get(a), at.get(b), n)).map((n) => [a, b, n.id]));
}

test("layout: at 504 px no line passes under a node of another project", () => {
  for (const agents of [1, 2, 3]) for (const workers of [0, 1, 2]) {
    const g = linked(Array(agents).fill([["web"], workers]));
    // A second project, so that there is another one to pass under.
    const both = linked([...Array(agents).fill([["web"], workers]), [["app"], 1]]);
    const project = new Map(both.links.filter(([, b]) => b.startsWith("p-")));
    const of = (id) => (id.startsWith("p-") ? id : project.get(id));
    const foreign = hidden(both, layout(both.nodes, both.links, 504)).filter(([a, b, n]) => of(n) && (of(a) ?? of(b)) && of(n) !== (of(a) ?? of(b)));
    assert.deepEqual(foreign, [], `${agents} agents, ${workers} workers`);
    sound(g, 504);
  }
});

test("layout: a large graph is filled in plainly and fast", () => {
  const g = linked(Array.from({ length: 300 }, (_n, i) => [[`p${i % 3}`], 2]));
  const start = performance.now();
  sound(g, 504);
  assert.ok(performance.now() - start < 2000);
});
