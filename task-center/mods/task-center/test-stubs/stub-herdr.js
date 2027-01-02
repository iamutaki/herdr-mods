import { execFile } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
export const G = { shared: {}, props: {}, layout: null, terminals: [], listed: null, runs: [], writes: [], home: "", reads: 0, termFor: null, pick: null };
export const appHome = () => `${G.home}/apphome`, home = () => G.home, props = () => G.props, layout = () => G.layout;
export const checking = () => false, closeOverlay = (o) => G.runs.push(["closeOverlay", o]);
export const busy = { n: 0 };
export const exec = (bin, args) => G.execRejects?.(bin, args) ? Promise.reject(new Error("timed out")) : new Promise((ok) => (busy.n++, execFile(bin, args, { env: { PATH: `${G.home}/bin:/usr/bin:/bin`, HOME: G.home } }, (e, stdout, stderr) => { busy.n--; ok({ code: e ? e.code : 0, stdout, stderr }); })));
export const hc = async (a) => {
  G.runs.push(["hc", a]);
  if (a[0] === "ls" && a[1] === "--all" && G.hc) return G.hc(a);
  if (G.hcFails) return { code: 1, stdout: "", stderr: "hc failed" };
  if (G.hcBad) return { code: 0, stdout: "{", stderr: "" };
  if (a[0] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: G.listed ?? G.terminals }), stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
export const pickFiles = async () => G.files, pickFolder = async () => G.pick, settings = () => ({ zoom: G.zoom ?? 1 }), focused = () => G.focused ?? null;
export const readTextFile = async (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
export const writeTextFile = async (f, t) => { if (G.writeFails) throw new Error("disk full"); G.writes.push(f); writeFileSync(f, t); };
export const run = (name, args) => { G.runs.push([name, args]); if (name === "tab.new" && G.termFor) G.terminals.push(G.termFor({ ...args, name: args.name.trim() })); };
export const setShared = (k, v) => { G.shared[k] = v; }, shared = (k) => G.shared[k];
// Unless a test says otherwise, only a terminal nothing started has a pane.
export const panes = () => G.panes ?? G.terminals.filter((t) => !t.parent).map((t) => ({ terminal: t.address }));
export const terminals = () => { G.reads++; return G.terminals; }, theme = () => new Proxy({}, { get: (_t, k) => k });
// G.changed() reports a change in the watched folder.
export const watchFolder = () => { let ok; const watch = Object.assign(new Promise((done) => { ok = done; }), { cancel() { ok(); } }); G.changed = ok; return watch; };
export const window = () => ({ visible: true });
