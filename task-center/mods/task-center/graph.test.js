import test from "node:test";
import assert from "node:assert/strict";
import { placeTask } from "./core.js";
import { graph, layout } from "./graph.js";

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

const chosen = { coordinator: { agent: "claude", model: "opus" }, developer: { agent: "claude", model: "sonnet" }, tester: { agent: "codex", model: "gpt" }, reviewer: { agent: "claude" }, maintainer: { agent: "claude", model: "haiku" } };
// The models of the workers with these names, of one task with these roles.
const workerModels = (names, roles = chosen, app = "claude-code") =>
  build([{ terminal: "t1", roles }], [term("t1"), ...names.map((name, i) => term(`w${i}`, { parent: "t1", name, report: { app } }))])[0].workers.map((w) => w.model);

test("the agent has the coordinator's chosen model", () => {
  const model = (roles) => build([{ terminal: "t1", roles }], [term("t1")])[0].model;
  assert.equal(model(chosen), "opus");
  // No model, no chosen coordinator (only the terminal's program), and an odd one.
  for (const roles of [undefined, { coordinator: { agent: "claude" } }, { coordinator: { model: "opus" } }, { coordinator: { agent: "vim", model: "opus" } }, { coordinator: { agent: "claude", model: { toString: 1 } } }]) {
    const [a] = build([{ terminal: "t1", roles }], [term("t1")]);
    assert.deepEqual([a.agent, "model" in a], ["claude", false]);
  }
});
test("a worker named by one role has that role's model", () => {
  assert.deepEqual(workerModels(["developer", "i10-maintainer-final", "Developer_2", "developer developer"]), ["sonnet", "haiku", "sonnet", "sonnet"]);
  assert.deepEqual(workerModels(["tester"], chosen, "codex"), ["gpt"]);
});
test("a worker that cannot be matched has no model", () => {
  const none = (models) => assert.deepEqual(models, models.map(() => undefined));
  assert.deepEqual(workerModels(["developer"]), ["sonnet"]); // matching works at all
  // Not a role's whole word, two roles, the coordinator's, or no name.
  none(workerModels(["dev", "fix-review", "developers", "developer2", "developer-maintainer", "coordinator", "", null]));
  // The role's agent is not the worker's, or the role has no model or no agent.
  none(workerModels(["tester"]));
  none(workerModels(["reviewer"]));
  none(workerModels(["developer"], {}));
  none(workerModels(["developer"], { developer: { model: "opus" } }, "vim"));
  none(workerModels(["developer"], { developer: { agent: "claude", model: ["opus"] } }));
  // Several tasks in the agent's terminal.
  const [shared] = build([{ terminal: "t1", roles: chosen }, { terminal: "t1", roles: chosen }], [term("t1"), term("w", { parent: "t1", name: "developer" })]);
  assert.equal("model" in shared.workers[0], false);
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
    }
  });
  return { nodes, links };
}
// Each node's box, by id.
const boxes = ({ at, nodeHeight }) => new Map([...at].map(([id, { x, y, w }]) => [id, { id, x, y, w, h: nodeHeight, cx: x + w / 2, cy: y + nodeHeight / 2 }]));
// Each link's line as segments, with whose it is: lines of one source may share a
// path, the Coordinator's its trunk, a project's its lane, an agent's its elbow.
function segments({ nodes, links }, { lines }) {
  const kind = new Map(nodes.map((n) => [n.id, n.kind]));
  return links.flatMap(([a, b]) => {
    const source = kind.get(b) === "project" ? b : a;
    const { points } = lines.get(JSON.stringify([a, b]));
    return points.slice(1).map(([x, y], i) => ({ a, b, source, x1: Math.min(x, points[i][0]), x2: Math.max(x, points[i][0]), y1: Math.min(y, points[i][1]), y2: Math.max(y, points[i][1]) }));
  });
}
const EPS = 0.01;
// Whole boxes, none over another, the Coordinator in the middle, and lines at
// right angles that pass under no node and never run on top of another's.
// `plain`: no two lines of different sources cross or touch either.
function sound(g, width, plain = false, models = false) {
  const result = layout(g.nodes, g.links, width, models);
  const all = [...boxes(result).values()];
  const what = `${g.nodes.length} nodes at ${width}`;
  assert.equal(all.length, g.nodes.length, what);
  for (const [i, a] of all.entries()) {
    assert.ok(a.x >= -EPS && a.x + a.w <= width + EPS && a.y >= -EPS && a.y + a.h <= result.height + EPS, `${what}: ${a.id} outside`);
    for (const b of all.slice(i + 1)) assert.ok(a.x + a.w <= b.x + EPS || b.x + b.w <= a.x + EPS || a.y + a.h <= b.y + EPS || b.y + b.h <= a.y + EPS, `${what}: ${a.id} over ${b.id}`);
  }
  const root = boxes(result).get("tc-graph-root");
  assert.ok(Math.abs(root.cx - width / 2) < EPS, `${what}: off center`);
  const lines = segments(g, result);
  for (const s of lines) {
    const line = `${what}: line ${s.a} ${s.b}`;
    assert.ok(s.x2 - s.x1 < EPS || s.y2 - s.y1 < EPS, `${line} slants`);
    assert.ok(s.x1 >= -EPS && s.x2 <= width + EPS && s.y1 >= -EPS && s.y2 <= result.height + EPS, `${line} outside`);
    for (const n of all) assert.ok(!(s.x2 > n.x + EPS && s.x1 < n.x + n.w - EPS && s.y2 > n.y + EPS && s.y1 < n.y + n.h - EPS), `${line} under ${n.id}`);
  }
  for (const [i, s] of lines.entries()) for (const o of lines.slice(i + 1)) {
    if (s.source === o.source) continue;
    const x = Math.min(s.x2, o.x2) - Math.max(s.x1, o.x1), y = Math.min(s.y2, o.y2) - Math.max(s.y1, o.y1);
    const both = `${what}: ${s.a} ${s.b} and ${o.a} ${o.b}`;
    const level = (line) => line.y2 - line.y1 < EPS;
    if (level(s) === level(o)) assert.ok(!(level(s) ? x > EPS && y > -1 : y > EPS && x > -1), `${both} on top of each other`);
    if (plain) assert.ok(x < -EPS || y < -EPS, `${both} cross`);
  }
  return result;
}

