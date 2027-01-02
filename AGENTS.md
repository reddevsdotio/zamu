# Zamu

Zamu is a self-hosted, MIT-licensed project management tool for teams where AI coding agents work next to
people. Agents are workspace members with their own scoped API keys, and every change records the agent and
the person it acts for. People use the web app; agents use the `zamu` CLI over a REST API and record their
work on the task: acceptance criteria, a definition of done, a plan, work notes and a final summary. The
server ships as one Docker image, and Postgres is the only stateful service. The CLI is published to npm
(`@reddevs/zamu`) and Homebrew (`reddevsdotio/tap/zamu`). Zamu for desktop, an Electron window onto a server's
own pages with OS notifications and `zamu://` links, ships as installers on the GitHub release, as the
`reddevsdotio/tap/zamu-desktop` cask and as `Reddevs.Zamu` on winget.

This file is for contributors and their coding agents. [README.md](README.md) covers features and
self-hosting, [CONTRIBUTING.md](CONTRIBUTING.md) walks through the local setup and the demo data, and
[docs/architecture.md](docs/architecture.md) explains how the pieces fit together.

## Stack

- TypeScript in strict mode, Node 24, pnpm workspaces. Dependencies are pinned to exact versions.
- The root pins `vite` to the version `apps/web` and `apps/desktop` use, so the workspace has one Vitest build.
  Change the three together. Without the root pin, Vitest takes the newest Vite any package brings, and
  `apps/desktop` stops type checking.
- Web: TanStack Start (React 19, Vite) on Nitro, TanStack Query, React Aria Components, Tailwind CSS v4.
- API: oRPC with Zod contracts, served as REST with an OpenAPI document at `/api/v1`.
- Auth: Better Auth (email and password, one OpenID Connect provider, workspaces, API keys).
- Data: Postgres 18, Drizzle ORM, pg-boss for background jobs.
- Desktop: Electron with electron-builder and electron-updater, pinned exactly.
- Site: Astro with Starlight, built to static files for zamu.dev.
- Tools: Biome (lint and format), Vitest, Playwright, Docker.

## Layout

| Path                     | What lives there                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `apps/web`               | Web server: pages, `/api/v1`, `/api/auth`, git host webhooks, `/api/healthz`       |
| `apps/worker`            | pg-boss worker that runs the background jobs                                       |
| `apps/cli`               | The `zamu` CLI, bundled with tsdown; `scripts/` packages it for npm and Homebrew   |
| `apps/desktop`           | Zamu for desktop (Electron): main process, two preloads, the app's own pages       |
| `apps/site`              | zamu.dev: the landing page, and the docs at `/docs` read from `docs/`              |
| `packages/core`          | Business rules: every service the API, server functions and jobs call              |
| `packages/contracts`     | Zod schemas, the oRPC contract, error codes and the CLI's `--json` shapes          |
| `packages/db`            | Drizzle schema, SQL migrations and the throwaway test database helper              |
| `packages/auth`          | Better Auth setup, SSO, API keys and the request actor                             |
| `packages/git-providers` | Read-only clients for the supported git hosts, webhook signature checks            |
| `packages/backlog-md`    | Pure parser and writer for Backlog.md folders                                      |
| `e2e`                    | Playwright specs that run against the Docker Compose stack                         |
| `docker`                 | Image entrypoint, health check, migrations, Forgejo test container, Homebrew files |
| `docs`                   | User, API and self-hosting docs                                                    |

## Commands

Use Node 24 (`.nvmrc`) and pnpm 12.14 (the `packageManager` field). `engineStrict` is on, so pnpm refuses to
install under another Node major.

Set up and run the app:

```sh
pnpm install
cp .env.example .env                                # then set BETTER_AUTH_SECRET: openssl rand -base64 32
docker compose -f docker-compose.dev.yml up -d db   # Postgres 18 on localhost:5432
pnpm --filter @zamu/db migrate
pnpm --filter web seed                              # optional: two demo workspaces, prints API keys
pnpm dev                                            # web app on http://localhost:3000, plus the worker
```

