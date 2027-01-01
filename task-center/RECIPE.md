# Task Center

A small floating window, styled like a settings app, for starting coding tasks and seeing which ones need you. A sidebar on the left lists the pages; rounded cards with hairline-split rows fill the right.

![Dashboard](screenshots/dashboard.png)

## What you see

- A 720 × 500 window. The 176 px sidebar has a red 12 px close dot, then Dashboard, Usage, New, Needs Approval, Running, Failed, Completed, Projects, and Settings. Needs Approval, Running, and Failed show a count when it is not zero. The selected page has the accent color.
- **New:** a text field; a card with Mode, Project, and Max workers; a card with Coordinator, Developer, Tester, and Reviewer, each with agent, model, and effort; a Start button.
- **Needs Approval, Running:** one card per task with its whole note, then the actions that apply: Mark Done, Resume…, Reply…, and Approve. A chevron at the end of the title opens its terminal (a peek over the tab when no pane shows it); it is dimmed while that terminal is already in front of the docked panel. Before the project, and in each Completed row, small icons show the agents chosen for the task, one per agent, with their roles in the tooltip. Below 640 px the project goes under the title, which may take two lines; below 470 px the icons get their own line, here and in Completed rows.
- **Failed:** the same cards, with the reason from the note, or that none was given. The actions are Mark Done and Resume…/Recover…, which is the primary one.
- **Completed:** a card with one row per task: title, project and note, and a colored status dot. Completed tasks show when they finished, newest first. Below it, only when `tasks/archive/` exists, one line in the accent color, Open the archive folder. There is no archive browser and no setting.
- **Settings:** the coordinator folder (Open, Change…), the tasks folder (Open), and sync. Open never creates a folder. It opens by itself when there is no folder or it can't be read, and the pages that need one lead to it. Below 470 px a folder's buttons go under its path.
- **Projects:** a card of projects with path and worker limit, private ones marked "Private"; and Add Project. After a folder is picked, a card asks for the repository type (single, or with submodules) and visibility (private by default).

- **Sidebar button** (optional, props `{"part": "button"}`): a 28 px row with an icon, "Task Center", and the number of tasks that need approval. In a sidebar narrower than 160 px only the icon shows, in the blocked color when something waits.

- **Docked panel** (optional, props `{"part": "panel"}`, node id `task-center`): the same app in the layout. Under 640 px each role's choices go under its label. The task text grows with the page; drag its lower edge to resize it, or double-click the edge for the automatic height. Keep padding off the scroll area itself, or every page scrolls by that much. The sidebar button then shows and hides the panel, and opening the window shows the panel instead.

## How it behaves

