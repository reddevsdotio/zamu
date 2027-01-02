# End-to-end tests

Playwright specs that run against the Docker Compose stack. From the repository root:

```sh
pnpm exec playwright install chromium         # once
pnpm e2e                                      # every spec
pnpm e2e e2e/palette.spec.ts                  # one spec
```

`pnpm e2e` builds the CLI and the image, starts the compose stack as project `zamu-e2e` on a fresh volume at
http://localhost:3100 and runs the specs in this folder, then removes the stack. It leaves the development
database alone.

The specs share one server and admin account. Whichever runs first sets the server up and the others sign
in, so each spec also runs alone. The stack sets `APP_ENCRYPTION_KEY` and the git settings the Backlog.md
specs need, and `USAGE_ANALYTICS=on` for the usage spec (`stack.ts`).

Locally the suite runs Chromium's headless shell. Against a stack that is not on localhost (`E2E_BASE_URL`
on another Docker host) it runs full Chromium, which needs more system libraries.

## In CI

The suite runs in one worker, so CI splits it over seven runners, each with a stack and a database of its own
(`e2e-shard` in `.github/workflows/ci.yml`):
- `e2e 1/6` to `e2e 6/6` run `pnpm e2e --shard=N/6` with `E2E_SKIP_UPGRADE=1`. Playwright deals the spec
  files out in order, so a new spec lands in a shard without a change to the workflow.
- `e2e upgrade` runs `pnpm e2e e2e/upgrade.spec.ts`. It pulls 0.8.0 to 0.11.0 from GHCR through the
  `E2E_0_<minor>_IMAGE` variables and keeps the three images it builds from git in the Actions cache.

The check named `e2e` passes when all seven passed. Each job uploads its Playwright report as `e2e-report-<shard>`.
To run what a shard ran, use the same command: `E2E_SKIP_UPGRADE=1 pnpm e2e --shard=3/6`.

A spec file can't use data another spec file made: in CI the two may run on different servers. Inside one
file the tests still run in order on the same server.

## Variables

| Variable              | Default    | Effect                                                             |
| --------------------- | ---------- | ------------------------------------------------------------------ |
| `E2E_SKIP_UPGRADE=1`  | off        | Skips the upgrade spec, the slowest one.                           |
| `E2E_SKIP_BACKLOG=1`  | off        | Skips the Backlog.md specs.                                        |
| `E2E_SKIP_DESKTOP=1`  | off        | Skips the desktop app spec.                                        |
| `E2E_DESKTOP_SHOTS`   | unset      | Folder the desktop app spec also writes its screenshots to.        |
| `E2E_SKIP_BUILD=1`    | off        | Reuses the last image, CLI build and desktop app build.            |
| `E2E_KEEP_STACK=1`    | off        | Keeps the stacks and the Forgejo containers running after the run. |
| `E2E_COMPOSE_PROJECT` | `zamu-e2e` | Compose project name.                                              |
| `E2E_PORT`            | `3100`     | Port of the main stack.                                            |
| `E2E_UPGRADE_PORT`    | `3101`     | Port of the upgrade spec's stack.                                  |
| `E2E_OWNERS_PORT`     | `3102`     | Port of the `WORKSPACE_CREATION=owners` web container.             |
| `ZAMU_IMAGE`          | `zamu:e2e` | Tag of the image the suite builds and runs.                        |
| `E2E_BASE_URL`        | localhost  | Address of a stack on another Docker host.                         |

Set the project name, the ports and the image tag when another checkout runs the suite on the same machine.

## Specs

- `work-record.spec.ts`: an agent works a task from a scratch git clone on a feature branch (criteria and a
  plan at creation, notes, a checked criterion, the summary) and is refused at In review with an open
  criterion; the person waives it in the finishing dialog and moves the task; the Notes filter and the
  machine and branch under History; Settings > Task defaults and the done items new tasks start with.
- `person-and-agent.spec.ts`: the M1 flow on the 0.7.0 screens, from setup (or sign-in) to an agent working
  through the CLI: New project from the sidebar, quick create, the list keys and the task view.
