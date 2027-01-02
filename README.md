# Task Center

Give a coding task to a team of AI agents, answer their questions, and follow the work, all inside the [Herdr](https://herdr.dev) desktop app.

![Dashboard: tasks that need approval, running tasks, the graph of agents, projects, and workers, and limits](task-center/screenshots/dashboard.png)

## Why use it

- **You choose who does what.** Pick the agent, model, and effort for the coordinator, developer, tester, reviewer, and maintainer.
- **You can use several Codex accounts.** Name them once, then [choose one for each role](task-center/README.md#codex-accounts).
- **Each project remembers its agents.** Choose the project, describe the work, and start.
- **You see when you are needed.** The dashboard shows the graph of agents, then running tasks, then the ones that wait for you.
- **You see who does what.** A graph on the dashboard links the coordinator, the agent of each running or waiting task, its project, and its workers, with their status and the flow between them.
- **Work can continue after an agent stops.** Resume from the last checkpoint, with the same agent or another one.
- **You see your limits.** 5-hour and weekly use of Claude Code and Codex, and when they reset.
- **Your tasks can follow you.** Optional sync between computers through your own private repository.
- **Private projects stay out of Git.** Your agents know them, but they are saved in a file that Git ignores. Only sync, if you turn it on, sends them to your private repository.
- **It uses what you have.** Claude Code, Codex, Cursor, Gemini, Hermes, and OpenCode, with your own accounts.

## Install

You need the Herdr desktop app and at least one of those agents.

**With your coding agent:** send it this message.

> Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/iamutaki/task-center/tree/main/task-center

**By hand:**

```sh
git clone https://github.com/iamutaki/task-center.git
cp -R task-center/task-center/mods/task-center ~/.config/herdr-app/mods/
cp -R task-center/task-center/example ~/coordinator
```

`~/coordinator` is your coordinator folder: it holds the rules for your agents, your project list, and your tasks. Then press `Cmd+Shift+P` in Herdr, open **Task Center**, and choose that folder under **Settings**.

To keep Task Center at the right of the main window, see [Dock it in the main window](task-center/README.md#dock-it-in-the-main-window).

## Use

**1. Add your projects.** Open **Projects → Add Project…** and choose a folder. New projects are private unless you change that. Remove the two example projects from `projects.yaml`.

![Projects: public projects and a private one with a lock](task-center/screenshots/projects.png)

**2. Start a task.** In **New**, describe the work, add any files or images it needs, type `@` to mention a project file, choose the mode, the project, and the agents, and press **Start**. The coordinator opens in a new tab and starts the other agents.

- **Task** (default): the agents carry out the work.
- **Ask:** the coordinator answers your question and is told to change no files. Read the summary on the task, and the full answer under "Answer" in `tasks/<id>/checkpoint.md`.
- **Plan:** the coordinator writes a plan under "Plan" in that file and waits for your approval before it changes anything.

Modes are instructions to the agent. They do not technically block file changes.

![New: choose a mode, a project, and an agent, model, and effort for each role](task-center/screenshots/new.png)

**3. Answer.** In **Needs Approval**, press **Approve**, pick an option and press **Send Choice**, or write a **Reply…**. **Open** shows the agent's terminal.

A task is also there while one of its workers shows a prompt; **Open** then shows that worker's terminal. This needs an agent that reports its status to Herdr: Gemini CLI 0.1.4 never does, and Codex reports nothing at its folder-trust prompt.

![Needs Approval: one task to approve and one with options](task-center/screenshots/needs-approval.png)

**4. Continue stopped work.** Press **Resume…** and choose an agent. It reads the checkpoint and checks it against the code before it goes on.

![Resume: continue a stopped task with another agent](task-center/screenshots/resume.png)

Finished tasks and their results stay under **Completed**. A task the agents could not finish is listed under **Failed** with the reason, and you can resume it.

More: [settings, private projects, Codex accounts, and limits](task-center/README.md).

## License

[MIT](LICENSE)
