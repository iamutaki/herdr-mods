import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENTS, addBlocks, addProject, approval, argv, byFinished, checkpointFile, chosen, command, launch, mergeMaps, message, parseModels, parseTasks, parseYamlMaps, perDay, placeTask, projectBlocks, projectDefaults, projectName, sameRoles, saveDefaults, taskAgents, taskId, taskTitle, timeLabel, validModel, withPath, withoutPath, workerCommand, question, replied, imageName, isImage } from "./core.js";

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

test("orders completed tasks by finish time and labels it", () => {
  const a = { id: "a", created: "2026-01-01T00:00:00Z", finished: "2026-01-05T00:00:00Z" };
  const b = { id: "b", created: "2026-01-02T00:00:00Z", finished: "2026-01-03T00:00:00Z" };
  const c = { id: "c", created: "2026-01-04T00:00:00Z" };
  assert.deepEqual([b, c, a, { id: "d" }].sort(byFinished).map((t) => t.id), ["a", "c", "b", "d"]);
  assert.equal(timeLabel(new Date(2026, 0, 5, 9, 7).toISOString()), "5 Jan 2026, 09:07");
  assert.equal(timeLabel(undefined), "");
  assert.equal(timeLabel("soon"), "");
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
  assert.ok(at("running").stopped);
  assert.ok(placeTask({ state: "running" }, { state: "finished" }).stopped);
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

test("a project's own defaults come before the general ones", () => {
  const y = `${example}    defaults:\n      developer:\n        agent: opencode\n      tester:\n        effort: high\n`;
  const { roles } = projectDefaults(parseYamlMaps(y), "mobile-app");
  // Another agent does not inherit the general model.
  assert.deepEqual(roles.developer, { agent: "opencode", model: "", effort: "" });
  assert.deepEqual(roles.tester, { agent: "claude", model: "sonnet", effort: "high" });
  assert.deepEqual(roles.coordinator, projectDefaults(parseYamlMaps(y), "website").roles.coordinator);
  assert.throws(() => projectDefaults(parseYamlMaps(y.replaceAll("opencode", "nope")), "mobile-app"), /mobile-app\.defaults\.developer\.agent/);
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
  assert.match(m, /another computer, Studio\. .*fetch the branch/);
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
});