const NAMES = ["web", "app", "api", "docs", "cli", "site"];
const WIDTHS = [240, 250, 340, 360, 407, 408, 420, 504, 512, 700, 900];
const generator = () => {
  let seed = 7;
  return (n) => (seed = (seed * 48271) % 2147483647) % n;
};

test("layout: any graph at any width has whole nodes and lines beside them", () => {
  const random = generator();
  for (let run = 0; run < 150; run++) {
    const shape = Array.from({ length: random(run % 10 ? 9 : 40) }, () => [NAMES.slice(0, 4).filter((_n, i) => random(8) < (i ? 1 : 4)), random(4)]);
    for (const width of WIDTHS) sound(linked(shape), width);
  }
});

test("layout: nodes made wider for a model keep whole nodes and lines beside them", () => {
  const random = generator();
  for (let run = 0; run < 150; run++) {
    const shape = Array.from({ length: random(run % 10 ? 9 : 40) }, () => [NAMES.slice(0, 4).filter((_n, i) => random(8) < (i ? 1 : 4)), random(4)]);
    for (const width of [...WIDTHS, 544, 545, 1200]) {
      const result = sound(linked(shape), width, false, true);
      for (const [id, { w }] of result.at) assert.ok(w <= 240, `${id} at ${width}: ${w}`);
    }
  }
  // As wide as a model needs, where there is room, and only then.
  const wide = (width, models) => sound(linked(TWO), width, true, models).at.get("a000").w;
  assert.deepEqual([wide(900, true), wide(900, false)], [240, 172]);
});

test("layout: with one project each, no two lines cross", () => {
  const random = generator();
  for (let run = 0; run < 150; run++) {
    const some = NAMES.slice(0, 1 + random(6));
    const shape = Array.from({ length: 1 + random(run % 10 ? 9 : 40) }, () => [random(6) ? [some[random(some.length)]] : [], random(4)]);
    for (const width of WIDTHS) sound(linked(shape), width, true);
  }
});

// The scenes `two` and `multi` of the pictures.
const TWO = [[["web"], 2], [["web"], 2], [["app"], 1]];
const MULTI = [[["web", "app"], 2], [["web"], 1]];

test("layout: no lines cross for a few agents on two projects, or an agent with two", () => {
  for (const shape of [TWO, MULTI, [...MULTI, [["app"], 1]]]) for (const width of WIDTHS) sound(linked(shape), width, true);
});

