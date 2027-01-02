# Architecture

This page is for contributors. Read it to find where a change belongs and why the code is laid out the way
it is.

Zamu is a TypeScript monorepo with four apps and six shared packages. Postgres holds all state: the data,
the sessions and the job queue.

## Terms

Five terms come up all over this page.
- An **actor** is who a request acts as: the user, its kind (person or agent), the workspace and the role
  there, the key scope, and the person an agent acts for.
- The **contract** is the set of Zod schemas and oRPC routes in `packages/contracts`. The server, the web app
  and the CLI all build on it.
- A task's **work record** is what a person or an agent writes while working on it: acceptance criteria,
  done items, a plan, work notes and a final summary.
- A **mirror** is a project that reads its tasks from the Backlog.md files in a repository. Zamu refuses
  writes to the fields those files own.
- A **request** is a pull request or a merge request.

## Components

```text
     browser, or Zamu for desktop               zamu CLI (agents, people)
               |  oRPC RPC + session cookie     |  REST + Bearer zamu_live_ key
               v                                v
   +-----------------------------------------------------------+
   | apps/web  (TanStack Start on Nitro, one Node process)     |
   |   pages + SSR | /api/v1 | /api/auth | /api/webhooks       |
   +-----------------------------------------------------------+
               |                 calls                |  enqueues jobs
               v                                      v
   packages/core  ------------------------------->  Postgres  <---  apps/worker
   (business rules)    Drizzle, one transaction     (data, sessions,   (pg-boss jobs,
                                                     pg-boss queue)     calls core)
```

### Apps

`apps/web` is the only HTTP server. It renders the pages with server-side rendering and serves five groups
of routes:

| Route                           | What it serves                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------ |
| `/api/v1`                       | The oRPC contract, as REST with an OpenAPI document and as oRPC's RPC protocol |
| `/api/auth`                     | Better Auth                                                                    |
| `/api/webhooks/backlog/{id}`    | Push notifications from git hosts                                              |
| `/api/webhooks/repository/{id}` | Pull and merge request events                                                  |
| `/api/healthz`                  | The health check, with the server's version for the desktop app                |

Every page lives under `/w/$workspace/`, where `$workspace` is the workspace's slug. Settings screens also
call TanStack Start server functions.

`apps/worker` runs pg-boss, the job queue. It creates the queues, registers one handler per job name,
schedules the recurring jobs and stops cleanly on SIGTERM. It runs TypeScript through `tsx`, with no build
step.

`apps/cli` is the `zamu` command.
- It talks to `/api/v1` over plain REST with an API key, prints tables or `--json`, and exits with stable
  codes.
- tsdown bundles it, so it carries the contract package inside. The guides that `zamu instructions` prints
  ship inside the bundle too.
- It is published to npm as `@reddevs/zamu` and to the Homebrew tap `reddevsdotio/tap`.
  `scripts/npm-package.ts` builds the folder npm gets. The pnpm workspace package `@zamu/cli` itself is
  never published.
- `scripts/homebrew-formula.ts` writes the Homebrew formula from `docker/homebrew/zamu.rb.template`.

