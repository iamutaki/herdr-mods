# Task Center

Start coding tasks with the agent, model, and effort you choose, see which ones need you, and manage your projects from one small window.

![Dashboard](screenshots/dashboard.png)

A **coordinator** agent receives your task. It starts **developer**, **tester**, **reviewer**, and **maintainer** agents with the commands you picked. How it works is up to the `AGENTS.md` in your coordinator folder.

## Set up

1. Install the mod. The [main README](../README.md) shows how, and how to use each page.
2. Create a coordinator folder: copy [`example/`](example/), including `.gitignore`, and put your own projects in `projects.yaml`.
3. In Herdr, press `Cmd+Shift+P`, open **Task Center**, and choose that folder under **Settings**.

## Dock it in the main window

Task Center can sit at the right of your terminals, with a sidebar button that shows and hides it and counts the tasks that need approval. Herdr's own layouts are read-only, so duplicate yours first:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
```

Then add this to `~/.config/herdr-app/layouts/my-layout.json`, in the `sidebar` children, before `sidebar-footer`:

```json
{ "id": "task-center-button", "type": "block", "size": { "px": 36 },
  "content": { "mod": "task-center", "props": { "part": "button" } } }
```

And replace the `sheet` children, `main` and `panel`, with these two. The first holds the old ones unchanged, so that dragging the line beside Task Center resizes Task Center:

```json
{ "id": "sheet-main", "type": "row", "divider": { "width": 1, "color": "border" },
  "children": [ "…main…", "…panel…" ] },
{ "id": "task-center", "type": "block", "size": { "px": 540 }, "min": 480, "max": 900,
  "content": { "mod": "task-center", "props": { "part": "panel" } } }