test("layout: a message waits in the middle of the last stretch, in one and two columns", () => {
  // The first width lays out two columns, the second one, where the Coordinator's line has one corner more.
  for (const [width, rootCorners] of [[720, 3], [400, 4]]) {
    const g = linked([[["web"], 1]]);
    const { lines } = layout(g.nodes, g.links, width);
    for (const [from, to, corners] of [["tc-graph-root", "a000", rootCorners], ["a000", "w000", 3]]) {
      const { points, held } = lines.get(JSON.stringify([from, to]));
      assert.equal(points.length, corners, `${from} at ${width}`);
      const [before, end] = points.slice(-2);
      assert.deepEqual(held, [(before[0] + end[0]) / 2, (before[1] + end[1]) / 2]);
      assert.deepEqual(lines.get(JSON.stringify([to, from])), { points: [...points].reverse(), held });
    }
  }
});

test("layout: only ids, links, and width count, in any order", () => {
  const { nodes, links } = linked([[["web"], 2], [["web", "app"], 1], [["api"], 0]]);
  const first = layout(nodes, links, 504);
  assert.equal(layout([...nodes].reverse(), [...links].reverse(), 504), first); // kept
  layout(nodes, links, 300);
  assert.deepEqual(layout([...nodes].reverse(), [...links].reverse(), 504), first);
});

const columns = (result) => new Set([...boxes(result)].filter(([id]) => id.startsWith("a")).map(([, n]) => n.cx)).size;

test("layout: two columns from 408 px on, else one", () => {
  const g = linked(TWO);
  assert.equal(columns(sound(g, 407)), 1);
  assert.equal(columns(sound(g, 408)), 2);
});

test("layout: a project's agents stay together beside their project, their workers under them", () => {
  const g = linked([[["web"], 2], [["app"], 1], [["web"], 1]]);
  const down = (width) => [...boxes(sound(g, width, true)).values()].sort((a, b) => (width > 408 ? Math.sign(a.cx - b.cx) * (Math.abs(a.cx - b.cx) > 100) : 0) || a.y - b.y).map((n) => n.id.replace("tc-graph-", ""));
  assert.deepEqual(down(360), ["p-web", "a000", "w000", "w001", "a002", "w003", "root", "a001", "w002", "p-app"]);
  // Two columns: web above and to the left, app below and to the right.
  assert.deepEqual(down(504), ["p-web", "a000", "w000", "w001", "a002", "w003", "root", "a001", "w002", "p-app"]);
});

test("layout: an agent with two projects stands between them", () => {
  const at = boxes(sound(linked(MULTI), 504, true));
  const [web, both, app] = ["p-web", "a000", "p-app"].map((id) => at.get(id).y);
  assert.ok(Math.min(web, app) < both && both < Math.max(web, app));
});

test("layout: one group of two projects is cut at the Coordinator's row", () => {
  for (const width of [250, 504]) {
    const at = boxes(sound(linked(MULTI), width, true));
    const [web, app, root] = ["p-web", "p-app", "tc-graph-root"].map((id) => at.get(id).y);
    assert.ok(Math.min(web, app) < root && root < Math.max(web, app), `${width}`);
  }
});

test("layout: one project with many agents is split around the Coordinator", () => {
  for (const [agents, width] of [[2, 360], [5, 360], [5, 504], [20, 504], [20, 250]]) {
    const result = sound(linked(Array(agents).fill([["web"], 1])), width, true);
    const at = boxes(result);
    const root = at.get("tc-graph-root");
    const all = [...at.values()];
    const above = root.y - Math.min(...all.map((n) => n.y)), below = Math.max(...all.map((n) => n.y)) - root.y;
    assert.ok(above > 0 && below > 0 && Math.abs(above - below) <= 200, `${agents} at ${width}: ${above} ${below}`);
    // In both columns, where there are two and agents enough.
    assert.equal(columns(result), width > 408 ? 2 : 1);
  }
});

test("layout: a much larger graph is laid out fast", () => {
  const g = linked(Array.from({ length: 300 }, (_n, i) => [[`p${i % 3}`], 2]));
  const start = performance.now();
  layout(g.nodes, g.links, 504);
  assert.ok(performance.now() - start < 500);
  sound(g, 504, true);
});