Checks, from the repository root:

```sh
pnpm lint                     # Biome; `pnpm format` applies its fixes
pnpm typecheck                # tsc for the root, e2e/ and every package
pnpm test                     # Vitest; needs the Postgres above
pnpm build                    # web server (.output) and CLI (dist)
pnpm exec playwright install chromium    # once
pnpm e2e                      # Playwright against a fresh Docker Compose stack
```

- `pnpm test` creates one throwaway database per run on the server in `TEST_DATABASE_URL` (default
  `postgres://postgres:postgres@localhost:5432/postgres`). Run one package with
  `pnpm --filter @zamu/core test`.
- The web startup tests spawn the built server. Run `pnpm --filter web build` first, as CI does, or they
  are skipped.
- `pnpm e2e` builds the image, starts its own stack on http://localhost:3100 and removes it afterwards. It
  needs Docker and takes a while: the upgrade spec builds older releases from their git tags.
  `E2E_SKIP_UPGRADE=1` and `E2E_SKIP_BACKLOG=1` skip the slow specs, and `E2E_SKIP_DESKTOP=1` skips the
  desktop spec (`pnpm e2e --project desktop` runs only that one; Electron needs GTK and a display, see
  `e2e/README.md`). `e2e/README.md` lists the other variables and what each spec covers.
- After a schema change in `packages/db/src/schema`, run `pnpm --filter @zamu/db generate` and commit the
  new folder under `packages/db/migrations`.
- `node apps/cli/scripts/npm-package.ts --version 0.0.1 --check` builds the folder npm gets (the bundle with
  that version), installs it into an empty directory and runs `zamu --version` there. On `X.Y.Z` tags the
  release workflow publishes it and updates the Homebrew tap.
- `node apps/cli/scripts/compose-file.ts --image <image:tag>` prints the `compose.yaml` a release carries. That
  is `docker-compose.yml` without the build, for one pinned image. `X.Y.Z` and `X.Y.Z-rc.N` tags upload it to the
  GitHub release, and the quick start downloads it from `releases/latest/download/compose.yaml`. The script reads
  `docker-compose.yml` on every run, so change only that file. Its test fails when the edits no longer apply.