`apps/desktop` is Zamu for desktop, an Electron app. It is a client like the browser: it loads a server's
own pages and talks to the server only through them and the API. See
[Zamu for desktop](#zamu-for-desktop) below and [apps/desktop/README.md](../apps/desktop/README.md).

`apps/site` is the public website, zamu.dev. It is a static site built with Astro, and it shares no code
with the server at run time.
- The landing page is `src/pages/index.astro`. At build time `src/lib/release.ts` asks GitHub for the newest
  release, for the version next to the quick start and the installer links. When the request fails, the page
  links to the releases page.
- Starlight renders the docs under `/docs`, and the privacy policy at `/privacy`. The loader in `src/docs`
  reads `docs/*.md` and `CONTRIBUTING.md` in place, takes each title from the first heading and rewrites the
  links, which are written for GitHub. `src/docs/pages.ts` maps each file to its route and its place in the
  sidebar. `src/docs/diagrams.ts` draws each Mermaid block while the site builds, so a page loads no script
  for its diagrams.
- Every docs page is also served as Markdown, at its address with `.md` in place of the last slash, and
  `/llms.txt` lists those copies for agents.
- Search engines may index every page. `robots.txt` allows them all and names the sitemap at
  `/sitemap-index.xml`, which the build writes for the landing page and the docs.
- It takes its colours and type from `apps/web/src/styles/tokens.css`, and its screenshots from
  `pnpm site:screenshots`, which runs the web app on seeded data.
- Every page carries one inline script from `src/lib/analytics.ts`, about 1 KB, that counts the visit. It posts a
  page view to the capture endpoint of PostHog's EU cloud, and one event for a click on the Copy button of the
  quick start, on a link to the repository or on a desktop download. The events use PostHog's cookieless mode.
  PostHog computes a visitor ID that changes every day from the IP address and the user agent, and stores
  neither. The page loads no script from PostHog, sets no cookie and writes nothing to storage. Only pages on
  zamu.dev send, so a local build sends nothing. A browser that sends Do Not Track or Global Privacy Control
  sends nothing either, and a content blocker that blocks PostHog stops the events.
  [The privacy policy](privacy.md#the-website-zamudev) lists what an event holds, and `pnpm site:visit` checks
  the built pages in a browser.

### Packages

`packages/contracts` holds the Zod schemas for every entity and input, the oRPC contract, the error codes,
and the `zamu.v1.*` shapes of the CLI's `--json` output. Everything else imports its types from here.

`packages/core` holds the services: workspaces, projects, tasks and their work record, comments and notes,
milestones and their waves and gates, cycles, labels, Home, members, keys, git connections, Backlog.md,
repository links and pull requests, the archive, notifications, and usage events with their reports.
- Each service takes a context (database, clock, time zone, git settings, job queue), the actor and a parsed
  input.
- `authz.ts` decides who may do what, and every service calls it first.
- `criteria.ts` applies the operations on criteria and done items. It also holds the finishing rule: an
  agent can't move a task to In review or Done while an item is open.
- `waves.ts` holds the waves, the gate results and the lock rule (see [Waves and gates](#waves-and-gates)).
- `drift.ts` decides whether a task's status is out of date (see [Status drift](#status-drift)).
- `priority-order.ts` holds the order of tasks across projects, and `project-ranking.ts` reads and writes the
  ranking of the projects (see [The order across projects](#the-order-across-projects)).
- `notifications.ts` writes every notification, reads the Inbox and stores the switches (see
  [Notifications](#notifications)).
- `usage.ts` records and exports usage events (see [Usage events](#usage-events)), and `lifecycle.ts` computes
  how long tasks stay in each status (see [The task life cycle](#the-task-life-cycle)).

`packages/db` holds the Drizzle schema, the SQL migrations that drizzle-kit generates, and a test helper.
The helper creates a throwaway database and applies every migration to it.

`packages/auth` sets up Better Auth with the organization, API key and generic OAuth plugins.
- It resolves each request to an `Actor`.
- It blocks Better Auth's endpoints under `/api/auth` that create, change or delete workspaces and
  memberships. Core does that work, so its rules always apply.

`packages/git-providers` holds read-only clients for GitHub, GitLab and Gitea/Forgejo behind one
`GitProvider` interface. Every call is a `GET`.
- The interface covers repository lookup, file trees, file contents, open pull or merge requests that touch
  a folder, one request by number, and the requests updated since a time.
- The package also has `parseRequestUrl`, webhook signature checks that also parse request events, and a
  host check that refuses private and cloud metadata addresses.

`packages/backlog-md` is a pure parser and writer for a Backlog.md folder, with no I/O. It takes file
contents and returns typed tasks, milestones and errors. `write.ts` turns tasks and milestones back into
file contents.

Packages export their TypeScript source directly (`"exports": "./src/index.ts"`). Only the web app, the CLI
and the desktop app have a build.

### Deployment

One Docker image holds all three apps. `docker/entrypoint.sh` picks a role from the first argument:

| Argument            | What the container does          |
| ------------------- | -------------------------------- |
| `web` (the default) | Runs the web server              |
| `worker`            | Runs the worker                  |
| `migrate`           | Applies the migrations and exits |
| `zamu`              | Runs the CLI                     |

`docker-compose.yml` runs Postgres, then `migrate`, then `web` and `worker`. It builds the image from the
checkout. Each release also carries the file as `compose.yaml`, which runs the image the release published
and builds nothing. `apps/cli/scripts/compose-file.ts` generates it from `docker-compose.yml`, so the two
cannot drift, and CI starts a server from the generated file. [Self-hosting](self-hosting.md) covers
configuration.

The desktop app is not in the image. The release workflow builds it on macOS, Windows and Linux runners
and attaches the packages to the GitHub release.

The site is not in the image either. `.github/workflows/site.yml` builds it from `main`, checks its links
and deploys the files to GitHub Pages. It runs when a push changes the site or the docs, and after each
release, so the landing page names the new version.

## Where data lives

### The work record

A task's work record is spread over a few tables, all in `packages/db/src/schema/app.ts`:

| Data                                    | Where                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------- |
| Acceptance criteria and done items      | `task_item` rows, `kind` `criterion` or `done`, numbered by `position` |
| Plan and final summary                  | `task.plan` and `task.final_summary`                                   |
| Work notes                              | `comment` rows with `kind = note`                                      |
| Who wrote the plan or summary, when     | The latest activity row that changed it; no extra columns              |
| Machine and branch of a change          | `activity.machine` and `branch`, `comment.machine` and `branch`        |
| A project's default done items          | `project.default_done_items`, copied into new tasks                    |
| Implementation notes of a mirrored file | The task's Backlog.md block (`backlog_data`), read-only                |

Every change to an item writes an activity row with the item's number and text, so history reads right
after a reorder.

Mirrored tasks get the same rows from their file, with `source = backlog`. Zamu refuses every write to them.

### Pull requests, the archive and check-again days

The schema is in `packages/db/src/schema/pull-requests.ts` and `app.ts`.

| Data                                 | Where                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------- |
| A project's repository link          | `repository_link`: connection, default branch, webhook, check state    |
| Requests Zamu has seen               | `pull_request`, one row per project and number; `Closes:` keys too     |
| Which tasks a request links, and why | `task_pull_request`: `via_branch`, `via_description`, `via_hand`       |
| A link removed by hand               | `task_pull_request.removed_at`, so branch and description skip it      |
| The branch a task was started from   | `task.work_branch`                                                     |
| When a task closed                   | `task.closed_at`, set on entering Done or Canceled                     |
| Archived                             | `task.archived_at`, `archived_by_id` (null for the job and Backlog.md) |
| Merged with open items               | `task.merged_done_at`, cleared when the task leaves Done               |
| Check again                          | `task.check_again_on` and `check_again_reason`, set together           |
| The archive setting                  | `project.archive_after_days`, null for off                             |

### Where waves and gates live

The schema is in `packages/db/src/schema/waves.ts`. `task.wave_id` is in `app.ts`.

| Data                    | Where                                                                      |
| ----------------------- | -------------------------------------------------------------------------- |
| A milestone's plan link | `milestone.plan_url`: a web address or a file path, never the plan itself  |
| Waves                   | `wave`: milestone, `position` (the number, from 1, dense), name, gate text |
| Gate results            | `gate_result`: state, note, actor, person acted for, machine, branch, time |
| A gate's state          | The newest `gate_result` row of the wave; none means open                  |
| The wave a task is in   | `task.wave_id`, null for none; always a wave of the task's milestone       |
| A task's wave changes   | Activity rows with a `wave` change that stores the wave's number and name  |

There is no unique index on `position`, so a reorder rewrites the numbers in one statement.

### Where notifications live

The schema is in `packages/db/src/schema/notifications.ts`.

| Data                         | Where                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| A notification               | `notification`: one row per recipient and event, with `kind`, task, actor and `read_at` |
| The comment of a mention     | `notification.comment_id`, set to null when the comment row goes                        |
| Why the system made a change | `notification.cause`: the request URL of a git move to In review                        |
| The day of a dated one       | `notification.on_date`, for `check_again` and `due`                                     |
| Kinds a person switched off  | `notification_setting`, one row per user and kind that is off; no row means on          |
| One dated notification a day | A partial unique index on recipient, task, kind and `on_date`                           |

Grouping has no column. "review-bot mentioned you 3 times" is a read-time rule in `listInbox`: rows for the
same recipient, task, actor and kind within 30 minutes of the group's first share a `groupId`.

### Where usage events live

The schema is in `packages/db/src/schema/usage.ts`: one table, `usage_event`, with one row per event.

| Data                              | Where                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------- |
| What happened                     | `kind` (`view`, `ui`, `api` or `cli`) and `name`: the page, its part, the procedure or the command |
| Who did it                        | `actor_id` and `on_behalf_of_id`, set to null when the account goes                                |
| How it ended                      | `status`, `code` and `duration_ms`                                                                 |
| Where it came from                | `client`, `client_version`, `route`, `machine` and `branch`                                        |
| The project and the task it names | `project_key` and `task_key`, as text from the request; no foreign keys                            |
| The rest                          | `props`, with fixed keys per kind (`usagePropsSchemas` in `packages/contracts`)                    |

The keys are text so that recording needs no lookup, and a deleted task keeps its events. The time a task spent
in a status is not stored: it is computed from `activity`.

## How data moves

### Workspaces

A **workspace** is a Better Auth organization. Every row that belongs to one carries its id, directly or
through its project, and every core query filters by `actor.workspaceId`.
- Keys are unique per workspace only. Two workspaces can each have a project `PAY`.
- Old slugs live in `workspace_slug_alias`, so links made before a rename still resolve.
- The workspace a person used last is `user.last_workspace_id`.

A request names its workspace with the `x-zamu-workspace` header (`WORKSPACE_HEADER` in
`packages/contracts`). What the header does depends on the credentials.
- A session acts in the workspace the header names, by its current or an old slug. Without the header it
  uses the workspace used last, then the oldest membership. A signed-in person who is not a member gets 403
  `NOT_A_MEMBER`, not 401.
- An API key acts in the workspace its metadata names. A header that names another one gets 403
  `WORKSPACE_MISMATCH`. The CLI sends its login's slug on every request, so a wrong key fails loudly.

#### The workspace in the web app

In the web app the slug comes from the URL. The layout route `routes/_app/w/$workspace/route.tsx` does the
setup:
- It resolves the slug. An old slug redirects to the current one, and a workspace you are not in sends you
  to `/`.
- It records the workspace as the one used last.
- It puts the workspace's API set in the route context as `context.api`.

An **API set** is a client that sends the header, plus TanStack Query helpers whose keys start with
`['w', slug]`. Because of those keys, a cached list from one workspace never shows in another, and
switching needs no cache reset.

Components get the same set from `useApi()` in `lib/workspace.tsx`. `useWorkspace()` adds the name and
slug.

Server functions take `{ workspace, input }` (`inWorkspace()` in `lib/server-fn.ts`). They resolve their
actor with `runInWorkspace`, which sets the header the same way.

`/` and the paths from before 0.10 (`/p/…`, `/settings/…`) redirect to the same path under the workspace
used last (`lib/landing.ts`).

### A request from the web app

1. A page loader calls the client in `context.api`, or a component calls the one from `useApi()`. Both come
   from `apps/web/src/lib/orpc.ts` and send `x-zamu-workspace` with the page's slug.
2. During server-side rendering, the client calls the oRPC router in the same process with the incoming
   request's headers, so there is no HTTP round trip. In the browser, it posts to `/api/v1/rpc/*` with the
   session cookie.
3. Middleware in `apps/web/src/server/api/base.ts` turns the cookie or API key and the workspace header into
   an `Actor`, or answers 401 or 403 before the input is parsed. The handler also refuses
   cookie-authenticated writes from other origins.
4. The procedure in `router.ts` hands the parsed input and the actor to a core service.
5. The service checks authorization, writes in one Drizzle transaction, and records an activity row for each
   task change in that same transaction.
6. Errors leave as RFC 9457 problem bodies with a `code`, a `requestId` and field `issues`. The browser and
   the CLI decode them back into typed errors.

Task writes can carry `ifUpdatedAt`. When the stored task is newer, the API answers `409 TASK_CHANGED` with
the current task, and the web app rolls back its optimistic update.

### A request from the CLI

The CLI builds the same contract client over `OpenAPILink`, so its requests are plain REST. It sends
`Authorization: Bearer zamu_live_...` against `/api/v1/...`, with `x-zamu-workspace` set to the login's
slug.

From the middleware on, the path matches the web app's. Key scope (all projects or a list, read or read and
write) narrows what the actor may do.

#### Which login a command uses

The CLI stores one login per server and workspace in `$XDG_CONFIG_HOME/zamu/config.json`.
`apps/cli/src/workspace.ts` picks one per command, in this order:
1. `--workspace`.
2. `ZAMU_KEY`.
3. The login cached for the clone's git remote (`$XDG_STATE_HOME/zamu/clones.json`).
4. The login whose workspace links the remote or has the project `.zamu.json` names.
5. The default.

#### Source headers and the offline queue

Every CLI request also carries `x-zamu-machine` and `x-zamu-branch`. `apps/web/src/server/context.ts` reads
them into the request's source, and core stores it on the activity rows, notes and gate results it writes.

When the server doesn't answer within 5 seconds, the CLI keeps some kinds of write to an existing task in a
local queue (`$XDG_STATE_HOME/zamu/queue.json`, under a lock file). It sends them before its next request.

### Background jobs

Core declares the jobs in `packages/core/src/jobs.ts`, and their handlers in `job-handlers.ts`:

| Job                   | Runs                            | What it does                                                  |
| --------------------- | ------------------------------- | ------------------------------------------------------------- |
| `invitations.expire`  | daily, 03:00 UTC                | marks expired invitations                                     |
| `cycles.end-due`      | hourly                          | ends overdue cycles in `APP_TIME_ZONE`, moves open tasks on   |
| `backlog.poll`        | hourly                          | queues a refresh for each Backlog.md mirror                   |
| `backlog.refresh`     | on demand                       | reads one mirror and applies the difference                   |
| `repository.event`    | on demand                       | applies one request event a webhook delivered                 |
| `repository.poll`     | hourly at :45                   | queues a `repository.sync` for each project with a repository |
| `repository.sync`     | on demand                       | reads the requests updated since the last check, applies each |
| `tasks.archive-due`   | daily, 02:30 in `APP_TIME_ZONE` | archives closed tasks past their project's days               |
| `notifications.dates` | daily, 07:00 in `APP_TIME_ZONE` | writes the day's check-again and due notifications            |
| `notifications.prune` | daily, 03:00 in `APP_TIME_ZONE` | deletes notifications older than 90 days                      |
| `usage.prune`         | daily, 03:30 in `APP_TIME_ZONE` | deletes usage events older than 180 days                      |

A refresh starts from setup, a push webhook, the hourly poll, Refresh now in the web app, or
`zamu backlog refresh`.

A producer enqueues a job inside the Drizzle transaction of the write that caused it, so the job row exists
only if that write commits.

The web server holds a send-only pg-boss client that starts on its first enqueue. The worker does the
scheduling and the work.

### A Backlog.md mirror

1. A git host posts a push to `/api/webhooks/backlog/{id}`. The route reads the raw body once, and core
   checks the signature with the source's decrypted webhook secret.
2. A push to the default branch queues a `backlog.refresh`. Bursts within 60 seconds collapse into one run.
3. The worker reads the `backlog/` folder at the branch head through `packages/git-providers`, parses it
   with `packages/backlog-md` and applies the difference in one transaction. A Postgres advisory lock on the
   source makes a second worker skip the run.

Fields that come from the files are read-only in Zamu, the work record included. Comments and cycles stay
editable.

A one-time import is the other mode. It reads the files once, and from then on Zamu owns the tasks.

### Pull requests

A request reaches Zamu in three ways, and all three end in one function, `applyRequest` in
`packages/core/src/pull-requests.ts`.

```mermaid
flowchart TD
  hook["Repository webhook"] --> receive["receiveRepositoryWebhook"]
  receive --> event["repository.event job"]
  backlog["Backlog.md webhook<br/>of a mirror"] --> event
  poll["repository.poll,<br/>hourly at :45"] --> sync["repository.sync job,<br/>one per link"]
  hand["Link by hand"] --> apply["applyRequest"]
  event --> apply
  sync --> apply
  apply --> move["setStatusFromSource moves the tasks"]
```

The three ways in:
1. A webhook. A git host posts a request event to `/api/webhooks/repository/{id}`, and the route reads the
   raw body once. `receiveRepositoryWebhook` in `pull-requests.ts` checks the signature with the link's
   decrypted secret, records the delivery on `repository_link`, and enqueues `repository.event` with the
   parsed request. A mirrored project's Backlog.md webhook hands its request events to the same path.
2. The hourly check. Every hour `repository.poll` queues a `repository.sync` per link. `syncRepository` in
   `repository.ts` lists the requests updated since the last check and refreshes the default branch.
3. A link made by hand.

`applyRequest` then does the rest:
1. It stores the request. It drops an event older than the stored `host_updated_at`.
2. It recomputes the links by work branch and by `Closes:` keys.
3. It writes link and unlink history.
4. It moves tasks through `setStatusFromSource` in `tasks.ts`. A request that is opened or ready moves its
   tasks to In review. A request merged into the default branch moves them to Done when the link closes on
   merge.

Nothing moves in these cases:
- An event from before `moves_from`. Zamu sets `moves_from` when the link is made and when its connection
  changes, so the first check only records what exists.
- A mirrored project. Its tasks never move.

A move made by a request is an activity row with no actor, `origin = 'git'`, the request URL in
`origin_ref`, and a `cause` (`{ kind: 'pull_request', provider, number, event, ... }`). The timeline turns
these rows into a `system` actor that names the host. The nightly archive writes rows with no actor, origin
`app` and an archive cause.

The work branch comes from `x-zamu-branch`. A CLI write that sets the status to In progress or In review
records it on the task (`workBranchFor` in `tasks.ts`) and links the open requests Zamu knows for it.

### The archive

`packages/core/src/archive.ts` archives and restores by hand and runs the nightly job.
- An archived task is read-only. Every write path calls `assertTaskWritable`, which refuses with
  `TASK_ARCHIVED`.
- Lists, boards, Home, the dashboard, project counts and pickers filter on `archived_at is null`.
- Milestone, cycle and subtask progress keep counting archived tasks.
- For a mirrored project the Backlog.md refresh sets and clears `archived_at` from the file's folder
  (`archive/tasks/`), and the export writes archived tasks there.

### Waves and gates

`packages/core/src/waves.ts` holds the waves and their gates. The lock rule is computed in one place,
`waveStates`.
- One query reads the waves of a set of milestones with the latest result of each gate.
- For each wave it returns the number, the gate state, whether the wave is current or locked, and the wave
  it waits for. A wave is locked while an earlier wave's gate has not passed.
- The milestone plan, the task and list rows, the milestone summaries and the refusal all read it, for a
  whole list at once. So the page, the CLI and the server never disagree.

The refusal sits in `tasks.ts` next to the finishing rule (`OPEN_ITEMS`).
- An agent starts a task when it moves it from Backlog or Todo to In progress or In review, on update, bulk
  update or create. When the task's wave is locked, the service throws `WaveLocked` (`409 WAVE_LOCKED`).
- People are never refused. The web app warns them with one start guard that every status path calls.
- `setStatusFromSource` (pull requests, Backlog.md refreshes) never checks the lock.
- Passing a gate checks the wave's tasks and throws `GateTasksOpen` (`409 GATE_TASKS_OPEN`).

Putting a task in a wave goes through `applyTaskPatch`. It writes one `task.updated` row and moves the task
to the wave's milestone in the same row. Changing a task's milestone clears its wave, and so does a
Backlog.md refresh that changes it.

Wave writes take row locks in a fixed order:
- Writes that touch tasks lock the task rows first (in id order, as bulk changes do), then the milestone
  row.
- Writes that touch only waves lock the milestone row. That keeps the numbers dense when two reorders race.

### Status drift

A task drifts when its status no longer says what is going on. `packages/core/src/drift.ts` holds the rule,
and nothing about it is stored. It gives one of three kinds, or none:
- `settled`: every item is checked or waived, and the task is not in review yet.
- `started`: an item is checked, and the task is still in Backlog or Todo.
- `quiet`: the task is In progress, its last change or comment is over 7 days old, and no check-again day lies
  ahead.

The file has the rule twice. `driftOf` takes a row that is already loaded. `driftKindSql` is the same rule in
SQL, for finding the drifting tasks of a workspace without loading the others. `drift.test.ts` runs both on
the same tasks and fails when they differ.

Three places read it:
- The `drift` filter of the task list (SQL).
- The `drift` field of each list row (the function).
- The Status out of date group on Home (SQL), which is one more branch of Home's query. Home's counts leave
  it out.

### The order across projects

A project has a level, `project.priority` (0 Low, 1 Normal, 2 High), and a place inside it,
`project.priority_position`, null while the project is unranked. `setProjectRanking` writes the positions, and a new
level set through `updateProject` clears the project's position.

The order is there twice, as SQL and as a function. Change both: `priority-order.test.ts` in core sorts the same
rows with each and fails when they differ.

`packages/core/src/priority-order.ts` holds the SQL. `priorityOrder(task, project)` returns four sort keys for the
two table aliases it gets:
1. Urgent tasks, then High tasks, from any project. All other tasks tie.
2. The project's level.
3. The task's priority.
4. The project's position. A project without one comes last.

Two places sort with it, and add their own keys after it so the order is total:
- `GROUP_ORDER` in `home.ts`, for each Home group that sorts by priority.
- The default order and `sort=priority` of the task list in `tasks.ts`. Each key comes with its direction and
  SQL type, so the list's cursor compares the same keys it sorts by.

Inside one project keys 2 and 4 are equal for every task, so its list sorts by task priority alone.

`comparePriorityOrder` in `packages/contracts/src/project-ranking.ts` is the function. The Projects page in the
workspace settings uses it, through `rankingPreview`, to show what a move does to the viewer's Home before the drop
saves anything.

`packages/core/src/project-ranking.ts` serves `/projects/ranking`:
- `getProjectRanking` returns the projects in order and the tasks for the preview. They come from
  `assignedPreview` in `home.ts`, which runs Home's own query, so the preview holds the tasks Home shows.
- Each of those tasks carries `tail`, its place by the keys Home adds after the four above. The browser can then
  sort them in Home's order under any ranking.
- `setProjectRanking` writes every level and position in one transaction. It locks the workspace's project rows in
  id order, so two rankings wait for each other. A project in none of its lists becomes unranked.

Only owners and admins set a level or a position, through the action `project.prioritize` in `authz.ts`.
`createProject`, `updateProject` and `setProjectRanking` check it before they save anything, and a ranking needs it
on every project of the workspace. It refuses every agent, whoever the agent acts for. Otherwise an agent could
move its own project up.

### Creating several tasks at once

`createTasks` in `tasks.ts` serves `POST /tasks/batch`. It runs in one transaction, so a refused entry leaves
nothing behind.
- Each entry goes through the steps `createTask` uses: `draftNewTask`, `insertNewTask` and `recordNewTask`.
  Defaults, history and refusals are those of a single create.
- The function looks up keys, milestones and waves first, then takes one run of task numbers. The numbers
  follow the order of the request. Parents go in before their subtasks, and blockers once every row exists.
- `tasksBatchIssues` in `packages/contracts` finds the faults between entries, such as a repeated `ref` or a
  loop. The server calls it, and so does `zamu tasks create --from --dry-run`.

The transaction locks the project row with `for no key update`, then the existing tasks it names, the
milestones and the waves. A plain `for update` on the project could deadlock. A wave write holds task rows
when it inserts its history, and those history rows reference the project, which takes a `key share` lock on
it. `for no key update` lets that lock through and still stops two creates from taking the same numbers.

### Notifications

`packages/core/src/notifications.ts` is the only code that writes a notification. Each write path calls it
inside the transaction of the change that causes the notification, so a change that rolls back leaves none,
and there is no outbox or job in between:
- `createComment` and `updateComment` in `comments.ts` call `notifyMentions` after storing the mentions. An
  edit passes only the members it adds.
- `createTask`, `createTasks`, `applyTaskPatch` (bulk changes too) and `setStatusFromSource` in `tasks.ts` call
  `notifyTaskChange` or `notifyTaskChanges` for assignments and moves to In review or Done.
- The `notifications.dates` job calls `sendDateNotifications`. The unique index makes a second run on the same
  day write nothing.

One SQL statement per change picks the recipients and drops the ones the rules leave out: the actor's own
user, a recipient who is no longer a member, an agent for kinds other than `mention` and `assigned`, a kind
the recipient switched off, and an archived task. The person a review waits on is read with the same rule as
Home.

Backlog.md refreshes (`backlog/apply.ts`) never call it: the files are the source, and a first import would
flood every Inbox.

`listInbox` and `inboxCount` filter by recipient and workspace, and by the projects of a scoped key. The mark
functions filter the same way, so ids of someone else's notifications change nothing.

### Usage events

A server started with `USAGE_ANALYTICS=on` records every API call whose caller is known. `config.ts` reads the
switch once, and `context.ts` puts a **recorder** in the core context. `createUsageRecorder` in
`packages/core/src/usage.ts` builds it, and it is the only way into the table. With the switch off the recorder
drops everything.

An API call becomes an event in `apps/web/src/server/api/base.ts`, which runs three middlewares around each
procedure:
1. `recorded` is the outermost. It notes the start time, and when the call ends it reads the status, the
   problem code and the caller the inner ones found. It then passes the call to `recordCall` in
   `server/usage.ts`.
2. `problems` maps errors to problem bodies, so `recorded` sees their final status and code.
3. `authenticated` finds the actor and leaves it where `recorded` can read it. A key sent with another
   workspace's slug is refused, but its own actor is known, so that refusal is recorded too.

The browser, the CLI and the server's own calls during rendering all pass through these. Server functions
don't: `runForRequest` in `features/settings/adapter.ts` passes them to the same `recordCall`, under the name
each caller gives `runInWorkspace`. The two routes that take events are not recorded.

`recordCall` keeps the parts of a request that can't be content: the project and task keys from the input,
the version in the user agent, the machine and branch headers, and `x-zamu-route` when it is a route pattern
of the generated route tree (`usage-routes.ts`). The recorder checks each value again. One that doesn't fit
is stored as null, and an event whose name or `props` don't fit is dropped.

The recorder writes its buffer in one insert every 2 seconds or every 100 events, one insert at a time, so it
holds at most one database connection. A failed insert is logged and its events are lost. Past 10,000 waiting
events it drops new ones. When the server shuts down, the Nitro plugin `config-check.ts` writes what is left.

Page views and interface events come from the browser. `apps/web/src/features/usage` collects them:
- `<UsageCapture>` sits in the layout route of `/w/$workspace` and starts the tracker (`tracker.ts`) in an effect,
  only when `GET /me` says that the server records usage. Until then there is no listener, no timer and no
  request, and `track()` does nothing.
- The tracker follows the router. Each new pathname closes one visit and opens the next. `page.ts` turns the
  pathname into the full path of the deepest matched route, the form `usage-routes.ts` checks on the server. The
  load time ends when the router is done, no query on screen still waits for its first answer, and two frames
  have painted.
- `track('tasks.view', 'board')` in `track.ts` records a part of a page. A name or a value that is not in the list
  is a type error. The file has no React in it, so the kit, the palette's registry and `lib/orpc.ts` can import it.
- In the kit, `Tabs`, `SegmentedControl`, `Menu` and `Dialog` take a `usage` prop with the event's name and record
  themselves. `useHotkeys` records every shortcut that fires, and the palette's registry every command that runs.
- `lib/orpc.ts` adds `x-zamu-route` and `x-zamu-client` to each API call while a tracker runs.

The names and values are a closed list, `USAGE_UI_EVENTS` in `packages/contracts/src/usage.ts`, and the server
refuses the rest. `apps/web/src/ui/usage-lists.test.ts` keeps it complete. It reads the source and fails on a
shortcut or a palette command the list doesn't have, on a `Tabs` or `SegmentedControl` in `features/` without a
`usage` name, and on an event that nothing sends.

A `zamu` command that fails before it reaches the server is known only to the CLI, so the CLI reports each
command itself. `apps/cli/src/invocation.ts` notes the command and the flag names while Commander parses them.
`usage-reports.ts` stores one report per command in `$XDG_STATE_HOME/zamu/usage.json`, under a lock file, for a
server whose last answer carried `x-zamu-usage: on`. The next command sends the reports to `POST /usage/cli`
next to its own requests, and `recordCliReports` in core hands them to the recorder.

Reads go through `assertUsageReader` in `authz.ts` and filter by `actor.workspaceId`. The `usage.prune` job is
the one query that covers every workspace. The worker runs it with the switch on or off.

### The task life cycle

`packages/core/src/lifecycle.ts` turns a task's `activity` rows into status intervals when a report asks for
them. `intervalsSql` holds that rule once, in SQL, and `reviewedIntervalsSql` adds the review waits and the
moves back. Two reports use them:
- `taskLifecycle` serves `GET /usage/lifecycle`. It pages by task and returns the whole life of each. While
  usage is recorded, it also counts the API calls of each In progress interval.
- `usageSummary` in `usage-summary.ts` adds the time per status of each project to the counts from `usage_event`.

Both run in one read-only transaction, so their queries see the same snapshot. [Usage analytics](usage.md) has
the rules in words.

### Zamu for desktop

The app has three kinds of page, each in its own Electron session:
- A server's pages, one session per saved server (`persist:server-<id>`), so each keeps its own cookies.
  The preload `src/preload/server.ts` exposes `window.zamuDesktop` on the server's own origin. Its type,
  `ZamuDesktopBridge`, is in `packages/contracts/src/desktop.ts`.
- The app's own pages (first launch, App settings, the link prompt, offline), served from `app://zamu`.
  They are a small React app in `apps/desktop/renderer`, built with Vite from the web app's UI kit through
  an alias. Their preload exposes `window.zamuApp`.
- Identity provider pages during a sign-in, in the server's session, with neither bridge.

The web app reads the bridge with `useDesktop()` in `apps/web/src/features/desktop`. With it the pages mark
the window's drag areas (CSS keyed on `data-desktop`, which the preload sets on `<html>`), list the saved
servers in the person menu, show the update card in the sidebar, and leave out "Open in desktop app". They
also report the workspace on screen through `workspaceChanged`. Without the bridge nothing changes, and
`useDesktop()` returns null during hydration, so the server's HTML always matches the first render.

Adding a server reads `/api/healthz`, which answers `{ status, version, app: "zamu" }`. The version comes
from `ZAMU_VERSION` at build time (the release passes the tag) and reads `0.0.0-dev` without it. The app
accepts 0.14.0 and later, and `0.0.0-dev`.

The main process polls the Inbox of the reported workspace: `GET /api/v1/inbox/count`, and when the count
changes, `GET /api/v1/inbox?tab=unread`. It calls `session.fetch` on the server's session, so the requests
carry the person's session cookie, and it sends the workspace header as the page does. It polls every 30
seconds with the window open and every 60 from the tray, and waits 5 minutes after a failure. Items newer
than the last one seen become OS notifications, and three or more fold into one.

The main process keeps each view to its server: a navigation guard lets a sign-in page hand over to its
identity provider and back, sends every other link to the default browser and blocks other schemes. Views
run with context isolation and the sandbox, the preloads pass only functions, IPC arguments are checked
again in the main process, and Electron fuses turn off `RunAsNode` and the inspect flags.

`zamu://<host>/w/<slug>/p/<PROJECT>/<KEY>` mirrors the web address. `packages/contracts/src/desktop-links.ts`
converts both ways for the web app, the CLI and the desktop app. The app writes
`$XDG_STATE_HOME/zamu/desktop.json` on each launch (inside Flatpak that is the sandbox's own
`~/.var/app/io.reddevs.Zamu/.local/state`), and `zamu open` opens the `zamu://` link when it finds that file
in either place.

With "Open task links in the desktop app" on (kept in the browser's localStorage), the web app hands over a task
address that was opened from outside. `apps/web/src/features/shell/task-links.tsx` decides once per page load,
from the navigation type, the referrer and the address, and runs in the root route so that `/signin?redirect=…`
hands over too. `stayInBrowser()` in `desktop-links.ts` marks an address with `?open=browser` when the person
asked for the browser. The CLI and the desktop app use it, and the page drops the mark.

The Flatpak asks for no filesystem or D-Bus name grants beyond the tray's watcher. Open at login goes
through the Background portal: `apps/desktop/src/main/dbus.ts` is a small session-bus client (Electron has
none) and `background-portal.ts` sends `RequestBackground` and waits for the request's `Response` signal.
`apps/desktop/build/linux` holds the AppStream metainfo and desktop file a Flathub build installs.

### From a mirror to Zamu as the source

A mirror reads from the repository. The other direction starts with the switch. Settings > Backlog.md calls
two server functions:
1. A check, which asks the git host for open pull or merge requests that change the folder.
2. The switch, which stops the mirror (`backlog_source.detached_at` and `detached_by_id`) and makes every
   field editable.

From then on the repository's `backlog/` folder can be a copy of Zamu:
1. `zamu backlog export` reads `GET /api/v1/projects/{project}/backlog/export`.
2. Core builds the answer with the writer in `packages/backlog-md`.
3. The CLI writes the files into the clone it runs in.

The server never writes to the repository.

### Secrets at rest

Zamu encrypts git connection tokens and webhook secrets at rest with AES-256-GCM under
`APP_ENCRYPTION_KEY`. Without that key the app runs with git connections and mirrors switched off.

## Design choices

### One Postgres, no other stateful service

pg-boss keeps the job queue in Postgres, so a self-hosted install needs no Redis. It brings cron schedules
and retries, and it can enqueue inside a Drizzle transaction.

### Drizzle rather than Prisma

Better Auth and pg-boss both work with Drizzle 1.0, and pg-boss can join a Drizzle transaction. When the
project started, Prisma's next major version was a rewrite that Better Auth did not support.

### Business rules only in `packages/core`

The API, the server functions and the worker are thin adapters. The CLI goes through the API. One rule
therefore has one implementation and one set of tests, whichever client triggers it.

### Contract first with oRPC

The Zod contract in `packages/contracts` drives the server handlers, the web client, the CLI client and the
OpenAPI document. oRPC has a documented TanStack Start adapter. Mounting Hono with zod-openapi inside Start
was not documented.

### RPC for the browser, REST for everyone else

The browser uses oRPC's RPC protocol, which keeps the OpenAPI client out of the web bundle. Server rendering
calls the router in process. The CLI and other clients get stable REST routes and an OpenAPI document.

### Settings stay off the public API

Members, invitations, agents, API keys, git connections and Backlog.md setup use TanStack Start server
functions. They call the same core services but are not part of `/api/v1`. Product data (tasks, projects,
planning, Home, the Inbox) is on `/api/v1`, where agents can reach it. A person's own preferences, the theme
and the notification switches, sit on `PATCH /me`, which takes sessions only.

### Agents are users

An agent is a Better Auth user with `kind = agent`, a responsible person and its own keys. Activity records
the actor and the person it acted for. A shared human token would hide which agent did what.

An agent and its keys belong to one workspace. An agent that works for two is added to each.

### The workspace is in the URL

Pages live under `/w/<slug>/` and requests name the workspace in a header, instead of an active workspace
stored on the session. Two tabs can then show two workspaces, a link opens the same workspace for everyone,
and server rendering knows the workspace from the request alone.

### A CLI for agents, not an MCP server

Agents use `zamu` with their own key, `--json` output and stable exit codes. One client kept the first
versions small. An MCP server is deferred, not ruled out.

### Backlog.md is mirrored or exported, never synced

Backlog.md gives each new task the highest ID plus one, with no reservation. Tasks can differ between
branches, and the file format changes often. Two-way sync would inherit those conflicts, so one side owns
the tasks at a time.

A project either follows the default branch read-only, or Zamu owns it (after an import or the switch). In
the second case the folder in the repository is at most a copy that `zamu backlog export` writes and nobody
reads back.

### Read from git hosts, never write

Zamu links and moves tasks from what the host reports, and changes nothing on the host: no comments,
statuses, labels or webhooks. The adapters can only send `GET`, so a token with read scopes is enough and a
bug can't touch a repository. Admins create the webhook themselves.

### The finishing rule binds agents only

The server refuses an agent that moves a task to In review or Done with open items, and tells it which flags
settle them. People get a dialog that lets them move the task anyway. The rule lives in core, so the API,
the CLI and bulk changes apply it the same way.

### Notifications in the change's transaction

A notification is written in the same transaction as the change, not by a job that reads the history later.
The Inbox can't show a change that rolled back, and a change can't commit without its notifications. The
cost is a few inserts inside each write, done in one statement. Only the dated notifications come from a job,
since nothing changes when a day arrives.

### Usage events stay in Postgres and hold no content

Usage analytics is off by default and has no external service: the events go into the database the server
already has. An event stores route patterns, names from fixed lists, procedure names, keys and codes, so an
export can't leak a task's text. The events are written after the call, outside its transaction. An event can
be lost, and in exchange a slow or failing insert never touches the request.

### The wave lock binds agents only

Like the finishing rule, the server refuses an agent that starts a task in a locked wave, and lets a person
do it after a warning.

Gates are results that people and agents record with a note, not checks Zamu runs. Zamu reads no CI and runs
nothing.

### Electron for the desktop app

The desktop app is Electron rather than Tauri. It is TypeScript like the rest of the repository, and its
own pages reuse the web app's UI kit. It renders the server's pages in Chromium, the browser the
Playwright suite tests, on all three systems, where Tauri would use each system's webview (WebKit on macOS
and Linux). The cost is a larger download.

### React Aria Components for the UI kit

The main screen is a keyboard-driven table. React Aria ships tables and grid lists with keyboard navigation,
selection and virtualization. Styling comes from Tailwind v4 with the default theme removed, so screens can
only use the tokens in `apps/web/src/styles/tokens.css`.

### One image, three roles

Self-hosters build or pull one image and run it three ways. Migrations are a separate one-shot role, and
compose starts web and worker only after it exits cleanly, so both start on the current schema.

## Where to look next

- [API](api.md) for routes, authentication and error bodies.
- [Agents](agents.md) for API keys and running `zamu` in an agent's environment.
- [Usage analytics](usage.md) for what an event holds, who reads it and the life cycle rules.
- [Backlog.md](backlog-md.md) for connections, mirrors, imports, webhooks, the switch and the export.
- [Repositories](repositories.md) for repository links, pull requests and their webhooks.
- [Zamu for desktop](desktop.md) for what the app does, and
  [apps/desktop/README.md](../apps/desktop/README.md) for its modules, packaging and release.
- [AGENTS.md](../AGENTS.md) for commands and conventions.