- A field opens its options under its row, with a check mark on the current one. Project and model fields have a search box, and Enter picks the first match. The model field accepts any one-word model.
- Mode is Ask, Plan, or Task (`MODES` in `core.js`). Task is the default, and the page returns to it after Start. Start records `mode` in the task file and Resume keeps it; a missing or unknown value means Task. Task leaves the first message as it is; Ask and Plan add one paragraph before the task. Ask: answer, change no project files; the full answer is in the checkpoint file under "Answer", a summary in `note`. Plan: the full plan is in the checkpoint file under "Plan", the state is `approval`, and nothing is implemented before approval, also after Resume. The modes are instructions to the agent, not a technical block.
- Changing the agent resets its model and effort. Effort is disabled for agents without that option.
- The New page takes images: the text area reports a paste without text (`paste_other`), its card takes dropped files, and Add Image… opens the file picker. They show as small chips with a remove button. Start creates the folder `tasks/<task id>/`, copies them to `image-<n>.<type>` in it, keeps the names relative to the task file in `images`, and lists the paths in the first message. Start waits for a running paste. A start that can't save the task file removes its copies and the new folder, and keeps the draft. In `images`, only `<id>.image-<n>.<type>` (older tasks) and `<id>/image-<n>.<type>` of that task count. Pasted copies live in `~/.local/state/task-center/images`; when the mod loads, copies older than a week are removed, and an open draft keeps its own new.
- Start creates `tasks/<UTC timestamp>-<first words of the task>.json`, opens a tab with the coordinator and its first message, and records the terminal in the file. The first message names `<id>/checkpoint.md`, `<id>/<worker>.md`, and `<id>/brief-<worker>.md`.
- Placement: file state `done` is Completed, and `failed` is Failed, whatever the terminal and its workers do. Otherwise a blocked terminal, or state `approval` unless the agent is working, is Needs Approval. So is a task with a blocked live terminal anywhere below its own (a worker, found through `parent`), unless its agent asks its own question, shows its own prompt, or reports an error; the chevron then opens the worker's terminal, and otherwise stays on the coordinator's. Only an agent that reports `blocked` to Herdr is detected (seen: Gemini CLI 0.1.4 never reports; Codex reports nothing at its folder-trust prompt). The rest is Running: Working, Idle, or Stopped when the terminal is gone.
- When the task file has `options`, the card lists them; select one, then Send Choice. A selection belongs to the note and options it was made for, and is dropped when they change.
- Approve sends the agent a message quoting the request that was shown; Reply sends typed text. Every answer names the task by title and file name, because tasks can share a terminal. A reply quotes the note it was opened for; when that changes while the person types, Send is disabled, the text is kept, and Reply… takes it over to the new question. The file is read again just before sending; when it asks something else by then, nothing is sent. Both use `hc send` and set the file state to `running`. When the agent shows a prompt of its own, only the chevron is offered.
- Needs Approval has a badge that pulses, and Running a spinner that turns only while an agent works. Both also show in the sidebar button. Use the native `loop` and `spin`, never a timer.
- Choosing a project fills in its `defaults`, then the general ones. When the choices differ, Save as Project Default writes them to the file that defines the project. Agents… in a project row edits the same defaults in place, with Cancel and Save.
- The app opens on the Dashboard: a row of counts that open their pages, up to three tasks each for Needs Approval, Running, and, only when some task failed, Failed, the agent graph, a small column chart of the tasks completed on each of the last 7 days (it opens Completed), and one line with the Claude limits. It uses only data that is already loaded.
- The Dashboard's graph, under Agents, is a tree: Coordinator, one node per agent, then that agent's projects and workers. `graph.js` builds it. Only tasks that run or need approval are in it, not failed or done ones. Those with the same terminal on the same computer share an agent; tasks without a terminal do not. A project shows once per agent and is not shared between agents, so no lines cross. Workers are the live terminals whose `parent` is the agent's terminal, direct children only; another computer's agent has none. With several tasks the agent shows "N tasks", and the status of one that needs the person, else the first. Only agent nodes are clickable: they open the task's page. Status uses the same marks and words as the task lists, so a prompt of a worker at any depth shows on its agent. A node names the status before the agent, and the agent name is what truncates. From 672 px inside the window's border, at 100% zoom, the columns run left to right; below that "Worker waiting for you" would be cut, so it is an indented tree. Lines are 1 px boxes in the flex layout, with no measuring. The graph grows and the page scrolls; nothing is hidden.
- A terminal from `terminals()` names its agent in `report.app`, or in `program.key` when `program.agent` is set.
- Usage has one line per limit, and explains itself only when it is off or has no data. Only the Claude limits show in the sidebar and on the Dashboard. Codex accounts have one line each, told apart by plan and by when their weekly window ends: never merge them. Every other installed agent has a line with its recent sessions, and tokens when it tells them, read only while the page is open; it says No recent use or No data rather than disappear. It shows Claude Code's plan limits. `claude-usage.sh` is its status line, the documented source of `rate_limits`, and saves one small file per session, plus a monthly history of changes. A session adds to the history only when its own numbers changed and the last line does not have them yet. Never read the Claude sign-in, and never replace another status line. Within one window use only grows, so the highest number wins over idle sessions.
- Sync is off by default. `sync.js` pushes tasks, checkpoints, and `tasks/projects.yaml` (private projects without their folders; `projects.local.yaml` is never sent) to a private GitHub repository, checked with `gh` before every push. Its Git folder is in `~/.local/state/task-center/`, outside the coordinator folder.
- A worker's usage limit is reported in the task file as `limited`: `developer`, `tester`, or `reviewer`; other values are dropped, and it is part of the question. Such a card offers Choose Agent… (the Resume form for that role) instead of Approve. Continue sends the choice with the exact worker command, then saves it in `roles`. Every answer and Resume clear `limited`.
- A task records its `machine`. Never look up the terminal of a task from another computer: the same address can be another agent here. Such a task offers only Resume…, which moves it.
- Resume… is offered unless the agent is working. It asks for agent, model, and effort, ends the old terminal, and starts a new coordinator told to read the checkpoint: `tasks/<id>.md` when that file exists, otherwise `tasks/<id>/checkpoint.md`. It refuses while the old agent runs in a terminal Task Center did not start. A failed task in the same terminal does not hold back Resume of another one.
- When the mod loads (window, panel, or button), `archiveTasks` in `core.js` moves tasks that are `done` with `finished` more than 30 days ago to `tasks/archive/<YYYY-MM, UTC>/`, at most once a day per coordinator folder, one copy at a time, and never during `herdr-app check`. With sync on it syncs before and after, and does nothing when the first sync fails. It moves the record last, so an interrupted move is finished later; it skips a task rather than overwrite, follow a link, or take another task's files.
- Sync writes only the paths that match `TASK` in `core.js`, never through a link. An old path leaves the remote only when its archived copy is there or in the same commit. Text that was never synced is copied to `.before-sync` before it is replaced.
- The chevron shows the task's terminal, or the waiting worker's, and closes the window. `agent.focus` shows nothing for a terminal without a pane, so that one opens with `terminal.peek`. Mark Done appears on tasks that need approval, have failed, or have stopped.
- Dragging the sidebar moves the window. The red dot closes it.

## Built from

- One mod, `task-center`: `main.js` (view), `core.js` and `graph.js` (logic without UI, tested by `core.test.js` and `graph.test.js`), `sync.js`, `usage.js`, their shell scripts, and 11 icons; the rest are Herdr's own.
- `herdr` functions: `terminals`, `panes`, `run` (`tab.new`, `agent.focus`, `terminal.peek`), `exec`, `hc`, `readTextFile`, `writeTextFile`, `watchFolder`, `pickFolder`, `shared`.
- Programs: `sh`, `mkdir`, `git`, and the agent CLIs to list models.
- Data: `projects.yaml`, `projects.local.yaml`, and `tasks/` in the chosen folder.

## Watch out

- `tab.new` does not return its terminal. The mod finds the new one by its `where` label.
- The YAML reader supports nested maps of plain values only, no lists.
- Only `opencode mini` accepts a model interactively. Cursor puts the effort in the model name.
- In a layout row, the boundary between two fixed-width neighbors resizes the left one. Group the terminals and the Files panel in their own row, so the boundary next to Task Center resizes Task Center.
- Presses in the page area must not reach the window, or text selection drags it.
- Private files are written only when `git check-ignore` confirms them, or the folder is not a repository.

## Done when

- `node --test` and `herdr-app check` pass.
- Starting a task opens a tab with the chosen model, and the task appears under Running.
- Setting `"state": "approval"` in its file moves it to Needs Approval once the agent stops working.
- Adding a private project changes only `projects.local.yaml`.
