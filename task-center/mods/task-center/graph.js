// The Dashboard's graph without UI: who works on which project, and with which
// workers.

import { ROLE_KEYS, agentModels, statusLabel, taskAgents } from "./core.js";

// What a terminal's agent calls itself: its own report, else the program it
// runs. Undefined for a plain program.
const appOf = (terminal) => terminal?.report?.app ?? (terminal?.program?.agent ? terminal.program.key : undefined);

// The model the task chose for this role, if the role's agent is `agent`.
const modelOf = (task, role, agent) => agentModels({ roles: { [role]: task.roles?.[role] } }).get(agent);

// A worker's terminal carries no role: only its name can tell, and only when it
// has exactly one role's word.
function roleOf(name = "") {
  const words = name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const roles = ROLE_KEYS.slice(1).filter((role) => words.includes(role));
  return roles.length === 1 ? roles[0] : undefined;
}

// `placed`: the tasks that run or need approval, as placeTask placed them, in the order shown.
// `terminals`: Herdr's terminals here. `elsewhere`: the name of the other
// computer a task runs on, or undefined.
// One entry for each agent: { tasks, lead, agent, elsewhere, projects, workers },
// `lead` being the task whose status the agent shows. An agent or worker whose
// model is known also has `model`.
export function graph(placed, terminals, elsewhere) {
  const agents = new Map();
  placed.forEach((p, i) => {
    const { terminal, machine } = p.task;
    const away = elsewhere(p.task);
    // An address is unique on one computer only. A task without one stands alone.
    const key = typeof terminal === "string" && terminal ? JSON.stringify([away ? machine.id ?? away : null, terminal]) : i;
    if (!agents.has(key)) agents.set(key, { tasks: [], address: typeof key === "string" && !away ? terminal : null, elsewhere: away });
    agents.get(key).tasks.push(p);
  });
  return [...agents.values()].map(({ tasks, address, elsewhere }) => {
    const lead = tasks.find((p) => p.page === "approval") ?? tasks[0];
    const own = address ? terminals.filter((t) => t.address === address) : [];
    const chosen = { roles: { coordinator: lead.task.roles?.coordinator } };
    const agent = taskAgents(chosen, own.length === 1 ? appOf(own[0]) : undefined)[0]?.agent;
    const model = modelOf(lead.task, "coordinator", agent);
    const live = address ? terminals.filter((t) => t.parent === address && t.state === "live") : [];
    return {
      tasks,
      lead,
      elsewhere,
      agent,
      ...(model && { model }),
      // Task files are written by agents: a project can be missing or anything.
      projects: [...new Set(tasks.map((p) => p.task.project).filter((name) => typeof name === "string" && name))],
      // With several tasks there is no telling whose role a worker has.
      workers: live.map((t) => worker(t, tasks.length === 1 ? lead.task : undefined)),
    };
  });
}

function worker(terminal, task) {
  const { address, name, status } = terminal;
  const agent = taskAgents({}, appOf(terminal))[0]?.agent;
  const model = task && typeof name === "string" ? modelOf(task, roleOf(name), agent) : undefined;
  return {
    address,
    name: typeof name === "string" && name ? name : undefined,
    agent,
    ...(model && { model }),
    // The same shape as a placed task, for the status mark.
    status: { page: status === "blocked" || status === "error" ? "approval" : "running", label: statusLabel(status) },
  };
}

const NODE_HEIGHT = 38;
const NODE_WIDTH = 172; // enough for "Worker waiting for you"
const MODEL_WIDTH = 240; // enough for "Working · Claude Code · opus"
const TWO_COLUMNS = 408; // from this width on, two nodes side by side stay readable
const NARROWEST = 168; // what lanes may leave of a node
const ROOT_WIDTH = 116; // "Coordinator"
const GUTTER = 24; // between the columns, with the Coordinator's trunk in the middle
const INDENT = 16; // of a worker under its agent
const ELBOW = 6; // from the agent's side to the line down to its workers
const STUB = 10; // from a node's side to the first lane
const LANE = 7; // between two lanes, where there is room
const WORKER_GAP = 6;
const GAP = 10; // between the projects and agents of a group
const GROUP_GAP = 18;
const ROOT_GAP = 16;
const JOIN = 10; // room above the nodes for a lane that crosses to the other column

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

