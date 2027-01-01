import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readCodex, readCount, readHermes, readOpenCode, readUsage, setUsage, short, timeUntil, usageState } from "./usage.js";

const line = (at, five, resets, week = 3) => JSON.stringify({ at, rate_limits: { five_hour: { used_percentage: five, resets_at: resets }, seven_day: { used_percentage: week, resets_at: 900000 } } });

test("an idle session's older numbers do not win", () => {
  const u = readUsage([line(1000, 40, 20000), line(2000, 10, 20060), "{ half", line(1500, 90, 2000)].join("\n"), 3000e3);
  assert.equal(u.at, 2000e3);
  assert.deepEqual(u.limits, [
    { key: "five_hour", label: "5-hour", used: 40, resets: 20060e3 },
    { key: "seven_day", label: "Weekly", used: 3, resets: 900000e3 },
  ]);
});

test("a window that ended counts as unused, and missing ones are left out", () => {
  assert.deepEqual(readUsage(line(1000, 80, 2000), 2000e3).limits[0], { key: "five_hour", label: "5-hour", used: 0, resets: null });
  assert.deepEqual(readUsage('{"at":1,"rate_limits":{}}', 0).limits, []);
  assert.equal(readUsage("", 0), null);
});

test("writes the time left", () => {
  assert.equal(timeUntil(20e3), "1m");
  assert.equal(timeUntil(125 * 60e3), "2h 5m");
  assert.equal(timeUntil(50 * 3600e3), "2d 2h");
});

test("changes only the status line in Claude Code's settings", () => {
  const before = '{\n  "theme": "dark",\n  "hooks": {\n    "a": 1\n  }\n}\n';
  const on = setUsage(before, true, "/it's here/task-center/claude-usage.sh");
  assert.equal(usageState(on), "on");
  assert.equal(JSON.parse(on).statusLine.command, "sh '/it'\\''s here/task-center/claude-usage.sh'");
  assert.equal(setUsage(on, false, ""), before);
  assert.equal(usageState(setUsage(null, true, "/x/task-center/claude-usage.sh")), "on");
  const other = '{"statusLine":{"type":"command","command":"mine"}}';
  assert.equal(usageState(other), "other");
  const ours = JSON.parse(on).statusLine.command;
  for (const command of [`${ours} | tee /tmp/x`, `mine; ${ours}`, `sh '/mine.sh' '/x/task-center/claude-usage.sh'`, "bash /x/task-center/claude-usage.sh", undefined]) {
    const own = JSON.stringify({ statusLine: { type: "command", command } });
    assert.equal(usageState(own), "other");
    assert.throws(() => setUsage(own, false, ""), /another status line/);
  }
  for (const v of [true, false]) assert.throws(() => setUsage(other, v, "/x"), /another status line/);
  assert.throws(() => setUsage("{ broken", true, "/x"), /can't be read/);
});

test("the script keeps only the limits", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const run = (input) => spawnSync("sh", [fileURLToPath(new URL("claude-usage.sh", import.meta.url))], { input, encoding: "utf8", env: { ...process.env, TASK_CENTER_USAGE: dir } });
  const session = { session_id: "ab-1", cwd: "/secret", rate_limits: { five_hour: { used_percentage: 42.5, resets_at: 5 }, seven_day: { used_percentage: 7, resets_at: 6 } }, cost: { x: {} } };
  for (const input of [JSON.stringify(session), JSON.stringify(session, null, 2)]) {
    assert.equal(run(input).stdout, "5h 42% · week 7%\n");
    assert.deepEqual(readdirSync(dir).filter((f) => !f.startsWith("history")), ["claude-ab-1.json"]);
    const saved = readFileSync(join(dir, "claude-ab-1.json"), "utf8");
    assert.deepEqual(Object.keys(JSON.parse(saved)), ["at", "rate_limits"]);
    assert.deepEqual(JSON.parse(saved).rate_limits, session.rate_limits);
    assert.equal(saved.trim().split("\n").length, 1);
  }
  // Before the first answer there are no limits: nothing is saved.
  const none = run('{"session_id":"cd-2"}');
  assert.equal(none.status, 0);
  assert.equal(readdirSync(dir).length, 2);
  run('{"session_id":"../x","rate_limits":{}}');
  assert.equal(readdirSync(dir).length, 2);
});

test("a named account's status line names it, and both forms are ours", () => {
  const script = "/x/task-center/claude-usage.sh";
  const on = setUsage(null, true, script, "work");
  assert.equal(usageState(on), "on");
  assert.equal(JSON.parse(on).statusLine.command, `sh '${script}' claude-work`);
  assert.equal(setUsage(on, false, script, "work"), "{}\n");
  // The default form and a named form are ours; anything more is not.
  assert.equal(usageState(`{"statusLine":{"type":"command","command":"sh '${script}'"}}`), "on");
  assert.equal(usageState(`{"statusLine":{"type":"command","command":"sh '${script}' claude-a.b_c-1"}}`), "on");
  for (const command of [`sh '${script}' claude-work extra`, `sh '${script}' claude-`, `sh '${script}' claude--x`, `sh '${script}' claude-__proto__`, `sh '${script}' claude-my work`]) {
    assert.equal(usageState(`{"statusLine":{"type":"command","command":"${command}"}}`), "other", command);
  }
  assert.throws(() => setUsage(null, true, script, "my work"), /Claude Code account is not valid/);
});

