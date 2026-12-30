# Usage analytics

This page is for the person who runs a Zamu server, and for owners, admins and their agents who read how it
is used. Usage analytics is off until you turn it on (0.17.0).

With it on, the server writes one **event** for each API call: who called, what they called, how it ended and
how long it took. The `zamu` CLI adds one for each command it runs. Events stay in the server's own Postgres.
Zamu sends them nowhere.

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

It also stores the [reports](#reports-of-zamu-commands) `zamu` sends about its own commands.

An event has these fields:

| Field           | What it holds                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`            | The event's id.                                                                                                                      |
| `kind`          | `api` for the calls above, `cli` for a `zamu` command. The format also has `view` and `ui`; see [The routes](#the-routes).           |
| `name`          | `api`: the procedure, such as `tasks.update`, or `fn.listApiKeys` for a server function. `cli`: the command, such as `tasks update`. |
| `at`            | When the call or the command ended. `api` uses the server's clock, `cli` the clock of the machine `zamu` ran on.                     |
| `actorId`       | The member who called or ran the command, by id. Null once the account is deleted.                                                   |
| `onBehalfOfId`  | The person an agent acts for, by id. Null when a person called.                                                                      |
| `client`        | `cli`, `browser`, `desktop`, or `other` for an API key used by something that is not `zamu`.                                         |
| `clientVersion` | The version of `zamu` or of the desktop app, when the call names it.                                                                 |
| `route`         | The route pattern of the page that made the call, such as `/w/$workspace/inbox`, or null.                                            |
| `project`       | The project key, when the call names one project. Null for `cli`.                                                                    |
| `task`          | The task key, when the call or the command names one task.                                                                           |
| `status`        | `api`: the HTTP status. `cli`: the [exit code](agents.md#exit-codes).                                                                |
| `code`          | The problem code of a refusal, such as `OPEN_ITEMS`, or the error code of `zamu`. Null when it worked.                               |
| `durationMs`    | How long the server took, or how long the command ran, in milliseconds.                                                              |
| `machine`       | The machine name the caller sent in `x-zamu-machine`, or the one in the report.                                                      |
| `branch`        | The git branch the caller sent in `x-zamu-branch`, or the one in the report.                                                         |
| `props`         | `transport` and `method` for `api`, and `flags`, `unknown`, `attempts`, `queued` and `timedOut` for `cli`.                           |
- `route` is filled when the caller sends a pattern Zamu knows in `x-zamu-route`. The web app doesn't send it
  yet, so it is null for now.
- `client` reads `desktop` when a signed-in caller sends `x-zamu-client: desktop/<version>`. The desktop app
  doesn't send it yet, so its calls count as `browser`.
- `transport` is `rest` for the REST routes, `rpc` for the web app's calls from the browser, `ssr` for the
  server's own calls while it renders a page and `fn` for server functions. `method` is the HTTP method, null
  for `ssr` and `fn`.
- An API key sent with another workspace's slug is refused with `WORKSPACE_MISMATCH`. That event belongs to
  the key's own workspace.
- A `cli` event has `flags`, the flag names without their values, and `unknown`, the word typed for a command or
  flag `zamu` doesn't have. `attempts` is the most times `zamu` sent one request: 1 without a retry, 0 when the
  command sent none. `queued` says that the write went to the [offline queue](agents.md#offline-queue), and
  `timedOut` that a request got no answer in time.

### Reports of `zamu` commands

`zamu` 0.17.0 and later keeps a **command report** of each command it runs against a server that records usage.
It knows from the `x-zamu-usage: on` header of the server's last answer. On the agents' machines you only
upgrade `zamu`. A report holds:
- the command by its real name (`tasks show`, also when `zamu task view` was typed), its flag names, and the
  task key when an argument is one
- the exit code, the error code and the run time
- `attempts`, `queued` and `timedOut`, as in `props` above
- the time, the version of `zamu`, the machine and the branch

It never holds the value of a flag, a title, a description, a search text or a file path.

`--help`, `--version` and usage errors are reported too. A command or a flag that doesn't exist gets the code
`UNKNOWN_COMMAND` or `UNKNOWN_FLAG`. The report names it only when it is a plain word: at most 32 lowercase
letters, digits and dashes, starting with a letter.

Reports wait in `$XDG_STATE_HOME/zamu/usage.json` (`~/.local/state/zamu/usage.json`), next to the offline
queue. The next command that reaches the server with the same key sends them while it does its own work. So the
last command on a machine shows up in the export only after another one has run.
- The file holds at most 200 reports, all logins together. The oldest go first.
- A command that has ended waits at most 300 ms for the sending. Reports stay in the file when the server
  doesn't answer or answers 5xx. `zamu` drops the ones the server refuses with a 4xx.
- `zamu` deletes a login's reports when its server answers without the header, at `zamu logout`, and when
  `zamu login` replaces the key.
- For a server that records nothing, `zamu` writes no file.
- Reporting prints nothing and never changes a command's output or exit code.

The counts are close, not exact. A report can arrive twice when `zamu` stops waiting just before the server
answers. It can be lost when other `zamu` processes keep the file locked for 300 ms. With several logins, a
command that sent no request is left out when only a server could tell which login the clone uses.

The server keeps a report's own time when it lies within the last 7 days, and stores its own time otherwise.

### When events are written

The server holds events in memory and writes them in one insert every 2 seconds, or as soon as it holds 100.
It writes the rest when it shuts down. A call therefore takes up to about 2 seconds to show up in the export.

A failed write is logged and never fails a request. Its events are lost, and so are the ones in memory when the
process is killed. Recording adds less than 0.1 ms to a request.

## What is not recorded

No event holds what people write. Titles, descriptions, comments, notes, search text, URLs and query strings
never reach the table. The server checks every text field against a pattern or a fixed list before it stores
it. The branch and machine names are the exception: Zamu stores those as they were sent, cut to 100 characters.
A mistyped `zamu` command or flag is stored when it is a plain word.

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

## Read it with `zamu`

Three commands read usage with a key that may (0.17.0). `zamu usage <command> --help` lists every flag.

| Command                | What it prints                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `zamu usage events`    | How many events there are per UTC day and kind, or the events themselves.           |
| `zamu usage lifecycle` | One row per task: the time in each status, the review wait, sent back and stuck.    |
| `zamu usage summary`   | One report over a window ([The summary](#the-summary)), in tables of up to 10 rows. |

```text
$ zamu usage events --since 2026-12-14 --until 2026-12-16
Usage events · 2026-12-14 00:00 to 2026-12-16 00:00 UTC
DAY (UTC)   VIEW  UI    API  CLI  TOTAL
2026-12-14     0   0  1,204  318  1,522
2026-12-15     0   0    967  251  1,218
Total          0   0  2,171  569  2,740
```

```text
$ zamu usage lifecycle --project PAY --milestone "Payouts v2"
2 tasks · 2026-09-17 09:00 to 2026-12-16 09:00 UTC
KEY      STATUS       SO FAR  BACKLOG  TODO    IN PROGRESS  IN REVIEW  REVIEW WAIT  SENT BACK  STUCK
PAY-142  Done         -       -        1h 30m  4h 30m       1h 15m     1h 15m       -          -
PAY-150  In progress  3d 4h   -        2h      6h 10m       40m        -            1          yes
SO FAR is the time in the current status, which the columns after it leave out.
```

```sh
zamu usage summary --since 7d
```

- `--since` takes a day count back from now (`30d`), a date (its start in UTC) or a time
  (`2026-12-01T09:00:00Z`). `--until` takes a date or a time and is not included.
- Without `--since`, `events` reads everything the server has, `lifecycle` 90 days and `summary` 30 days.
- `zamu usage events --kind cli,api` counts only those kinds.
- `zamu usage events --month 2026-12` is exactly that calendar month in UTC. It doesn't go with `--since` or
  `--until`.
- `zamu usage events --ndjson` prints every event of the window as one line of JSON, as the API returns it.
  Exit code 0 means that no event is missing. A failure part-way ends with another code, such as 5 when the
  server stops answering.
- `--json` prints the counts, the intervals of each task, or the whole summary.
- `lifecycle` covers every project unless you pass `--project`, and works with the switch off.
- With a key that may not read usage, all three exit 4 and say who can. With the switch off, `events` and
  `summary` exit 1 and say how to turn it on.
- Each request may take 2 minutes. None of the three waits in the offline queue.

## The routes

| Method and path               | What it does                                                                   | With the switch off           |
| ----------------------------- | ------------------------------------------------------------------------------ | ----------------------------- |
| `GET /api/v1/usage/events`    | Export the events, oldest first, in pages.                                     | `409 USAGE_OFF`               |
| `GET /api/v1/usage/summary`   | One report over a window.                                                      | `409 USAGE_OFF`               |
| `GET /api/v1/usage/lifecycle` | How long tasks stay in each status.                                            | Answers, without call counts  |
| `POST /api/v1/usage/events`   | Takes page views (`view`) and interface events (`ui`) from a signed-in person. | Answers `204`, stores nothing |
| `POST /api/v1/usage/cli`      | Takes reports of `zamu` commands (`cli`) from an API key.                      | Answers `204`, stores nothing |

`zamu` calls `POST /usage/cli`. Nothing in Zamu calls `POST /usage/events` yet, so the export holds only `api`
and `cli` events unless you send others yourself. [api.md](api.md#usage-0170) lists the parameters and fields of
each route.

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
- the `zamu` commands by runs and failures, the unknown commands and flags, and how many commands were queued or
  timed out
- the tasks one member or agent read more than 3 times within an hour, web app reads left out
- per project, the median and 90th percentile time in each status, the median review wait, the tasks sent back
  and the 10 tasks stuck longest

The sections `screens` and `interface` count the `view` and `ui` events, so they have no counts until something
sends those. Unlike the export, the summary has names in it: those of the projects, and of the members and
agents under repeated reads.

## How long events are kept

A nightly job, `usage.prune`, deletes events older than 180 days. It runs in the worker at 03:30 in
`APP_TIME_ZONE`, with the switch on or off. The 180 days are fixed. To keep events longer,
[store each month as a file](#keep-events-longer-than-180-days) before it reaches that age.

Turning the switch off stops new events. The stored ones stay in the database until the job deletes them, and
`GET /usage/events` answers `409 USAGE_OFF` even while some are left. Deleting a workspace deletes its events
at once.

## Keep events longer than 180 days

Let a monthly job write each month to a bucket. The job runs outside the server, which has no setting for this.
Save this script as `zamu-usage-archive.sh` on a machine that is always on, and make it executable. Fill in your
bucket and the workspace's slug:

```sh
#!/usr/bin/env bash
# Stores one month of usage events as usage/<workspace>/<YYYY-MM>.ndjson.gz in a bucket.
# Usage: zamu-usage-archive.sh [YYYY-MM]   (default: last month, in UTC)
set -euo pipefail

bucket=my-bucket
workspace=acme
month=${1:-$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m)}

