import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { AGENTS, MODES, archiveMonth, archiveTasks, blockedWorker, addBlocks, addProject, addRemoved, approval, argv, belongsTo, byFinished, checkpointFile, chosen, command, launch, mergeMaps, message, parseModels, parseTasks, parseYamlMaps, perDay, placeTask, projectBlocks, projectDefaults, projectName, removeProject, removeRemoved, sameRoles, saveDefaults, saveWorkerDefaults, taskAgents, agentModels, taskId, taskTitle, tabName, timeLabel, validModel, withPath, withoutPath, workerCommand, question, replied, imageName, isImage, continued, CHOICE_KEYS, codexAccounts, accountsOf, accountFolder, safeName, fileName, taskAttachments, TASK, recordOf, savedChoice, taskRoles } from "./core.js";

test("builds each agent's command", () => {
  assert.deepEqual(argv({ agent: "claude", model: "opus", effort: "high" }), ["claude", "--model", "opus", "--effort", "high"]);
  assert.deepEqual(argv({ agent: "hermes", model: "x/y", effort: "low" }), ["hermes", "chat", "--model", "x/y", "--reasoning", "low"]);
  assert.deepEqual(argv({ agent: "opencode", model: "a/b", effort: "" }), ["opencode", "mini", "--model", "a/b"]);
  assert.deepEqual(argv({ agent: "claude", model: "", effort: "" }), ["claude"]);
});

test("passes the first message the way each agent takes it", () => {
  assert.deepEqual(launch({ agent: "claude" }, "Hi"), { argv: ["claude"], task: "Hi" });
  assert.deepEqual(launch({ agent: "hermes", model: "m" }, "Hi"), { argv: ["hermes", "chat", "--model", "m", "-q", "Hi"] });
  assert.deepEqual(launch({ agent: "opencode" }, "Hi"), { argv: ["opencode", "mini", "--prompt", "Hi"] });
  assert.equal(workerCommand({ agent: "claude", model: "opus" }), 'claude --model opus "<brief>"');
  assert.equal(workerCommand({ agent: "hermes" }), 'hermes chat -q "<brief>"');
});

test("starts Codex without a daemon and passes the prompt positionally", () => {
  const choice = { agent: "codex", model: "custom-model", effort: "high" };
  assert.deepEqual(launch({ agent: "codex" }, "Hi"), { argv: ["codex", "--no-daemon"], task: "Hi" });
  assert.deepEqual(launch(choice, "Hi"), { argv: ["codex", "--no-daemon", "--model", "custom-model"], task: "Hi" });
  assert.equal(workerCommand(choice), 'codex --no-daemon --model custom-model "<brief>"');
});

test("leaves out an effort the agent does not support", () => {
  assert.deepEqual(argv({ agent: "cursor", model: "auto", effort: "high" }), ["cursor-agent", "--model", "auto"]);
});

test("rejects unknown agents and quotes shell characters", () => {
  assert.throws(() => argv({ agent: "nope" }));
  assert.equal(command({ agent: "claude", model: "opus[1m];ls" }), "claude --model 'opus[1m];ls'");
  assert.equal(command({ agent: "claude", model: "a'b" }), "claude --model 'a'\\''b'");
});

test("accepts one-word models only", () => {
  for (const ok of ["", "opus", "opencode-go/glm-5.4"]) assert.ok(validModel(ok), ok);
  for (const bad of ["--yolo", "opus --yolo", " "]) assert.ok(!validModel(bad), bad);
});

test("reads model lists", () => {
  const cursor = "\x1b[2K\x1b[GLoading models…\n\x1b[2K\x1b[1A\x1b[2K\x1b[GAvailable models\n\nauto - Auto  (current, default)\ngpt-5.2 - GPT-5.2\n";
  assert.deepEqual(parseModels("cursor", cursor), ["auto", "gpt-5.2"]);
  assert.deepEqual(parseModels("opencode", "opencode/big-pickle\nsome notice here\n"), ["opencode/big-pickle"]);
});

const example = readFileSync(new URL("../../example/projects.yaml", import.meta.url), "utf8");

test("reads the example projects.yaml, with usable defaults", () => {
  const y = parseYamlMaps(example);
  for (const p of Object.values(y.projects)) assert.ok(p.path);
  for (const role of ["coordinator", "developer", "tester", "reviewer"]) {
    const d = y.defaults[role];
    assert.ok(AGENTS[d.agent].efforts.includes(d.effort), role);
  }
  assert.throws(() => parseYamlMaps("a:\n  - b"));
});