```

Without the panel, the button opens Task Center as a window.

## Agents and models

A task's card and its row under **Completed** show each agent chosen for the task with its icon, name, and models, such as `Claude Code · opus, sonnet`. Without a chosen model, only the name shows. Point at them to see which roles each agent has.

## The dashboard's graph

Under **Agents**, the dashboard draws a graph with the coordinator in the middle, linked to the agent of each task that is running or needs approval. Each agent is linked to its projects and to the workers it started that are still running. A project has one node, so everyone working on it is connected there. Tasks that share a terminal share one agent. An agent shows the model chosen for its coordinator, as in `Claude Code · opus`. A worker shows a model only when its agent has one task, its name says one role (developer, tester, reviewer, or maintainer), and that role uses the same agent. In a narrow window a node's tooltip has what does not fit. A task from another computer says where it runs and shows no workers. Click an agent to open its task's page.

The lines run at right angles and never under a node. The thick grey line is the coordinator's, a dashed one goes from an agent down to its workers, and one in the accent color goes from a project, beside the column, to each of its agents. They do not cross, except where agents share several projects in a complicated way.

Dots show the flow between the coordinator, agents, and workers: one dot travels there and back on the line to one that is working, and one dot pulses in the waiting color on the line to one that waits for you. Other lines are still. The flow comes from the statuses, not from counted messages. The page scrolls when the graph is taller than the window.

## Attachments

In **New**, press **Add File…**, drop files on the text, or paste an image or copied files: up to 10 attachments, each at most 100 MB. Folders can't be attached. They are copied into the task's folder at **Start**, so they stay with the task, and the coordinator is told where they are. Images (PNG, JPEG, GIF, or WebP) are stored beside the checkpoint, and other files in `tasks/<id>/files/`, numbered, with characters other than letters, digits, `.`, `_`, and `-` replaced by `-`. Sync does not send them. Pasting on Linux needs `wl-paste` or `xclip`.

## Mentioning a project file

In **New**, type `@` at the start of the text or after a space to list the selected project's files, and type on to filter them. Up and Down move, Enter or a click picks, and Escape closes the list until the next `@`. Picking replaces the `@` and what you typed with the file's path inside the project, in quotes when it has spaces. Nothing is copied: the coordinator is told which project each picked path belongs to. A worker reads a file of the task's project in its own worktree, and a file of another project in that project's folder. This also holds after **Resume…**, for the first 50 paths still in the text. If you change the project afterwards, the paths stay and a line under the text names their project.

The list has the files Git tracks, submodules included. Ignored and untracked files are left out, because a worker's new worktree does not have them: commit a new file first, or attach it. Folders can't be mentioned. It needs Git 2.38 or later. In a very large repository, roughly 100,000 files or more, the list is cut off and some files are not offered.

## Modes

On the **New** page, **Mode** says what you ask for:

- **Task** (default): the work is carried out.
- **Ask:** the coordinator answers and is told to change no files in any project. The full answer is under "Answer" in `tasks/<id>/checkpoint.md`; the task's note summarizes it.
- **Plan:** the coordinator writes the plan under "Plan" in that file, and the task waits under **Needs Approval** before anything is changed. A resumed Plan task asks again.

The mode is saved in the task file, and **Resume…** keeps it. Modes are instructions to the agent, not a technical block: they do not stop an agent from changing files.

## Task files and the archive

```
tasks/<id>.json               the task
tasks/<id>/checkpoint.md      the coordinator's checkpoint
tasks/<id>/<worker>.md        one checkpoint for each worker
tasks/<id>/brief-<worker>.md  what each worker was asked
tasks/<id>/image-1.png        images you added
tasks/<id>/files/1-report.pdf other files you added
```

Tasks from before tasks had folders keep their files, such as `tasks/<id>.md`, and are not moved into one.

Once a day, when Task Center loads, tasks completed more than 30 days ago move to `tasks/archive/<YYYY-MM>/`, with all their files. The month is the one they finished in, in UTC. **Completed → Open the archive folder** shows them; they are no longer listed. A task stays where it is when it has no valid `finished` time, belongs to another computer, has a live terminal, has a link among its files, or something with its name is already in the archive. Nothing is overwritten or deleted. With sync on, this happens only after a successful sync. There is no setting.

**Sync between computers: update Task Center on every computer before the first archive runs.** An older version keeps its flat copies and does not sync task folders.

## Add a project

**Projects → Add Project…** asks for a folder, then for the repository type: **Single repository** or **With submodules**. The type is filled in from the folder, and you can change it.

## Worker defaults

In **Workers**, choose the agent, model, and effort (where supported) for each role. **All roles** changes all five at once. Under **Fallbacks**, choose an optional backup for each role or select **None** to remove it. **Use Fallback** fills in the **Resume…** or **Choose Agent…** form. You decide when to switch.

**Save** updates the shared defaults in `projects.yaml`. **New** picks up the changes for inherited roles and keeps your custom choices. Project overrides and `projects.local.yaml` still take precedence. **Cancel** reloads the saved defaults.

## Default agents for a project

Choose a project in **New** and its agents, models, and efforts are filled in. To set them for a project, press **Agents…** next to it under **Projects**, or pick others in **New** and press **Save as Project Default**. They are saved with the project, in `projects.yaml` or, for a private project, `projects.local.yaml`:

```yaml
projects:
  website:
    path: ~/Code/website
    defaults:
      developer:
        agent: opencode
```

Roles a project does not set use the general `defaults`.

## Agent accounts

To use more than one account of Codex, Claude Code, or Cursor, give each one its own folder and sign in there once. Each agent has its own variable for that folder:

```sh
mkdir -p ~/.codex-work
CODEX_HOME=~/.codex-work codex login

mkdir -p ~/.claude-work
CLAUDE_CONFIG_DIR=~/.claude-work claude login

mkdir -p ~/.cursor-work
GROK_HOME=~/.cursor-work cursor-agent login
```

Then name the accounts in `projects.local.yaml` in your coordinator folder, one list per agent:

```yaml
codex_accounts:
  work: ~/.codex-work
claude_accounts:
  side: ~/.claude-work
cursor_accounts:
  other: ~/.cursor-work
