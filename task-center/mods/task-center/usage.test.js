import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readUsage, setUsage, timeUntil, usageState } from "./usage.js";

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
    assert.deepEqual(readdirSync(dir), ["claude-ab-1.json"]);
    const saved = readFileSync(join(dir, "claude-ab-1.json"), "utf8");
    assert.deepEqual(Object.keys(JSON.parse(saved)), ["at", "rate_limits"]);
    assert.deepEqual(JSON.parse(saved).rate_limits, session.rate_limits);
    assert.equal(saved.trim().split("\n").length, 1);
  }
  // Before the first answer there are no limits: nothing is saved.
  const none = run('{"session_id":"cd-2"}');
  assert.equal(none.status, 0);
  assert.equal(readdirSync(dir).length, 1);
  run('{"session_id":"../x","rate_limits":{}}');
  assert.equal(readdirSync(dir).length, 1);
});
