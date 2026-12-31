# Task Center

Start coding tasks with the agent, model, and effort you choose, see which ones need you, and manage your projects from one small window.

![New Task](screenshots/new-task.png)

A **coordinator** agent receives your task. It starts **developer**, **tester**, and **reviewer** agents with the commands you picked. How it works is up to the `AGENTS.md` in your coordinator folder.

## Set up

1. Install the mod. The [main README](../README.md) shows how, and how to use each page.
2. Create a coordinator folder: copy [`example/`](example/), including `.gitignore`, and put your own projects in `projects.yaml`.
3. In Herdr, press `Cmd+Shift+P`, open **Task Center**, and choose that folder under **Projects**.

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

## Add a project

**Projects → Add Project…** asks for a folder, then for the repository type: **Single repository** or **With submodules**. The type is filled in from the folder, and you can change it.

## Default agents for a project

Choose a project in **New Task** and its agents, models, and efforts are filled in. To change them for good, pick others and press **Save as Project Default**. They are saved with the project, in `projects.yaml` or, for a private project, `projects.local.yaml`:

```yaml
projects:
  website:
    path: ~/Code/website
    defaults:
      developer:
        agent: opencode
```

Roles a project does not set use the general `defaults`.

## When an agent stops early

Agents run out of context or usage, or crash. The coordinator is asked to keep a checkpoint next to the task file, `tasks/<id>.md`, so another agent can continue.

Open the task and choose **Resume…**, then an agent, model, and effort. **Use Fallback** fills in the `fallback` of the coordinator role from `projects.yaml`. If the old agent is still open, it and its workers are stopped first. Work done after the last checkpoint can be lost, except what is saved in the worktree.

Another agent can mean other costs and another company reading your code, so Task Center never switches by itself.

## Private projects

New projects are **Private** unless you change **Visibility**. Private ones are saved to `projects.local.yaml`, which is merged over `projects.yaml` when read. Your agents know the project, but Git does not publish it. If the folder is a Git repository, Task Center refuses to write private projects or tasks until `projects.local.yaml` and `tasks/` are in `.gitignore`.

This does not remove a project that was already committed: it stays in the Git history.

## Good to know

- Agents: Claude Code, Cursor, Gemini, Hermes, and OpenCode. Only installed ones are offered. Starting a coordinator has been tested with Claude Code, Hermes, and OpenCode.
- Task status comes from two places: the live terminal, and the `tasks/*.json` file the coordinator is asked to keep current.
- The mod runs programs: it looks for agent CLIs, lists their models, runs `git`, and reads and writes files in the coordinator folder. It makes no network requests itself.
- Agents use your own accounts and limits.

## Develop

```sh
ln -s "$PWD/task-center/mods/task-center" ~/.config/herdr-app/mods/task-center
node --test task-center/mods/task-center/*.test.js
herdr-app check ~/.config/herdr-app/mods/task-center
```

Herdr may not notice edits behind the link. Run the `ln` command again with `-sfn` to reload the mod.