```

A name has letters, digits, `.`, `_`, and `-`, and does not start with `-`; `default`, in any letter case, is not a name, because it looks like **Default account**. A folder is an absolute path or starts with `~/`. The lists are read only from `projects.local.yaml`, which is not synced, so each computer has its own. Task Center reads them when it opens, when you open **Projects**, and again at **Start**, **Resume…**, and **Continue** (in **Choose Agent…**), so a change to a folder or a name applies to what you start next.

Wherever you choose one of these agents for a role, an **Account** field shows: in **New**, a project's agents, **Workers** and its fallbacks, **Resume…**, **Choose Agent…**, and **All roles**. For Codex and Cursor it takes the place of the effort, which they do not have; Claude Code has an effort, so its row shows both. **Default account** starts the agent as before. A named one starts it with `env CODEX_HOME=<folder>`, `env CLAUDE_CONFIG_DIR=<folder>`, or `env GROK_HOME=<folder>`. Changing the agent clears the account. Task Center never opens the agents' sign-ins.

**Resume…** also names the other accounts of the workers and their fallbacks, and **New** those of the fallbacks. Task files and saved defaults hold only the name. If a name is not set up on this computer, or its folder is missing, Task Center says so and starts nothing; it never uses another account instead. This also covers the accounts of the workers and of their fallbacks. To continue a task from another computer, set up the same names here.

Known limits:

- A new `CODEX_HOME` also has its own Codex settings, MCP servers, and folder trust. Codex asks again whether to trust a folder, and reports nothing to Herdr at that prompt, so the task looks like it is running until you open it.
- An account name saved in a project's defaults, or in **Workers**, is written to that project's file or to `projects.yaml`, which can be public. With sync on, a private project's defaults, account names included, are sent to your private repository.
- Accounts are per computer, and Cursor accounts need the current `cursor-agent` (which reads `GROK_HOME`); the older Cursor CLI ignores the folder, so accounts cannot tell it apart.
- Cursor's recent use on the Usage page is counted from the default folder only.

## When an agent stops early

Agents run out of context or usage, or crash. The coordinator is asked to keep a checkpoint in the task's folder, `tasks/<id>/checkpoint.md` (`tasks/<id>.md` for older tasks), so another agent can continue.

**Starting** means Task Center is looking for the new tab. **Stopped** means Herdr confirmed the terminal finished. If you see **Unknown**, check the terminal and its workers in Herdr. **Mark Done** is offered once the shell the agent left is all that still runs in its terminal, or Herdr no longer lists the terminal at all. For an unlinked task, use **Recover…** only after confirming they have stopped. Recovery starts a new coordinator without closing any terminals.

To continue a stopped task, choose **Resume…**, then an agent, model, and effort. **Use Fallback** fills in the `fallback` of the coordinator role from `projects.yaml`. If Resume is available for a live coordinator, it stops that coordinator and its workers first. Work done after the last checkpoint can be lost, except what is saved in the worktree.

To end an agent without starting another, choose **Stop…**, then **Stop**. It stops the task's agent and its running workers, also a working one, or closes the shell an agent left behind. The task then shows as stopped, with **Resume…** and **Mark Done**. To tell a running agent something more, choose **Add Context…**: your text is sent as extra context, not as an approval. **Stop…** shows only for the task's own terminal, and **Add Context…** only while the agent reports that it is working or idle.

When a developer, tester, reviewer, or maintainer reaches a usage limit, the coordinator asks, and the card offers **Choose Agent…**: pick any installed agent, model, and effort (**Use Fallback** fills in that role's `fallback`), then **Continue**. The coordinator replaces the worker, which goes on from its checkpoint, and that choice stays for the rest of the task. When the coordinator itself shows a prompt or an error, **Resume…** can continue with another agent or model.

Another agent can mean other costs and another company reading your code, so Task Center never switches by itself.

## Failed tasks

When the coordinator cannot finish a task, and no answer from you would let it go on, it sets the task to `failed`. The task moves to **Failed** with the reason, and the dashboard lists it too. **Resume…** (or **Recover…**) starts it again, and **Mark Done** moves it to **Completed**. Failed tasks are not counted as completed and are never archived.

## Plan limits

**Usage** shows how much of your 5-hour and weekly limits is used, and the time until they reset. Point at a limit for the exact time and the last update. The dashboard shows them in one line, under a chart of the tasks completed in the last 7 days. Press **Turn On** once: it adds a [status line](https://code.claude.com/docs/en/statusline) to Claude Code's `settings.json` (the default folder, and each [named account](#agent-accounts)'s folder too), which shows the limits in Claude Code and saves them in `~/.local/state/task-center/usage/`. **Turn Off** removes it from every one of those folders.

- The numbers come from Claude Code itself, after each answer. Task Center does not read your sign-in and makes no requests for them. Use on other devices shows after the next answer here.
- Changes are also kept for about three months in the same folder, `history-claude-<month>.jsonl`: only the time and the limits, on this computer. A later version can draw a chart from them.
- Only Claude subscriptions report limits, not API keys.
- If you already have another status line, Task Center leaves it alone and can't show the limits.
- Each named Claude account reports into a folder of its own, `usage/claude-<name>/`, and shows its limits under its name on the Usage page. One account that has no data yet, or whose file can't be read, hides no other. Only the default account's numbers show on the dashboard, the sidebar, and Claude Code's own status line.

**Codex** needs no setup. Its 5-hour and weekly limits are read from the session files of the last 8 days in `~/.codex`: only those numbers, not your conversations. If you sign in to several accounts there, each has its own line, last used first. Codex saves the plan but not the account name, so two of them on the same plan look alike; point at a line to see when it was last used. Each [named account](#agent-accounts) is read from its own folder too, and shows its name, once it has been used in the last 8 days.

Every other installed agent is listed too, with its use of the last 7 days on this computer, because these report no limits: **OpenCode** and **Hermes** with sessions and tokens, from `opencode stats` and `hermes insights`, and **Cursor** and **Gemini** with the number of sessions, counted from their session files without reading them.

## Sync between computers

Off unless you turn it on. You need the [GitHub CLI](https://cli.github.com), signed in, and an empty private repository. On each computer, open **Settings → Sync → Set Up…** and enter the same `owner/repository`.

- **What is sent:** the task files in `tasks/` and its archive with their checkpoints and briefs (the `.md` files directly in a task's folder), and the names and settings of your private projects, without their folders. This includes your task texts and agent notes. It is pushed automatically after each change until you press **Turn Off**, and stays in that repository's history.
- **Private only:** before every push, Task Center asks GitHub whether the repository is private, and sends nothing if it is not.
- **One computer per task:** the others show the task and where it runs. To move it, stop its agent, push its branch, then press **Resume…** on the other computer. Sync does not send code or open terminals.
- **Folders stay on each computer.** `projects.local.yaml` is never sent. A project from another computer appears under **Projects** with **Choose Folder…**; choose where it is on this one.
- **Projects are only added.** Later changes to a project's settings stay on that computer.
- Deleting a task file deletes it on that computer only.
- **The archive** is a move: the computer that owns a task moves it in the repository, and the others move their copies when they next sync. A copy you changed there stays where it is.
- **`.before-sync` files:** when sync replaces text that it had never synced, it first copies it beside the file, as `<name>.before-sync` (then `-2`, `-3`, …). These are never sent; delete them when you no longer need them.
- **Not sent:** attached images and files (only their names, inside the task file), linked files and folders, folders without a task, and task files whose name before `.json` has a dot.

## Private projects

New projects are **Private** unless you change **Visibility**. Private ones are saved to `projects.local.yaml`, which is merged over `projects.yaml` when read. Your agents know the project, but Git does not publish it. If the folder is a Git repository, Task Center refuses to write private projects or tasks until `projects.local.yaml` and `tasks/` are in `.gitignore`.

This does not remove a project that was already committed: it stays in the Git history.

## Good to know

- Agents: Claude Code, Codex, Cursor, Gemini, Hermes, and OpenCode. Only installed ones are offered. Starting a coordinator has been tested with Claude Code, Hermes, and OpenCode.
- Task files are named by UTC time and the first words of the task, such as `20260102030405006-fix-the-empty-cart.json`.
- Task Center reads the `tasks/*.json` file and the live terminal. It checks Herdr’s terminal history when a known local terminal disappears.
- The mod runs programs: it looks for agent CLIs, lists their models, runs `git`, and reads and writes files in the coordinator folder. It uses the network only for sync, when that is on.
- Agents use your own accounts and limits.

## Develop

```sh
ln -s "$PWD/task-center/mods/task-center" ~/.config/herdr-app/mods/task-center
node --test task-center/mods/task-center/*.test.js  # the sync tests use Git with a local repository
herdr-app check ~/.config/herdr-app/mods/task-center
```

Herdr may not notice edits behind the link. Run the `ln` command again with `-sfn` to reload the mod.
