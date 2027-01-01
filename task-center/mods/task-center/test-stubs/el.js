// As in the app, the cx of an event is valid only until its handler returns.
export function during(handler) {
  return (event, cx) => {
    let live = true;
    const guard = (f) => (...args) => {
      if (!live) throw new Error("cx is no longer valid");
      return f(...args);
    };
    const own = Object.fromEntries(["notify", "spawn", "sleep", "stop_propagation"].map((name) => [name, guard(cx[name])]));
    try {
      return handler(event, { ...own, timer: { every: guard(cx.timer.every) } });
    } finally {
      live = false;
    }
  };
}
export function el(kind, arg) {
  const node = { kind, arg, kids: [], a: {} };
  const p = new Proxy(node, { get(n, k) {
    if (k in n) return n[k];
    if (typeof k === "symbol" || k === "then") return undefined;
    return (...args) => {
      if (k === "child") n.kids.push(args[0]);
      else if (k === "children") n.kids.push(...(args[0] ?? []));
      else if (k === "when") { if (args[0]) args[1](p); }
      else if (k.startsWith("on_") && typeof args.at(-1) === "function") n.a[k] = args.length > 1 ? [...args.slice(0, -1), during(args.at(-1))] : during(args[0]);
      else n.a[k] = args.length > 1 ? args : args[0] ?? true;
      if (k === "loop") (n.loops ??= []).push(args); // an element can have several
      return p;
    };
  } });
  return p;
}
export const walk = (n, out = []) => { if (n && typeof n === "object") { out.push(n); n.kids.forEach((k) => walk(k, out)); } return out; };
export const text = (n) => typeof n === "string" ? n : n && typeof n === "object" ? n.kids.map(text).filter(Boolean).join("|") : n == null ? "" : String(n);