test("adds projects without touching the rest", () => {
  const one = addProject(example, { name: "shop", path: "~/Code/my shop", multi: true });
  assert.ok(one.startsWith(example.trimEnd()));
  assert.equal(parseYamlMaps(one).projects.shop.discovery.source, "git-submodules");
  assert.throws(() => addProject(one, { name: "shop", path: "~/x" }), /already exists/);
  assert.throws(() => addProject(example, { name: "x", path: "~/a #b" }), /can't be written/);
  assert.equal(parseYamlMaps(addProject("version: 1\n", { name: "a", path: "/a" })).projects.a.path, "/a");
  const middle = parseYamlMaps(addProject("projects:\n  a:\n    path: /a\n\nother:\n  k: v\n", { name: "b", path: "/b" }));
  assert.deepEqual([Object.keys(middle.projects), middle.other], [["a", "b"], { k: "v" }]);
});

test("merges private projects and starts a new file", () => {
  const local = addProject("", { name: "secret", path: "~/Code/secret" });
  assert.equal(local, 'projects:\n  secret:\n    path: "~/Code/secret"\n    type: repository\n');
  const base = parseYamlMaps(example);
  const merged = mergeMaps(base, { projects: { ...parseYamlMaps(local).projects, website: { max_parallel_workers: "1" } } });
  assert.deepEqual(Object.keys(merged.projects), ["website", "mobile-app", "secret"]);
  assert.deepEqual(merged.projects.website, { path: "~/Code/website", type: "repository", max_parallel_workers: "1" });
  assert.equal(base.projects.website.max_parallel_workers, undefined);
});

test("names projects and tasks", () => {
  assert.equal(projectName("/Users/me/My Shop/"), "my-shop");
  assert.equal(taskTitle("\n Fix it\nmore"), "Fix it");
  assert.equal(taskTitle("x".repeat(80)).length, 60);
  assert.equal(taskTitle("Title" + " ".repeat(60) + "\r\nbody"), "Title");
  assert.equal(tabName({ project: "alpha", title: "Legacy  \r" }), "alpha: Legacy");
});

test("reads task files, newest first, and shows broken ones", () => {
  const out = '\x1e/t/1.json\n{"title":"A","state":"done"}\n\x1e/t/2.json\n{oops';
  const [b, a] = parseTasks(out);
  assert.deepEqual([a.id, a.title, a.file], ["1", "A", "/t/1.json"]);
  assert.deepEqual([b.broken, b.state], [true, "approval"]);
  assert.deepEqual(parseTasks(""), []);
  assert.deepEqual([a.options, b.options], [[], []]);
  assert.deepEqual(parseTasks('\x1e/t/3.json\n{"title":"C","options":["Red",2," ","Blue"]}')[0].options, ["Red", "Blue"]);
});

test("a non-text note is unreadable and cannot match a question with no note", () => {
  const task = { title: "A", state: "approval", terminal: "t", options: ["Yes"] };
  for (const note of [null, false, 0, 7, ["Approve?"], { text: "Approve?" }]) {
    const raw = { ...task, note };
    const [parsed] = parseTasks(`\x1e/t/1.json\n${JSON.stringify(raw)}`);
    assert.equal(parsed.broken, true);
    assert.equal(typeof parsed.note, "string");
    assert.equal(parsed.terminal, undefined);
    assert.deepEqual(parsed.terminalUse, { terminal: "t", state: "approval" });
    assert.notEqual(question(raw), question(task));
    assert.notEqual(question(raw), question(parsed));
  }
});

test("a non-text note keeps only text terminal and machine IDs for shared use", () => {
  const read = (terminal, machine) => parseTasks(`\x1e/t/1.json\n${JSON.stringify({ title: "A", note: null, terminal, machine })}`)[0];
  for (const bad of [null, false, 7, ["t"], { toString: "invalid" }]) {
    assert.equal(read(bad, { id: "away" }).terminalUse, undefined);
    assert.deepEqual(read("t", bad).terminalUse, { terminal: "t" });
    assert.deepEqual(read("t", { id: bad }).terminalUse, { terminal: "t" });
    const parsed = read("t", { id: "away", name: bad });
    assert.equal(parsed.machine, undefined);
    assert.deepEqual(parsed.terminalUse, { terminal: "t", machine: { id: "away" } });
  }
});

test("uses empty text for a non-text project without losing the task or its question", () => {
  for (const project of [null, false, 0, 7, ["app"], { name: "app" }]) {
    const raw = { title: "A", project, state: "approval", note: "Proceed?" };
    const [parsed] = parseTasks(`\x1e/t/1.json\n${JSON.stringify(raw)}`);
    assert.equal(parsed.project, "");
    assert.equal(parsed.title, raw.title);
    assert.equal(question(parsed), question(raw));
  }
});

test("keeps text and missing fields intact beside an unreadable task", () => {
  const [legacy, empty, valid, bad] = parseTasks(
    '\x1e/t/1.json\n{"title":"A","note":{}}' +
    '\x1e/t/2.json\n{"title":"B","note":" Q? ","project":" My app "}' +
    '\x1e/t/3.json\n{"title":"C","note":"","project":""}' +
    '\x1e/t/4.json\n{"title":"D"}'
  );
  assert.equal(bad.broken, true);
  assert.deepEqual([valid.note, valid.project], [" Q? ", " My app "]);
  assert.deepEqual([empty.note, empty.project], ["", ""]);
  assert.deepEqual([legacy.title, legacy.note, legacy.project], ["D", undefined, undefined]);
  assert.equal(question(legacy), question(empty));
});

test("orders completed tasks by finish time and labels it", () => {
  const a = { id: "a", created: "2026-01-01T00:00:00Z", finished: "2026-01-05T00:00:00Z" };
  const b = { id: "b", created: "2026-01-02T00:00:00Z", finished: "2026-01-03T00:00:00Z" };
  const c = { id: "c", created: "2026-01-04T00:00:00Z" };
  assert.deepEqual([b, c, a, { id: "d" }].sort(byFinished).map((t) => t.id), ["a", "c", "b", "d"]);
  assert.equal(timeLabel(new Date(2026, 0, 5, 9, 7).toISOString()), "5 Jan 2026, 09:07");
  assert.equal(timeLabel(undefined), "");
  assert.equal(timeLabel("soon"), "");
});

test("finds a blocked live terminal anywhere below a task's own", () => {
  const t = (address, parent, status = "working", state = "live") => ({ address, parent, status, state });
  const find = (...list) => blockedWorker("t1", [t("t1", undefined, "blocked"), ...list])?.address;
  assert.equal(find(), undefined);
  assert.equal(find(t("t2", "t1")), undefined);
  assert.equal(find(t("t2", "t1", "blocked")), "t2");
  assert.equal(find(t("t3", "t2", "blocked"), t("t2", "t1")), "t3");
  // Another tree, a finished one, and a parent on another computer.
  assert.equal(find(t("t8", undefined), t("t9", "t8", "blocked")), undefined);
  assert.equal(find(t("t2", "t1", "blocked", "finished")), undefined);
  assert.equal(find(t("box/t2", "box/t1", "blocked")), undefined);
  // A cycle of parents ends, and never gives the task's own terminal.
  assert.equal(blockedWorker("t1", [t("t1", "t2", "blocked"), t("t2", "t1")]), undefined);
});

test("places a task with a waiting worker", () => {
  const at = (state, status, together) => placeTask({ state }, { state: "live", status }, undefined, together, false, "t2");
  const waits = { page: "approval", label: "Worker waiting for you", worker: "t2" };
  for (const status of ["working", "idle", "done", undefined]) assert.deepEqual(at("running", status), waits);
  assert.deepEqual(at("approval", "working"), waits);
  // The coordinator's own question, prompt, or error comes first.
  assert.ok(at("approval", "idle").canReply);
  assert.ok(at("approval", "working", true).canReply);
  assert.equal(at("running", "blocked").label, "Waiting for you");
  assert.equal(at("running", "error").label, "Agent error");
  assert.equal(at("done", "working").page, "done");
  assert.equal(placeTask({ state: "running" }, { state: "finished" }, undefined, false, false, "t2").label, "Stopped");
  assert.equal(placeTask({ state: "running" }, undefined, "Studio", false, false, "t2").page, "running");
});

test("places tasks by file state and live terminal", () => {
  const at = (state, status) => placeTask({ state }, status && { state: "live", status });
  assert.equal(at("done").page, "done");
  assert.equal(at("running", "working").label, "Working");
  assert.equal(at("running", "blocked").page, "approval");
  assert.equal(at("approval", "done").page, "approval");
  assert.equal(at("approval").page, "approval");
  assert.ok(at("approval", "idle").canReply);
  assert.ok(!at("approval").canReply);
  assert.deepEqual(at("running", "error"), { page: "approval", label: "Agent error" });
  // A permission prompt in the terminal must be answered there.
  assert.ok(!at("approval", "blocked").canReply);
  assert.equal(at("approval", "working").page, "running");
  assert.deepEqual(at("running"), { page: "running", label: "Unknown" });
  assert.deepEqual(placeTask({ state: "approval" }, { state: "other" }), { page: "approval", label: "Unknown" });
  assert.equal(placeTask({ state: "running" }, undefined, null, false, true).label, "Starting");
  assert.deepEqual(placeTask({ state: "approval" }, { state: "finished" }), { page: "approval", label: "Stopped", stopped: true });
  assert.ok(placeTask({ state: "running" }, { state: "finished" }).stopped);
});

test("a live idle or done terminal marks a running task idle", () => {
  const at = (state, status) => placeTask({ state }, status && { state: "live", status });
  assert.deepEqual(at("running", "idle"), { page: "running", label: "Idle", idle: true });
  assert.deepEqual(at("running", "done"), { page: "running", label: "Idle", idle: true });
  assert.deepEqual(at("running", "working"), { page: "running", label: "Working" });
  assert.deepEqual(at("approval", "idle"), { page: "approval", label: "Needs approval", canReply: true });
  assert.deepEqual(at("approval", "done"), { page: "approval", label: "Needs approval", canReply: true });
  // The new key stays off every other branch, including a live terminal with no status.
  assert.deepEqual(at("running"), { page: "running", label: "Unknown" });
  assert.deepEqual(placeTask({ state: "running" }, { state: "live" }), { page: "running", label: "Unknown" });
  assert.deepEqual(at("running", "blocked"), { page: "approval", label: "Waiting for you" });
  assert.deepEqual(at("running", "error"), { page: "approval", label: "Agent error" });
  assert.deepEqual(placeTask({ state: "running" }, { state: "finished" }), { page: "running", label: "Stopped", stopped: true });
  assert.deepEqual(placeTask({ state: "running" }, undefined, null, false, true), { page: "running", label: "Starting" });
  assert.deepEqual(placeTask({ state: "running" }, { state: "live", status: "idle" }, "Studio"), { page: "running", label: "On Studio" });
  assert.deepEqual(at("done", "idle"), { page: "done", label: "Completed" });
  assert.deepEqual(at("failed", "idle"), { page: "failed", label: "Failed" });
});

test("a shell left behind, or a terminal Herdr no longer lists, is gone", () => {
  const shell = { state: "live", program: { key: "shell", shell: true, agent: false } };
  // Only a shell in the foreground says the agent's process is gone; a null
  // status alone does not, because a starting or a quiet agent shows null too.
  assert.deepEqual(placeTask({ state: "running" }, shell), { page: "running", label: "Unknown", gone: true });
  assert.deepEqual(placeTask({ state: "running" }, { state: "live", program: { key: "claude", shell: false, agent: true } }), { page: "running", label: "Unknown" });
  // A status the agent itself reported still decides where the task belongs.
  assert.deepEqual(placeTask({ state: "running" }, { ...shell, status: "working" }), { page: "running", label: "Working" });
  assert.deepEqual(placeTask({ state: "running" }, { ...shell, status: "idle" }), { page: "running", label: "Idle", idle: true });
  // `gone`: Herdr confirmed the terminal is gone, live or finished.
  assert.deepEqual(placeTask({ state: "running" }, undefined, undefined, false, false, undefined, true), { page: "running", label: "Unknown", gone: true });
  assert.deepEqual(placeTask({ state: "running" }, undefined, undefined, false, false, undefined, false), { page: "running", label: "Unknown" });
  // A start still waits for its tab, and Herdr's own finished state still wins.
  assert.deepEqual(placeTask({ state: "running" }, undefined, null, false, true, undefined, true), { page: "running", label: "Starting" });
  assert.deepEqual(placeTask({ state: "running" }, { state: "finished" }, undefined, false, false, undefined, true), { page: "running", label: "Stopped", stopped: true });
});

test("a failed task stays failed whatever its terminal does", () => {
  const terminals = [undefined, { state: "finished" }, { state: "other" }, ...["working", "idle", "done", "blocked", "error"].map((status) => ({ state: "live", status }))];
  for (const terminal of terminals) {
    for (const together of [false, true]) {
      // A worker that shows a prompt does not move it either.
      for (const worker of [undefined, "t2"]) assert.deepEqual(placeTask({ state: "failed" }, terminal, undefined, together, true, worker), { page: "failed", label: "Failed" });
    }
    assert.deepEqual(placeTask({ state: "failed" }, terminal, "Studio"), { page: "failed", label: "On Studio" });
  }
  const c = { agent: "claude" };
  const m = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json" });
  assert.match(m, /"failed" when you cannot finish it and no answer from the user would let it go on/);
  assert.match(m, /checkpoint too.*usage limit, or a stopped worker is not a failure/);
});

test("quotes what was approved", () => {
  assert.match(approval({ title: "T", note: "Push fix/1" }), /^Approved: "Push fix\/1"\./);
  assert.match(chosen({ note: "Color?" }, "Red"), /^Chosen: "Red", for: "Color\?"\./);
  assert.match(chosen({ note: "" }, "Red"), /^Chosen: "Red"\./);
  assert.match(approval({ title: "T", note: "" }), /^Approved: "T"\./);
});

test("writes the coordinator's first message", () => {
  const c = { agent: "claude", model: "sonnet", effort: "medium" };
  const m = message({ task: " Fix it\nnow ", project: "shop", developer: c, tester: { ...c, model: "haiku" }, reviewer: { ...c, model: "opus" }, workers: 2, file: "/t/1.json" });
  assert.match(m, /^Project: shop\nDeveloper command: claude --model sonnet --effort medium "<brief>"\nTester command: claude --model haiku --effort medium "<brief>"\nReviewer command: claude --model opus --effort medium "<brief>"\nMax parallel workers: 2\nTask file: \/t\/1\.json\n/);
  assert.ok(!m.includes("private"));
  assert.match(message({ task: "x", project: "s", isPrivate: true, developer: c, tester: c, reviewer: c, workers: 1, file: "/f" }), /This project is private/);
  assert.ok(m.includes("Checkpoint file: /t/1/checkpoint.md\nWorker briefs: /t/1/brief-<worker>.md\n") && m.includes("/t/1/<worker>.md"));
  const old = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json", resumed: true, flat: true });
  assert.ok(old.includes("Checkpoint file: /t/1.md\n") && old.includes("/t/1.<worker>.md") && !old.includes("brief-<"));
  assert.ok(!m.includes("take over") && !m.includes("fallback:"));
  const again = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, fallbacks: { tester: { agent: "opencode" } }, workers: 1, file: "/t/1.json", resumed: true });
  assert.match(again, /^You take over a task/);
  assert.match(again, /do not carry over/);
  assert.match(again, /\nTester fallback: opencode mini --prompt "<brief>"\n/);
  assert.deepEqual([checkpointFile("/a.json/1.json"), checkpointFile("/a.json/1.json", true)], ["/a.json/1/checkpoint.md", "/a.json/1.md"]);
  assert.ok(m.endsWith("\n\nTask:\nFix it\nnow"));
});

