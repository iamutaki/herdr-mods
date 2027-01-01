// The Dashboard's graph without UI: who works on which project, and with which
// workers.

import { statusLabel, taskAgents } from "./core.js";

// What a terminal's agent calls itself: its own report, else the program it
// runs. Undefined for a plain program.
const appOf = (terminal) => terminal?.report?.app ?? (terminal?.program?.agent ? terminal.program.key : undefined);

// `placed`: the tasks that run or need approval, as placeTask placed them, in the order shown.
// `terminals`: Herdr's terminals here. `elsewhere`: the name of the other
// computer a task runs on, or undefined.
// One entry for each agent: { tasks, lead, agent, elsewhere, projects, workers },
// `lead` being the task whose status the agent shows.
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
    return {
      tasks,
      lead,
      elsewhere,
      agent: taskAgents(chosen, own.length === 1 ? appOf(own[0]) : undefined)[0]?.agent,
      // Task files are written by agents: a project can be missing or anything.
      projects: [...new Set(tasks.map((p) => p.task.project).filter((name) => typeof name === "string" && name))],
      workers: address ? terminals.filter((t) => t.parent === address && t.state === "live").map(worker) : [],
    };
  });
}

function worker(terminal) {
  const { address, name, status } = terminal;
  return {
    address,
    name: typeof name === "string" && name ? name : undefined,
    agent: taskAgents({}, appOf(terminal))[0]?.agent,
    // The same shape as a placed task, for the status mark.
    status: { page: status === "blocked" || status === "error" ? "approval" : "running", label: statusLabel(status) },
  };
}

const NODE_WIDTH = 172; // enough for "Worker waiting for you"
const ROOT_WIDTH = 116; // "Coordinator"; narrow enough for a node on each side at 504 px
const NODE_HEIGHT = 38;
const ROW = NODE_HEIGHT + 30; // leaves the lines between two rows to be seen
const GAP = 8; // the least room between two nodes of a row
const HIDDEN = 1000; // a line under a node it does not end at
const FOREIGN = 3000; // the same, under a node of another project
const ASTRAY = 5000; // a node across the Coordinator from the rest of its project
const CROSSING = 80; // two lines that cross; lengths are in pixels
// The app stops a render that takes more than some tens of milliseconds, and its
// engine is many times slower than Node. Up to this many nodes a place is
// searched by cost; a larger graph is filled in plainly, whose time hardly grows.
const SEARCHED = 26;

let last; // { key, result }: every render asks, and few renders change the graph

// Where each node goes. `nodes`: [{ id, kind }], kind being "root" (one),
// "agent", "worker", or "project". `links`: pairs of ids. Nothing else counts,
// and no input order, so that a status change moves nothing.
// Returns { nodeHeight, height, at: Map of id to its top left and width { x, y, w } }.
export function layout(nodes, links, width) {
  const byOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...nodes].sort((a, b) => byOrder(a.id, b.id));
  const pairs = links.map(([a, b]) => (a < b ? [a, b] : [b, a])).sort((a, b) => byOrder(JSON.stringify(a), JSON.stringify(b)));
  const key = JSON.stringify([width, sorted.map((n) => [n.id, n.kind]), pairs]);
  if (last?.key !== key) last = { key, result: arrange(sorted, pairs, width) };
  return last.result;
}