let last; // { key, result }: every render asks, and few renders change the graph

// Where each node and line goes. `nodes`: [{ id, kind }], kind being "root"
// (one), "agent", "worker", or "project". `links`: pairs of ids, from the root to
// an agent, and from an agent to a project or worker. Nothing else counts, and no
// input order, so that a status change moves nothing.
// Returns { nodeHeight, height, at, lines }: `at` maps an id to its top left and
// width { x, y, w }; `lines` maps JSON.stringify([from, to]), for each link both
// ways, to { points }, the corners of the line. A line that carries messages also
// has `held`, where one that waits sits. `models`: some node names a model, so
// nodes can be wider where there is room.
export function layout(nodes, links, width, models = false) {
  const sorted = [...nodes].sort((a, b) => order(a.id, b.id));
  const pairs = [...links].sort((a, b) => order(JSON.stringify(a), JSON.stringify(b)));
  const widest = models ? MODEL_WIDTH : NODE_WIDTH;
  const key = JSON.stringify([width, widest, sorted.map((n) => [n.id, n.kind]), pairs]);
  if (last?.key !== key) last = { key, result: arrange(sorted, pairs, width, widest) };
  return last.result;
}

// One or two columns of nodes around the Coordinator, and lines at right angles:
// the Coordinator's trunk beside the inner side of each column, an elbow from an
// agent to its workers, and a lane on the outer side from a project to its agents.
// No line has to be searched for: each runs where no node is.
function arrange(nodes, links, width, widest) {
  const byId = new Map(nodes.map((n) => [n.id, { id: n.id, kind: n.kind, projects: [], agents: [], workers: [] }]));
  for (const [a, b] of links) {
    const from = byId.get(a), to = byId.get(b);
    if (to.kind === "project") {
      from.projects.push(to);
      to.agents.push(from);
    } else if (to.kind === "worker") from.workers.push(to);
  }
  const all = [...byId.values()];
  const root = all.find((n) => n.kind === "root");
  const cols = width >= TWO_COLUMNS ? 2 : 1;
  const places = distribute(groupsOf(all), cols);

  // Heights first: the lanes depend on them, and the widths on the lanes.
  const tall = (half) => Math.max(0, ...places.filter((p) => p.half === half).map((p) => p.height));
  const columnsOf = (project) => new Set([project, ...project.agents].map((n) => n.col));
  for (const place of places) for (const { unit } of place.units) for (const n of [unit, ...unit.workers]) n.col = place.col;
  const projects = all.filter((n) => n.kind === "project");
  const join = projects.some((p) => columnsOf(p).size > 1) ? JOIN : 0;
  root.y = join + (tall(-1) ? tall(-1) + ROOT_GAP : 0);
  for (const { half, units } of places) {
    let edge = half < 0 ? root.y - ROOT_GAP : root.y + NODE_HEIGHT + ROOT_GAP;
    for (const { unit, gap } of units) {
      const top = half < 0 ? edge - gap - heightOf(unit) : edge + gap;
      unit.y = top;
      unit.workers.forEach((w, i) => (w.y = top + (i + 1) * (NODE_HEIGHT + WORKER_GAP)));
      edge = half < 0 ? top : top + heightOf(unit);
    }
  }
  const height = tall(1) ? root.y + NODE_HEIGHT + ROOT_GAP + tall(1) : root.y + NODE_HEIGHT;
  for (const n of all) n.cy = n.y + NODE_HEIGHT / 2;

  const ports = portsOf(all);
  const lanes = lanesOf(projects, ports, cols, columnsOf);
  const most = (width - (cols > 1 ? GUTTER : 0) - cols * NARROWEST) / 2;
  const margin = Math.max(16, Math.min(most, STUB + (lanes.count - 1) * LANE + 4));
  const pitch = lanes.count > 1 ? Math.min(LANE, (margin - STUB - 2) / (lanes.count - 1)) : 0;
  const wide = Math.min(widest, cols > 1 ? (width - GUTTER - 2 * margin) / 2 : width - 2 * margin);
  // `out` points from a column to its outer side, where the lanes are.
  const columns = cols > 1
    ? [{ x: width / 2 - GUTTER / 2 - wide, out: -1 }, { x: width / 2 + GUTTER / 2, out: 1 }]
    : [{ x: (width - wide) / 2, out: -1 }];
  const side = (n, out) => (out < 0 ? n.x : n.x + n.w);
  root.w = Math.min(ROOT_WIDTH, width);
  root.x = (width - root.w) / 2;
  for (const { col, units } of places) for (const { unit } of units) {
    const { x, out } = columns[col];
    for (const n of [unit, ...unit.workers]) {
      n.w = n.kind === "worker" ? wide - INDENT : wide;
      n.x = n.kind === "worker" && out < 0 ? x + INDENT : x;
    }
  }

  const lines = new Map();
  const add = (a, b, points, held) => {
    lines.set(JSON.stringify([a.id, b.id]), { points, held });
    lines.set(JSON.stringify([b.id, a.id]), { points: [...points].reverse(), held });
  };
  for (const [a, b] of links.map((link) => link.map((id) => byId.get(id)))) {
    const { out } = columns[(a === root ? b : a).col];
    if (a === root) {
      const inner = side(b, -out);
      const trunk = inner - (out * GUTTER) / 2;
      // Out of the Coordinator's top or bottom, or, beside a single column, its side.
      const start = cols > 1
        ? [[trunk, b.y < root.y ? root.y : root.y + NODE_HEIGHT]]
        : [[side(root, -out), root.cy], [trunk, root.cy]];
      add(a, b, [...start, [trunk, b.cy], [inner, b.cy]], [(trunk + inner) / 2, b.cy]);
    } else if (b.kind === "worker") {
      const x = side(a, out) - out * ELBOW;
      const end = side(b, out);
      add(a, b, [[x, a.y + NODE_HEIGHT], [x, b.cy], [end, b.cy]], [(x + end) / 2, b.cy]);
    } else {
      const lane = (col) => side({ x: columns[col].x, w: wide }, columns[col].out) + columns[col].out * (STUB + lanes.at.get(b)[col] * pitch);
      const port = ports.get(a).get(b);
      // A project in the other column: along the top, above every node.
      const over = b.col === a.col ? [] : [[lane(a.col), JOIN / 2], [lane(b.col), JOIN / 2]];
      add(a, b, [[side(a, columns[a.col].out), port], [lane(a.col), port], ...over, [lane(b.col), b.cy], [side(b, columns[b.col].out), b.cy]]);
    }
  }
  return { nodeHeight: NODE_HEIGHT, height, at: new Map(all.map((n) => [n.id, { x: n.x, y: n.y, w: n.w }])), lines };
}

