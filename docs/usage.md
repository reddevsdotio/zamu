# Usage analytics

This page is for the person who runs a Zamu server, and for owners, admins and their agents who read how it
is used. Usage analytics is off until you turn it on (0.17.0).

With it on, the server writes one **event** for each API call: who called, what they called, how it ended and
how long it took. Events stay in the server's own Postgres. Zamu sends them nowhere.

The page also covers the life cycle report, which says how long tasks stay in each status. Zamu computes that
report from the history it already keeps, so it works with usage analytics off too.

## Turn it on

Set the variable in `.env` and start the stack again:

```sh
USAGE_ANALYTICS=on
```

```sh
docker compose up -d
```

- `on` and `off` are the only values. Case and surrounding spaces don't matter, and an empty value means off.
- Any other value stops the web server at start with `USAGE_ANALYTICS must be "on" or "off" (got "yes").`
- The switch covers every workspace on the server. Members can't opt out one by one.
- Zamu shows members no notice that the switch is on, so tell them yourself.

To check it, look for `x-zamu-usage: on` in the headers of any `/api/v1` answer. A server that records nothing
leaves the header out.

```sh
curl -s -o /dev/null -D - -H "Authorization: Bearer $ZAMU_KEY" https://projects.example.com/api/v1/me
```

`GET /me` also says it in the body, as `usageAnalytics`.

## What is recorded

The server records these calls when it knows who made them:
- every call to `/api/v1`, by a script, by `zamu` or by the web app, refused calls included
- every call the server makes for itself while it renders a page
- every server function, which the web app uses for its settings screens and to open a workspace

An event has these fields:

