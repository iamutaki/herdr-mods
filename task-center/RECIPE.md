# Task Center

A small floating window, styled like a settings app, for starting coding tasks and seeing which ones need you. A sidebar on the left lists the pages; rounded cards with hairline-split rows fill the right.

![Task Center](preview.png)

## What you see

- A 720 × 500 window. The 176 px sidebar has a red 12 px close dot, then New Task, Needs Approval, Running, Completed, and Projects. Needs Approval and Running show a count when it is not zero. The selected page has the accent color.
- **New Task:** a text field; a card with Project and Max workers; a card with Coordinator, Developer, Tester, and Reviewer, each with agent, model, and effort; a Start button.
- **Needs Approval, Running, Completed:** a card with one row per task: title, project and note, a colored status dot, and buttons. Completed tasks show when they finished, newest first.
- **Projects:** a card of projects with path and worker limit, private ones marked "Private"; Add Project and Add Private Project; the coordinator folder.

- **Sidebar button** (optional, props `{"part": "button"}`): a 28 px row with an icon, "Task Center", and the number of tasks that need approval. In a sidebar narrower than 160 px only the icon shows, in the blocked color when something waits.

## How it behaves

- A field opens its options under its row, with a check mark on the current one. The model field has a search box and accepts any one-word model.
- Changing the agent resets its model and effort. Effort is disabled for agents without that option.
- Start creates `tasks/<UTC timestamp>.json`, opens a tab with the coordinator and its first message, and records the terminal in the file.
- Placement: file state `done` is Completed. A blocked terminal, or state `approval` unless the agent is working, is Needs Approval. The rest is Running: Working, Idle, or Stopped when the terminal is gone.
- Open jumps to the task's terminal. Mark Done appears on tasks that need approval or have stopped.
- Dragging the sidebar moves the window. The red dot closes it.

## Built from

- One mod, `task-center`: `main.js` (view), `core.js` (logic without UI, tested by `core.test.js`), three icons.
- `herdr` functions: `terminals`, `run` (`tab.new`, `agent.focus`), `exec`, `readTextFile`, `writeTextFile`, `watchFolder`, `pickFolder`, `shared`.
- Programs: `sh`, `mkdir`, `git`, and the agent CLIs to list models.
- Data: `projects.yaml`, `projects.local.yaml`, and `tasks/` in the chosen folder.

## Watch out

- `tab.new` does not return its terminal. The mod finds the new one by its `where` label.
- The YAML reader supports nested maps of plain values only, no lists.
- Only `opencode mini` accepts a model interactively. Cursor puts the effort in the model name.
- Presses in the page area must not reach the window, or text selection drags it.
- Private files are written only when `git check-ignore` confirms them, or the folder is not a repository.

## Done when

- `node --test` and `herdr-app check` pass.
- Starting a task opens a tab with the chosen model, and the task appears under Running.
- Setting `"state": "approval"` in its file moves it to Needs Approval once the agent stops working.
- Adding a private project changes only `projects.local.yaml`.