// An agent with its workers, or a project's node.
const heightOf = (unit) => NODE_HEIGHT + unit.workers.length * (NODE_HEIGHT + WORKER_GAP);

// What is linked through projects shares something: one group, as the units from
// top to bottom. A project is before or after its own agents, and an agent with
// several projects between them, so that their lanes do not meet.
function groupsOf(all) {
  const seen = new Set();
  const groups = [];
  const take = (list, unit) => {
    seen.add(unit);
    list.push(unit);
  };
  const visit = (list, project, first) => {
    if (first) take(list, project);
    else seen.add(project);
    for (const agent of [...project.agents].sort((a, b) => a.projects.length - b.projects.length)) {
      if (seen.has(agent)) continue;
      take(list, agent);
      for (const other of agent.projects) if (!seen.has(other)) visit(list, other, false);
    }
    if (!first) list.push(project);
  };
  const shared = (p) => p.agents.filter((a) => a.projects.length > 1).length;
  // Start at an end of a chain of projects.
  for (const project of all.filter((n) => n.kind === "project").sort((a, b) => shared(a) - shared(b))) {
    if (seen.has(project)) continue;
    const list = [];
    visit(list, project, true);
    groups.push(list);
  }
  for (const agent of all) if (agent.kind === "agent" && !agent.projects.length) groups.push([agent]);
  return groups;
}

