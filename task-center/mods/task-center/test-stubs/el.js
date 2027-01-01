export function el(kind, arg) {
  const node = { kind, arg, kids: [], a: {} };
  const p = new Proxy(node, { get(n, k) {
    if (k in n) return n[k];
    if (typeof k === "symbol" || k === "then") return undefined;
    return (...args) => {
      if (k === "child") n.kids.push(args[0]);
      else if (k === "children") n.kids.push(...(args[0] ?? []));
      else if (k === "when") { if (args[0]) args[1](p); }
      else n.a[k] = args.length > 1 ? args : args[0] ?? true;
      if (k === "loop") (n.loops ??= []).push(args); // an element can have several
      return p;
    };
  } });
  return p;
}
export const walk = (n, out = []) => { if (n && typeof n === "object") { out.push(n); n.kids.forEach((k) => walk(k, out)); } return out; };
export const text = (n) => typeof n === "string" ? n : n && typeof n === "object" ? n.kids.map(text).filter(Boolean).join("|") : n == null ? "" : String(n);