| Field           | What it holds                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `id`            | The event's id.                                                                                       |
| `kind`          | `api` for the calls above. The format also has `view`, `ui` and `cli`; see [The routes](#the-routes). |
| `name`          | The procedure, such as `tasks.update`. A server function is `fn.` and its name: `fn.listApiKeys`.     |
| `at`            | When the call ended, by the server's clock.                                                           |
| `actorId`       | The member who called, by id. Null once the account is deleted.                                       |
| `onBehalfOfId`  | The person an agent acts for, by id. Null when a person called.                                       |
| `client`        | `cli`, `browser`, `desktop`, or `other` for an API key used by something that is not `zamu`.          |
| `clientVersion` | The version of `zamu` or of the desktop app, when the call names it.                                  |
| `route`         | The route pattern of the page that made the call, such as `/w/$workspace/inbox`, or null.             |
| `project`       | The project key, when the call names one project.                                                     |
| `task`          | The task key, when the call names one task.                                                           |
| `status`        | The HTTP status.                                                                                      |
| `code`          | The problem code of a refusal, such as `OPEN_ITEMS`. Null when the call worked.                       |
| `durationMs`    | How long the server took, in milliseconds.                                                            |
| `machine`       | The machine name the caller sent in `x-zamu-machine`, as `zamu` does.                                 |
| `branch`        | The git branch the caller sent in `x-zamu-branch`, as `zamu` does.                                    |
| `props`         | For `api`: `transport` (`rest`, `rpc`, `ssr` or `fn`) and `method`, the HTTP method.                  |
- `route` is filled when the caller sends a pattern Zamu knows in `x-zamu-route`. The web app doesn't send it
  yet, so it is null for now.
- `client` reads `desktop` when a signed-in caller sends `x-zamu-client: desktop/<version>`. The desktop app
  doesn't send it yet, so its calls count as `browser`.
- `transport` is `rest` for the REST routes, `rpc` for the web app's calls from the browser, `ssr` for the
  server's own calls while it renders a page and `fn` for server functions. `ssr` and `fn` have no `method`.
- An API key sent with another workspace's slug is refused with `WORKSPACE_MISMATCH`. That event belongs to
  the key's own workspace.

### When events are written

The server holds events in memory and writes them in one insert every 2 seconds, or as soon as it holds 100.
It writes the rest when it shuts down. A call therefore takes up to about 2 seconds to show up in the export.

A failed write is logged and never fails a request. Its events are lost, and so are the ones in memory when the
process is killed. Recording adds less than 0.1 ms to a request.

## What is not recorded

No event holds what people write. Titles, descriptions, comments, notes, search text, URLs and query strings
never reach the table. The server checks every text field against a pattern or a fixed list before it stores
it. The branch and machine names are the exception: Zamu stores those as they were sent, cut to 100 characters.

Events carry member ids, not names or email addresses. They hold no IP address.

These calls leave no event:
- requests without a valid key or session
- a signed-in person who names a workspace they are not in
- a REST request whose body is not valid JSON
- `/api/healthz`, `/api/auth`, the webhooks and the OpenAPI document
- the two routes that take events, `POST /usage/events` and `POST /usage/cli`
- server functions that run before the workspace is known, such as listing or creating workspaces

## Who can read it

| Caller                                                                                        | Reads usage |
| --------------------------------------------------------------------------------------------- | ----------- |
| An owner or admin, signed in or with an API key for the whole workspace                       | yes         |
| An agent with a key for the whole workspace, whose responsible person is an owner or an admin | yes         |
| A member, or an agent that acts for one                                                       | no          |
| Any key limited to some projects                                                              | no          |

A caller who may not read gets `403 FORBIDDEN`. Everyone reads the events of their own workspace only. When
the person an agent acts for stops being an owner or admin, the agent can't read usage any more.

## The routes

| Method and path               | What it does                                                                   | With the switch off           |
| ----------------------------- | ------------------------------------------------------------------------------ | ----------------------------- |
| `GET /api/v1/usage/events`    | Export the events, oldest first, in pages.                                     | `409 USAGE_OFF`               |
| `GET /api/v1/usage/summary`   | One report over a window.                                                      | `409 USAGE_OFF`               |
| `GET /api/v1/usage/lifecycle` | How long tasks stay in each status.                                            | Answers, without call counts  |
| `POST /api/v1/usage/events`   | Takes page views (`view`) and interface events (`ui`) from a signed-in person. | Answers `204`, stores nothing |
| `POST /api/v1/usage/cli`      | Takes reports of `zamu` commands (`cli`) from an API key.                      | Answers `204`, stores nothing |

Nothing in Zamu calls the two `POST` routes yet, so every event in the export is an `api` event unless you send
others yourself. [api.md](api.md#usage-0170) lists the parameters and fields of each route.

### Export the events

This request asks for the API calls since the start of December:

```sh
curl -H "Authorization: Bearer $ZAMU_KEY" \
  "https://projects.example.com/api/v1/usage/events?kind=api&since=2026-12-01T00:00:00Z&limit=1000"
```

```json
{
  "items": [
    {
      "id": "019b6d0e-5c1a-7b3e-8f42-6a7d1c9e0b35",
      "kind": "api",
      "name": "tasks.update",
      "at": "2026-12-01T08:14:03.512Z",
      "actorId": "0197a3f0-6c1e-7d42-9b5a-2f4c8e1d7a10",
      "onBehalfOfId": "0197a3ee-91b4-7c08-8a3d-5e6f7a8b9c0d",
      "client": "cli",
      "clientVersion": "0.17.0",
      "route": null,
      "project": "PAY",
      "task": "PAY-142",
      "status": 409,
      "code": "OPEN_ITEMS",
      "durationMs": 12,
      "machine": "build-1",
      "branch": "feat/payout-retries",
      "props": { "transport": "rest", "method": "PATCH" }
    }
  ],
  "nextCursor": null
}
```

When `nextCursor` is not null, send it as `cursor` with the same `kind`, `since` and `until` to get the next
page.

## The life cycle of a task

`GET /api/v1/usage/lifecycle` returns the whole life of each task as **intervals**. An interval is one stretch
of time in one status, with who moved the task there.

```json
{
  "key": "PAY-142",
  "project": "PAY",
  "milestone": "Payouts v2",
  "status": "done",
  "outcome": "done",
  "assigneeKind": "agent",
  "imported": false,
  "intervals": [
    {
      "status": "todo",
      "from": "2026-12-14T09:00:00.000Z",
      "to": "2026-12-14T10:30:00.000Z",
      "by": "person"
    },
    {
      "status": "in_progress",
      "from": "2026-12-14T10:30:00.000Z",
      "to": "2026-12-14T15:00:00.000Z",
      "by": "agent",
      "usage": {
        "apiCalls": 61,
        "refusals": { "OPEN_ITEMS": 2 },
        "machines": ["build-1"],
        "branches": ["feat/payout-retries"]
      }
    },
    {
      "status": "in_review",
      "from": "2026-12-14T15:00:00.000Z",
      "to": "2026-12-14T16:15:00.000Z",
      "by": "agent"
    },
    { "status": "done", "from": "2026-12-14T16:15:00.000Z", "to": null, "by": "git" }
  ],
  "msByStatus": { "todo": 5400000, "in_progress": 16200000, "in_review": 4500000 },
  "reviewWaitMs": 4500000,
  "sentBack": 0,
  "stuck": false
}
```

The rules:
- **Who moved it.** `by` is `person`, `agent`, `git` (a pull request event), `backlog` (a Backlog.md refresh) or
  `system` (Zamu itself, or a change the history doesn't explain).
- **Time per status.** `msByStatus` adds up finished intervals. The status the task is in now is left out.
- **Review wait.** The wait runs from the first move to In review, by anyone, until the task next reaches
  Done. Rework in between counts. `reviewWaitMs` adds up all reviews of the task. Canceling the task discards
  the wait that was running. It is null when no review reached Done.
- **Sent back.** `sentBack` counts moves from In review to Backlog, Todo or In progress, and moves from Done to
  any open status.
- **Stuck.** An open task is stuck when it has been in its status longer than 90% of the finished intervals of
  that status in its project. A status with fewer than 10 finished intervals has no limit, so nothing is stuck
  in it. Archived tasks are never stuck.
- **Imported tasks.** The life of a task read from Backlog.md starts at the import, and `imported` is true. What
  happened before is unknown.
- **Usage.** While usage analytics is on, each In progress interval has the API calls that named the task in
  that time, the refusals by code, and the machines and branches they came from.

Archived tasks are in the report. Tasks whose Backlog.md file is gone are not.

A window picks the tasks, not the intervals: each task comes with its whole life. A task is in the window when
it started before `until` and one of these holds:
- It is open.
- It was created, changed status or closed at or after `since`.

Without `since`, the window is the 90 days before `until`, and `until` is now.

## The summary

`GET /api/v1/usage/summary` puts a window into one answer, the last 30 days by default:
- the procedures by calls, each with its median and 95th percentile duration, and the slowest ones
- the refusals by code and procedure
- the tasks one member or agent read more than 3 times within an hour, web app reads left out
- per project, the median and 90th percentile time in each status, the median review wait, the tasks sent back
  and the 10 tasks stuck longest

The sections `screens`, `interface` and `cli` count the `view`, `ui` and `cli` events, so they have no counts
until something sends those. Unlike the export, the summary has names in it: those of the projects, and of the
members and agents under repeated reads.

## How long events are kept

A nightly job, `usage.prune`, deletes events older than 180 days. It runs in the worker at 03:30 in
`APP_TIME_ZONE`, with the switch on or off. The 180 days are fixed. To keep events longer, export them before
they reach that age.

Turning the switch off stops new events. The stored ones stay in the database until the job deletes them, and
`GET /usage/events` answers `409 USAGE_OFF` even while some are left. Deleting a workspace deletes its events
at once.
