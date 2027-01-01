# REST API

This page is for people who call Zamu from a script or their own client. The web app and the `zamu` CLI use
the same REST API, at `/api/v1`.

The page covers authentication, workspaces, errors and the main routes with their fields. For every route
and schema, read the OpenAPI document the server publishes at `GET /api/v1/openapi.json`.

Where the page names a version, such as (0.7.0), that release added the route or field. Check it when your
server is older.

## Your first request

You need the server's address and an API key. This request asks who the key belongs to:

```sh
curl -H "Authorization: Bearer $ZAMU_KEY" https://projects.example.com/api/v1/me
```

The answer names the user, the workspace the key acts in, the role there and the key's scope:

```json
{
  "user": {
    "id": "0197a3f0-6c1e-7d42-9b5a-2f4c8e1d7a10",
    "name": "claude-dev",
    "email": null,
    "kind": "agent",
    "responsible": { "id": "0197a3ee-91b4-7c08-8a3d-5e6f7a8b9c0d", "name": "Ana Ruiz", "kind": "person" },
    "theme": "system"
  },
  "workspace": { "id": "0197a3ee-8f02-7e11-b6c4-1a2b3c4d5e6f", "name": "Acme", "slug": "acme" },
  "role": "member",
  "auth": { "method": "api_key", "scope": { "projects": "all", "access": "write" } },
  "notifications": {
    "mention": true,
    "assigned": true,
    "review": true,
    "agentFinished": true,
    "dates": true
  },
  "usageAnalytics": false
}
```