test("the script keeps a named account's reports in their own folder", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const session = JSON.stringify({ session_id: "ab-1", rate_limits: { five_hour: { used_percentage: 42.5, resets_at: 5 }, seven_day: { used_percentage: 7, resets_at: 6 } } });
  const run = (arg) => spawnSync("sh", [fileURLToPath(new URL("claude-usage.sh", import.meta.url)), ...(arg ? [arg] : [])], { input: session, encoding: "utf8", env: { ...process.env, TASK_CENTER_USAGE: dir } });
  run("claude-work");
  assert.equal(readdirSync(join(dir, "claude-work")).length, 2); // the report and its history
  assert.ok(readFileSync(join(dir, "claude-work", "claude-ab-1.json"), "utf8").includes("42.5"));
  // No argument keeps today's layout; a wrong argument writes nothing.
  run();
  assert.ok(readFileSync(join(dir, "claude-ab-1.json"), "utf8").includes("42.5"));
  const before = readdirSync(dir).sort();
  for (const bad of ["work", "claude-my work", "claude-", "claude-../x", "claude-a/b"]) run(bad);
  assert.deepEqual(readdirSync(dir).sort(), before);
});

const codex = (at, plan, five, week, ends = 900000) => ({ at, rate_limits: { limit_id: "codex", primary: { used_percent: five, window_minutes: 300, resets_at: 20000 }, secondary: { used_percent: week, window_minutes: 10080, resets_at: ends }, plan_type: plan } });

test("keeps Codex accounts apart and takes the last report of each", () => {
  const lines = [codex("2026-01-01T03:00:00Z", "team", 100, 45), codex("2026-01-01T04:00:00Z", "team", 88, 51, 950000), codex("2026-01-01T02:00:00Z", "team", 34, 35, 900001),
    codex("2026-01-01T01:00:00Z", "plus", 95, 45), codex("2026-01-01T00:00:00Z", "team", 9, 9, 100)].map((r) => JSON.stringify(r));
  const accounts = readCodex([...lines, '{"at":"x","rate_limits":{"primary":null}}', "bad"].join("\n"), 10000e3);
  assert.deepEqual(accounts.map((a) => [a.plan, ...a.limits.map((l) => `${l.label} ${l.used}`)]), [["Team", "5-hour 88", "Weekly 51"], ["Team", "5-hour 100", "Weekly 45"], ["Plus", "5-hour 95", "Weekly 45"]]);
  // The short window ended, the weekly one did not.
  assert.deepEqual(readCodex(lines[0], 30000e3)[0].limits.map((l) => [l.used, l.resets]), [[0, null], [45, 900000e3]]);
  assert.deepEqual(readCodex("", 0), []);
});

test("the Codex script prints the limits and nothing else", (t) => {
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, "sessions/2026/01/01");
  mkdirSync(dir, { recursive: true });
  const event = (used) => JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "event_msg", payload: { type: "token_count", info: { total: { a: 1 } }, ...{ rate_limits: codex("", "team", used, 5).rate_limits } } });
  writeFileSync(join(dir, "rollout-a.jsonl"), [event(1), event(2), JSON.stringify({ timestamp: "x", payload: { type: "message", text: 'secret "rate_limits"' } })].join("\n"));
  writeFileSync(join(dir, "rollout-b.jsonl"), JSON.stringify({ payload: { text: "secret" } }));
  const run = (env) => spawnSync("sh", [fileURLToPath(new URL("codex-usage.sh", import.meta.url))], { encoding: "utf8", env: { ...process.env, CODEX_HOME: env } }).stdout;
  const out = run(home);
  assert.deepEqual(JSON.parse(out), { ...codex("2026-01-01T00:00:00Z", "team", 2, 5) });
  assert.equal(run(join(home, "none")), "");
});

test("reads the recent use of OpenCode and Hermes", () => {
  assert.deepEqual(readOpenCode('{"sessions":4,"tokens":{"input":10,"output":5,"reasoning":1,"cache":{"read":100,"write":0}}}'), { sessions: 4, tokens: 116 });
  assert.equal(readOpenCode("nope"), null);
  assert.deepEqual(readHermes("  Sessions:          3             Messages:        20\n  Total tokens:      249,924\n"), { sessions: 3, tokens: 249924 });
  assert.equal(readHermes("No sessions found"), null);
  assert.deepEqual(["  12\n", "0", "", "x"].map(readCount), [{ sessions: 12 }, { sessions: 0 }, null, null]);
  assert.deepEqual([999, 1000, 249924, 999499, 999500, 12345678].map(short), ["999", "1K", "250K", "999K", "1.0M", "12.3M"]);
});

test("keeps a history of changed Claude Code limits", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const report = (session_id, used) => spawnSync("sh", [fileURLToPath(new URL("claude-usage.sh", import.meta.url))], {
    input: JSON.stringify({ session_id, cwd: "/secret", rate_limits: { five_hour: { used_percentage: used, resets_at: 5 } } }), env: { ...process.env, TASK_CENTER_USAGE: dir } });
  // The idle session "b" repeats its old number between the others.
  for (const [session, used] of [["a", 10], ["b", 10], ["a", 10], ["a", 12], ["b", 10], ["a", 15], ["b", 10]]) report(session, used);
  const files = readdirSync(dir).filter((f) => f.startsWith("history"));
  assert.equal(files.length, 1);
  assert.match(files[0], /^history-claude-\d{4}-\d\d\.jsonl$/);
  const lines = readFileSync(join(dir, files[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.rate_limits.five_hour.used_percentage), [10, 12, 15]);
  assert.deepEqual(Object.keys(lines[0]), ["at", "rate_limits"]);
});