- `home.spec.ts`: Home. The old Dashboard, My tasks and Projects links redirect there; an agent puts a task
  in review and mentions its person from the CLI, the person answers the mention from Home with the
  keyboard, the sidebar count follows `/home/counts`, and `zamu dashboard --json` still matches the API.
- `m10.spec.ts`: an agent creates a milestone's tasks from one file after a dry run, and a bad file creates
  none; search by a word of a description; the checklist and the hints after `zamu tasks update`;
  `zamu show --brief`; `zamu tasks list --drift` and the Status out of date group on Mine and Everyone;
  `zamu projects create --link --agents` from a fresh clone, with its refusals; the nightly job of
  `docs/backlog-md.md`, run as written there against a bare remote; `zamu tasks list --ready-to-check` and the
  "How to check" note.
- `labels.spec.ts`, `due-dates.spec.ts`, `blockers.spec.ts` and `subtasks.spec.ts`: the four task fields.
  Labels created from the picker, the label filter, and rename and delete in Settings > Labels; due dates in
  the list and the picker, the Due date filter, and overdue tasks on Home; blockers with the loop refusal;
  subtasks that take the parent's assignee and expand in place on the board.
- `palette.spec.ts`: the command palette, from finding a task by key to the Set status step.
- `bulk.spec.ts`: selecting tasks with X, Shift+↓ and ⌘A, and changing them from the action bar and the keys.
- `project-delete.spec.ts`: deleting a project from its settings and with `zamu projects delete`, including the
  refused cases and the keys that covered it.
- `project-priority.spec.ts`: the owner sets one project High and one Low in General settings, and Assigned to you
  on Home goes from task priority to the order by project priority, with a dated task of the Low project last;
  the mark on Urgent and High rows; a member reads the level as text, and their key gets 403 (exit code 4 in
  `zamu`) and saves nothing; `zamu tasks list` and `zamu projects list` in the new order.
- `project-ranking.spec.ts`: the Projects page in the workspace settings, in a workspace of its own that the spec
  deletes at the end. The owner moves a project across the Normal line with the keyboard and it is still High after
  a reload; swapping two High projects swaps their Medium tasks on Home and in the task list, and the preview shows
  the swap before the drop; a member sees the same list without handles, and the API refuses their `PUT` with 403.
- `archive.spec.ts`: Settings > Archive with its preview, the nightly `tasks.archive-due` job run right away
  with the clock it is given (`jobs.ts`), archiving three tasks from the action bar and Undo, the Archived
  filter, archived results last in the palette, a read-only archived task and Restore.
- `check-again.spec.ts`: a check-again day and its required reason from the task view, the waiting chip and
  dimmed card, Display options' "Waiting tasks: Hidden" with the column footer, a day that has come on the
  board and in Home's Check again group, and `zamu tasks update --check-again`, `--no-check-again`,
  `tasks list --waiting` and `--ready-to-check`.
- `task-links.spec.ts`: Open task links in the desktop app, switched on in Settings > You > Notifications. A task
  address opened in a new tab hands its `zamu://` link over once, with its query, also from the sign-in page; a
  reload, a task opened from the list, a new tab opened from Zamu and `?open=browser` don't. The links are
  caught in the page, since headless Chromium has no app to open.
- `notifications.spec.ts`: the Inbox. A person mentions a second, invited person from the comment box; the
  second sees the sidebar count, opens the Inbox with G then I and lands on the comment (`?n=` and
  `&comment=`, the marked comment, "Back to Inbox"), the count drops and Esc goes back. An agent's key moves a
  task to In review and its person gets "finished and moved it to In review" and no review row. The
  `notifications.dates` job, run twice with a fixed clock (`jobs.ts`), notifies a check-again day once.
  `zamu inbox --json` and `zamu inbox read` as the agent; Shift+U marks all read and ⌘Z (Ctrl+Z) undoes
  exactly that; with Mentions off in Settings > You > Notifications a new mention writes nothing.
