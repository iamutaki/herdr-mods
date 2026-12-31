# Task Center

Start coding tasks with the agent, model, and effort you choose, see which ones need you, and manage your projects from one small window.

![Task Center](preview.png)

A **coordinator** agent receives your task. It starts **developer**, **tester**, and **reviewer** agents with the commands you picked. How it works is up to the `AGENTS.md` in your coordinator folder.

## Set up

1. Install the mod (see the [main README](../README.md)).
2. Create a coordinator folder: copy [`example/`](example/), including `.gitignore`, and put your own projects in `projects.yaml`.
3. In Herdr, press `Cmd+Shift+P`, open **Task Center**, and choose that folder under **Projects**.

## Sidebar button

A button in the sidebar opens Task Center and counts the tasks that need approval. Herdr's own layouts are read-only, so duplicate yours first:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
```

Then add this to `~/.config/herdr-app/layouts/my-layout.json`, in the `sidebar` children, before `sidebar-footer`:

```json
{ "id": "task-center-button", "type": "block", "size": { "px": 36 },
  "content": { "mod": "task-center", "props": { "part": "button" } } }
```

## Private projects

**Add Private Project…** saves to `projects.local.yaml`, which is merged over `projects.yaml` when read. Your agents know the project, but Git does not publish it. If the folder is a Git repository, Task Center refuses to write private projects or tasks until `projects.local.yaml` and `tasks/` are in `.gitignore`.

This does not remove a project that was already committed: it stays in the Git history.

## Good to know

- Agents: Claude Code, Cursor, Gemini, Hermes, and OpenCode. Only installed ones are offered. Starting a coordinator has been tested with Claude Code only.
- Task status comes from two places: the live terminal, and the `tasks/*.json` file the coordinator is asked to keep current.
- The mod runs programs: it looks for agent CLIs, lists their models, runs `git`, and reads and writes files in the coordinator folder. It makes no network requests itself.
- Agents use your own accounts and limits.

## Develop

```sh
ln -s "$PWD/task-center/mods/task-center" ~/.config/herdr-app/mods/task-center
node --test task-center/mods/task-center/*.test.js
herdr-app check ~/.config/herdr-app/mods/task-center
```