// Rows like bricks, every other one shifted by half a step, with the Coordinator
// in the middle of the middle row. Row 0 is its row, negative rows are above.
function arrange(nodes, links, width) {
  const nodeWidth = Math.min(NODE_WIDTH, width);
  const byId = new Map(nodes.map((n) => [n.id, { id: n.id, kind: n.kind, w: n.kind === "root" ? Math.min(ROOT_WIDTH, width) : nodeWidth, next: [], segments: [], side: 0 }]));
  const segments = links.map(([a, b]) => ({ a: byId.get(a), b: byId.get(b) }));
  for (const segment of segments) {
    const { a, b } = segment;
    a.next.push(b);
    b.next.push(a);
    a.segments.push(segment);
    b.segments.push(segment);
  }
  const all = [...byId.values()];
  const root = all.find((n) => n.kind === "root");
  // The projects a node has to do with: its own, else those of its agent.
  const projectsOf = (n) => (n.kind === "project" ? [n] : n.next.filter((m) => m.kind === "project"));
  for (const n of all) {
    const own = projectsOf(n);
    n.projects = new Set(own.length || n === root ? own : n.next.filter((m) => m !== root).flatMap(projectsOf));
  }

  // What is linked without the Coordinator shares something: one group.
  const groups = [];
  const seen = new Set([root]);
  for (const first of all) {
    if (seen.has(first)) continue;
    const group = [first];
    seen.add(first);
    for (const n of group) for (const m of n.next) if (!seen.has(m)) {
      seen.add(m);
      group.push(m);
    }
    groups.push(group);
  }
  const cols = Math.max(1, Math.floor((width - nodeWidth) / (nodeWidth + GAP) + 0.5));
  // Groups go above or below, the larger first, each to the side with fewer
  // nodes. Where that leaves one side more than a row longer, one group of that
  // side goes around the Coordinator instead, on both sides, inside the others.
  // One group alone does the same.
  groups.sort((a, b) => b.length - a.length);
  const sides = [[], []];
  const count = (side) => sides[side].reduce((n, group) => n + group.length, 0);
  for (const group of groups) sides[count(1) < count(0) ? 1 : 0].push(group);
  const longer = count(1) > count(0) ? 1 : 0;
  const around = Math.abs(count(0) - count(1)) > cols ? sides[longer].pop() : undefined;
  // Agents first, for the places next to the Coordinator, then outwards.
  const outwards = (group) => ["agent", "project", "worker"].flatMap((kind) => group.filter((n) => n.kind === kind).sort((a, b) => (a.id < b.id ? -1 : 1)));
  const queues = sides.map((side, i) => side.flatMap((group) => {
    for (const n of group) n.side = i ? 1 : -1;
    return outwards(group);
  }));
  const inner = around ? outwards(around) : [];

  const step = (width - nodeWidth) / (cols - 0.5);
  // Beside the Coordinator, where a whole node fits: one to its left, one to its right.
  const beside = (width - root.w) / 2 - GAP;
  const aside = beside >= nodeWidth ? Math.max(0, beside - nodeWidth - 32) : null;
  place(root, inner, queues, {
    cols,
    x: (col, row) => (row ? (col + (row & 1) / 2) * step : col ? width - nodeWidth - aside : aside),
    colsOf: (row) => (row ? cols : aside === null ? 0 : 2),
    width,
  }, all.length <= SEARCHED);

  const top = Math.min(...all.map((n) => n.row));
  const at = new Map(all.map((n) => [n.id, { x: n.cx - n.w / 2, y: (n.row - top) * ROW, w: n.w }]));
  return { nodeHeight: NODE_HEIGHT, height: (Math.max(...all.map((n) => n.row)) - top) * ROW + NODE_HEIGHT, at };
}