- `pull-requests.spec.ts`: starts its own Forgejo container from `docker/forgejo/`, attaches it to the stack's
  network and adds the webhook through Forgejo's API. It covers the Repository page, the work branch from
  `zamu`, a draft request linking by branch and by a `Closes:` line, In review when it is ready and Done on
  the merge, the merged-with-open-criteria flag and Home group, a link by hand with its preview and the
  other-repository refusal, closing on merge off, a request closed without merging, a bad signature on the
  status line and Check now catching up with the webhook off.
- `waves.spec.ts`: an agent's `zamu` sets up a milestone with a plan link, three waves and their gates, and
  `zamu milestones show` prints it. The agent is refused a task in a locked wave, while a person gets the
  warning and starts it anyway. Pass waits for the wave's tasks and the agent passes W1; a gate failed from
  the web app shows the stop line; Alt+↓ and Alt+↑ move a task between waves. It also covers the milestone
  list's status line and the page in the dark theme.
- `usage.spec.ts`: usage analytics from the API, `zamu` and the browser. A call with an API key, from a script
  and from `zamu`, reaches `GET /usage/events` with its procedure, status and duration; a refused one carries
  `OPEN_ITEMS`, there and in the summary; no event holds a title or a search text; a member's key and a key
  for one project get 403; and `GET /usage/lifecycle` has the intervals of a task moved to In progress and In
  review. Then the CLI: a command that works, a refused update and an unknown command leave reports, the next
  command sends them, and the export has the three with their exit codes and without a flag's value; `zamu
  usage events`, `lifecycle` and `summary` print for an agent of the owner and exit 4 for a member's key.
  Last, a browser session: Home, the project, a task in the peek and as a page, a tab, the List / Board
  switch, a search and G then H reach the export with their route patterns, the browser's API calls name their
  page, and no event holds a title, the search text or an address. Settings shows the line about recording.
  The server writes events every 2 seconds, so the spec polls the export.
- `workspaces.spec.ts`: a second workspace with the same project key, created from the switcher; switching
  with the switcher and the palette, two tabs on two workspaces, an invitation that opens its workspace,
  leaving, the no-workspace page, changing the address with old links still working, deleting, the CLI
  picking a login by the clone's remote, and `WORKSPACE_CREATION=owners` on a second web container.
- `work-views.spec.ts`: the board with its display options, milestones, cycles, comments with mentions from
  the web and the CLI, the list keys around group rows, Home across two projects and the theme.
- `backlog-mirror.spec.ts` and `backlog-import.spec.ts` (Playwright project `backlog-md`, after the others):
  each starts its own Forgejo container from `docker/forgejo/`, attaches it to the stack's network and
  removes it at the end. They cover connections, setup and the Mappings step's suggestions, the mirrored
  views, the fields and the work record read from the files and their locks, webhooks and a new webhook
  secret, refreshes, `zamu backlog`, refused changes, Edit mappings, the switch to Zamu with an open pull
  request in its check, `zamu backlog export` into a scratch git clone (read back with the Backlog.md
  parser), deleting a mirrored project and import.
- `upgrade.spec.ts`: walks one database through the old releases to the new image. See below.
- `desktop.spec.ts` (Playwright project `desktop`, last): Zamu for desktop. See below.

## The desktop app spec

`desktop.spec.ts` builds the app (`pnpm --filter zamu-desktop build`) and starts it with Playwright's Electron
support, as `electron apps/desktop`, with an empty user data folder (`ZAMU_DESKTOP_USER_DATA`) and its own
`XDG_STATE_HOME`. The packed app can't be driven this way: its fuses switch off the Node inspector flags
Playwright attaches with, and it loads only its own `app.asar`. The build is the code electron-builder packs.

It checks these:
- The first-launch page refuses an address nothing answers on, then adds the stack's server after its
  `/api/healthz` check, and Ana signs in on the server's own page in the window.
- An agent mentions Ana through the API. Within one 30-second poll the main process shows the notification
  (the spec swaps Electron's `Notification` for a recorder), and clicking it opens the task with `?n=`.
- A second launch with a `zamu://` link hands it to the running app, which opens the task. The app wrote
  `zamu/desktop.json` under `XDG_STATE_HOME`, the file `zamu open` reads.