- Zamu for desktop: `pnpm --filter zamu-desktop build`, then `start` opens it (add `localhost:3000` against
  `pnpm dev`). `test`, `typecheck`, `pack` (unpacked app) and `dist` (this OS's installers) work the same way,
  and `icons` renders `apps/desktop/build` again after a drawing in `build/svg` changes. `X.Y.Z` tags build
  the desktop packages into the GitHub release, update the `zamu-desktop` cask and open a winget pull
  request; `X.Y.Z-rc.N` tags build only the image and the desktop app. [apps/desktop/README.md](apps/desktop/README.md) covers the release
  jobs and the Mac signing secrets.
- `pnpm store:screenshots` takes the desktop app's store screenshots (1440 × 860, light and dark) on a seeded
  server of its own, and with `INTAKE_PASS` pushes them to Capture Intake. The slots live in
  `apps/desktop/store/intake-definitions.json`; after changing them, run `intake project sync`. See
  `e2e/README.md`.
- The site: `pnpm --filter site dev` serves zamu.dev locally, `build` writes `apps/site/dist`, and `check-links`
  then fails on an internal link, anchor or image of the built pages that has no target. The build asks GitHub for
  the newest release, for the version and the installer links on the landing page. `SITE_RELEASE_OFFLINE=1` skips
  that request, and a failed one never fails the build.
- `pnpm site:visit` opens the built site in a browser, as `https://zamu.dev`, and fails when a visit stores
  anything or when a page view or a counted click does not leave once. Run `pnpm --filter site build` first. It
  sends nothing to PostHog. See `e2e/README.md`.
- `pnpm site:screenshots` takes the ten screenshots of the landing page (five screens at 1440 × 900, light and
  dark) on a seeded server of its own and writes them to `apps/site/src/assets/shots`. See `e2e/README.md`.
- `pnpm demo:recording` takes the recording at the top of the README and on the landing page, on a seeded server
  of its own, and writes `demo-<theme>.gif` and a still of each to `docs/images`. It runs the built CLI and
  draws its output under the task page, frame by frame. See `e2e/README.md`.
- The upgrade spec builds older releases from git tags. Each step from 0.8.0 to 0.11.0 runs only when its
  tag exists (`0.8.0` to `0.11.0`), or `E2E_0_<minor>_IMAGE` or `E2E_0_<minor>_REF` points at a build;
  otherwise it is skipped with a message.

## Code conventions

- Biome sets the style: 2 spaces, single quotes, 110 columns, sorted imports. Run `pnpm format` before you
  commit.
- Business rules go in `packages/core`. oRPC handlers, server functions and worker jobs stay thin: parse the
  input with a contract schema, resolve the actor, call a core service. The work record is an example:
  criteria and done items are `task_item` rows, the plan and summary are columns on `task`, notes are
  `comment` rows of kind `note`, and `packages/core/src/criteria.ts` holds the operations and the rule that
  refuses an agent finishing a task with open items.
- Pull requests come in one way. Webhook events (`/api/webhooks/repository/{id}`, and request events on a
  mirror's Backlog.md webhook), the hourly check and links by hand all end in `applyRequest` in
  `packages/core/src/pull-requests.ts`; `repository.ts` holds the project's repository link (connection,
  webhook secret, check state, `moves_from`). A request moves tasks only through `setStatusFromSource` in
  `tasks.ts`, which writes activity with no actor, origin `git`, the request URL and a `cause`. The jobs are
  `repository.event`, `repository.sync`, `repository.poll` (hourly at :45) and `tasks.archive-due` (02:30 in
  `APP_TIME_ZONE`), declared in `packages/core/src/jobs.ts`.
- Git hosts are read-only. Adapters in `packages/git-providers` send only `GET`, and tokens never appear in
  errors, logs or stored messages. Zamu never comments, commits, sets statuses or creates webhooks.
- Archived tasks are read-only and out of sight. Every task write path, comments and notes included, calls
  `assertTaskWritable` from `packages/core/src/archive.ts` (409 `TASK_ARCHIVED`). Lists, boards, Home, the
  dashboard, counts and pickers leave out rows with `archived_at` set unless the caller asks for them;
  milestone, cycle and subtask progress keep counting them.
- Waves and gates live in `packages/core/src/waves.ts`, on the `wave` and `gate_result` tables and
  `task.wave_id`. The lock rule is computed once, in `waveStates`; the plan, task rows, milestone summaries
  and the refusal all read it. The agent-only `WAVE_LOCKED` refusal sits in `tasks.ts` next to
  `OPEN_ITEMS`, and moves from `setStatusFromSource` are never refused. A task's wave changes go through
  `applyTaskPatch`, and changing its milestone clears its wave. Wave writes that touch tasks lock the task
  rows (id order) before the milestone row.
- Whether a task's status is out of date (drift) is decided in `packages/core/src/drift.ts`, for the list
  filter, the list rows and Home. The rule is there twice, as a function for loaded rows and in SQL; change
  both, `drift.test.ts` compares them. `POST /tasks/batch` is `createTasks` in `tasks.ts`: one transaction
  that shares the steps of `createTask` and locks the project `for no key update`, so it can't deadlock with
  wave writes.
- The order of tasks across projects is there twice: as SQL in `packages/core/src/priority-order.ts` and as
  `comparePriorityOrder` in `packages/contracts/src/project-ranking.ts`, for the ranking preview. Change both,
  `priority-order.test.ts` compares them. The order is Urgent and High tasks of any project, then the project's
  level, the task's priority and the project's position. Home (`GROUP_ORDER` in `home.ts`) and the task list
  (`tasks.ts`) both sort with `priorityOrder()`, so never write its keys a third time. Only owners and admins set a
  project's level or position, through the action `project.prioritize` in `authz.ts`. It refuses every agent key,
  whoever the agent acts for. `setProjectRanking` in `packages/core/src/project-ranking.ts` writes the ranking, in
  one transaction that locks the project rows in id order.
- Notifications are written only through `packages/core/src/notifications.ts`, inside the transaction of
  the change that causes them: `notifyMentions` from `comments.ts`, `notifyTaskChange` and
  `notifyTaskChanges` from `createTask`, `createTasks`, `applyTaskPatch` and `setStatusFromSource` in
  `tasks.ts`. No job or outbox sits in between, so a rolled-back change leaves none. Nobody is notified
  about their own change, agents get only `mention` and `assigned`, and Backlog.md refreshes write none.
  The jobs `notifications.dates` (07:00) and `notifications.prune` (03:00, rows past 90 days) run in
  `APP_TIME_ZONE`. Every Inbox query filters by recipient as well as `actor.workspaceId`.
- Usage events (`usage_event`, only with `USAGE_ANALYTICS=on`) are written only through the recorder in
  `packages/core/src/usage.ts` (the dev seed is the one exception). It buffers them and writes in the
  background, so recording never fails or slows a request. `apps/web/src/server/api/base.ts` and
  `runForRequest` hand it every API call and server function, new ones included. An event never holds content:
  only names from fixed lists, keys, ids, numbers, codes, and the machine and branch the CLI sent. Leave out a
  value that might be content. Every query on the table filters by `actor.workspaceId`, except the prune. The
  job `usage.prune` (03:30 in `APP_TIME_ZONE`, rows past 180 days) runs with the switch off too. The rule that
  turns a task's history into status intervals lives once, in `packages/core/src/lifecycle.ts`; the usage
  summary reads it from there.
- The CLI reports each command it runs to a server that sends `x-zamu-usage: on` (`usage-reports.ts` and
  `invocation.ts` in `apps/cli/src`). New commands and flags are covered without extra work. A report never
  holds a flag's value or an argument, except a task key: name that argument `<TASK-KEY>`, as the report reads
  the key from there. Reporting never prints, never fails a command and holds it up for at most 300 ms.
- Backlog.md has one owner at a time. A mirrored project reads its files and refuses writes to what they
  own; a project owned by Zamu (imported, or switched in its settings) can be written back out as a copy with
  `zamu backlog export`. The server never writes to a repository.
- A new API route starts in `packages/contracts`. The web app, the API and the CLI share those types.
- Everything belongs to a workspace. Every core query filters by `actor.workspaceId`, directly or through a
  row that does; a lookup by project key, task key, member name or email without it is a bug. Project and
  task keys are unique per workspace only. Requests name the workspace with the `x-zamu-workspace` header:
  a session acts in the workspace it names, and a key that is sent with another workspace's slug gets 403
  `WORKSPACE_MISMATCH`.
- Core services take a context object. They never read `process.env`; the apps read configuration once at
  startup.
- Tests sit next to the code as `*.test.ts`. Web `*.test.tsx` files run in jsdom with Testing Library.
  Database tests run against real Postgres, not mocks.
- Start each module with a short comment on what it does and why.
- User-visible changes get a line under the Unreleased heading in [CHANGELOG.md](CHANGELOG.md).

## UI conventions

- Screens live in `apps/web/src/features/<area>`. Routes are files in `apps/web/src/routes`;
  `routeTree.gen.ts` is generated, so never edit it by hand.
- Every page lives under `routes/_app/w/$workspace/`, so links, `navigate` and `redirect` pass the
  `workspace` param (`useWorkspaceSlug()` in `~/lib/workspace`). The layout route resolves the slug and sets
  `context.api` for loaders; components use `useApi()`. Both are the workspace's client, which sends the
  header, and its query helpers, whose keys start with `['w', slug]`. Query builders take that set as an
  argument (`taskQuery(api, key)`); features import only types from `~/lib/orpc`.
- Server functions take `{ workspace, input }`: validate with `inWorkspace(Schema)` and resolve the actor
  with `runInWorkspace('<name>', data, …)` from `~/lib/server-fn`. The name is the function's own without `Fn`;
  usage events record the call as `fn.<name>`.
- Test screens with `testWorkspace(fakeClient)` and `renderInWorkspace()` from `~/lib/testing` instead of
  mocking `~/lib/orpc`: they render under the Acme workspace with keys under `['w', 'acme']`.
- Build screens from the kit in `apps/web/src/ui` and import it from `~/ui`. Run `pnpm dev` and open
  http://localhost:3000/__ui (add `?theme=dark`) to see every component.
- Style with Tailwind utilities that map to `apps/web/src/styles/tokens.css`. Tailwind's default colours,
  type scale, radii and shadows are switched off. Text sizes are `text-xs` to `text-3xl`; a test fails on
  hand-set sizes such as `text-[13px]`.
- Use the React Aria state variants (`hover:`, `focus-visible:`, `pressed:`, `selected:`, `disabled:`).
- Every screen works in light and dark. A `.light` or `.dark` class forces a theme for its subtree.
- A new part of a screen gets a usage name in `USAGE_UI_EVENTS` (`packages/contracts/src/usage.ts`), unless an API
  call or a page view already shows its use. New `Tabs` and `SegmentedControl` need a `usage` prop, and `Menu` and
  `Dialog` take one. A new shortcut or palette command goes in the same list; `ui/usage-lists.test.ts` fails until
  it does. Everything else calls `track(name, value)` from `~/features/usage/track`, before an action that
  navigates, or the event lands on the next page. A value is never text a person typed or the name of something
  they made. Page views need no work. Add the event to the tables in [docs/usage.md](docs/usage.md).
- The app is keyboard-first. A new shortcut goes in `features/shell/shortcut-list.ts` and
  [docs/keyboard.md](docs/keyboard.md).
- Render relative and local times only once `useNow()` from `features/tasks/clock.ts` returns a value.
  The server and the browser disagree on clock and time zone, and the mismatch breaks hydration.
- Inside Zamu for desktop the pages get `window.zamuDesktop` (typed in `packages/contracts/src/desktop.ts`)
  and `data-desktop="mac|win|linux"` on `<html>`. Read the bridge with `useDesktop()` from
  `~/features/desktop`, which is null in a browser and during hydration, so a page without the app renders
  exactly as before.
- Design hand-offs for UI work live under `.agent/design/<milestone>/`.

## Site conventions

- The docs pages are the files in `docs/` and `CONTRIBUTING.md`, read where they are by the loader in
  `apps/site/src/docs`. Write them for GitHub: relative links, no front matter, the title as the first heading.
  The site turns a link to another docs file into its route and a link to any other file into its address on
  GitHub. The build fails on a link to a file the repository does not have.
- A new file in `docs/` goes in `apps/site/src/docs/pages.ts`, which holds the routes and the sidebar. A test
  fails until it does.
- A `mermaid` block in a docs file is a drawing on the site. `apps/site/src/docs/diagrams.ts` draws it while the
  site builds, without a browser, and `docs.css` gives it the colours of the theme. It draws flowcharts and state,
  sequence, class and entity diagrams. The build fails on any other kind.
- The site imports `apps/web/src/styles/tokens.css` and uses its names, so a changed token reaches the site. The
  theme is on `<html>` as `.light` or `.dark` and as `data-theme`, set by one script that both layouts share.
- A visit stores nothing in the browser. Only a click on the theme toggle writes to local storage. The site
  blocks the Starlight script that saves the sidebar's state to session storage, and a test fails when a
  Starlight update moves that script. `pnpm site:visit` checks the built pages in a browser, the docs included.
- Visits are counted by one inline script, `apps/site/src/lib/analytics.ts`, which posts to PostHog's EU cloud
  in cookieless mode. The pages load no script from PostHog or any other host. The script sends a page view, and
  an event for a click on an element that carries `counted('<event>')` from the same file. A new event goes in
  `SiteEvents` there, in `e2e/site/visit.spec.ts` and in the website section of
  [docs/privacy.md](docs/privacy.md). An event never holds a query string, a full referrer or anything a
  visitor typed. Only pages on zamu.dev send, so `dev`, `preview` and a fork send nothing. The key in the file
  is the project's public key. No other PostHog key belongs in the repository.
- The site is open to search engines. `apps/site/public/robots.txt` allows every page and names the sitemap,
  which Starlight writes to `/sitemap-index.xml` for the landing page and the docs. No page carries `noindex`.
- Links to the docs from outside `docs/` point at zamu.dev: the README, the web app, the CLI's README, the
  compose file of a release and the package metadata. Inside `docs/` and `CONTRIBUTING.md` the links stay
  relative.
- The landing page ships no JavaScript framework: only inline scripts for the theme, the Copy buttons and the
  visit count.
- The server's Docker image leaves the site out. `.dockerignore` keeps `apps/site` out of the build, and the
  `Dockerfile` takes its entry out of the lockfile before it installs.

## Commits and pull requests

- Commit messages follow Conventional Commits: `type(scope): summary`, lowercase, present tense, no final
  period. Types in use: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `ci`, `chore`, `style`. The
  scope is the app or package (`web`, `cli`, `core`, `db`, `contracts`, `worker`, `backlog`, `e2e`). Mark
  breaking changes with `!`, as in `refactor!: rename project-management to Zamu`.
- Branch from `main` with a prefix that matches the type: `feat/...`, `fix/...`, `docs/...`, `chore/...`.
- Open a pull request against `main`. The CI workflow (`.github/workflows/ci.yml`) reports seven checks. Six
  must pass: `lint`, `typecheck`, `test`, `docker-build` (builds the image, starts it from `docker-compose.yml`
  and from the release's `compose.yaml`, and waits for `/api/healthz`), `e2e` and `site` (builds `apps/site`,
  runs its link check and `pnpm site:visit`). The seventh, `desktop`, packs the Linux desktop app. Keep it
  green too.
- `test` and `e2e` run as shards on runners of their own: `test 1/3` to `test 3/3`, each with a Postgres
  service, and `e2e 1/6` to `e2e 6/6` plus `e2e upgrade`, which runs only the upgrade spec. The jobs named
  `test` and `e2e` report for their shards. Vitest and Playwright deal the files out, so a new test file needs
  no change to the workflow. Every e2e shard starts a stack of its own on an empty database, so a spec file
  can't use data another spec file made.
- A pull request that changes only `apps/site`, `docs/`, `e2e/site`, `.agent`, `assets` or Markdown at the root
  skips `docker-build` and the e2e shards, and both checks still pass. `docs/backlog-md.md` is the exception:
  `e2e/m10.spec.ts` runs the script in it. The `changes` job of `ci.yml` holds the list. Add a path to it only
  when neither the image nor a spec reads that path.
- `.github/workflows/site.yml` deploys `apps/site` to GitHub Pages when `main` changes the site, `docs/`,
  `CONTRIBUTING.md` or `tokens.css`, and the release workflow starts it after an `X.Y.Z` release. While Pages is
  off in the repository settings it builds and checks the site and deploys nothing.

## Security

Do not open a public issue for a vulnerability. Report it privately through GitHub's private vulnerability
reporting: the Security tab of https://github.com/reddevsdotio/zamu, then "Report a vulnerability".