// Gives each node a free place of the grid: the Coordinator first, then the
// `inner` nodes, then from the two queues, the one for above and the one for below. A row is added on one side
// only when that side has no more rows than the other. Where `search` is set, each
// node takes the place that costs least; a place is given up as soon as it costs
// as much as the best so far. Else it takes the free place nearest the middle row.
function place(root, inner, queues, grid, search) {
  const board = { placed: [], shown: [] };
  const taken = new Set();
  let above = 0, below = 0;
  const key = (col, row) => row * (grid.cols + 2) + col;
  const put = (n, { col, row }) => {
    n.col = col;
    n.row = row;
    n.cx = n === root ? grid.width / 2 : grid.x(col, row) + n.w / 2;
    n.cy = row * ROW + NODE_HEIGHT / 2;
  };
  const take = (n) => {
    taken.add(key(n.col, n.row));
    above = Math.max(above, -n.row);
    below = Math.max(below, n.row);
    if (!search) return;
    n.placed = true;
    board.placed.push(n);
    for (const segment of n.segments) if (segment.a.placed && segment.b.placed) board.shown.push(segment);
  };
  // The free places of the rows that may be used.
  const free = () => {
    const low = above <= below ? -above - 1 : -above, high = below <= above ? below + 1 : below;
    const slots = [];
    for (let row = low; row <= high; row++) for (let col = 0; col < grid.colsOf(row); col++) if (!taken.has(key(col, row))) slots.push({ col, row });
    return slots;
  };

  put(root, { col: -1, row: 0 });
  take(root);
  const next = [0, 0];
  let both = 0; // taken from `inner`
  // The innermost row with a free place on each side, for the plain fill.
  const open = [{ row: 1, col: 0 }, { row: 1, col: 0 }];
  let middle = 0; // places used beside the Coordinator
  while (both < inner.length || next[0] < queues[0].length || next[1] < queues[1].length) {
    let side = above <= below ? 0 : 1;
    // The group around both sides goes first, inside the others. Where only one
    // side has another group, it fills the side that has none.
    const around = both < inner.length && ((queues[0].length && queues[1].length) || next[side] >= queues[side].length);
    if (!around && next[side] >= queues[side].length) side = 1 - side;
    const n = around ? inner[both++] : queues[side][next[side]++];
    if (!search) {
      if (middle < grid.colsOf(0)) put(n, { col: middle++, row: 0 });
      else {
        const end = open[above <= below ? 0 : 1];
        put(n, { col: end.col, row: end === open[0] ? -end.row : end.row });
        if (++end.col === grid.cols) [end.col, end.row] = [0, end.row + 1];
      }
      take(n);
      continue;
    }
    // Within two rows of a node it is linked to, if there is room.
    const all = free();
    const near = all.filter(({ row }) => n.next.some((m) => m.placed && Math.abs(m.row - row) <= 2));
    n.placed = true;
    board.placed.push(n);
    for (const segment of n.segments) if (segment.a.placed && segment.b.placed) board.shown.push(segment);
    let best, least = Infinity;
    for (const slot of near.length ? near : all) {
      put(n, slot);
      const c = costOf(n, board, least);
      if (c < least) [best, least] = [slot, c];
    }
    put(n, best);
    taken.add(key(n.col, n.row));
    above = Math.max(above, -n.row);
    below = Math.max(below, n.row);
  }
  if (!search) return;
  // A node whose line runs under another moves, once, to a better place inside
  // the rows there are, unless it leaves a row empty.
  for (const n of board.placed) {
    if (n === root || !n.segments.some(({ a, b }) => board.placed.some((m) => penalty({ a, b }, m)))) continue;
    const from = { col: n.col, row: n.row };
    if (n.row && !board.placed.some((m) => m !== n && m.row === n.row)) continue;
    let best = from, least = costOf(n, board, Infinity);
    for (let row = -above; row <= below; row++) for (let col = 0; col < grid.colsOf(row); col++) {
      if (taken.has(key(col, row))) continue;
      put(n, { col, row });
      const c = costOf(n, board, least);
      if (c < least) [best, least] = [{ col, row }, c];
    }
    taken.delete(key(from.col, from.row));
    put(n, best);
    taken.add(key(n.col, n.row));
  }
}

// What node `m` costs where it is: its lines, the other lines that pass under it,
// and the side of the Coordinator it is on. Stops counting at `bound`.
function costOf(m, { placed, shown }, bound) {
  let total = m.side * m.row < 0 ? ASTRAY : 0;
  const own = [];
  for (const s of shown) if (s.a === m || s.b === m) {
    own.push(s);
    total += Math.hypot(s.a.cx - s.b.cx, s.a.cy - s.b.cy);
  } else total += penalty(s, m);
  for (const s of own) {
    if (total >= bound) break;
    for (const n of placed) total += penalty(s, n);
    for (const other of shown) if (cross(s, other)) total += CROSSING;
  }
  return total;
}

function penalty({ a, b }, n) {
  if (n === a || n === b || !passesUnder(a, b, n)) return 0;
  for (const p of n.projects) if (a.projects.has(p) || b.projects.has(p)) return HIDDEN;
  return FOREIGN;
}

// Whether the straight line from a's centre to b's runs under node n.
export function passesUnder(a, b, n) {
  const wide = n.w / 2 + 2, high = NODE_HEIGHT / 2 + 2;
  // Most nodes are nowhere near the line.
  if ((a.cx < n.cx - wide && b.cx < n.cx - wide) || (a.cx > n.cx + wide && b.cx > n.cx + wide)) return false;
  if ((a.cy < n.cy - high && b.cy < n.cy - high) || (a.cy > n.cy + high && b.cy > n.cy + high)) return false;
  // Else it does unless the whole rectangle is on one side of the line.
  const dx = b.cx - a.cx, dy = b.cy - a.cy;
  return Math.abs(dx * (n.cy - a.cy) - dy * (n.cx - a.cx)) < Math.abs(dx) * high + Math.abs(dy) * wide;
}

function cross({ a, b }, { a: c, b: d }) {
  if (a === c || a === d || b === c || b === d) return false;
  // Lines apart in height cannot cross.
  if (Math.max(a.cy, b.cy) < Math.min(c.cy, d.cy) || Math.max(c.cy, d.cy) < Math.min(a.cy, b.cy)) return false;
  const side = (p, q, r) => (q.cx - p.cx) * (r.cy - p.cy) - (q.cy - p.cy) * (r.cx - p.cx);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