file=$(mktemp)
trap 'rm -f "$file"' EXIT

# pipefail stops the script here when zamu fails, so half a month is never uploaded.
zamu --workspace "$workspace" usage events --month "$month" --ndjson | gzip > "$file"

aws s3 cp --only-show-errors "$file" "s3://$bucket/usage/$workspace/$month.ndjson.gz"
```

Then run it on the 9th of each month at 04:00 with one line in the crontab:

```text
0 4 9 * * PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" "$HOME/bin/zamu-usage-archive.sh"
```

Run it on the 9th or later. The server accepts a command report up to 7 days late and files it under its own
time, so December can still gain `cli` events until January 8.

What the job needs:
- `zamu` 0.17.0 or later on the `PATH` of the line above, with a login that
  [may read usage](#who-can-read-it) (`zamu login --key -`). A read-only key is enough.
- The AWS CLI, with credentials that may write to the bucket. For another S3 provider, add
  `--endpoint-url https://s3.example.com` to the `aws` line.
- Bash and GNU `date`. On macOS, pass the month yourself.
- One run per workspace. `--workspace` makes `zamu` refuse a key for another one.

The script stops before the upload when `zamu` fails, so the bucket never gets half a month. Cron mails what it
prints. After a missed or failed run, start the script by hand with the month, as in
`zamu-usage-archive.sh 2026-12`. The server deletes the first events of a month about 5 months after it ends.
- Running it again for the same month replaces the file. Don't do that once the server has deleted part of the
  month, because the new file would hold less.
- For a month that isn't over, `--month` exports what exists so far.
- The files hold member ids and no names. Deleting a workspace or an account in Zamu leaves them as they are,
  so delete them yourself.

### Read a month back

[DuckDB](https://duckdb.org) reads the files straight from the bucket:

```sql
INSTALL httpfs;
LOAD httpfs;
CREATE SECRET (TYPE s3, KEY_ID '...', SECRET '...', REGION 'eu-west-1');

SELECT name AS command, count(*) AS runs, count(*) FILTER (status <> 0) AS failed
FROM read_ndjson_auto('s3://my-bucket/usage/acme/2026-12.ndjson.gz', sample_size = -1)
WHERE kind = 'cli'
GROUP BY name
ORDER BY runs DESC;
```

- Keep `sample_size = -1`. DuckDB otherwise takes the columns from the first 20,480 events. A field that is
  empty in all of those, such as `code`, then reads as null in the whole file, without an error.
- For another S3 provider, add `ENDPOINT 's3.example.com'` to the secret, and `URL_STYLE 'path'` when it has no
  bucket subdomains.
- `s3://my-bucket/usage/acme/*.ndjson.gz` reads every month at once.
- The fields of `props` are `props.transport`, `props.flags` and so on.
