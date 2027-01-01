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
    const lead = tasks.find((p) => p.page === "approval") ?? tasks.find((p) => p.label === "Working") ?? tasks[0];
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