test("the message of each mode: Task is unchanged, Ask and Plan add their rule before the task", () => {
  const c = { agent: "claude" };
  const base = { task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json" };
  for (const resumed of [false, true]) {
    const plain = message({ ...base, resumed });
    assert.ok(!plain.includes("Mode:"));
    for (const mode of ["task", undefined, null, "", "Ask", "__proto__", "toString", 1, ["ask"], { toString: 1, valueOf: 1 }]) assert.equal(message({ ...base, resumed, mode }), plain);
    for (const mode of ["ask", "plan"]) assert.equal(message({ ...base, resumed, mode }), plain.replace("\n\nTask:\n", `\n\n${MODES[mode].rule}\n\nTask:\n`));
  }
  assert.match(MODES.ask.rule, /Change, commit, and push nothing .* no developers or other workers that change files.*under "Answer".*name that file.*"done".*overrides anything above about worktrees, pushes, or pull requests/);
  assert.match(MODES.plan.rule, /Until the user approves your plan, change no project files, create no branches, commit and push nothing, and start no developers\..*under "Plan".*"state" to "approval".*previous agent does not count/);
});

test("a project's own defaults come before the general ones", () => {
  const y = `${example}    defaults:\n      developer:\n        agent: opencode\n      tester:\n        effort: high\n`;
  const { roles } = projectDefaults(parseYamlMaps(y), "mobile-app");
  // Another agent does not inherit the general model.
  assert.deepEqual(roles.developer, { agent: "opencode", model: "", effort: "" });
  assert.deepEqual(roles.tester, { agent: "claude", model: "sonnet", effort: "high" });
  assert.deepEqual(roles.coordinator, projectDefaults(parseYamlMaps(y), "website").roles.coordinator);
  assert.throws(() => projectDefaults(parseYamlMaps(y.replaceAll("opencode", "nope")), "mobile-app"), /mobile-app\.defaults\.developer\.agent/);
});

test("removes a project and keeps the rest of the file byte for byte", () => {
  const text = "# note\ndefaults:\n  coordinator:\n    agent: claude\n\nprojects:\n  a:\n    path: /a # keep\n  b:\n    defaults:\n      tester:\n        agent: hermes\n    path: /b\n\nother:\n  k: v\n";
  assert.equal(removeProject(text, "a"), "# note\ndefaults:\n  coordinator:\n    agent: claude\n\nprojects:\n  b:\n    defaults:\n      tester:\n        agent: hermes\n    path: /b\n\nother:\n  k: v\n");
  assert.equal(removeProject(text, "b"), "# note\ndefaults:\n  coordinator:\n    agent: claude\n\nprojects:\n  a:\n    path: /a # keep\n\nother:\n  k: v\n");
  // Absent, or a bare map, is untouched; an empty map is what is left.
  assert.equal(removeProject(text, "missing"), text);
  assert.equal(removeProject("projects:\n  a:\n", "a"), "projects:\n");
  assert.deepEqual(parseYamlMaps(removeProject(example, "website")), { ...parseYamlMaps(example), projects: { "mobile-app": parseYamlMaps(example).projects["mobile-app"] } });
});

test("marks and clears removed projects in the local file", () => {
  const local = 'projects:\n  secret:\n    path: "~/Code/secret"\n    type: repository\n';
  const marked = addRemoved(local, "secret");
  assert.equal(marked, `${local}\nremoved:\n  secret:\n`);
  assert.deepEqual(parseYamlMaps(marked), { projects: { secret: { path: "~/Code/secret", type: "repository" } }, removed: { secret: {} } });
  assert.equal(addRemoved(marked, "secret"), marked);
  const two = addRemoved(marked, "other");
  assert.deepEqual(Object.keys(parseYamlMaps(two).removed), ["secret", "other"]);
  assert.deepEqual(parseYamlMaps(two).projects, { secret: { path: "~/Code/secret", type: "repository" } });
  assert.equal(removeRemoved(two, "secret"), `${local}\nremoved:\n\n  other:\n`);
  assert.equal(removeRemoved(local, "secret"), local);
  assert.equal(addRemoved("", "gone"), "removed:\n  gone:\n");
  assert.equal(removeRemoved("removed:\n  gone:\n", "gone"), "removed:\n");
});

test("removing and marking leave unrelated bytes exactly as they were", () => {
  const sibling = "  keep:  \n    path: /k  \n";
  const text = "\n# lead\nprojects:\n  gone:\n    path: /g\n" + sibling + "\nother:\n  k: v\n\n";
  assert.equal(removeProject(text, "gone"), "\n# lead\nprojects:\n" + sibling + "\nother:\n  k: v\n\n");
  assert.equal(removeProject("projects:\n  gone:\n    path: /g\n  keep:\n    path: /k", "gone"), "projects:\n  keep:\n    path: /k");
  const crlf = "\r\nprojects:\r\n  gone:\r\n    path: /g\r\n  keep:\r\n    path: /k  \r\n";
  assert.equal(removeProject(crlf, "gone"), "\r\nprojects:\r\n  keep:\r\n    path: /k  \r\n");

  // Adding a marker keeps trailing spaces, CRLF, and whether the file ends in a newline.
  const local = "projects:\n  keep:  \n    path: /k\n";
  assert.equal(addRemoved(local, "gone"), "projects:\n  keep:  \n    path: /k\n\nremoved:\n  gone:\n");
  const localCrlf = "projects:\r\n  keep:  \r\n    path: /k\r\n";
  assert.equal(addRemoved(localCrlf, "gone"), "projects:\r\n  keep:  \r\n    path: /k\r\n\r\nremoved:\r\n  gone:\r\n");
  const noNewline = "projects:\r\n  keep:  \r\n    path: /k";
  assert.equal(addRemoved(noNewline, "gone"), "projects:\r\n  keep:  \r\n    path: /k\r\n\r\nremoved:\r\n  gone:");
  assert.equal(addRemoved("projects:\n  keep:  \n    path: /k", "gone"), "projects:\n  keep:  \n    path: /k\n\nremoved:\n  gone:");

  // Clearing a marker with an inline comment keeps the rest, including its sibling's spaces.
  const marked = "projects:\n  keep:  \n    path: /k\n\nremoved:\n  gone: # re-added\n  other:  \n\n";
  assert.equal(removeRemoved(marked, "gone"), "projects:\n  keep:  \n    path: /k\n\nremoved:\n  other:  \n\n");
  assert.equal(removeRemoved("removed:\r\n  gone: # x\r\n  keep:  \r\n", "gone"), "removed:\r\n  keep:  \r\n");
  assert.equal(removeRemoved("removed:\n  gone:\n  keep:", "gone"), "removed:\n  keep:");
});

test("Workers can read shared roles and fallbacks independently while normal reads stay strict", () => {
  const registry = parseYamlMaps(example);
  registry.projects["mobile-app"].defaults = {
    developer: { agent: "unknown", fallback: { agent: "hermes" } },
    tester: { fallback: { effort: "low" } },
  };
  assert.throws(() => projectDefaults(registry, "mobile-app"), /developer\.agent/);
  const { roles, fallbacks } = projectDefaults(registry, "mobile-app", { skipUnreadable: true });
  assert.ok(!Object.hasOwn(roles, "developer"));
  assert.equal(fallbacks.developer.agent, "hermes");
  assert.equal(roles.tester.agent, "claude");
  assert.ok(!Object.hasOwn(fallbacks, "tester"));
});

test("general worker reads and saves ignore projects named null or undefined", () => {
  for (const selector of [null, undefined]) {
    const name = String(selector);
    const text = `${example}  ${name}:\n    defaults:\n      developer:\n        agent: codex\n        fallback:\n          agent: cursor\n`;
    const registry = parseYamlMaps(text);
    const general = projectDefaults(registry, selector);
    assert.deepEqual(general, projectDefaults(parseYamlMaps(example), null));
    const project = projectDefaults(registry, name);
    assert.equal(project.roles.developer.agent, "codex");
    assert.equal(project.fallbacks.developer.agent, "cursor");

    general.roles.developer.model = "custom";
    general.fallbacks.developer = { agent: "hermes", model: "", effort: "low" };
    const saved = parseYamlMaps(saveWorkerDefaults(text, general.roles, general.fallbacks));
    assert.deepEqual(projectDefaults(saved, selector), general);
    assert.deepEqual(projectDefaults(saved, name), project);
    assert.deepEqual(saved.projects, registry.projects);
  }
});

test("general worker choices and optional fallbacks roundtrip for all roles", () => {
  const roles = {
    coordinator: { agent: "codex", model: "custom", effort: "" },
    developer: { agent: "hermes", model: "a/b:free", effort: "ultra" },
    tester: { agent: "cursor", model: "", effort: "" },
    reviewer: { agent: "claude", model: "opus[1m]", effort: "max" },
    maintainer: { agent: "claude", model: "haiku", effort: "" },
  };
  const original = projectDefaults(parseYamlMaps(example), null);
  const once = saveWorkerDefaults(example, roles, original.roles);
  assert.deepEqual(projectDefaults(parseYamlMaps(once), null), { roles, fallbacks: original.roles });
  assert.equal(saveWorkerDefaults(once, roles, original.roles), once);

  const fallbacks = { developer: roles.tester, tester: roles.developer };
  const changed = saveWorkerDefaults(once, original.roles, fallbacks);
  assert.deepEqual(projectDefaults(parseYamlMaps(changed), null), { roles: original.roles, fallbacks });
  const cleared = saveWorkerDefaults(changed, roles, {});
  assert.deepEqual(projectDefaults(parseYamlMaps(cleared), null), { roles, fallbacks: {} });
  assert.doesNotMatch(cleared, /^ +$/m);
  assert.equal(saveWorkerDefaults(saveWorkerDefaults(example, original.roles, roles), original.roles, {}), example);
});

test("editing workers preserves comments, unrelated defaults and project overrides byte for byte", () => {
  const text = `version: 1
defaults: # shared
   maintainer:
      agent: claude
      model: keep # untouched
   developer:
      agent: claude # primary
      model: old # model note
      effort: high
      settings:
         agent: keep
      fallback: # backup
         agent: hermes
         # keep this note
         effort: low
   reviewer:
      agent: codex
   tester:
      agent: cursor
   coordinator:
      agent: gemini
   max_parallel_workers: 3

projects:
  demo:
    defaults:
      developer:
        agent: claude
        fallback:
          agent: cursor
    path: /demo # local
# end`.replaceAll("\n", "\r\n").replace("projects:\r\n", "projects:\n");
  const { roles, fallbacks } = projectDefaults(parseYamlMaps(text), null);
  assert.equal(saveWorkerDefaults(text, roles, fallbacks), text);
  roles.developer = { agent: "opencode", model: "", effort: "" };
  const saved = saveWorkerDefaults(text, roles, {});
  assert.equal(saved, text.replace("claude # primary", '"opencode" # primary').replace("model: old ", "")
    .replace("      effort: high\r\n", "").replace("fallback: ", "")
    .replace("         agent: hermes\r\n", "").replace("         effort: low\r\n", ""));
  const added = saveWorkerDefaults(saved, roles, { reviewer: fallbacks.developer });
  assert.deepEqual(projectDefaults(parseYamlMaps(added), null), { roles, fallbacks: { reviewer: fallbacks.developer } });
  assert.equal(saveWorkerDefaults(added, roles, {}), saved);
});

test("a disabled effort can stay only on its original worker or fallback", () => {
  const text = example.replace("agent: claude", "agent: codex")
    .replace("effort: high", "effort: high # saved earlier\n    fallback:\n      agent: cursor\n      effort: low");
  const { roles, fallbacks } = projectDefaults(parseYamlMaps(text), null);
  roles.developer.model = "custom";
  assert.equal(saveWorkerDefaults(text, roles, fallbacks), text.replace("model: sonnet", 'model: "custom"'));
  const changed = { ...roles.coordinator, effort: "low" };
  assert.throws(() => saveWorkerDefaults(text, { ...roles, coordinator: changed }, fallbacks), /coordinator\.effort/);
  assert.throws(() => saveWorkerDefaults(text, { ...roles, tester: roles.coordinator }, fallbacks), /tester\.effort/);
  assert.throws(() => saveWorkerDefaults(text, roles, { coordinator: changed }), /coordinator\.fallback\.effort/);
  assert.throws(() => saveWorkerDefaults(text, roles, { coordinator: { ...fallbacks.coordinator, effort: "high" } }), /coordinator\.fallback\.effort/);
  roles.coordinator.effort = "";
  fallbacks.coordinator.effort = "";
  const cleared = saveWorkerDefaults(text, roles, fallbacks);
  assert.deepEqual(projectDefaults(parseYamlMaps(cleared), null), { roles, fallbacks });
});

test("worker saves reject invalid agents, models, efforts and ambiguous YAML", () => {
  const { roles } = projectDefaults(parseYamlMaps(example), null);
  for (const bad of [
    { agent: "missing" }, { agent: "constructor" }, { agent: ["claude"] },
    { agent: "codex", effort: "high" }, { agent: "claude", effort: "ultra" },
    ...["--flag", "two words", "x\nother:", 'x"y', "x\\n", "x\0", "\uffff", 1].map((model) => ({ agent: "claude", model })),
  ]) {
    assert.throws(() => saveWorkerDefaults(example, { ...roles, tester: bad }, {}), /tester\./);
    assert.throws(() => saveWorkerDefaults(example, roles, { tester: bad }), /tester\.fallback\./);
  }
  assert.throws(() => saveWorkerDefaults(example, {}, {}));
  assert.throws(() => saveWorkerDefaults(example, roles, null));
  assert.throws(() => saveWorkerDefaults(example, roles, { typo: roles.tester }));
  assert.throws(() => saveWorkerDefaults("projects:\n", roles, {}));
  assert.throws(() => saveWorkerDefaults(example.replace("model: opus", "model: a\n    model: b"), roles, {}));
  assert.throws(() => saveWorkerDefaults(example.replace("model: opus", "model:\n      keep: yes"), roles, {}));
});

test("saves project defaults and keeps the rest of the file", () => {
  const { roles } = projectDefaults(parseYamlMaps(example), "website");
  const mine = {
    ...roles,
    coordinator: { agent: "codex", model: "custom-model", effort: "" },
    developer: { agent: "opencode", model: "a/b:free", effort: "" },
    resume: { agent: "claude" },
  };
  for (const name of ["website", "mobile-app"]) {
    const once = saveDefaults(example, name, mine);
    const y = parseYamlMaps(once);
    assert.ok(sameRoles(projectDefaults(y, name).roles, mine));
    const other = name === "website" ? "mobile-app" : "website";
    assert.deepEqual(y.projects[other], parseYamlMaps(example).projects[other]);
    assert.deepEqual(y.defaults, parseYamlMaps(example).defaults);
    // Saving again replaces the block; every original line stays.
    assert.equal(saveDefaults(once, name, mine), once);
    for (const line of example.split("\n")) assert.ok(once.includes(line));
    assert.ok(sameRoles(projectDefaults(parseYamlMaps(saveDefaults(once, name, roles)), name).roles, roles));
  }
  const kept = `projects:\n  a:\n    defaults:\n      tester:\n        agent: claude\n        fallback:\n          agent: hermes\n    path: /a # note\n\n# end\nother:\n  k: v\n`;
  const saved = parseYamlMaps(saveDefaults(kept, "a", roles));
  assert.equal(saved.projects.a.defaults.tester.fallback.agent, "hermes");
  assert.equal(saved.other.k, "v");
  assert.throws(() => saveDefaults(example, "missing", roles), /not in this file/);
});

test("a task on another computer can only be resumed here", () => {
  // Even when a terminal here has the same address.
  for (const terminal of [undefined, { state: "live", status: "idle" }]) {
    assert.deepEqual(placeTask({ state: "approval" }, terminal, "Studio"), { page: "approval", label: "On Studio" });
    assert.deepEqual(placeTask({ state: "running" }, terminal, "Studio"), { page: "running", label: "On Studio" });
  }
  assert.equal(placeTask({ state: "done" }, undefined, "Studio").page, "done");
  const c = { agent: "claude" };
  const m = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json", resumed: true, elsewhere: "Studio" });
  assert.match(m, /another computer, Studio\. Its worktrees are not here: fetch the branch named in the checkpoint and make a new worktree\. If the remote/);
  // Ask and Plan may have no branch yet; an approved plan under way has one.
  for (const mode of ["ask", "plan"]) {
    const other = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json", resumed: true, elsewhere: "Studio", mode });
    assert.match(other, /not here: if the checkpoint names a branch, fetch it and make a new worktree\. If the remote does not have that branch, stop and ask the user to push it there\./);
    assert.ok(!other.includes("fetch the branch named"));
  }
});

test("names a task file by time and first words", () => {
  const at = new Date("2026-01-02T03:04:05.006Z");
  assert.equal(taskId(at, "Fix the café's cart: it's empty!\nMore"), "20260102030405006-fix-the-cafe-s-cart-it-s-empty");
  assert.equal(taskId(at, "Perbaiki tampilan daftar pesanan supaya mudah dibaca"), "20260102030405006-perbaiki-tampilan-daftar-pesanan-supaya");
  assert.equal(taskId(at, "../../etc/x.json"), "20260102030405006-etc-x-json");
  assert.equal(taskId(at, "修复"), "20260102030405006");
  assert.equal(taskId(at, "a".repeat(90)).length, 58);
});

test("takes a project's folder out and puts another in", () => {
  const block = projectBlocks("projects:\n  a:\n    type: repository\n    path: /one\n    discovery:\n      path: kept\n").get("a");
  assert.deepEqual(withoutPath(block), ["  a:", "    type: repository", "    discovery:", "      path: kept"]);
  const y = parseYamlMaps(addBlocks("", new Map([["a", withPath(withoutPath(block), "~/my two")]])));
  assert.deepEqual(y.projects.a, { path: "~/my two", type: "repository", discovery: { path: "kept" } });
  assert.deepEqual(withPath(withoutPath(["  b:", "    path: /x"]), "/y"), ["  b:", '    path: "/y"']);
});

test("counts completed tasks for each of the last days", () => {
  const at = (day, hour, minute = 0) => new Date(2026, 2, day, hour, minute).toISOString();
  const done = [{ finished: at(10, 0) }, { finished: at(10, 23, 59) }, { finished: at(9, 23, 59) }, { created: at(4, 8) }, { finished: at(3, 23, 59) }, { finished: at(11, 0) }, {}];
  const days = perDay(done, new Date(2026, 2, 10, 15).getTime());
  assert.deepEqual(days.map((d) => d.count), [1, 0, 0, 0, 0, 1, 2]);
  assert.deepEqual(days.map((d) => new Date(d.day).getDate()), [4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(perDay([], Date.now(), 3).map((d) => d.count), [0, 0, 0]);
});

test("an answer names its task, and a question is its note and options", () => {
  const [a, b] = ["1-a", "2-b"].map((id) => ({ id, title: "Same", note: "Push?" }));
  for (const say of [approval, (t) => chosen(t, "Yes"), (t) => replied(t, "yes")]) {
    assert.notEqual(say(a), say(b));
    assert.match(say(b), /Task: "Same" \(2-b\)\./);
  }
  assert.match(approval(a), /^Approved: "Push\?"\. This covers only what is quoted\./);
  const q = { state: "approval", note: "Q", options: ["A", "B"] };
  assert.equal(question(q), question({ ...q, options: ["A", "", 3, "B"], title: "other" }));
  for (const other of [{ note: "Q2" }, { options: ["A"] }, { state: "running" }]) assert.notEqual(question(q), question({ ...q, ...other }));
});

test("names images after their task and tells the coordinator where they are", () => {
  assert.deepEqual(["/a/B c.PNG", "x.jpeg", "x.heic", "png", "x.png.sh"].map(isImage), [true, true, false, false, false]);
  assert.equal(imageName("1-fix", 2, "/a/Screen.shot.JPG"), "1-fix/image-2.jpg");
  const c = { agent: "claude" };
  const base = { task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1-fix.json" };
  assert.match(message({ ...base, images: ["1-fix.image-1.png"] }), /\nx\n\nImages that belong[^\n]*needs\.\n- \/t\/1-fix\.image-1\.png$/);
  assert.match(message({ ...base, images: ["1-fix/image-1.png"], resumed: true, elsewhere: "Studio" }), /were not synced[\s\S]*\n- \/t\/1-fix\/image-1\.png$/);
  // Only this task's own images.
  for (const bad of ["a.png", "1.image-1.png", "1-fix/../2/image-1.png", "1-fix/image-1.png/x", "1-fix/image-x.png", "1-fix.image-1.txt", "/t/1-fix.image-1.png"]) assert.ok(!message({ ...base, images: [bad] }).includes("Images"), bad);
  assert.ok(!message(base).includes("Images"));
});

test("names the agents of a task once, coordinator first", () => {
  const roles = { reviewer: { agent: "claude", model: "opus" }, developer: { agent: "opencode" }, coordinator: { agent: "claude" }, tester: { agent: "../x" } };
  assert.deepEqual(taskAgents({ roles }), [{ agent: "claude", roles: ["Coordinator", "Reviewer (opus)"] }, { agent: "opencode", roles: ["Developer"] }]);
  assert.deepEqual(["claude-code", "cursor-agent", "opencode", "vim", "toString", null, undefined].map((app) => taskAgents({}, app)[0]?.agent), ["claude", "cursor", "opencode", undefined, undefined, undefined, undefined]);
  // What was chosen counts, not what runs in the terminal by now.
  assert.equal(taskAgents({ roles }, "cursor")[0].agent, "claude");
  // Without a valid coordinator the terminal's app is it, also beside workers.
  for (const coordinator of [undefined, { agent: "vim" }]) {
    const workers = { coordinator, developer: { agent: "opencode" } };
    assert.deepEqual(taskAgents({ roles: workers }, "claude-code"), [{ agent: "claude", roles: ["Coordinator"] }, { agent: "opencode", roles: ["Developer"] }]);
    assert.deepEqual(taskAgents({ roles: workers }, "opencode"), [{ agent: "opencode", roles: ["Coordinator", "Developer"] }]);
    assert.deepEqual(taskAgents({ roles: workers }, "vim"), [{ agent: "opencode", roles: ["Developer"] }]);
  }
});

test("an agent or model that is not text is left out of a task's agents", () => {
  const developer = { agent: "opencode" };
  const without = [{ agent: "claude", roles: ["Coordinator"] }, { agent: "opencode", roles: ["Developer"] }];
  for (const odd of [{ toString: 1 }, [{ toString: 1 }], ["claude"]]) {
    assert.deepEqual(taskAgents({ roles: { coordinator: { agent: odd }, developer } }, "claude-code"), without);
    assert.deepEqual(taskAgents({ roles: { coordinator: { agent: "claude", model: odd }, developer } }), without);
    assert.deepEqual(taskAgents({ roles: { coordinator: { agent: odd } } }), []);
  }
});

test("the models of each agent are listed once, in role order", () => {
  const roles = { maintainer: { agent: "claude", model: "haiku" }, reviewer: { agent: "claude", model: "opus" }, tester: { agent: "claude", model: "sonnet" }, developer: { agent: "codex", model: " a\n b " }, coordinator: { agent: "claude", model: "opus" } };
  assert.deepEqual([...agentModels({ roles })], [["claude", "opus, sonnet, haiku"], ["codex", "a b"]]);
  for (const model of [undefined, "", " \n ", 5, { toString: 1 }, ["opus"]]) assert.deepEqual([...agentModels({ roles: { coordinator: { agent: "claude", model } } })], []);
  for (const agent of [undefined, "vim", "toString", ["claude"], { toString: 1 }]) assert.deepEqual([...agentModels({ roles: { coordinator: { agent, model: "opus" } } })], []);
  for (const odd of [undefined, null, "x", { coordinator: null }]) assert.deepEqual([...agentModels({ roles: odd })], []);
});

const NOW = Date.parse("2026-06-15T00:00:00Z");
const ago = (days, ms = 0) => new Date(NOW - days * 86400000 - ms).toISOString();

test("archives only tasks completed more than 30 days ago, by the UTC month", () => {
  const month = (finished, state = "done") => archiveMonth({ state, finished }, NOW);
  assert.equal(month(ago(30)), null);
  assert.equal(month(ago(30, 1)), "2026-05");
  assert.equal(month("2026-03-31T23:59:59.999Z"), "2026-03");
  assert.equal(month("2026-04-01T00:00:00Z"), "2026-04");
  assert.equal(month("2026-04-01T01:00:00+02:00"), "2026-03");
  for (const bad of [undefined, "", "soon", 5, null]) assert.equal(month(bad), null);
  assert.equal(month(ago(99), "running"), null);
  assert.equal(month(ago(99), "failed"), null);
});

// A real folder, and the same programs the app runs.
function box(t) {
  const root = mkdtempSync(join(tmpdir(), "task-archive-"));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, "tasks"));
  const at = (path) => join(root, "tasks", path);
  const io = {
    exec: (command, args) => new Promise((done) => execFile(command, args, (e, stdout, stderr) => done({ code: e ? e.code ?? 1 : 0, stdout, stderr }))),
    read: async (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
  };
  const put = (path, value = path) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), typeof value === "string" ? value : JSON.stringify(value));
  };
  const old = { title: "t", state: "done", finished: "2026-03-05T00:00:00Z" };
  const run = (more) => archiveTasks(io, { folder: root, state: join(root, "state", "x"), me: "a", isLive: () => false, now: NOW, ...more });
  const list = () => readdirSync(join(root, "tasks"), { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => join(e.parentPath, e.name).slice(root.length + 7)).sort();
  return { root, at, io, put, old, run, list };
}
const OF_ONE = ["1.json", "1.md", "1.dev.md", "1.image-1.png", "1/checkpoint.md", "1/image-1.png", "1/brief-dev.md"];

test("a path belongs to its task, not to another name that starts with the same text", () => {
  const ids = ["1", "1-fix", "1.x"];
  for (const path of ["tasks/1.json", "tasks/1.md", "tasks/1.dev.md", "tasks/1.image-1.png", "tasks/1/checkpoint.md", "tasks/1/image-1.png"]) assert.ok(belongsTo(path, "tasks/1.json", ids), path);
  for (const path of ["tasks/1.x.json", "tasks/1.x.md", "tasks/1.notes.txt", "tasks/1-fix.json", "tasks/1-fix.md"]) assert.equal(belongsTo(path, "tasks/1.json", ids), false, path);
});

test("moves a task with all its files, and no other task's", async (t) => {
  const b = box(t);
  b.put("1.json", b.old);
  for (const f of OF_ONE.slice(1)) b.put(f);
  const others = ["1-fix.json", "1-fix.md", "1-fix.image-1.png", "1-fix/checkpoint.md", "1.x.json", "1.x.md", "1.x.image-1.png", "1.notes.txt", "projects.yaml"];
  for (const f of others) b.put(f, f.endsWith(".json") ? { title: "t", state: "running" } : f);
  assert.equal(await b.run(), true);
  assert.deepEqual(b.list(), [...others, ...OF_ONE.map((f) => `archive/2026-03/${f}`)].sort());
});

test("skips every task that must stay", async (t) => {
  const b = box(t);
  const stay = {
    recent: { ...b.old, finished: ago(2) }, unfinished: { ...b.old, finished: undefined }, invalid: { ...b.old, finished: "soon" },
    theirs: { ...b.old, machine: { id: "b" } }, live: { ...b.old, terminal: "t1" }, broken: "{ half", titleless: { state: "done", finished: b.old.finished },
    taken: b.old, takenfolder: b.old, takenfile: b.old, linkedfolder: b.old, "1.x": b.old, archive: b.old,
  };
  for (const [id, value] of Object.entries(stay)) b.put(`${id}.json`, value);
  b.put("archive/2025-01/taken.json", "old");
  b.put("takenfolder/checkpoint.md");
  mkdirSync(b.at("archive/2026-03/takenfolder"), { recursive: true });
  b.put("takenfile.md");
  b.put("archive/2026-03/takenfile.md", "earlier");
  mkdirSync(join(b.root, "outside"));
  symlinkSync(join(b.root, "outside"), b.at("linkedfolder"));
  const before = b.list();
  assert.equal(await b.run({ isLive: (task) => task.terminal === "t1" }), false);
  assert.deepEqual(b.list(), before);
  assert.equal(readFileSync(b.at("archive/2026-03/takenfile.md"), "utf8"), "earlier");
});

test("never writes through a linked archive or month", async (t) => {
  for (const link of ["archive", "archive/2026-03"]) {
    const b = box(t);
    b.put("1.json", b.old);
    mkdirSync(join(b.root, "outside"));
    mkdirSync(dirname(b.at(link)), { recursive: true });
    symlinkSync(join(b.root, "outside"), b.at(link));
    assert.equal(await b.run(), false);
    assert.deepEqual(readdirSync(join(b.root, "outside")), []);
  }
});

test("finishes an interrupted move", async (t) => {
  const b = box(t);
  b.put("1.json", b.old);
  b.put("archive/2026-03/1.md", "moved");
  b.put("archive/2026-03/1/checkpoint.md", "moved");
  b.put("1.dev.md");
  assert.equal(await b.run(), true);
  assert.deepEqual(b.list(), ["1.dev.md", "1.json", "1.md", "1/checkpoint.md"].map((f) => `archive/2026-03/${f}`));
});

test("runs once a day, one copy at a time, and only after a sync", async (t) => {
  const b = box(t);
  b.put("1.json", b.old);
  assert.equal(await b.run({ sync: async () => false }), false);
  await assert.rejects(b.run({ sync: async () => { throw new Error("offline"); } }), /offline/);
  assert.ok(existsSync(b.at("1.json")));
  const calls = [];
  const sync = async () => (calls.push(existsSync(b.at("1.json"))), true);
  assert.deepEqual((await Promise.all([b.run({ sync }), b.run({ sync })])).sort(), [false, true]);
  // Before the move, and again after it.
  assert.deepEqual(calls, [true, false]);
  b.put("2.json", b.old);
  assert.equal(await b.run(), false);
  const yesterday = new Date(Date.now() - 25 * 3600000);
  utimesSync(join(b.root, "state", "x.done"), yesterday, yesterday);
  assert.equal(await b.run(), true);
});

test("with sync on, the move does not run while the sync lock is held", async (t) => {
  const b = box(t);
  b.put("1.json", b.old);
  const dir = join(b.root, "git");
  mkdirSync(join(dir, "task-center.lock"), { recursive: true });
  assert.equal(await b.run({ sync: async () => true, dir }), false);
  assert.deepEqual(b.list(), ["1.json"]);
  assert.equal(existsSync(join(b.root, "state", "x.done")), false);
  rmSync(join(dir, "task-center.lock"), { recursive: true });
  assert.equal(await b.run({ sync: async () => true, dir }), true);
  assert.deepEqual(b.list(), ["archive/2026-03/1.json"]);
});

test("a sync failure after the move leaves the files moved and no stamp", async (t) => {
  const b = box(t);
  b.put("1.json", b.old);
  const calls = [];
  await assert.rejects(b.run({ sync: async () => { calls.push(b.list().some((f) => f.startsWith("archive/"))); if (calls.length === 2) throw new Error("offline"); return true; } }), /offline/);
  // Before the move, and again after it.
  assert.deepEqual(calls, [false, true]);
  assert.deepEqual(b.list(), ["archive/2026-03/1.json"]);
  assert.equal(existsSync(join(b.root, "state", "x.done")), false);
});

test("keeps limited only for a worker role, as part of the question", () => {
  const read = (limited) => parseTasks(`\x1e/t/1.json\n${JSON.stringify({ title: "A", state: "approval", note: "Q", limited })}`)[0];
  const plain = { state: "approval", note: "Q", options: [] };
  for (const role of ["developer", "tester", "reviewer"]) {
    assert.equal(read(role).limited, role);
    assert.notEqual(question(read(role)), question(plain));
  }
  for (const bad of ["coordinator", "Developer", "", "__proto__", "toString", 1, ["tester"], null, { role: "tester" }]) {
    assert.ok(!("limited" in read(bad)), JSON.stringify(bad));
    assert.equal(question({ ...plain, limited: bad }), question(plain));
  }
  assert.equal(question(plain), '["approval","Q",[]]');
});

test("the text for a limited worker names the task, role, choice, and exact command", () => {
  const task = { id: "1-a", title: "Same" };
  const say = continued(task, "tester", { agent: "claude", model: "opus", effort: "high" });
  assert.match(say, /^Task: "Same" \(1-a\)\. The tester reached its limit\. Continue with Claude Code, opus, effort high\./);
  assert.ok(say.endsWith(`: claude --model opus --effort high "<brief>"`));
  const other = continued(task, "developer", { agent: "opencode", model: "", effort: "high" });
  assert.match(other, /Continue with OpenCode, default model\./);
  assert.ok(other.endsWith(`: opencode mini --prompt "<brief>"`));
});

test("the coordinator is told to report a worker's limit and not to offer only the fallback", () => {
  const c = { agent: "claude", model: "", effort: "" };
  const m = message({ task: "x", project: "s", developer: c, tester: c, reviewer: c, fallbacks: { developer: { agent: "opencode" } }, workers: 1, file: "/t/1.json" });
  assert.match(m, /Change only "state", "note", "options", "limited", and "finished"/);
  assert.match(m, /"limited" to "developer", "tester", "reviewer", or "maintainer"/);
  assert.match(m, /Do not offer only the fallback/);
  assert.match(m, /If a worker stops early, except on a usage limit, start a new one/);
  assert.match(m, /Never switch a worker .* unless the user chose it/);
  assert.match(m, /^Developer fallback: opencode mini --prompt "<brief>"$/m);
});

const ACCOUNTS = { codex: { work: "/h/.codex-work", spaced: "/h/My Codex", "o'q": "/h/o'q" }, claude: { work: "/h/.claude-work" }, cursor: { work: "/h/.cursor-work", spare: "/h/Cursor Spare" } };
const codex = (account, extra = {}) => ({ agent: "codex", model: "", effort: "", ...(account !== undefined && { account }), ...extra });
const claude = (account, extra = {}) => ({ agent: "claude", model: "", effort: "", ...(account !== undefined && { account }), ...extra });

test("codex accounts: names and folders are read, and a wrong entry is named", () => {
  assert.deepEqual(codexAccounts("", "/h"), {});
  assert.deepEqual(codexAccounts("codex_accounts:\n", "/h"), {});
  assert.deepEqual(codexAccounts('codex_accounts:\n  work: ~/.codex-work\n  a.b_c-1: "/srv/My Codex" # note\n', "/h"), { work: "/h/.codex-work", "a.b_c-1": "/srv/My Codex" });
  for (const [entry, named] of [["-x: /a", "-x"], ["__proto__: /a", "__proto__"], ["rel: codex", "rel"], ["dot: ./codex", "dot"], ["other: ~user/codex", "other"], ["tilde: ~", "tilde"], ["empty:", "empty"], ["bell: /a\u0007b", "bell"], ["tab: /a\tb", "tab"], ["my work: /a", "my work"]]) {
    assert.throws(() => codexAccounts(`codex_accounts:\n  ${entry}\n`, "/h"), (e) => e.message.startsWith("projects.local.yaml: ") && e.message.includes(named), entry);
  }
  assert.throws(() => codexAccounts("codex_accounts: work\n", "/h"), /codex_accounts must list/);
});

test("accounts of every agent that has one are read, each key beside the others", () => {
  assert.deepEqual(accountsOf("", "/h"), { codex: {}, claude: {}, cursor: {} });
  const text = "codex_accounts:\n  work: /h/.codex-work\nclaude_accounts:\n  home: ~/.claude-home\ncursor_accounts:\n  spare: \"/h/Cursor Spare\"\n";
  assert.deepEqual(accountsOf(text, "/h"), { codex: { work: "/h/.codex-work" }, claude: { home: "/h/.claude-home" }, cursor: { spare: "/h/Cursor Spare" } });
  // Each agent's entries are named like Codex's, with its own key.
  assert.throws(() => accountsOf("claude_accounts:\n  rel: somewhere\n", "/h"), /projects\.local\.yaml: claude_accounts\.rel: the folder must be/);
  assert.throws(() => accountsOf("cursor_accounts:\n  tilde: ~\n", "/h"), /projects\.local\.yaml: cursor_accounts\.tilde/);
  assert.throws(() => accountsOf("claude_accounts:\n  my work: /a\n", "/h"), (e) => e.message.startsWith("projects.local.yaml: ") && e.message.includes("my work"));
  assert.throws(() => accountsOf("claude_accounts:\n  __proto__: /a\n", "/h"), /"__proto__" can't be the name of a Claude Code account/);
  assert.throws(() => accountsOf("cursor_accounts:\n  __proto__: /a\n", "/h"), /"__proto__" can't be the name of a Cursor account/);
  assert.throws(() => accountsOf("claude_accounts: home\n", "/h"), /claude_accounts must list/);
  // A name the parser can't keep under another key leaves this one alone.
  assert.throws(() => accountsOf("codex_accounts:\n  __proto__: /a\nclaude_accounts:\n  home: /a\n", "/h"), /"__proto__" can't be the name of a Codex account/);
  // The Codex reader must not fail on another agent's broken entry.
  assert.deepEqual(codexAccounts("claude_accounts:\n  rel: somewhere\n  __proto__: /a\ncodex_accounts:\n  work: /h/.codex-work\n", "/h"), { work: "/h/.codex-work" });
});

test("a named account sets its agent's env var, and Default changes nothing", () => {
  assert.deepEqual(launch(codex("work"), "Hi", ACCOUNTS), { argv: ["env", "CODEX_HOME=/h/.codex-work", "codex", "--no-daemon"], task: "Hi" });
  assert.equal(workerCommand(codex("spaced", { model: "m" }), ACCOUNTS), `env 'CODEX_HOME=/h/My Codex' codex --no-daemon --model m "<brief>"`);
  assert.equal(workerCommand(codex("o'q"), ACCOUNTS), `env 'CODEX_HOME=/h/o'\\''q' codex --no-daemon "<brief>"`);
  assert.deepEqual(argv(claude("work", { model: "opus", effort: "high" }), ACCOUNTS), ["env", "CLAUDE_CONFIG_DIR=/h/.claude-work", "claude", "--model", "opus", "--effort", "high"]);
  assert.deepEqual(argv({ agent: "cursor", account: "spare" }, ACCOUNTS), ["env", "GROK_HOME=/h/Cursor Spare", "cursor-agent"]);
  for (const account of [undefined, null, ""]) assert.deepEqual(argv(codex(account), ACCOUNTS), ["codex", "--no-daemon"]);
  // Agents without an env var have no accounts: a task file that names one changes nothing.
  assert.deepEqual(argv({ agent: "gemini", account: "work" }, ACCOUNTS), ["gemini"]);
});

test("an account that is not set up here gives no command, and names its agent", () => {
  for (const account of ["home", "constructor", "__proto__", "toString", "/h/.codex-work", ["work"], 1, {}]) {
    assert.throws(() => argv(codex(account), ACCOUNTS), /Codex account .* is not set up on this computer\. Add it under codex_accounts/, String(account));
    assert.throws(() => continued({ id: "1", title: "t" }, "developer", codex(account), ACCOUNTS), /not set up/);
  }
  assert.throws(() => argv(codex("work")), /not set up/);
  assert.throws(() => argv(claude("gone"), ACCOUNTS), /Claude Code account "gone" is not set up on this computer\. Add it under claude_accounts/);
  assert.throws(() => argv({ agent: "cursor", account: "gone" }, ACCOUNTS), /Cursor account "gone" is not set up on this computer\. Add it under cursor_accounts/);
  // A name on another agent is the same as one that is missing here.
  assert.throws(() => argv(claude("spaced"), ACCOUNTS), /Claude Code account "spaced" is not set up on this computer\. Add it under claude_accounts/);
  const c = codex();
  const base = { task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json", accounts: ACCOUNTS };
  assert.throws(() => message({ ...base, tester: codex("gone") }), /"gone" is not set up/);
  assert.throws(() => message({ ...base, fallbacks: { reviewer: codex("gone") } }), /"gone" is not set up/);
  assert.throws(() => message({ ...base, developer: claude("gone") }), /Claude Code account "gone" is not set up/);
});

test("an account can't be named like the Default choice", () => {
  for (const name of ["default", "Default", "DEFAULT"]) assert.throws(() => codexAccounts(`codex_accounts:\n  ${name}: /a\n`, "/h"), new RegExp(`^Error: projects\\.local\\.yaml: codex_accounts\\.${name}: .*Default choice`), name);
  assert.deepEqual(codexAccounts("codex_accounts:\n  default-2: /a\n", "/h"), { "default-2": "/a" });
});

test("an agent that is not one of the agents' names gives no command", () => {
  for (const agent of [["codex"], ["claude"], "constructor", "__proto__", undefined, null, 1, {}]) {
    const choice = { agent, account: "work" };
    for (const build of [() => argv(choice, ACCOUNTS), () => accountFolder(choice, ACCOUNTS), () => workerCommand(choice, ACCOUNTS)]) assert.throws(build, /Unknown agent: /, JSON.stringify(agent));
  }
  assert.throws(() => accountFolder(null), /Unknown agent/);
});

test("the agents of a task name each role's account beside its model", () => {
  const roles = { coordinator: codex("work", { model: "m" }), developer: codex("spare"), tester: codex(["x"]), reviewer: { agent: "gemini", account: "work" } };
  assert.deepEqual(taskAgents({ roles }).map((a) => a.roles), [["Coordinator (m, account work)", "Developer (account spare)", "Tester"], ["Reviewer"]]);
  // Claude Code and Cursor accounts are named too, and their agents differ.
  const mixed = { coordinator: claude("work"), developer: { agent: "cursor", account: "spare" }, tester: codex(), reviewer: claude() };
  assert.deepEqual(taskAgents({ roles: mixed }).map((a) => a.roles), [["Coordinator (account work)", "Reviewer"], ["Developer (account spare)"], ["Tester"]]);
});

test("worker commands, fallbacks and the switch message each name their account", () => {
  const c = codex();
  const m = message({ task: "x", project: "s", developer: codex("work"), tester: codex("spaced"), reviewer: c, fallbacks: { reviewer: codex("work") }, workers: 1, file: "/t/1.json", accounts: ACCOUNTS });
  assert.match(m, /^Developer command: env CODEX_HOME=\/h\/\.codex-work codex --no-daemon "<brief>"$/m);
  assert.match(m, /^Tester command: env 'CODEX_HOME=\/h\/My Codex' codex --no-daemon "<brief>"$/m);
  assert.match(m, /^Reviewer command: codex --no-daemon "<brief>"$/m);
  assert.match(m, /^Reviewer fallback: env CODEX_HOME=\/h\/\.codex-work codex --no-daemon "<brief>"$/m);
  const other = message({ task: "x", project: "s", developer: claude("work", { effort: "high" }), tester: { agent: "cursor", account: "spare" }, reviewer: claude(), fallbacks: { reviewer: claude("work") }, workers: 1, file: "/t/1.json", accounts: ACCOUNTS });
  assert.match(other, /^Developer command: env CLAUDE_CONFIG_DIR=\/h\/\.claude-work claude --effort high "<brief>"$/m);
  assert.match(other, /^Tester command: env 'GROK_HOME=\/h\/Cursor Spare' cursor-agent "<brief>"$/m);
  assert.match(other, /^Reviewer command: claude "<brief>"$/m);
  assert.match(other, /^Reviewer fallback: env CLAUDE_CONFIG_DIR=\/h\/\.claude-work claude "<brief>"$/m);
  const said = continued({ id: "1", title: "t" }, "developer", codex("work"), ACCOUNTS);
  assert.match(said, /Continue with Codex, default model, account work\./);
  assert.ok(said.endsWith(': env CODEX_HOME=/h/.codex-work codex --no-daemon "<brief>"'));
  const claudeSaid = continued({ id: "1", title: "t" }, "developer", claude("work"), ACCOUNTS);
  assert.match(claudeSaid, /Continue with Claude Code, default model, account work\./);
  assert.ok(claudeSaid.endsWith(': env CLAUDE_CONFIG_DIR=/h/.claude-work claude "<brief>"'));
  assert.equal(continued({ id: "1", title: "t" }, "developer", c, ACCOUNTS), continued({ id: "1", title: "t" }, "developer", c));
});

test("the account is one of a choice's keys, and older choices don't look changed", () => {
  assert.deepEqual(CHOICE_KEYS, ["agent", "model", "effort", "account"]);
  const roles = (extra) => Object.fromEntries(["coordinator", "developer", "tester", "reviewer"].map((r) => [r, { agent: "codex", model: "", effort: "", ...extra }]));
  assert.ok(sameRoles(roles({}), roles({ account: "" })));
  assert.ok(!sameRoles(roles({}), roles({ account: "work" })));
});

test("defaults keep the account of an agent that has one", () => {
  const yaml = "defaults:\n" + ["coordinator", "developer", "tester", "reviewer"].map((r) => `  ${r}:\n    agent: codex\n    account: work\n`).join("") + "projects:\n  alpha:\n    path: /a\n    defaults:\n      developer:\n        agent: claude\n        account: work\n      tester:\n        model: m\n      reviewer:\n        fallback:\n          agent: cursor\n          account: spare\n";
  const { roles, fallbacks } = projectDefaults(parseYamlMaps(yaml), "alpha");
  assert.equal(roles.coordinator.account, "work");
  assert.equal(roles.developer.account, "work");
  assert.equal(roles.tester.account, "work");
  assert.equal(fallbacks.reviewer.account, "spare");
  assert.throws(() => projectDefaults(parseYamlMaps(yaml.replace("account: work", "account:")), "alpha"), /coordinator.account is not valid/);
  // An agent without accounts drops the name, like an older file's.
  const gemini = yaml.replace("agent: claude\n        account: work", "agent: gemini\n        account: work");
  assert.ok(!("account" in projectDefaults(parseYamlMaps(gemini), "alpha").roles.developer));
});

test("saving defaults writes, changes and removes the account", () => {
  const roleNames = ["coordinator", "developer", "tester", "reviewer"];
  const text = "defaults:\n" + roleNames.map((r) => `  ${r}:\n    agent: codex\n`).join("") + "projects:\n  alpha:\n    path: /a\n    defaults:\n      tester:\n        agent: codex\n        fallback:\n          agent: codex\n          account: spare\n";
  const general = (t) => projectDefaults(parseYamlMaps(t), null);
  const { roles } = general(text);
  roles.developer = codex("work");
  roles.maintainer = roles.developer;
  const saved = saveWorkerDefaults(text, roles, { developer: codex("spare") });
  assert.equal(general(saved).roles.developer.account, "work");
  assert.equal(general(saved).fallbacks.developer.account, "spare");
  assert.ok(!("account" in general(saved).roles.tester));
  assert.equal(saveWorkerDefaults(saved, general(saved).roles, general(saved).fallbacks), saved);
  delete roles.developer.account;
  assert.equal(saveWorkerDefaults(saved, roles, {}), text);
  assert.throws(() => saveWorkerDefaults(text, { ...roles, developer: codex('a"b') }, {}), /developer.account is not valid/);
  assert.throws(() => saveWorkerDefaults(text, { ...roles, developer: { agent: "gemini", account: "work" } }, {}), /developer.account is not valid/);
  // The agents with an env var can keep their account in the general defaults.
  const swapped = saveWorkerDefaults(text, { ...roles, developer: claude("work") }, { developer: { agent: "cursor", account: "spare" } });
  assert.equal(general(swapped).roles.developer.account, "work");
  assert.equal(general(swapped).fallbacks.developer.account, "spare");
  const project = saveDefaults(text, "alpha", { ...roles, coordinator: codex("work") });
  const after = projectDefaults(parseYamlMaps(project), "alpha");
  assert.equal(after.roles.coordinator.account, "work");
  assert.equal(after.fallbacks.tester.account, "spare");
});

test("what sync sends of projects.local.yaml has no account folder", () => {
  const account = "codex_accounts:\n  work: ~/.codex-work\nclaude_accounts:\n  home: ~/.claude-home\ncursor_accounts:\n  spare: ~/.cursor-work\n";
  const project = "projects:\n  secret:\n    path: /srv/secret\n    defaults:\n      developer:\n        agent: codex\n        account: work\n";
  for (const text of [account + project, project + account]) {
    const sent = addBlocks("", new Map([...projectBlocks(text)].map(([name, block]) => [name, withoutPath(block)])));
    assert.match(sent, /account: work/);
    assert.doesNotMatch(sent, /codex_accounts|claude_accounts|cursor_accounts|codex-work|claude-home|cursor-work|\/srv/);
  }
});

test("stored file names are safe, short enough, and keep their extension", () => {
  assert.equal(fileName("1-fix", 2, "/a/b c/My  report (1).final.pdf"), "1-fix/files/2-My-report-1-.final.pdf");
  assert.deepEqual(["données été.csv", "e\u0301.txt", "रिपोर्ट.txt", "a\\b:c*?.log", "line\nbreak", "..", ".env", "-rf", "???", ""].map(safeName),
    ["données-été.csv", "é.txt", "रिपोर्ट.txt", "a-b-c-.log", "line-break", "..", ".env", "-rf", "-", "file"]);
  const bytes = (s) => Buffer.byteLength(s);
  for (const name of [`${"a".repeat(300)}.tar.gz`, `${"é".repeat(200)}.pdf`, `${"𠜎".repeat(100)}.json`, `a.${"b".repeat(300)}`, `.${"a".repeat(300)}`]) {
    const safe = safeName(name);
    assert.ok(bytes(safe) <= 200 && bytes(safe) > 190, `${safe.length} ${bytes(safe)}`);
    assert.ok(!safe.includes("\ufffd") && safe.isWellFormed());
    if (/\.(gz|pdf|json)$/.test(name)) assert.ok(safe.endsWith(name.slice(name.lastIndexOf("."))));
    // What is stored is accepted again.
    assert.equal(taskAttachments([fileName("1", 10, name)], "1").length, 1);
  }
});

test("attached files belong to their task, and are not task files to sync", () => {
  for (const name of ["1-notes.md", "2-checkpoint.md", "3-x.json", "4-brief-dev.md", "5-a.dev.md"]) {
    for (const path of [`tasks/1-a/files/${name}`, `tasks/archive/2026-01/1-a/files/${name}`]) {
      assert.ok(!TASK.test(path), path);
      assert.equal(recordOf(path), path.replace(/\/files\/.*/, ".json"));
      assert.ok(belongsTo(path, recordOf(path)), path);
    }
  }
});

test("names attached files to the coordinator, only the task's own", () => {
  const c = { agent: "claude" };
  const base = { task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1-fix.json" };
  assert.match(message({ ...base, files: ["1-fix/files/1-a.log"] }), /\nx\n\nFiles that belong[^\n]*needs\.\n- \/t\/1-fix\/files\/1-a\.log$/);
  assert.match(message({ ...base, images: ["1-fix/image-1.png"], files: ["1-fix/files/1-a.log"], resumed: true, elsewhere: "Studio" }), /Images that[^\n]*were not synced[^\n]*\n- \/t\/1-fix\/image-1\.png\n\nFiles that[^\n]*were not synced[^\n]*\n- \/t\/1-fix\/files\/1-a\.log$/);
  for (const bad of ["1-fix/files/../1-x", "2/files/1-x", "1-fix/files/x", "1-fix/1-x", "/t/1-fix/files/1-x", "1-fix/files/1-x/y"]) assert.ok(!message({ ...base, files: [bad] }).includes("Files that"), bad);
  for (const bad of ["1-fix/files/1-x", null, {}]) assert.ok(!message({ ...base, files: bad }).includes("Files that"));
});

const FOUR = "defaults:\n  coordinator:\n    agent: claude\n  developer:\n    agent: claude\n    model: sonnet\n    effort: medium\n  tester:\n    agent: claude\n  reviewer:\n    agent: claude\n";
const generalOf = (text) => projectDefaults(parseYamlMaps(text), null);

test("a Maintainer without an entry is a copy of the project's Developer", () => {
  const registry = parseYamlMaps(`${FOUR}    fallback:\n      agent: cursor\nprojects:\n  plain:\n    path: /p\n  own:\n    path: /o\n    defaults:\n      developer:\n        agent: codex\n        account: work\n        fallback:\n          agent: cursor\n  partial:\n    path: /q\n    defaults:\n      developer:\n        model: opus\n      maintainer:\n        effort: low\n`);
  assert.deepEqual(projectDefaults(registry, "plain").roles.maintainer, { agent: "claude", model: "sonnet", effort: "medium" });
  const own = projectDefaults(registry, "own");
  assert.deepEqual(own.roles.maintainer, { agent: "codex", model: "", effort: "", account: "work" });
  assert.ok(!("maintainer" in own.fallbacks));
  // An entry without an agent is laid over the copy.
  assert.deepEqual(projectDefaults(registry, "partial").roles.maintainer, { agent: "claude", model: "opus", effort: "low" });
});

test("a Maintainer entry is read like the other roles", () => {
  const text = `${FOUR}  maintainer:\n    agent: codex\n    fallback:\n      agent: cursor\nprojects:\n  own:\n    path: /o\n    defaults:\n      maintainer:\n        agent: opencode\n`;
  assert.equal(generalOf(text).roles.maintainer.agent, "codex");
  assert.equal(generalOf(text).fallbacks.maintainer.agent, "cursor");
  assert.equal(projectDefaults(parseYamlMaps(text), "own").roles.maintainer.agent, "opencode");
  assert.throws(() => generalOf(`${FOUR}  maintainer:\n    agent: nobody\n`), /defaults\.maintainer\.agent/);
});

test("Workers adds a Maintainer block to an older file only when it is needed", () => {
  const texts = [FOUR, FOUR.replaceAll("\n", "\r\n"), FOUR.replaceAll("  ", "    "), FOUR.trimEnd(), `${FOUR}    # about the reviewer\n  max_parallel_workers: 2\n\n# about projects\nprojects:\n`];
  for (const text of texts) {
    const { roles, fallbacks } = generalOf(text);
    assert.equal(saveWorkerDefaults(text, roles, fallbacks), text);
    // Only Developer: the Maintainer stays what the screen showed.
    const developer = saveWorkerDefaults(text, { ...roles, developer: { agent: "codex", model: "", effort: "" } }, {});
    assert.equal(generalOf(developer).roles.maintainer.agent, "claude");
    assert.equal(generalOf(developer).roles.maintainer.model, "sonnet");
    const mine = { ...roles, maintainer: { agent: "codex", model: "m", effort: "" } };
    const backup = { maintainer: { agent: "cursor", model: "", effort: "" } };
    const saved = saveWorkerDefaults(text, mine, backup);
    assert.deepEqual(generalOf(saved), { roles: mine, fallbacks: backup });
    assert.equal(saveWorkerDefaults(saved, mine, backup), saved);
    if (text.includes("\r\n")) assert.doesNotMatch(saved, /(?<!\r)\n/);
    const pad = text.match(/^( +)coordinator:/m)[1];
    assert.match(saved, new RegExp(`^${pad}maintainer:\\r?\n${pad}${pad}agent: "codex"`, "m"));
    assert.match(saved, new RegExp(`^${pad}${pad}fallback:\\r?\n${pad}${pad}${pad}agent: "cursor"`, "m"));
    assert.equal(saved.endsWith("\n"), text.endsWith("\n"));
  }
  // A comment under the Reviewer stays there, and a removed last line moves nothing.
  const commented = saveWorkerDefaults(texts[4], { ...generalOf(FOUR).roles, maintainer: { agent: "codex" } }, {});
  assert.match(commented, /^defaults:\n  maintainer:\n    agent: "codex"\n  coordinator:/);
  assert.match(commented, /# about the reviewer\n  max_parallel_workers: 2\n\n# about projects\n/);
  const last = `${FOUR}    fallback:\n      agent: cursor\n`;
  const cleared = saveWorkerDefaults(last, { ...generalOf(last).roles, maintainer: { agent: "codex" } }, {});
  assert.deepEqual(generalOf(cleared).fallbacks, {});
  assert.equal(generalOf(cleared).roles.maintainer.agent, "codex");
});

test("a fallback alone adds the Maintainer block, and a copied disabled effort is kept", () => {
  const { roles } = generalOf(FOUR);
  const backed = saveWorkerDefaults(FOUR, roles, { maintainer: { agent: "codex" } });
  assert.deepEqual(generalOf(backed).roles.maintainer, roles.maintainer);
  assert.equal(generalOf(backed).fallbacks.maintainer.agent, "codex");
  const stale = FOUR.replace("agent: claude\n    model: sonnet", "agent: codex\n    model: sonnet");
  const read = generalOf(stale).roles;
  assert.equal(saveWorkerDefaults(stale, read, {}), stale);
  const changed = saveWorkerDefaults(stale, { ...read, developer: { agent: "claude", model: "", effort: "" } }, {});
  assert.deepEqual(generalOf(changed).roles.maintainer, read.maintainer);
});

test("saving a project's defaults keeps its Maintainer and that fallback", () => {
  const text = `${FOUR}projects:\n  own:\n    path: /o\n    defaults:\n      maintainer:\n        agent: codex\n        fallback:\n          agent: cursor\n`;
  const { roles } = projectDefaults(parseYamlMaps(text), "own");
  const saved = saveDefaults(text, "own", { ...roles, tester: { agent: "opencode" } });
  const after = projectDefaults(parseYamlMaps(saved), "own");
  assert.equal(after.roles.tester.agent, "opencode");
  assert.equal(after.roles.maintainer.agent, "codex");
  assert.equal(after.fallbacks.maintainer.agent, "cursor");
});

test("the Maintainer is in the coordinator's message, a task's agents and its limit", () => {
  const c = { agent: "claude", model: "", effort: "" };
  const base = { task: "x", project: "s", developer: c, tester: c, reviewer: c, workers: 1, file: "/t/1.json" };
  const maintainer = { agent: "claude", model: "sonnet", effort: "medium" };
  const m = message({ ...base, maintainer, fallbacks: { maintainer: { agent: "codex" } } });
  assert.match(m, /^Reviewer command: claude "<brief>"\nMaintainer command: claude --model sonnet --effort medium "<brief>"\nMaintainer fallback: codex --no-daemon "<brief>"$/m);
  assert.doesNotMatch(message(base), /Maintainer (command|fallback)/);
  assert.deepEqual(taskAgents({ roles: { maintainer } }), [{ agent: "claude", roles: ["Maintainer (sonnet)"] }]);
  assert.equal(parseTasks(`\x1e/t/1.json\n{"title":"x","limited":"maintainer"}`)[0].limited, "maintainer");
});

test("Workers saves a file whose top-level keys are all indented", () => {
  const text = `${FOUR}projects:\n  own:\n    path: /o\n`.replace(/^(?=.)/gm, "  ");
  const { roles } = generalOf(text);
  const saved = saveWorkerDefaults(text, { ...roles, developer: { agent: "codex", model: "", effort: "" } }, {});
  assert.equal(generalOf(saved).roles.developer.agent, "codex");
  assert.deepEqual(generalOf(saved).roles.maintainer, roles.maintainer);
  assert.deepEqual(parseYamlMaps(saved).projects, parseYamlMaps(text).projects);
});

test("savedChoice keeps what the fields could have made, and nothing else", () => {
  for (const [saved, choice] of [
    [{ agent: "claude" }, { agent: "claude", model: "", effort: "" }],
    [{ agent: "claude", model: "opus", effort: "high", account: "work" }, { agent: "claude", model: "opus", effort: "high", account: "work" }],
    [{ agent: "claude", model: null, effort: null, account: null }, { agent: "claude", model: "", effort: "" }],
    [{ agent: "codex", effort: "turbo", account: "" }, { agent: "codex", model: "", effort: "" }],
    [{ agent: "gemini", account: { a: 1 }, extra: 1 }, { agent: "gemini", model: "", effort: "" }],
  ]) assert.deepEqual(savedChoice(saved), choice, JSON.stringify(saved));
  for (const bad of [
    undefined, null, true, 5, "claude", [], ["claude"], {},
    { agent: "nope" }, { agent: "__proto__" }, { agent: ["claude"] },
    { agent: "claude", model: "opus --x" }, { agent: "claude", model: 5 }, { agent: "claude", model: ["a"] },
    { agent: "claude", effort: "turbo" }, { agent: "claude", effort: { a: 1 } },
    { agent: "claude", account: 5 }, { agent: "codex", account: ["work"] },
  ]) assert.equal(savedChoice(bad), undefined, JSON.stringify(bad));
});

test("taskRoles takes only valid saved choices, also for an old task's Maintainer", () => {
  const claude = { agent: "claude", model: "", effort: "" };
  const registry = { defaults: Object.fromEntries(["coordinator", "developer", "tester", "reviewer"].map((r) => [r, { agent: "claude" }])), projects: {} };
  const developer = { agent: "codex", model: "m", effort: "" };
  const own = taskRoles(registry, { roles: { developer, tester: { agent: "nope" } } });
  assert.deepEqual([own.developer, own.maintainer, own.tester], [developer, developer, claude]);
  const invalid = taskRoles(registry, { roles: { developer: { agent: "codex", model: "a b" } } });
  assert.deepEqual([invalid.developer, invalid.maintainer], [claude, claude]);
  assert.deepEqual(Object.keys(taskRoles(registry, { roles: "abc" })), ["coordinator", "developer", "tester", "reviewer", "maintainer"]);
});