// Shares the groups among the places around the Coordinator, each time to the
// lowest one, so that the Coordinator stays in the middle. Each place lists its
// units from the Coordinator outwards. A group with more than twice the agents of
// all the others together is split, above and below it.
function distribute(groups, cols) {
  const places = (cols > 1 ? [[0, -1], [1, 1], [1, -1], [0, 1]] : [[0, -1], [0, 1]]).map(([col, half]) => ({ col, half, units: [], height: 0, group: null }));
  const lowest = (some) => some.reduce((best, p) => (p.height < best.height ? p : best));
  const put = (place, unit, group) => {
    const gap = !place.units.length ? 0 : place.group === group ? GAP : GROUP_GAP;
    place.units.push({ unit, gap });
    place.group = group;
    place.height += gap + heightOf(unit);
  };
  const agents = (group) => group.filter((n) => n.kind === "agent").length;
  const total = (group) => group.reduce((sum, unit) => sum + heightOf(unit) + GAP, 0);
  const sorted = [...groups].sort((a, b) => total(b) - total(a));
  const most = [...groups].sort((a, b) => agents(b) - agents(a))[0];
  const others = groups.reduce((sum, group) => sum + (group === most ? 0 : agents(group)), 0);
  const split = most && agents(most) > Math.max(1, 2 * others) ? most : null;
  const one = split?.filter((n) => n.kind === "project").length === 1;
  // With several projects their lanes would meet across the columns: cut the
  // group in two at the Coordinator's row instead, in its order, in one column.
  if (split && !one) {
    const heights = split.map((unit) => heightOf(unit) + GAP);
    const upTo = (n) => heights.slice(0, n).reduce((sum, h) => sum + h, 0);
    const uneven = (n) => Math.abs(2 * upTo(n) - upTo(heights.length));
    const cut = heights.reduce((best, _h, n) => (uneven(n) < uneven(best) ? n : best), 0);
    const half = (h) => places.find((p) => p.col === 0 && p.half === h);
    for (const unit of split.slice(0, cut).reverse()) put(half(-1), unit, split);
    for (const unit of split.slice(cut)) put(half(1), unit, split);
  }
  for (const group of sorted) {
    if (group === split) continue;
    const place = lowest(places);
    // From the Coordinator outwards, so that the project's node is the farthest.
    for (const unit of [...group].reverse()) put(place, unit, group);
  }
  if (one) {
    for (const unit of split) if (unit.kind === "agent") put(lowest(places), unit, split);
    // The project's node at the far end of a place above.
    put(lowest(places.filter((p) => p.half < 0)), split.find((n) => n.kind === "project"), split);
  }
  return places;
}

// Where each project's line meets each of its agents: the middle of its side, or,
// with several projects, one under another, so that a lane going up or down does
// not cross the others.
function portsOf(all) {
  const ports = new Map();
  for (const agent of all.filter((n) => n.kind === "agent")) {
    const up = agent.projects.filter((p) => p.y < agent.y).sort((a, b) => b.y - a.y);
    const down = agent.projects.filter((p) => p.y >= agent.y).sort((a, b) => b.y - a.y);
    const inOrder = [...up, ...down];
    const step = Math.min(14, 28 / Math.max(1, inOrder.length - 1));
    ports.set(agent, new Map(inOrder.map((p, i) => [p, agent.cy + (i - (inOrder.length - 1) / 2) * step])));
  }
  return ports;
}

// A lane for each project in each column it is in: the same one for two projects
// only where they do not overlap, and outside any that it encloses.
function lanesOf(projects, ports, cols, columnsOf) {
  const at = new Map(projects.map((p) => [p, []]));
  let count = 1;
  for (let col = 0; col < cols; col++) {
    const spans = [];
    for (const project of projects) {
      const ys = project.agents.filter((a) => a.col === col).map((a) => ports.get(a).get(project));
      if (project.col === col) ys.push(project.cy);
      if (columnsOf(project).size > 1) ys.push(JOIN / 2);
      if (ys.length) spans.push({ project, low: Math.min(...ys), high: Math.max(...ys) });
    }
    spans.sort((a, b) => a.high - a.low - (b.high - b.low) || a.low - b.low);
    for (const [i, span] of spans.entries()) {
      span.lane = spans.slice(0, i).reduce((lane, o) => (span.low <= o.high + 4 && span.high >= o.low - 4 ? Math.max(lane, o.lane + 1) : lane), 0);
      at.get(span.project)[col] = span.lane;
      count = Math.max(count, span.lane + 1);
    }
  }
  return { at, count };
}