- With the stack's web container stopped, the next page load shows the app's offline page. Once the container
  is back, Try again returns to the server. This is why the spec runs last in its own project.

Electron needs a display and GTK 3. On Linux without `DISPLAY` the spec starts its own `Xvfb` (GitHub's Ubuntu
runners have it). Outside CI it skips with a message when Electron can't start (no display server, no
`libgtk-3.so.0`); in CI that fails the run. Run one spec on its own with `pnpm e2e --project desktop`. The
spec attaches light and dark screenshots of the first-launch page, the Inbox and the offline page, and the main
process's log. On a host without GTK, run it in the Playwright image with the host's network and Docker
socket, after building the app, the CLI and the image on the host:

```sh
pnpm --filter zamu-desktop build && pnpm --filter @zamu/cli build
docker run --rm --network host --ipc=host -u "$(id -u):$(id -g)" --group-add "$(getent group docker | cut -d: -f3)" \
  -e HOME=/tmp -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$(command -v docker):/usr/local/bin/docker:ro" -v /usr/libexec/docker/cli-plugins:/usr/libexec/docker/cli-plugins:ro \
  -v "$PWD:$PWD" -w "$PWD" mcr.microsoft.com/playwright:v1.64.1-noble \
  env E2E_SKIP_BUILD=1 node_modules/.bin/playwright test --project desktop
```

`E2E_SKIP_BUILD=1` reuses the `zamu:e2e` image, so build it on the host first: any `pnpm e2e` run does.

## Store screenshots

`e2e/store/` takes the screenshots of Zamu for desktop for the store listings. It is not part of `pnpm e2e`:

```sh
pnpm store:screenshots
```

It has its own config and server. `server.ts` starts a throwaway `postgres:18` container on a free port (so it
needs Docker), applies the migrations, runs the dev seed as the Northwind workspace, gives PAY-120 a work
record through the agent's key and starts the built web server on a free port. `screenshots.spec.ts` then
opens the app on that server and takes five screens, each in light and dark: the PAY board, PAY-120 with its
work record, the Payouts v2 milestone in waves, the Inbox and Home. The window's content area is 1440 × 860 at
scale 1, and every shot is checked for that size. They land in `test-results/store-screenshots/<platform>`
(`linux`, `macos` or `windows`) as `<slot>.png`, or in `STORE_SHOTS_DIR`. The container and the server are
removed at the end. `E2E_SKIP_BUILD=1` reuses the web and desktop builds.

### Pushing to Capture Intake

The slots are declared in `apps/desktop/store/intake-definitions.json`, and `intake.config.json` at the root
names the Capture Intake project. With `INTAKE_PASS` set to an open store pass of the OS you run on, the spec
pushes every shot to its slot with the `intake` CLI (0.9.0 or later) from `PATH`. The CLI talks to the Capture
Intake server set in `CAPTURE_INTAKE_URL`, with the token it keeps in its own configuration:

```sh
intake project sync --check                     # exit 4: the definitions changed, run intake project sync
intake pass open 0.15.0/linux/store
INTAKE_PASS=0.15.0/linux/store pnpm store:screenshots
intake missing --pass 0.15.0/linux/store
```

Before the first shot, the spec stops with a message when `intake` is missing or older than 0.9.0, when
`CAPTURE_INTAKE_URL` is unset, when the pass is closed or lacks a slot, or when the key names another OS.
Without `INTAKE_PASS` nothing leaves the machine and the push test is skipped. Leave the pass open: it is
reviewed and closed in Capture Intake.

On a host without GTK, run the spec in the Playwright image as the desktop spec does, after
`pnpm --filter web build && pnpm --filter zamu-desktop build`:

```sh
docker run --rm --network host --ipc=host -u "$(id -u):$(id -g)" --group-add "$(getent group docker | cut -d: -f3)" \
  -e HOME=/tmp -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$(command -v docker):/usr/local/bin/docker:ro" -v /usr/libexec/docker/cli-plugins:/usr/libexec/docker/cli-plugins:ro \
  -v "$PWD:$PWD" -w "$PWD" mcr.microsoft.com/playwright:v1.64.1-noble \
  env E2E_SKIP_BUILD=1 node_modules/.bin/playwright test -c e2e/store/playwright.config.ts
```

The image has no `intake`, so push the folder from the host afterwards:

```sh
node e2e/store/intake.ts 0.15.0/linux/store test-results/store-screenshots/linux
```

## Site visit

`e2e/site/visit.spec.ts` checks what a visit to zamu.dev leaves in the browser and what it sends. It is not part of
`pnpm e2e`, and the `site` job of CI runs it:

```sh
pnpm --filter site build
pnpm site:visit
```

It needs Playwright's Chromium and no server. The spec answers `https://zamu.dev` from the files in `apps/site/dist`,
because the analytics script sends only from that host. It answers PostHog's address itself and keeps what arrives,
so a run sends nothing to PostHog. It fails when:
- a visit to the landing page, the docs, the privacy policy or a missing page leaves a cookie, or anything in local
  storage, session storage, IndexedDB or the cache. It searches the docs and changes page on the way.
- anything but the theme toggle writes to local storage
- a page view, the Copy button of the quick start, a GitHub link or a desktop download does not send its event
  exactly once
- a page asks another host for anything

The config starts Chromium with `--disable-blink-features=AutomationControlled`. Without it the page sees a browser
that a program drives, and the analytics script sends nothing there.

## Site screenshots

`e2e/site/` takes the screenshots on the landing page of zamu.dev. Like the store screenshots, it is not part of
`pnpm e2e`:

```sh
pnpm site:screenshots
```

It writes ten files over the ones in `apps/site/src/assets/shots`, or to `SITE_SHOTS_DIR`. Commit them with the
change that made them differ. Each of the five screens is taken from the web app in headless Chromium, in light and
dark, at 1440 × 900 and scale 1:

| File                 | Screen                                                                |
| -------------------- | --------------------------------------------------------------------- |
| `task-<theme>.webp`  | PAY-142 with its summary, criteria and done items                     |
| `pr-<theme>.webp`    | PAY-13, scrolled to its pull request and the move to In review        |
| `waves-<theme>.webp` | The Payouts v2 milestone: two gates passed, W3 open, W4 and W5 locked |
| `home-<theme>.webp`  | Home, with tasks of three projects to review                          |
| `inbox-<theme>.webp` | The Inbox with eight unread notifications                             |

It needs Docker and Playwright's Chromium. `server.ts` starts the server of the store screenshots with the same
seed. `story.ts` then moves the seeded data to one fixed time, Wednesday 18 November 2026 at 9:53 UTC, and adds
what the seed lacks. It renames PAY-120 to PAY-142 and writes its work record, gives PAY-13 a description and a
note, and moves a task of Mobile app and one of Help center to In review. A second web server on that database
serves the pictures. Its clock and the browser's stand still at that time, so a run on the same code writes the
same bytes. Both servers and the container are removed at the end. `E2E_SKIP_BUILD=1` reuses the web build.

Run it again when one of the five screens changes, or when a change to the dev seed touches a task they show. The
landing page crops the pictures at fixed offsets, so check the page after a run. Don't run it at the same time as
`pnpm store:screenshots`: it stops with a message when it finds two new store containers.

## Demo recording

`e2e/demo/` takes the recording at the top of the README and on the landing page of zamu.dev. Like the
screenshots, it is not part of `pnpm e2e`:

```sh
pnpm demo:recording
```

It writes four files over the ones in `docs/images`, or to `DEMO_OUT_DIR`: `demo-light.gif` and `demo-dark.gif`,
and the last frame of each as `demo-light.png` and `demo-dark.png`. The landing page shows the PNG to a visitor
who asked for reduced motion. Commit the four files with the change that made them differ.

