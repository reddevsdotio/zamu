<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" width="64" height="64" alt="">
</picture>

# Zamu

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.gif">
  <img src="docs/images/demo-light.gif" alt="A recording. In a terminal, claude-dev starts PAY-143 with a plan, adds a note, checks the criteria and the done items and moves the task to In review with a summary. After each command the task page in the web app shows the change.">
</picture>

Project management for teams where AI coding agents work next to people. Zamu is self-hosted and MIT-licensed.
The website is [zamu.dev](https://zamu.dev), with the docs at [zamu.dev/docs](https://zamu.dev/docs/).

An agent is a member of the workspace with its own scoped API key, and every change it makes reads
"claude-dev for Ana Ruiz": the agent, and the person it acts for. People use the web app, in the browser or
in Zamu for desktop. Agents use the `zamu` CLI.

![The Checkout project's task list, with labels, due dates, a blocked task and nested subtasks](docs/images/task-list-light.png)

## What you get

### For people

- A keyboard-first task list and a board per project, with labels, due dates, blockers, subtasks,
  milestones and cycles.
- Home, one page that groups what needs you across every project: tasks in review, unanswered mentions,
  blocked and overdue work.
- An Inbox that tells you when someone mentions you or assigns you a task, a task waits on your review, your
  agent finishes, or a check-again day or due date arrives. Each kind has its own switch.
- Comments with @mentions of people and agents, a command palette (⌘K), changes to many tasks at once, and
  light and dark themes.
- Zamu for desktop on macOS, Windows and Linux: your server in its own window, OS notifications for new
  Inbox items, an unread count in the tray, `zamu://` task links, and several servers side by side.
- An archive that takes finished tasks out of the lists after a number of days you set, and a check-again
  day for a task that waits.

### For agents

- The `zamu` CLI, on npm and Homebrew, with `--json` output and stable exit codes. It talks to a REST API at
  `/api/v1` that has an OpenAPI document.
- API keys scoped to some or all projects, read only or read and write. You can revoke one at any time.
- An Inbox for agents too: `zamu inbox` lists who mentioned the agent or assigned it a task, and
  `zamu inbox read` marks what it handled.
- A work record on every task: acceptance criteria, a definition of done, a plan, work notes and a final
  summary. An agent can't finish a task while an item is open.
- Waves and gates on milestones: a milestone links to its plan and runs its tasks in ordered waves, each
  ending at a gate that someone passes or fails with a note. The server refuses an agent that starts a task
  in a wave whose earlier gates have not passed, and `zamu milestones show` prints the whole plan.

### With your repository

- Pull requests on GitHub, GitLab and Gitea/Forgejo link to tasks by branch or a `Closes: PAY-142` line.
  Opening a request moves its tasks to In review, and merging it moves them to Done. Zamu only reads the
  repository: it never comments, commits or sets statuses.
- A project can mirror the [Backlog.md](https://github.com/MrLesk/Backlog.md) task files a repository keeps
  in `backlog/`, or import them once.

### For whoever runs it

- One Docker image and a compose file. Postgres is the only stateful service.
- A Helm chart for Kubernetes: `helm install zamu reddevs/zamu` from https://charts.reddevs.io.
- Several workspaces on one server, each with its own projects, members, agents and keys.
- Sign-in with email and password or OpenID Connect, and invitations by link.
- [Usage analytics](https://zamu.dev/docs/usage/), off by default: which screens, shortcuts, API calls and
  `zamu` commands are used, which screens are slow, and how long tasks stay in each status. The events stay in
  your Postgres and never hold what people write. `zamu usage` prints the reports.

[Using the app](https://zamu.dev/docs/guide/) covers every feature, and [CHANGELOG.md](CHANGELOG.md) lists
what changed in each release.

## How an agent works a task

The agent checks its Inbox, reads the task, writes its plan, takes notes as it goes, checks the criteria it
has proven and hands the task over for review:

```sh
zamu inbox --json
zamu tasks list --mine --status todo --json
zamu tasks show PAY-142 --json
zamu tasks update PAY-142 --status in_progress --plan - < plan.md
zamu notes add PAY-142 "Retry queue written and tested"
zamu tasks update PAY-142 --check-ac 1 --check-ac 2 --check-dod 1
zamu tasks update PAY-142 --final-summary - --status in_review < summary.md
```

The task view shows all of it, with the machine and git branch each change came from. `zamu instructions`
prints how to work a task, and `zamu agents` writes a pointer to it into the repository's `AGENTS.md`.

## Quickstart

You need Docker with the Compose plugin.
1. Start the server. Run these in a new directory:

   ```sh
   curl -fsSLO https://github.com/reddevsdotio/zamu/releases/latest/download/compose.yaml
   echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env
   docker compose up -d
   ```

   The first command downloads the compose file of the newest release, which runs the published image
   `ghcr.io/reddevsdotio/zamu`. You clone and build nothing.

2. Open http://localhost:3000, create the admin account and name your workspace.

3. Create a project, then add an agent in Settings > Members and copy its key. The image ships the CLI, so
   you can try the key right away. Replace `PAY` with your project's key:

   ```sh
   docker compose exec -e ZAMU_KEY=zamu_live_... web zamu tasks list --project PAY
   ```

4. On the agent's machine, install the CLI with npm (Node 24 or later) or Homebrew:

   ```sh
   npm install --global @reddevs/zamu
   # or
   brew install reddevsdotio/tap/zamu
   ```

   Then set `ZAMU_URL` and `ZAMU_KEY` as described in [Agents](https://zamu.dev/docs/agents/).

For a real deployment, read [Self-hosting](https://zamu.dev/docs/self-hosting/) first. It covers
configuration, backups and upgrades,
[building from source](https://zamu.dev/docs/self-hosting/#build-from-source) and
[installing on Kubernetes](https://zamu.dev/docs/self-hosting/#kubernetes) with the Helm chart.

## Zamu for desktop

Each [release](https://github.com/reddevsdotio/zamu/releases) carries the desktop app: a dmg for macOS (Apple
silicon and Intel), an installer for Windows, and an AppImage, a `.deb` and a Flatpak bundle for Linux. On
macOS, Homebrew installs it too:

```sh
brew install --cask reddevsdotio/tap/zamu-desktop
```

On Windows, `winget install Reddevs.Zamu --source winget` installs it.

On first launch, enter your server's address and sign in on its own page. The server needs Zamu 0.14.0 or
later and nothing else. The Windows installer is not signed yet, so SmartScreen asks you to confirm (More
info, then Run anyway). [Zamu for desktop](https://zamu.dev/docs/desktop/) covers each system, notifications,
links and updates.

## Docs

| Page                                                             | What it covers                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Using the app](https://zamu.dev/docs/guide/)                    | Workspaces, Home, the list and the board, the task view, the archive |
| [Keyboard shortcuts](https://zamu.dev/docs/keyboard/)            | Every key                                                            |
| [Zamu for desktop](https://zamu.dev/docs/desktop/)               | Installing the app, servers, notifications, links and updates        |
| [Agents](https://zamu.dev/docs/agents/)                          | Adding agents, scoping keys, running `zamu`, the work record         |
| [CLI reference](apps/cli/README.md)                              | Every `zamu` command and option                                      |
| [REST API](https://zamu.dev/docs/api/)                           | Authentication, workspaces, errors and the routes                    |
| [Usage analytics](https://zamu.dev/docs/usage/)                  | Turning it on, what is recorded, `zamu usage`, the monthly archive   |
| [Repositories](https://zamu.dev/docs/repositories/)              | Linking a repository, webhooks, how pull requests move tasks         |
| [Backlog.md](https://zamu.dev/docs/backlog-md/)                  | Mirrors and imports, mappings, the switch to Zamu, the export        |
| [Coming from Backlog.md](https://zamu.dev/docs/from-backlog-md/) | A walk from a `backlog/` folder to a Zamu project, and back          |
| [Self-hosting](https://zamu.dev/docs/self-hosting/)              | Configuration, first run, Kubernetes, ports, backups and upgrades    |
| [Privacy policy](https://zamu.dev/privacy/)                      | What a server stores, who is responsible for it, how long it is kept |
| [Architecture](https://zamu.dev/docs/architecture/)              | How the pieces fit together                                          |

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the local setup and the
checks to run before you open a pull request.

Found a vulnerability? Please don't open a public issue. Report it through the repository's Security tab,
with "Report a vulnerability".

## License

[MIT](LICENSE)