`notifications` holds the caller's notification switches (0.13.0). Agents have none, so theirs read as all
on. See [Inbox](#inbox-0130). `usageAnalytics` says whether the server records [usage](#usage-0170) (0.17.0).

The same key lists the tasks of the project `PAY`:

```sh
curl -H "Authorization: Bearer $ZAMU_KEY" "https://projects.example.com/api/v1/tasks?project=PAY"
```

## Authentication

Send an API key as a bearer token, as in the requests above. People create keys in Settings > Your API keys.
Agents get theirs from an admin, as [Agents](agents.md) describes.
- A key only reaches the projects in its scope.
- A read-only key cannot write.
- The web app signs its requests with the session cookie instead of a key.

## Request format

The paths on this page leave out the `/api/v1` prefix.
- Bodies are JSON.
- A query parameter that takes several values repeats its name: `?status=todo&status=in_progress`.
- Task keys and project keys ignore case.
- A task key also accepts the task's Backlog.md ID.

### Where a request comes from

Two optional headers say where a request comes from: `x-zamu-machine` (a machine name) and `x-zamu-branch`
(a git branch). `zamu` sends both.

The server stores them on the history entries and notes the request writes. Those entries return them as
`source: { machine, branch }`.

The server trims each value and keeps up to 100 characters. It ignores a value with control characters.

## Errors

An error answer is an RFC 9457 problem, a JSON body with a stable `code` your script can test:

```json
{
  "type": "about:blank",
  "title": "Blockers would loop",
  "status": 409,
  "code": "DEPENDENCY_LOOP",
  "detail": "Can't add: PAY-150 already waits on PAY-142.",
  "requestId": "5b47feb0-08c1-4c5a-b79a-82c21b18286d",
  "loop": { "task": "PAY-142", "blocker": "PAY-150" }
}
```

Quote `requestId` when you report a problem. The sections below list the codes their routes return.

## Workspaces

A **workspace** has its own projects, members, agents and keys. A server can hold several workspaces, and
every request acts in one of them.

Project and task keys are unique within a workspace only. Two workspaces can each have a project `PAY` and a
task `PAY-1`.

To name the workspace, send the optional header `x-zamu-workspace: <slug>` (0.10.0). A slug the workspace
used before still works, so a script keeps running after a rename.

What the header does depends on how the request signs in.

With an API key:
- The key always acts in the workspace it was created in.
- The header may name that workspace. A header that names another one gets `403 WORKSPACE_MISMATCH`. The
  server never switches workspace for a key.
- `zamu` sends the header with every request, so a key used for the wrong login fails loudly.

With a session (the web app):
- The session acts in the workspace the header names.
- Without the header it acts in the workspace the person used last, else in their oldest one.
- A person who is not a member of the named workspace, or of any workspace, gets `403 NOT_A_MEMBER`. An
  unknown slug gets the same answer.

`GET /me` returns the workspace as `{ id, name, slug }`. The API has no routes to create, rename or delete
workspaces. You do that in the web app.

| Code                 | Status | When                                                                      |
| -------------------- | ------ | ------------------------------------------------------------------------- |
| `UNAUTHORIZED`       | 401    | No session or key, or the key is invalid, disabled or expired.            |
| `NOT_A_MEMBER`       | 403    | A session whose person is not a member of the workspace the header names. |
| `WORKSPACE_MISMATCH` | 403    | An API key sent with a header that names a workspace other than its own.  |

## Tasks

| Method and path             | What it does                                                      |
| --------------------------- | ----------------------------------------------------------------- |
| `GET /tasks`                | List tasks of one or more projects, or of every readable project. |
| `GET /tasks/{key}`          | Get one task with its labels, parent, subtasks and blockers.      |
| `POST /tasks`               | Create a task.                                                    |
| `PATCH /tasks/{key}`        | Change a task. Send only the fields to change.                    |
| `POST /tasks/batch`         | Create up to 100 tasks of one project, all or none (0.16.0).      |
| `POST /tasks/bulk`          | Change up to 100 tasks at once (0.7.0).                           |
| `GET /tasks/{key}/timeline` | Activity, comments and notes, oldest first.                       |
| `GET /tasks/{key}/comments` | Comments and notes. `POST` adds one.                              |
| `POST /tasks/archive`       | Archive up to 100 tasks, all or nothing.                          |
| `POST /tasks/restore`       | Restore up to 100 archived tasks, all or nothing.                 |

Several refusals below mention a mirror. A **mirrored** project reads its tasks from the
[Backlog.md](backlog-md.md) files in a repository, and Zamu refuses writes to the fields those files own.

### Labels, due dates, subtasks and blockers

Added in 0.7.0. A **blocker** is a task that another task waits on.

A task has these fields:

| Field                 | Value                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `labels`              | `[{ id, name, color, source }]`. `color` is 1 to 9. `source` is `app`, or `backlog` for labels read from Backlog.md files. |
| `dueDate`             | `YYYY-MM-DD` or null.                                                                                                      |
| `parent`              | `{ key, title, status, assignee }` or null.                                                                                |
| `subtasks`            | The task's subtasks.                                                                                                       |
| `subtaskProgress`     | `{ done, total }`, with canceled subtasks left out.                                                                        |
| `blockedBy`, `blocks` | Tasks of the same project. An entry is `null` when that task is hidden or you can't read it. The app shows "Removed task". |
| `blocked`             | True while any blocker is open.                                                                                            |

List rows (`GET /tasks`) carry `labels`, `dueDate`, `blocked`, `subtaskProgress` and `parentKey`.

`POST /tasks` takes:

| Field       | Value                                                                        |
| ----------- | ---------------------------------------------------------------------------- |
| `labels`    | Label names. The project creates the ones it doesn't have.                   |
| `dueDate`   | The due date.                                                                |
| `parent`    | A task key. The new subtask takes the parent's assignee unless you send one. |
| `blockedBy` | Task keys.                                                                   |

`PATCH /tasks/{key}` takes:

| Field                           | Value                                              |
| ------------------------------- | -------------------------------------------------- |
| `labels`                        | Label names. They replace every label on the task. |
| `addLabels`, `removeLabels`     | Label names. They change some labels.              |
| `dueDate`                       | The due date. Null clears it.                      |
| `parent`                        | A task key. Null makes the task top level again.   |
| `addBlockers`, `removeBlockers` | Task keys.                                         |

The server refuses these changes:

| Code               | Status | When                                                                       |
| ------------------ | ------ | -------------------------------------------------------------------------- |
| `DEPENDENCY_LOOP`  | 409    | A blocker would close a loop. `loop` names the two tasks.                  |
| `SUBTASK_DEPTH`    | 409    | The parent is a subtask, or the task already has subtasks: one level only. |
| `NOT_SAME_PROJECT` | 422    | A parent or blocker from another project.                                  |
| `TASK_MIRRORED`    | 409    | The field comes from Backlog.md. `field` names it.                         |

For `TASK_MIRRORED`, `field` is `labels`, `dueDate`, `blockedBy` or `parent`. It can also be one of the
fields a mirror owned before 0.7.0: `title`, `description`, `status`, `priority`, `assignee` or `milestone`.

### The work record

Added in 0.9.0. The **work record** is what a person or an agent writes on a task while working on it:
acceptance criteria, a definition of done, a plan, work notes and a final summary.

A task has these fields:

| Field                          | Value                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `criteria`, `doneItems`        | `[{ number, text, state, waivedReason, waivedBy, locked }]`.                        |
| `plan`, `finalSummary`         | Markdown or null.                                                                   |
| `planMeta`, `finalSummaryMeta` | `{ author, onBehalfOf, origin, at }`: who last wrote it and when, from the history. |

Each criterion and done item has:
- `number`, which counts from 1 in list order.
- `state`, which is `open`, `checked` or `waived`.
- `waivedReason` and `waivedBy` on a waived item. `waivedBy` is null when the waiver came from a Backlog.md
  file.
- `locked`, which is true on tasks mirrored from Backlog.md.

List rows carry `criteriaProgress` and `doneProgress`, each `{ settled, open, waived, total }`, and
`hasFinalSummary`. `settled` counts checked and waived items.

#### Start a task with a work record

`POST /tasks` takes `criteria` and `doneItems` (lists of texts), `plan`, and `skipDefaultDoneItems`.

A new task starts with the project's default done items, then the `doneItems` you send. A default you send
again is not added twice. `skipDefaultDoneItems: true` leaves the defaults out.

`PATCH /projects/{project}` takes `defaultDoneItems`, the list every new task starts with. Only owners and
admins may set it. Tasks that exist keep their items. Projects return it as `defaultDoneItems`.

#### Change criteria and done items

`PATCH /tasks/{key}` takes eight operations per list, named after it (`Criteria` or `DoneItems`):

| Field                              | Value                                                   |
| ---------------------------------- | ------------------------------------------------------- |
| `addCriteria`, `addDoneItems`      | Texts, added at the end in order.                       |
| `checkCriteria`, `uncheckCriteria` | Item numbers. Checking a waived item clears its waiver. |
| `waiveCriteria`                    | `[{ number, reason }]`. The reason is required.         |
| `unwaiveCriteria`                  | Item numbers. The item is open again.                   |
| `editCriteria`                     | `[{ number, text }]`.                                   |
| `moveCriteria`                     | `[{ from, to }]`.                                       |
| `removeCriteria`                   | Item numbers. The items after them move up.             |

The same eight exist for done items (`checkDoneItems`, `waiveDoneItems` and so on).

Numbers refer to the list as it was before the request. One request applies its operations in this order:
1. Edits, checks, unchecks, waives and unwaives.
2. Removals.
3. Moves.
4. Additions.

The server writes one history line per operation, with the item's number and text.

`plan` and `finalSummary` set the text. Null or `""` clears it.

The limits:
- An item is one line, up to 500 characters.
- A list holds at most 50 items.
- The plan and the summary take up to 50,000 characters each.

#### Notes and the timeline

`POST /tasks/{key}/comments` takes `kind`: `comment` (the default) or `note`. Notes are work notes. They
show under the Notes filter and notify only the people they mention.

`GET /tasks/{key}/timeline` takes `show` (`all`, `comments`, `notes` or `history`) to narrow the items. It
always returns `counts` with the size of each of the four.

#### Guard against a stale status

`ifStatus` on `PATCH /tasks/{key}` is a precondition. Send the status you last saw. When the task's stored
status differs, the server answers `409 TASK_CHANGED` with the current task and writes nothing. The CLI's
offline queue sends it with a queued status change.

`ifUpdatedAt` works the same way with the `updatedAt` you last saw. The server refuses the change when the
stored task is newer.

#### Work record refusals

| Code            | Status | When                                                                                          |
| --------------- | ------ | --------------------------------------------------------------------------------------------- |
| `OPEN_ITEMS`    | 409    | An agent moves a task to In review or Done while a criterion or done item is open. See below. |
| `TASK_CHANGED`  | 409    | `ifStatus` (or `ifUpdatedAt`) differs from the stored task. The body holds the current task.  |
| `TASK_MIRRORED` | 409    | Writing the work record of a mirrored task, or a note on it. `field` names what.              |

For `TASK_MIRRORED`, `field` is `criteria`, `doneItems`, `plan`, `finalSummary` or `notes`.

`OPEN_ITEMS` applies to agents only. A person's request is never refused.
- The server checks it after the request's own operations. One request that settles the last items and
  moves the task goes through.
- The problem lists the open items, criteria first:

```json
{
  "type": "about:blank",
  "title": "Task has open items",
  "status": 409,
  "code": "OPEN_ITEMS",
  "detail": "PAY-142 has open items: criterion 6. Check or waive them before moving it to In review.",
  "requestId": "0b5e1f9e-7a43-4c1e-9d2b-6f0d1c0a2b77",
  "openItems": [
    { "kind": "criterion", "number": 6, "text": "The on-call runbook has an entry for exhausted retries" }
  ]
}
```

### Pull requests, archive and check-again days

Added in 0.11.0. This page says **request** for a pull request or a merge request. A **check-again day** is
a day you set on a task that waits, with the reason.

A task has these fields:

| Field                      | Value                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| `workBranch`               | The git branch the task was started from with `zamu`, or null.                                        |
| `pullRequests`             | A list of linked requests. The fields of an entry follow this table.                                  |
| `checkAgain`               | `{ on, reason }` or null. `on` is a day, `YYYY-MM-DD`.                                                |
| `closedAt`                 | When the task last entered Done or Canceled. Null while it is open.                                   |
| `archivedAt`, `archivedBy` | Null unless archived. `archivedBy` is null when the nightly job or a Backlog.md refresh archived it.  |
| `mergedOpen`               | `{ at, openCriteria, openDoneItems }` while a merge closed the task with items still open, else null. |

An entry of `pullRequests` is:

```text
{ provider, number, title, url, state, headBranch, baseBranch, author, mergedBy, how,
  linkedBy, linkedAt, openedAt, mergedAt, closedAt, updatedAt }
```

- `state` is `open`, `draft`, `merged` or `closed`.
- `how` is `branch`, `description` or `hand`.
- `provider` is `github`, `gitlab` or `gitea`.

List rows carry `checkAgain`, `archivedAt`, `pullRequest` (the newest request, with its `state`) and
`pullRequestCount`.

The routes:

| Method and path                              | What it does                                                         |
| -------------------------------------------- | -------------------------------------------------------------------- |
| `POST /tasks/{key}/pull-requests`            | Link a request by hand: `{ url, dryRun? }`. Returns the link.        |
| `DELETE /tasks/{key}/pull-requests/{n}`      | Unlink request `n` (`204`). It stays off until linked by hand again. |
| `POST /tasks/archive`, `POST /tasks/restore` | `{ keys }`, up to 100. Returns `{ items }` in the order sent.        |

#### The work branch

The work branch comes from the `x-zamu-branch` header. A write with an API key that sets the status to In
progress or In review records it. Open requests Zamu knows for that branch link at once.

Two cases record nothing:
- The branch is the repository's default branch. While Zamu has not read the default branch, that means
  `main` or `master`.
- The request comes from a session. Sessions never record a work branch.

#### Link a request by hand

`POST /tasks/{key}/pull-requests` works in two steps:
1. It reads the request from the host through the project's repository link.
2. It links the request and applies it like a webhook event. Linking an open request moves the task to In
   review. Linking a merged one moves it to Done when the project closes on merge.

With `dryRun: true` it does step 1 only. It returns the request as it would link and writes nothing.

A project without a repository gets `409 CONFLICT`.

#### Check-again days

`PATCH /tasks/{key}` takes `checkAgain: { on, reason }`, and `POST /tasks` takes it too.
- Both fields are required. The reason is 1 to 200 characters.
- Any day works, past days included.
- `checkAgain: null` clears it. A move to Done or Canceled clears it too.

#### Archive and restore

`POST /tasks/archive` archives tasks in any status. Anyone who may write the task may archive it, agents
included.

Restoring a Done or Canceled task sets `closedAt` to now, so the project's archive days count from the
restore. [The nightly archive](#the-nightly-archive) has the setting.

An archived task refuses every other write, comments and notes included.

Both routes refuse tasks of a mirrored project with `409 TASK_MIRRORED`. There, Backlog.md's
`archive/tasks/` folder decides.

#### History entries with no actor

On a history entry, `actor` is the person or agent who made the change. Entries that no person or agent made
have `actor: null` and carry `system`:

| `system`                    | What made the change                               |
| --------------------------- | -------------------------------------------------- |
| `{ kind: "git", provider }` | A request event.                                   |
| `{ kind: "zamu" }`          | Zamu's own jobs (the nightly archive, cycle ends). |
| `{ kind: "backlog" }`       | A Backlog.md refresh.                              |

`cause` says why:
- `{ kind: "pull_request", provider, number, url, title, event, by }`, where `event` is `opened`, `ready`,
  `reopened`, `merged` or `closed`.
- `{ kind: "archive", afterDays }`.

History has four entry types for these changes: `task.archived`, `task.unarchived`,
`task.pull_request_linked` and `task.pull_request_unlinked`.

#### Request and archive refusals

| Code                       | Status | When                                                                            |
| -------------------------- | ------ | ------------------------------------------------------------------------------- |
| `TASK_ARCHIVED`            | 409    | A write to an archived task other than restore. Restore it first.               |
| `REQUEST_OTHER_REPOSITORY` | 422    | A request address of another repository. `repository` names the project's one.  |
| `NOT_A_REQUEST`            | 422    | An address that is not a pull or merge request.                                 |
| `REQUEST_NOT_FOUND`        | 404    | The host has no such request, or (`DELETE`) the task does not link that number. |
| `TASK_MIRRORED`            | 409    | Archiving or restoring a task of a mirrored project.                            |

### List filters and sort

`GET /tasks` takes these parameters besides `project`, `status`, `priority`, `q`, `limit` and `cursor`:

| Parameter    | Values                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------- |
| `assignee`   | `me`, `agents`, `none` or user ids; repeat for any of several (0.7.0).                      |
| `milestone`  | Milestone ids or `none`; repeat for any of several (0.7.0).                                 |
| `cycle`      | A number, `current`, `next` or `none`; repeat for any of several (0.7.0).                   |
| `label`      | Label ids; a task matches when it has any of them.                                          |
| `due`        | `overdue` (open, due before today), `soon` (open, due today or in 2 days), `set`, `none`.   |
| `blocked`    | `true` for tasks with an open blocker, `false` for the others.                              |
| `topLevel`   | `true` leaves subtasks out.                                                                 |
| `parent`     | A task key: only its subtasks.                                                              |
| `text`       | Text to find in the title, the description, the key or the Backlog.md ID (0.16.0).          |
| `drift`      | `any`, `settled`, `started` or `quiet`; repeat for any of several (0.16.0).                 |
| `sort`       | `priority`, `due` (soonest first, none last), `updated`, `created`, `manual` (board order). |
| `hidden`     | `only` for tasks removed from Backlog.md, `include` for every task.                         |
| `archived`   | `exclude` (the default) leaves archived tasks out, `include` adds them, `only` lists them.  |
| `checkAgain` | `waiting` (the day is after today), `ready` (today or earlier), `set`, `none`.              |

Without `sort`, the `order` parameter decides:
- `order=list` (the default) groups by status, then sorts by priority, then by last update.
- `order=board` groups by status, then board rank.

Across projects, "priority" in `order=list` and in `sort=priority` is the
[order by project priority](guide.md#project-priority): Urgent and High tasks of any project first, then the
other tasks by their project's priority and their own. `order=list` applies it inside each status,
`sort=priority` to the whole list. A list of one project sorts by task priority alone.

"Today" is the server's day in `APP_TIME_ZONE`.

`text` takes 2 to 200 characters, matches them as one phrase and ignores case. `q` matches the title, the
key and the Backlog.md ID, but not the description. The web app uses it while you type.

The answer is `{ items, nextCursor, counts }`. Send `nextCursor` as `cursor` to get the next page. It is
null on the last page.

A cursor of the default order or of `sort=priority` from a server before 0.18.0 is refused with `400` and "The
cursor is not valid". Start again from the first page.

### Status drift

Added in 0.16.0. A task **drifts** when its status no longer says what is going on. Every list row carries
`drift`: `{ kind, since }`, or null when the status is fine.

| `kind`    | The task                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `settled` | Has criteria or done items, none of them open, and is still in Backlog, Todo or In progress.                             |
| `started` | Is in Backlog or Todo and has a checked item. A waived item doesn't count.                                               |
| `quiet`   | Is In progress, and its last change or comment is more than 7 days old. A check-again day after today stops this reason. |
- A task has one kind at most, the first that fits in the order of the table.
- `since` is the time of the last change or comment on a `quiet` task, and null for the other two.
- Archived and hidden tasks never drift.

`GET /tasks?drift=any` lists every drifting task, and `GET /home` has them as a [group](#home).

### Create several tasks at once

`POST /tasks/batch` creates 1 to 100 tasks of one project in one transaction (0.16.0). It creates every task
or none.

```json
{
  "project": "PAY",
  "tasks": [
    {
      "ref": "ledger",
      "title": "Ledger entries for payouts",
      "priority": "high",
      "milestone": "Payouts v2",
      "wave": 1,
      "criteria": ["Entries balance for every payout in the staging run"]
    },
    { "ref": "screens", "title": "Payout screens", "blockedBy": ["ledger"] },
    { "title": "Empty state for payouts", "parent": "screens" }
  ]
}
```

It answers `201` with the new keys, in the order sent:

```json
{
  "tasks": [
    { "ref": "ledger", "key": "PAY-160", "title": "Ledger entries for payouts" },
    { "ref": "screens", "key": "PAY-161", "title": "Payout screens" },
    { "ref": null, "key": "PAY-162", "title": "Empty state for payouts" }
  ]
}
```

An entry takes the fields of `POST /tasks` except `project`. These work differently:

| Field       | Value                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------- |
| `ref`       | Optional. A name other entries use for this one: 1 to 32 letters, digits and dashes, unique in the request.           |
| `parent`    | A `ref` or a task key. The entry it names may come later in the list.                                                 |
| `blockedBy` | `ref`s and task keys, also of later entries.                                                                          |
| `milestone` | The milestone's name, ignoring case, or its id.                                                                       |
| `wave`      | The wave's number (`2` or `"W2"`), name or id. A number or a name needs the entry's `milestone`; an id works without. |
- A `ref` that reads as a task key of the project, such as `PAY-12` in `PAY`, is refused.
- A field the entry doesn't have is refused too, so a typo never drops a value.
- Each task gets the defaults, the history and the notifications of a single create.

A refusal creates nothing. Its `issues` name the entry, counted from 0, and the field:

```json
{
  "type": "about:blank",
  "title": "Invalid input",
  "status": 422,
  "code": "UNPROCESSABLE_CONTENT",
  "detail": "tasks[1].parent: Task PAY-999 not found",
  "requestId": "2f0c7c1e-5a0b-4a8e-9f53-7f5f0b1b8a3d",
  "issues": [{ "path": "tasks[1].parent", "message": "Task PAY-999 not found" }]
}
```

| Code                                | Status   | When                                                                                                         |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `BAD_REQUEST`                       | 400      | An entry has the wrong shape: no title, an unknown field, or more than 100 entries.                          |
| `UNPROCESSABLE_CONTENT`             | 422      | An entry names something that doesn't exist, or entries repeat a `ref`, nest too deep or wait on each other. |
| `NOT_SAME_PROJECT`, `SUBTASK_DEPTH` | 422, 409 | A `parent` or `blockedBy` key is in another project, or the `parent` key is a subtask itself.                |
| `WAVE_LOCKED`                       | 409      | An agent creates a started task in a locked wave. The path is the entry's `status`.                          |
| `TASK_MIRRORED`                     | 409      | The project mirrors Backlog.md. `hint` has the `backlog` command that creates the first task.                |

The server reports every fault of shape together, and so every fault between the entries. It stops at the
first one it finds by looking something up, such as a task key or a milestone.

### Bulk changes

`POST /tasks/bulk` applies one change to up to 100 tasks of native projects, which are the projects that do
not mirror Backlog.md. It runs in one transaction and writes one history line per task that changed.

Send the keys and one change:

```json
{ "keys": ["PAY-140", "PAY-141"], "status": "in_review", "addLabels": ["release"] }
```

It takes `status`, `priority`, `assignee`, `milestone`, `cycle`, `dueDate`, `addLabels` and `removeLabels`.
Null clears assignee, milestone, cycle and due date.

It returns `{ items }`, the tasks in the order you sent them.

These cases fail the whole request:
- A mirrored task, with `409 TASK_MIRRORED`.
- A milestone or cycle change when the tasks are not all in one project, with `422 NOT_SAME_PROJECT`.
- An agent's move to In review or Done while one of the tasks has open items, with `409 OPEN_ITEMS`.

## Milestones, waves and gates (0.12.0)

A milestone can link to its plan and hold ordered waves of its tasks. Each wave ends at a gate, whose state
is its latest recorded result. A wave is locked while a wave before it has a gate that has not passed.

| Method and path                           | What it does                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /milestones/{id}/plan`               | The plan: the milestone, its plan link, the waves with gates and tasks, the rest.              |
| `PATCH /milestones/{id}`                  | Takes `planUrl` besides the other fields; null clears it.                                      |
| `POST /milestones/{milestone}/waves`      | Add a wave: `{ name, gateDescription?, position? }`. Returns the `Wave` (`201`).               |
| `PATCH /waves/{id}`                       | `{ name?, gateDescription?, position? }`: rename it, describe its gate (null clears), move it. |
| `DELETE /waves/{id}`                      | Remove it with its gate results (`204`). Its tasks go to no wave.                              |
| `POST /milestones/{milestone}/wave-tasks` | `{ wave, keys }`: put up to 100 tasks in the wave, or take them out (`wave: null`).            |
| `POST /waves/{id}/gate`                   | Record a result: `{ state, note }`, `state` `passed` or `failed`. Returns the `Wave`.          |

The fields:
- `planUrl` on milestones: a web address or a file path, one line, 1 to 2,000 characters, trimmed. It is
  free text; clients show values that start with `http://` or `https://` as links.
- `waves` on milestones (`GET /projects/{project}/milestones`, `GET /milestones/{id}`): `{ count, current,
  currentState, allPassed }`, or null without waves. `current` is the number of the first wave whose gate
  has not passed and `currentState` its gate (`open` or `failed`); both are null when every gate passed.
- A `Wave` is `{ id, milestoneId, number, name, gate: { description, state, result }, current, locked,
  lockedUntil, progress: { total, done, canceled, open }, canPass, openKeys, tasks }`. `number` is its
  position, from 1. `state` is `open`, `passed` or `failed`. `result` is the latest one, `{ state, note,
  recordedBy, onBehalfOf, at, source }`, or null. `lockedUntil` is `{ number, name }` of the first earlier
  wave whose gate has not passed. `openKeys` holds up to 50 keys of tasks that are neither Done nor
  Canceled. `tasks` are `{ key, title, status, assignee, archived }`.
- The plan is `{ milestone, planUrl, waves, notInWave }`, where `notInWave` lists the milestone's tasks in
  no wave. Hidden tasks are left out; archived ones show with `archived: true`.
- Tasks and list rows carry `wave`: `{ id, number, name, locked, lockedUntil }` or null. `POST /tasks` and
  `PATCH /tasks/{key}` take `wave` (an id, or null to take the task out).
- History has a `wave` change: `{ field: "wave", from, to }`, each `{ id, number, name }` with
  `removed: true` once the wave is gone, or null.

The rules:
- Wave names are 1 to 100 characters, unique in the milestone ignoring case (`409 CONFLICT`). A gate
  description is Markdown up to 4,000 characters; a gate note is required, 1 to 10,000 characters.
- Numbers stay dense: adding at `position`, moving and removing renumber the other waves. A position past
  the last wave puts it last.
- A task is in at most one wave, of its own milestone. A wave of another milestone moves the task to that
  milestone in the same history line; in a mirrored project, where Backlog.md owns the milestone, that is
  `409 TASK_MIRRORED`. Changing a task's milestone takes it out of its wave. `wave-tasks` with
  `wave: null` needs every task in that milestone (`422`); a wave of another milestone is `404`. It is all
  or nothing, writes one history line per task that changed, and returns the plan. Archived tasks fail it
  with `409 TASK_ARCHIVED`.
- A result can be recorded at any time and again later, either way. A gate never goes back to open. A
  pass needs every task of the wave Done or Canceled (hidden tasks are ignored, archived ones count by
  their status). A gate that passed stays passed when a task is added to the wave or reopened.
- Anyone who may write the project's tasks may change waves and record results, agents included, on
  Completed and mirrored milestones too. A project with milestones turned off gets `409 CONFLICT`.

| Code              | Status | When                                                                                                    |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| `WAVE_LOCKED`     | 409    | An agent starts a task in a locked wave. `waveLock` names the task, its wave and the wave it waits for. |
| `GATE_TASKS_OPEN` | 409    | A pass while a task of the wave is open. `openKeys` lists them.                                         |

Starting a task means a status change from Backlog or Todo to In progress or In review, or creating it in
one of those two. `WAVE_LOCKED` applies to API keys of agents only, on `PATCH /tasks/{key}`, `POST /tasks`,
`POST /tasks/batch` and `POST /tasks/bulk`. One refused task fails a whole batch or bulk change: `issues`
names the first refused entry of a batch, and every refused task of a bulk change. A person's request is
never refused, and neither is a move by a pull request or a Backlog.md refresh.

```json
{
  "type": "about:blank",
  "title": "Wave is locked",
  "status": 409,
  "code": "WAVE_LOCKED",
  "detail": "PAY-36 is in W4 · End-to-end tests, which is locked until W3 · Screens passes. Wait for the gate of W3 to pass, or ask a person to start it.",
  "requestId": "5258cd6f-8957-4c0b-a415-1592271c274e",
  "waveLock": {
    "task": "PAY-36",
    "wave": { "number": 4, "name": "End-to-end tests" },
    "waitsFor": { "number": 3, "name": "Screens" }
  },
  "hint": "zamu milestones show \"Payouts v2\" --project PAY"
}
```

## Projects

| Method and path             | What it does                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| `GET /projects`             | The projects the caller can read, with open task counts per status and the current cycle. |
| `GET /projects/{project}`   | One project by its key, without the open task counts (0.18.0).                            |
| `POST /projects`            | Create one: `{ name, key, description?, repository?, priority? }`.                        |
| `PATCH /projects/{project}` | Change a project. Send only the fields to change. Answers with the project.               |
| `GET /projects/ranking`     | The projects in the order of the ranking, with a preview of the caller's Home (0.19.0).   |
| `PUT /projects/ranking`     | Rank the projects: `{ high, normal, low }`, three lists of keys. Owners and admins.       |

### Project priority

Projects return two fields for it (0.18.0):
- `priority` is `high`, `normal` or `low`. A new project is `normal`.
- `priorityPosition` is the project's position among those of the same priority, 0 first, or null while the
  project is unranked. Only `PUT /projects/ranking` sets it (see [Project ranking](#project-ranking-0190)).

The `project` object on tasks, milestones and cycles carries `priority` too. [Project
priority](guide.md#project-priority) says how it sorts tasks.

`POST /projects` and `PATCH /projects/{project}` take `priority` from owners and admins only:

```sh
curl -X PATCH -H "Authorization: Bearer $ZAMU_KEY" -H "Content-Type: application/json" \
  -d '{ "priority": "high" }' https://projects.example.com/api/v1/projects/PAY
```

- A member's session or key gets `403` with "Only owners and admins set a project's priority". So does every
  agent's key, also when the agent acts for an owner.
- The refusal covers the whole request: none of its fields is saved, and no project is created. It applies to
  any request that has the field, even with the value the project already has.
- Creating a project with a `priority` needs a key that can write to the whole workspace.
- A new `priority` sets `priorityPosition` to null. A mirrored project can have a priority too.

### Project ranking (0.19.0)

The ranking is the order of a workspace's projects: by level (`priority`), then by position
(`priorityPosition`), then the unranked projects of the level by name. [Rank the
projects](guide.md#rank-the-projects) describes the page in the web app that reads and writes it.

`GET /projects/ranking` answers anyone who can read projects:

```json
{
  "projects": [
    {
      "id": "0197a3f2-1d40-7a63-8e21-5c7b9d0e1f22",
      "key": "PAY",
      "name": "Payments",
      "priority": "high",
      "priorityPosition": 0,
      "openCount": 12
    },
    {
      "id": "0197a3f2-2e51-7b74-9f32-6d8c0e1f2a33",
      "key": "WEB",
      "name": "Web app",
      "priority": "normal",
      "priorityPosition": null,
      "openCount": 4
    }
  ],
  "canEdit": true,
  "preview": [
    {
      "key": "PAY-142",
      "title": "Retry failed payouts",
      "priority": "medium",
      "projectKey": "PAY",
      "tail": 1
    }
  ]
}
```

- `projects` holds the projects the caller can read, the most important first.
- `canEdit` says whether `PUT /projects/ranking` would be allowed for this caller.
- `preview` holds up to 8 tasks per project from the caller's own Assigned to you group on Home. Sort them by the
  [order by project priority](guide.md#project-priority) and then by `tail`, smallest first. The first 8 are then
  the first 8 rows of that group. Change the levels and positions you sort by to see what a ranking would do.

`PUT /projects/ranking` writes the whole ranking in one call and answers with what `GET` returns:

```sh
curl -X PUT -H "Authorization: Bearer $ZAMU_KEY" -H "Content-Type: application/json" \
  -d '{ "high": ["PAY", "MOB"], "normal": [], "low": ["WEB"] }' \
  https://projects.example.com/api/v1/projects/ranking
```

- Each list holds the keys of the ranked projects of its level, in order. The first gets position 0. A project gets
  the level of the list it is in.
- All three lists are required. Send an empty list for a level without ranked projects.
- A project in no list keeps its level and becomes unranked.
- A key named twice, in one list or in two, gets `400 BAD_REQUEST`. So does a key no project of the workspace has,
  and a missing list. `issues` names the place, such as `low.0`.
- The caller must be an owner or admin. An API key needs write access to every project of the workspace. Members,
  every agent's key and an owner's key for some of the projects get `403 FORBIDDEN`.
- A refused request saves nothing.

## Repositories

These routes read and change a project's repository settings.
[Repositories and pull requests](repositories.md) explains how a repository links to a project.

| Method and path                                      | What it does                                            |
| ---------------------------------------------------- | ------------------------------------------------------- |
| `GET /projects/{project}/repository`                 | The repository settings. Anyone who reads the project.  |
| `PATCH /projects/{project}/repository`               | `{ connectionId?, closeOnMerge? }`. Owners and admins.  |
| `POST /projects/{project}/repository/webhook-secret` | A new webhook secret: `{ url, secret }`, returned once. |
| `POST /projects/{project}/repository/sync`           | Queue the hourly check now (`202`). Owners and admins.  |

The settings are:

```text
{ project, repository, provider, connection, defaultBranch, closeOnMerge, mirrored,
  webhook: { url, secretSet, lastAt, lastStatus, coveredByBacklog },
  sync: { lastAt, error, nextAt }, canEdit }
```

- `webhook` is null when the project has no repository.
- The settings never include the secret. Only the answer of `webhook-secret` does.

`PATCH` takes two fields:
- `connectionId` is a connection for the repository's host, or null to read the repository without a token.
  A **connection** holds the token Zamu uses to read a git host. A change queues a check.
- `closeOnMerge` sets whether a merged request moves its tasks to Done.

The refusals:

| Answer                 | When                                                |
| ---------------------- | --------------------------------------------------- |
| `422`                  | `connectionId` names a connection for another host. |
| `409 PROJECT_MIRRORED` | `closeOnMerge` on a mirrored project.               |
| `409 CONFLICT`         | `sync` on a project without a repository.           |

### Webhook

Git hosts post request events to a URL outside `/api/v1`, one per project:

```text
POST {PUBLIC_URL}/api/webhooks/repository/{webhookId}
```

It answers with a bare status:

| Status | When                                                     |
| ------ | -------------------------------------------------------- |
| `202`  | A request event. The server queued it.                   |
| `200`  | A ping, another event or a signed payload it can't read. |
| `401`  | A missing or wrong signature.                            |
| `404`  | An unknown id.                                           |
| `410`  | The project no longer has a repository.                  |
| `413`  | A payload over 25 MB.                                    |

The Backlog.md webhook of a mirrored project (`/api/webhooks/backlog/{id}`) takes request events too and
answers `202` for them. Setup per host is under [Webhooks](repositories.md#webhooks) in Repositories and pull
requests.

## The nightly archive

A nightly job archives each project's closed tasks once they are older than the project's archive days. To
archive or restore tasks yourself, see [Archive and restore](#archive-and-restore).

| Method and path                                  | What it does                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| `PATCH /projects/{project}`                      | `{ archiveAfterDays }`: 1 to 365, or null to turn the nightly archive off. |
| `GET /projects/{project}/archive-preview?days=N` | `{ project, days, count }`: what the nightly run would archive.            |

Only owners and admins may set `archiveAfterDays`. Projects return it under the same name, and new projects
start at 14.

The preview counts with the same rule as the job. It counts Done and Canceled tasks closed more than `days`
days ago in `APP_TIME_ZONE`, without the ones a merge closed with items open.

A mirrored project has no nightly archive. Setting `archiveAfterDays` on one gets `409 PROJECT_MIRRORED`,
and its preview counts 0.

## Backlog.md export

| Method and path                          | What it does                                                        |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `GET /projects/{project}/backlog/export` | The project as Backlog.md files, for `zamu backlog export` (0.9.0). |

It returns `{ project, format, generatedAt, files: [{ path, content }], removedPrefixes }`. A read-only key
can call it.
- `files` holds paths relative to the Backlog.md folder. Every task that is not hidden goes under `tasks/`,
  archived tasks under `archive/tasks/` and milestones under `milestones/`.
- `format` names the Backlog.md file format the files target.
- `removedPrefixes` is `tasks/`, `archive/tasks/`, `completed/` and `milestones/`. Markdown files there that
  are not in `files` are stale.

A project that still mirrors Backlog.md gets `409 PROJECT_MIRRORED`. See
[Export to Backlog.md](backlog-md.md#export-to-backlogmd).

## Labels

| Method and path                          | What it does                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /projects/{project}/labels`         | The project's labels by name, each with `usageCount`.                             |
| `POST /projects/{project}/labels`        | Create one: `{ name, color? }`. Without `color` the app picks the least used one. |
| `PATCH /projects/{project}/labels/{id}`  | Rename or recolour: `{ name?, color? }`.                                          |
| `DELETE /projects/{project}/labels/{id}` | Delete it and take it off every task (`204`).                                     |
- A name is up to 40 characters and unique in the project, ignoring case. A name the project has already
  gets `409 LABEL_EXISTS`.
- Renames and deletes write no history. A task's history keeps the name it recorded.
- Labels read from Backlog.md files (`source: "backlog"`) keep their name. Renaming or deleting one fails
  with `409 LABEL_MIRRORED`. Their colour still changes.

## Home

| Method and path    | What it does                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `GET /home`        | Home: groups of tasks, the deadlines strip and the agent cards.                          |
| `GET /home/counts` | The sidebar count: review, mergedOpen, checkAgain, mentions, blocked, overdue and total. |

`GET /home` takes `tab`: `mine` (the default), `everyone` or `agents`. It also takes the filters `project`
(keys), `label` (names, merged across projects) and `priority`.

It returns four fields:

| Field       | What it holds                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| `counts`    | The number of items on each tab.                                                                                          |
| `groups`    | The groups of the tab, in order.                                                                                          |
| `deadlines` | Milestones and cycles that end within 2 days, and tasks due within 2 days or overdue. Empty on Agents.                    |
| `agents`    | On the Agents tab, one card per agent: working or idle, its current task, its counts for today and its last five actions. |

Each tab has its own groups:

| Tab      | Groups, in order                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| Mine     | `review`, `reviewOlder`, `mergedOpen`, `checkAgain`, `mentions`, `blocked`, `overdue`, `drift` and `assigned` |
| Everyone | `review`, `reviewOlder`, `mergedOpen`, `blocked`, `overdue`, `dueThisWeek` and `drift`                        |
| Agents   | `waiting`                                                                                                     |
- `review` holds tasks that moved to In review within the last 7 days, newest first, and `reviewOlder` the
  rest, oldest first. The time is the task's last move to In review, or its last update when no history records one.
  `GET /home/counts` adds both into `review`.
- `mergedOpen` holds Done tasks a merge closed with items open.
- `checkAgain` holds your open tasks whose check-again day has come.
- `drift` holds tasks whose status is out of date (0.16.0), by the rule of [Status drift](#status-drift):
  `settled` first, then `started`, then `quiet`. On Mine these are your tasks, your agents', and the ones
  nobody holds that you or your agents created. `counts` and `GET /home/counts` leave the group out.
  - The `reason` of its items is `{ kind: "drift", drift, since }`, with `drift` the kind.
  - A drifting task that sits in another group has the same three fields as one of its `pills`.
- Each group has `total` and up to 50 `items`: `{ task, reason, relation, pills }`.
- `assigned`, `blocked`, `mentions` and `mergedOpen` sort by the [order by project
  priority](guide.md#project-priority) first. `overdue`, `dueThisWeek`, `checkAgain` and `drift` use it after
  their date or kind.
- A task shows once, in its first group.
- Archived tasks are never on Home.

`GET /dashboard` and `GET /dashboard/counts` stay for `zamu dashboard` and scripts written for 0.6.0. The web
app no longer uses them.

## Inbox (0.13.0)

The Inbox holds the caller's notifications in the workspace, people and agents alike. Zamu writes a
notification in the same transaction as the change that causes it, one row per recipient.

| Method and path        | What it does                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `GET /inbox`           | Your notifications, newest first: `{ items, nextCursor, unread }`.                   |
| `GET /inbox/count`     | `{ unread }`, without items: for a badge or a poll.                                  |
| `POST /inbox/read`     | `{ ids }`: mark 1 to 200 notifications read. Returns `{ marked, ids }`.              |
| `POST /inbox/unread`   | `{ ids }`: mark them unread again. Returns `{ marked, ids }`.                        |
| `POST /inbox/read-all` | `{ before }`: mark every unread one created before that moment. Returns the ids.     |
| `PATCH /me`            | `{ notifications }`: switch kinds on or off, with or without `theme`. Sessions only. |

`GET /inbox` takes `tab` (`unread`, the default, or `all`), `limit` (1 to 100, default 50) and `cursor`, the
`nextCursor` of the page before. A cursor only works with the tab it came from. `unread` counts every unread
notification, whatever the tab and page.

```sh
curl -H "Authorization: Bearer $ZAMU_KEY" "https://projects.example.com/api/v1/inbox?tab=all&limit=20"
```

Each item has these fields:

| Field              | What it holds                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `id`, `kind`       | `kind` is `mention`, `assigned`, `review`, `agent_finished`, `check_again` or `due`               |
| `createdAt`        | When the change happened                                                                          |
| `readAt`           | When it was read; null while unread                                                               |
| `groupId`          | Equal for rows that fold into one: same task, actor and kind within 30 minutes of the first       |
| `task`             | `{ key, projectKey, title, status, archived }`                                                    |
| `actor`            | Who made the change; null for the daily job and for a pull request's move                         |
| `onBehalfOf`       | The person an agent actor acts for                                                                |
| `statusTo`         | `review` and `agent_finished`: `in_review` or `done`                                              |
| `cause`            | The request URL, when a pull request moved the task to In review                                  |
| `onDate`           | `check_again` and `due`: the day it is about                                                      |
| `excerpt`          | `mention`: the comment as plain text, up to 500 characters; null once the comment is deleted      |
| `commentId`        | `mention`: the comment or note. `commentKind` says which; `commentDeleted` is true once it's gone |
| `summaryFirstLine` | `agent_finished`: the first line of the task's final summary                                      |
| `checkAgainReason` | `check_again`: the reason set with the day                                                        |

Who gets what:
- `mention`: each member a comment or note newly mentions. An edit notifies only the ones it adds.
- `assigned`: the new assignee.
- `agent_finished`: an agent moved the task to In review or Done; the person it acts for gets it.
- `review`: anyone else, or a pull request, moved the task to In review; the person it waits on (Home's
  rule) gets it. A change that writes `agent_finished` writes no `review`.
- `check_again` and `due`: a daily job at 07:00 in `APP_TIME_ZONE` writes one per open task and day, for
  the assignee, the person an agent assignee acts for, or else the creator.

Nobody is notified about their own change. Agents receive `mention` and `assigned` only. Archived tasks get
no new notifications, and Backlog.md refreshes write none. A daily job deletes notifications older than 90
days.

`POST /inbox/read` and `POST /inbox/unread` skip ids that are in that state already, or that belong to
another recipient or workspace, without an error. `marked` and `ids` list only the notifications that
changed. `POST /inbox/read-all` takes `before`, an ISO time with an offset, usually when the page loaded, so
newer notifications stay unread. Sending its `ids` to `POST /inbox/unread` undoes it exactly.

Access:
- Any key can list and count its own Inbox. Marking needs write access: a read-only key gets `403
  FORBIDDEN`.
- A key scoped to some projects sees and marks only notifications about tasks in those projects.
- `PATCH /me` is for people signed in with a session. API keys get `403`.

The switches in `PATCH /me` are `mention`, `assigned`, `review`, `agentFinished` and `dates` (check again
and due). Send only the ones to change, for example `{ "notifications": { "dates": false } }`. A kind that is
off writes nothing; switching it back on brings nothing back.

## Usage (0.17.0)

These routes read what a server records with `USAGE_ANALYTICS=on`, and take events from clients.
[Usage analytics](usage.md) explains the switch, what an event holds and how the life cycle is computed.

| Method and path        | What it does                                                                     |
| ---------------------- | -------------------------------------------------------------------------------- |
| `GET /usage/events`    | The workspace's events, oldest first: `{ items, nextCursor }`.                   |
| `GET /usage/lifecycle` | Per task, how long it stayed in each status and who moved it.                    |
| `GET /usage/summary`   | One report over a window: screens, procedures, refusals, time per status.        |
| `POST /usage/events`   | `{ events }`: 1 to 50 browser events. Returns nothing (`204`). Sessions only.    |
| `POST /usage/cli`      | `{ reports }`: 1 to 100 command reports. Returns nothing (`204`). API keys only. |

While the switch is on, every answer of `/api/v1` carries the header `x-zamu-usage: on`. Without the header, the
server records nothing.

The `GET` routes are for owners and admins, signed in or with a key for the whole workspace, and for agents with
such a key whose responsible person is an owner or admin. Everyone else gets `403 FORBIDDEN`.

### Read usage

| Parameter        | Routes                | Values                                                                                         |
| ---------------- | --------------------- | ---------------------------------------------------------------------------------------------- |
| `since`, `until` | all three             | ISO times with an offset, such as `2026-12-01T00:00:00Z`. `since` is included, `until` is not. |
| `kind`           | `events`              | `view`, `ui`, `api` or `cli`; repeat for any of several.                                       |
| `project`        | `lifecycle`           | A project key.                                                                                 |
| `milestone`      | `lifecycle`           | A milestone's name, ignoring case, or its id.                                                  |
| `limit`          | `events`, `lifecycle` | Events: 1 to 1,000, default 100. Life cycle: 1 to 200 tasks, default 50.                       |
| `cursor`         | `events`, `lifecycle` | The `nextCursor` of the page before, sent with the same filters.                               |

Without `since`, `events` starts at the oldest event the server has, `lifecycle` 90 days before `until` and
`summary` 30 days before it. `until` is now unless you send it.

`GET /usage/lifecycle` returns `{ since, until, items, nextCursor }`, with the tasks in the order they
entered Zamu. An item is:

```text
{ key, project, milestone, status, outcome, assigneeKind, imported,
  intervals: [{ status, from, to, by, usage }],
  msByStatus, reviewWaitMs, sentBack, stuck }
```

- `outcome` is `open`, `done` or `canceled`. `assigneeKind` is `person`, `agent` or null.
- `to` is null for the status the task is in now. `by` is `person`, `agent`, `git`, `backlog` or `system`.
- `usage` is `{ apiCalls, refusals, machines, branches }`. Only In progress intervals have it, and only while
  the switch is on.

`GET /usage/summary` returns `{ since, until, screens, interface, procedures, cli, repeatedReads, projects }`.
[The summary](usage.md#the-summary) says what each part counts.

### Send events

`POST /usage/events` takes two kinds of event:
- `{ kind: "view", name, at, visibleMs, durationMs?, project?, task? }`, where `name` is a route pattern of the
  web app.
- `{ kind: "ui", name, value?, at, route?, project?, task? }`, where `name` and `value` come from a fixed list.

`POST /usage/cli` takes reports with `command`, `flags` (names without values), `unknown`, `task`, `exitCode`,
`code`, `durationMs`, `attempts`, `queued`, `timedOut`, `at`, `version`, `machine` and `branch`.
- `at` is the client's own time. When it lies in the future or more than 7 days back, the server stores its own
  time instead.
- The server drops a view of a page it doesn't have, without an error.
- With the switch off, both routes check the request, store nothing and answer `204`.

| Code          | Status | When                                                                                          |
| ------------- | ------ | --------------------------------------------------------------------------------------------- |
| `USAGE_OFF`   | 409    | `GET /usage/events` or `GET /usage/summary` on a server that doesn't record usage.            |
| `FORBIDDEN`   | 403    | The caller may not read usage, or sends events with the wrong kind of sign-in.                |
| `BAD_REQUEST` | 400    | A name, a value or a word outside the fixed lists and patterns. The whole request is refused. |