The recording is 1040 × 800 and shows the task page of the web app above a terminal. Ana creates PAY-143 for
claude-dev, and the spec runs four commands with the built CLI and claude-dev's key:

| Command                                                          | What the task page then shows             |
| ---------------------------------------------------------------- | ----------------------------------------- |
| `zamu tasks update PAY-143 --status in_progress --plan -`        | In progress, and the plan                 |
| `zamu notes add PAY-143 "..."`                                   | The note in the activity                  |
| `zamu tasks update PAY-143 --check-ac ... --check-dod ...`       | Three criteria and two done items checked |
| `zamu tasks update PAY-143 --status in_review --final-summary -` | In review, and the summary                |

The terminal prints what the CLI answered. The spec does not film the screen. It sets a state, takes a picture of
it in a light and a dark browser, and gives the frame a duration, so the recording is as long as the durations add
up to, whatever the speed of the machine. It fails when a recording passes 60 seconds or 10 MB. Today each is
about 28 seconds and 0.9 MB.

It needs Docker and Playwright's Chromium. `server.ts` starts the server of the site screenshots, with the data
`story.ts` adds, but dated today and with a clock that runs: the commands write at the time of the run, and the
rest of the data has to fit that. So the dates in the recording are those of the day it was taken, and a second
run writes other bytes. The server and the container are removed at the end. `E2E_SKIP_BUILD=1` reuses the web
and CLI builds.

Run it again when the task page or the output of one of the four commands changes. Don't run it at the same time
as the store or site screenshots.

## The upgrade spec

`upgrade.spec.ts` starts a second stack (`zamu-e2e-upgrade`, port 3101) and moves it through these steps,
adding data at each one:
1. Release 0.1.1.
2. M2.1 (0.3.0).
3. 0.6.0, where it mirrors a Backlog.md repository from its own Forgejo container and creates an agent key.
4. 0.8.0, when that release exists.
5. 0.9.0, when that release exists.
6. 0.10.0, when that release exists. It finishes a task there.
7. 0.11.0, when that release exists. It adds a milestone with tasks there.
8. The new image.

On the new image it checks these:
- Every task key and route still works.
- The 0.7.0 migrations backfilled the mirror's labels, due date, blockers and parent with no history lines.
- The key from 0.6.0 gets 401, as the old prefix is gone, while a new key starts with `zamu_live_`.
- A mirrored task's criteria, done items, plan, notes and summary have moved out of its description into the
  work record, again with no history lines.
- The workspace keeps its slug, each person has a last-used workspace, and an old task link redirects to
  `/w/<slug>/p/...`.
- Archiving is off on every existing project (a new one gets 14 days), each finished task has the time it was
  finished, and the Repository page opens for a project that had a repository.
- Every milestone keeps its tasks and progress, with no waves, no plan link and no new history lines.
- Every project from before the upgrade is Normal, with no position.

The older images come from `E2E_M1_IMAGE`, `E2E_M2_1_IMAGE`, `E2E_0_6_IMAGE`, `E2E_0_8_IMAGE`,
`E2E_0_9_IMAGE`, `E2E_0_10_IMAGE` and `E2E_0_11_IMAGE`, pulled when missing. Without them the spec builds each image once from
git as `zamu:m1-0.1.1`, `zamu:m2.1-<ref>`, `zamu:release-0.6.0` and `zamu:release-<ref>`, which takes a few
minutes each the first time. CI gives it the GHCR images of 0.8.0 to 0.11.0 (see In CI above). When a release
adds a step here, add its variable to the `e2e upgrade` job once the image is on GHCR.

The 0.8.0 to 0.11.0 steps build from the tags `0.8.0`, `0.9.0`, `0.10.0` and `0.11.0`, or from the refs in
`E2E_0_8_REF`, `E2E_0_9_REF`, `E2E_0_10_REF` and `E2E_0_11_REF` (for example `0.8.0-rc.1`). With neither the tag nor one of
the variables, the spec skips that step with a message.
