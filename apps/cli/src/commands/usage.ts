// zamu usage events, lifecycle and summary (M11): what the server recorded about how the workspace uses
// Zamu, and how long its tasks stay in each status. A monthly job archives `events --month --ndjson`, so
// that output is the API's events and nothing else, and exit code 0 means none is missing. All three are
// reads: none of them waits in the offline queue.
import { ORPCError } from '@orpc/client';
import {
  GetTaskLifecycleInput,
  GetUsageSummaryInput,
  ListUsageEventsInput,
  MAX_LIFECYCLE_LIMIT,
  MAX_USAGE_EVENT_LIMIT,
  type TaskLifecycle,
  TaskLifecyclePage,
  type TaskStatus,
  USAGE_KINDS,
  type UsageKind,
  type UsageSummary,
} from '@zamu/contracts';
import { z } from 'zod';
import type { ApiClient } from '../client';
import { type CommandContext, emit } from '../context';
import { CliError, toCliError, usageError } from '../errors';
import {
  duration,
  formatTime,
  type GridColumn,
  grid,
  personLabel,
  type Style,
  statusLabel,
  truncate,
} from '../format';
import { parseInput } from './shared';

const DAY_MS = 86_400_000;

interface WindowOptions {
  since?: string;
  until?: string;
}

interface Window {
  since?: string;
  until?: string;
}

/** `2026-12-01` as the start of that day in UTC, or a time with its offset. Null for anything else. */
function parseMoment(value: string): string | null {
  if (z.iso.date().safeParse(value).success) return `${value}T00:00:00.000Z`;
  return z.iso.datetime({ offset: true }).safeParse(value).success ? value : null;
}

/** --since and --until as the API takes them. A day count goes back from now, not from --until. */
function parseWindow(context: CommandContext, options: WindowOptions): Window {
  const window: Window = {};
  if (options.since !== undefined) {
    const value = options.since.trim();
    const days = /^([1-9]\d{0,3})d$/i.exec(value)?.[1];
    const now = context.io.now?.() ?? Date.now();
    const since = days ? new Date(now - Number(days) * DAY_MS).toISOString() : parseMoment(value);
    if (since === null) {
      const detail = `--since "${value}" is not a day count (30d), a date (2026-12-01) or a time (2026-12-01T09:00:00Z).`;
      throw usageError(detail, [{ path: 'since', message: detail }]);
    }
    window.since = since;
  }
  if (options.until !== undefined) {
    const value = options.until.trim();
    const until = parseMoment(value);
    if (until === null) {
      const detail = `--until "${value}" is not a date (2026-12-01) or a time (2026-12-01T09:00:00Z).`;
      throw usageError(detail, [{ path: 'until', message: detail }]);
    }
    window.until = until;
  }
  return window;
}

/** `2026-12`: from the 1st at 00:00 UTC up to the 1st of the next month, so two months never overlap. */
function parseMonth(value: string): Window {
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value.trim());
  if (!month) {
    const detail = `--month "${value.trim()}" is not a month. Use YYYY-MM, such as 2026-12.`;
    throw usageError(detail, [{ path: 'month', message: detail }]);
  }
  const since = new Date(`${month[0]}-01T00:00:00.000Z`);
  const until = new Date(since);
  until.setUTCMonth(until.getUTCMonth() + 1);
  return { since: since.toISOString(), until: until.toISOString() };
}

const READERS =
  'Owners, admins and agents that act for one can read usage, with an API key for all projects.';

/** Runs a usage read. A 403 also says who can read usage; the server's message may name only one rule. */
async function readUsage<T>(context: CommandContext, read: (client: ApiClient) => Promise<T>): Promise<T> {
  const client = await context.client();
  try {
    return await read(client);
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== 'FORBIDDEN') throw error;
    const { problem, exitCode, hints, message } = toCliError(error, context.url);
    const detail = `${message.replace(/\.$/, '')}. ${READERS}`;
    throw new CliError({ ...problem, detail }, exitCode, [READERS, ...hints], message);
  }
}

/** Dates and times of a window in UTC: "2026-12-01 00:00 to 2027-01-01 00:00 UTC". */
function windowLabel(since: string | null, until: string | null): string {
  if (since && until) return `${formatTime(since)} to ${formatTime(until)} UTC`;
  if (since) return `since ${formatTime(since)} UTC`;
  return until ? `before ${formatTime(until)} UTC` : 'everything the server has';
}

const number = (value: number) => value.toLocaleString('en-US');

/** A right-aligned column, its header included. */
function right<Row>(rows: Row[], header: string, value: (row: Row) => string): GridColumn<Row> {
  const width = Math.max(header.length, ...rows.map((row) => value(row).length));
  return { header: header.padStart(width), value: (row) => value(row).padStart(width) };
}

// ---------------------------------------------------------------------------
// zamu usage events
// ---------------------------------------------------------------------------

/**
 * The parts of an event page zamu reads. The rest is printed as it came, so an archive keeps fields that
 * a newer server adds.
 */
const EventPage = z.object({
  items: z.array(z.looseObject({ kind: z.string(), at: z.iso.datetime({ offset: true }) })),
  nextCursor: z.string().nullable(),
});
type EventPage = z.output<typeof EventPage>;

/** Every page of the export. A page that fails ends the command, whatever was printed before it. */
async function* eventPages(
  client: ApiClient,
  input: z.input<typeof ListUsageEventsInput>,
): AsyncGenerator<EventPage['items']> {
  let cursor: string | null = null;
  do {
    const answer: unknown = await client.usage.listEvents({ ...input, ...(cursor ? { cursor } : {}) });
    const page: EventPage = EventPage.parse(answer);
    yield (answer as EventPage).items;
    cursor = page.nextCursor;
  } while (cursor !== null);
}

export interface UsageEventsOptions extends WindowOptions {
  month?: string;
  kind?: string[];
  ndjson?: boolean;
}

export async function usageEvents(context: CommandContext, options: UsageEventsOptions): Promise<void> {
  if (options.ndjson && context.json) {
    throw usageError('Pass --ndjson for the events or --json for the counts, not both.');
  }
  if (options.month !== undefined && (options.since !== undefined || options.until !== undefined)) {
    throw usageError("--month is a whole month: it doesn't go with --since or --until.");
  }
  const window = options.month !== undefined ? parseMonth(options.month) : parseWindow(context, options);
  const input = {
    ...window,
    ...(options.kind ? { kind: options.kind as UsageKind[] } : {}),
    limit: MAX_USAGE_EVENT_LIMIT,
  };
  const { kind: kinds = USAGE_KINDS, since = null, until = null } = parseInput(ListUsageEventsInput, input);

  if (options.ndjson) {
    await readUsage(context, async (client) => {
      for await (const items of eventPages(client, input)) {
        if (items.length) context.io.stdout(items.map((item) => `${JSON.stringify(item)}\n`).join(''));
      }
    });
    return;
  }

  const counts = new Map<string, number>();
  let total = 0;
  await readUsage(context, async (client) => {
    for await (const items of eventPages(client, input)) {
      for (const { at, kind } of items) {
        const cell = `${new Date(at).toISOString().slice(0, 10)} ${kind}`;
        counts.set(cell, (counts.get(cell) ?? 0) + 1);
      }
      total += items.length;
    }
  });
  const order = (kind: string) => USAGE_KINDS.indexOf(kind as UsageKind);
  const items = [...counts]
    .map(([cell, count]) => {
      const [day, kind] = cell.split(' ') as [string, UsageKind];
      return { day, kind, count };
    })
    .sort((a, b) => a.day.localeCompare(b.day) || order(a.kind) - order(b.kind));

  emit(context, 'usage.events', { since, until, items, total }, (data) => {
    const { style } = context;
    const label = windowLabel(data.since, data.until);
    if (data.total === 0) return `No usage events (${label}).\n`;
    const sum = (day: string | null, kind: UsageKind | null) =>
      data.items
        .filter((item) => (day === null || item.day === day) && (kind === null || item.kind === kind))
        .reduce((all, item) => all + item.count, 0);
    // The last row, null, is the total.
    const rows = [...new Set(data.items.map((item) => item.day)), null];
    const columns: GridColumn<string | null>[] = [
      { header: 'DAY (UTC)', value: (day) => day ?? 'Total' },
      ...USAGE_KINDS.filter((kind) => kinds.includes(kind)).map((kind) =>
        right(rows, kind.toUpperCase(), (day) => number(sum(day, kind))),
      ),
      right(rows, 'TOTAL', (day) => number(sum(day, null))),
    ];
    return `${style.bold('Usage events')} ${style.dim(`· ${label}`)}\n${grid(rows, columns, style)}`;
  });
}

// ---------------------------------------------------------------------------
// zamu usage lifecycle
// ---------------------------------------------------------------------------

/** The statuses that always have a column. Done and Canceled get one when a task came back from them. */
const OPEN_STATUSES: readonly TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review'];
const CLOSED_STATUSES: readonly TaskStatus[] = ['done', 'canceled'];

function lifecycleText(report: TaskLifecyclePage, now: number, style: Style): string {
  const label = windowLabel(report.since, report.until);
  const tasks = report.items;
  if (tasks.length === 0) return `No tasks (${label}).\n`;
  const time = (ms: number | null | undefined) => (ms === null || ms === undefined ? '-' : duration(ms));
  const soFar = (task: TaskLifecycle) => {
    const current = task.intervals.at(-1);
    return task.outcome === 'open' && current ? duration(now - Date.parse(current.from)) : '-';
  };
  const statuses = [
    ...OPEN_STATUSES,
    ...CLOSED_STATUSES.filter((status) => tasks.some((task) => task.msByStatus[status] !== undefined)),
  ];
  const columns: GridColumn<TaskLifecycle>[] = [
    { header: 'KEY', value: (task) => task.key, style: (_task, cell) => style.bold(cell) },
    {
      header: 'STATUS',
      value: (task) => statusLabel(task.status),
      style: (task, cell) => style.status(task.status, cell),
    },
    { header: 'SO FAR', value: soFar },
    ...statuses.map((status) => ({
      header: statusLabel(status).toUpperCase(),
      value: (task: TaskLifecycle) => time(task.msByStatus[status]),
    })),
    { header: 'REVIEW WAIT', value: (task) => time(task.reviewWaitMs) },
    { header: 'SENT BACK', value: (task) => (task.sentBack ? String(task.sentBack) : '-') },
    {
      header: 'STUCK',
      value: (task) => (task.stuck ? 'yes' : '-'),
      style: (task, cell) => (task.stuck ? style.warn(cell) : cell),
    },
  ];
  const imported = tasks.filter((task) => task.imported).length;
  const notes = [
    'SO FAR is the time in the current status, which the columns after it leave out.',
    ...(imported
      ? [
          `${number(imported)} ${imported === 1 ? 'task was' : 'tasks were'} imported from Backlog.md: the time before the import is unknown.`,
        ]
      : []),
  ];
  const count = tasks.length === 1 ? '1 task' : `${number(tasks.length)} tasks`;
  return `${style.bold(count)} ${style.dim(`· ${label}`)}\n${grid(tasks, columns, style)}${style.dim(notes.join('\n'))}\n`;
}

export async function usageLifecycle(
  context: CommandContext,
  options: WindowOptions & { project?: string; milestone?: string },
): Promise<void> {
  const input = {
    ...(options.project !== undefined ? { project: options.project } : {}),
    ...(options.milestone !== undefined ? { milestone: options.milestone } : {}),
    ...parseWindow(context, options),
    limit: MAX_LIFECYCLE_LIMIT,
  };
  parseInput(GetTaskLifecycleInput, input);
  const report = await readUsage(context, async (client) => {
    const first = TaskLifecyclePage.parse(await client.usage.lifecycle(input));
    const { since, until } = first;
    const items = [...first.items];
    // The later pages name the first page's window: the default one would move along with the clock.
    for (let cursor = first.nextCursor; cursor !== null; ) {
      const page = TaskLifecyclePage.parse(await client.usage.lifecycle({ ...input, since, until, cursor }));
      items.push(...page.items);
      cursor = page.nextCursor;
    }
    return { since, until, items, nextCursor: null };
  });
  const now = context.io.now?.() ?? Date.now();
  emit(context, 'usage.lifecycle', report, (data) => lifecycleText(data, now, context.style));
}

// ---------------------------------------------------------------------------
// zamu usage summary
// ---------------------------------------------------------------------------

/** Rows per table; --json has them all. */
const SUMMARY_ROWS = 10;
/** Width of the report when stdout is not a terminal. */
const SUMMARY_WIDTH = 100;

const INDENT = '  ';

/** "12 ms", "1.2 s": how long a call or a page load took. */
function latency(ms: number): string {
  return ms < 1000 ? `${number(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function summaryText(data: UsageSummary, style: Style, width: number): string {
  const heading = (title: string, note?: string) =>
    `${style.bold(truncate(title, width))}${note ? ` ${style.dim(`· ${note}`)}` : ''}\n`;

  /** A heading with a table of the first rows, or one line that says there are none. */
  function section<Row>(title: string, rows: Row[], columns: (shown: Row[]) => GridColumn<Row>[]): string {
    if (rows.length === 0) return heading(title, 'none');
    const shown = rows.slice(0, SUMMARY_ROWS);
    const more = rows.length - shown.length;
    return (
      heading(title) +
      grid(shown, columns(shown), style, { indent: INDENT, maxWidth: width }) +
      (more > 0 ? `${INDENT}${style.dim(`… ${number(more)} more`)}\n` : '')
    );
  }

  /** Names separated by commas, broken into lines that fit. */
  function wrapped(names: string[]): string {
    const lines: string[] = [];
    let line = '';
    for (const [index, name] of names.entries()) {
      const word = index < names.length - 1 ? `${name},` : name;
      if (line && INDENT.length + line.length + 1 + word.length > width) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    return lines.map((text) => `${INDENT}${text}\n`).join('');
  }

  /** What nobody used. Without a single event of the kind the list would only repeat every name. */
  function unused(title: string, names: string[], recorded: boolean, nothing: string): string {
    if (names.length === 0) return heading(title, 'none');
    if (!recorded) return heading(title, nothing);
    return heading(`${title} · ${number(names.length)}`) + wrapped(names);
  }

  const { screens, procedures, cli } = data;
  type Screen = UsageSummary['screens']['byViews'][number];
  const screenColumns = (rows: Screen[]): GridColumn<Screen>[] => [
    { header: 'SCREEN', value: (row) => row.route, flex: true },
    right(rows, 'VIEWS', (row) => number(row.views)),
    right(rows, 'VISIBLE', (row) => duration(row.visibleMs)),
  ];
  type Procedure = UsageSummary['procedures']['byCalls'][number];
  const procedureColumns = (rows: Procedure[]): GridColumn<Procedure>[] => [
    { header: 'PROCEDURE', value: (row) => row.name, flex: true },
    right(rows, 'CALLS', (row) => number(row.calls)),
    right(rows, 'MEDIAN', (row) => latency(row.medianMs)),
    right(rows, 'P95', (row) => latency(row.p95Ms)),
  ];

  function project(entry: UsageSummary['projects'][number]): string {
    const title = `Project ${entry.key} · ${entry.name}`;
    const { statuses, medianReviewWaitMs: wait, sentBack, stuck } = entry;
    if (!statuses.length && wait === null && !sentBack.length && !stuck.length) {
      return heading(title, 'no status changes');
    }
    const parts = [heading(title)];
    if (statuses.length) {
      parts.push(
        grid(
          statuses,
          [
            { header: 'STATUS', value: (row) => statusLabel(row.status) },
            right(statuses, 'TIMES', (row) => number(row.intervals)),
            right(statuses, 'MEDIAN', (row) => duration(row.medianMs)),
            right(statuses, 'P90', (row) => duration(row.p90Ms)),
          ],
          style,
          { indent: INDENT },
        ),
      );
    } else parts.push(`${INDENT}No task left a status.\n`);
    parts.push(`${INDENT}Median review wait: ${wait === null ? 'no review ended' : duration(wait)}\n`);
    const back = sentBack.slice(0, SUMMARY_ROWS).map((row) => `${row.task} (${row.times})`);
    if (sentBack.length > back.length) back.push(`${number(sentBack.length - back.length)} more`);
    parts.push(
      back.length ? wrapped([`Sent back: ${back[0]}`, ...back.slice(1)]) : `${INDENT}Sent back: none\n`,
    );
    if (stuck.length === 0) parts.push(`${INDENT}Stuck now: none\n`);
    else {
      parts.push(
        `${INDENT}Stuck now:\n`,
        grid(
          stuck,
          [
            { header: 'TASK', value: (row) => row.task },
            { header: 'STATUS', value: (row) => statusLabel(row.status) },
            { header: 'SINCE (UTC)', value: (row) => formatTime(row.since) },
            right(stuck, 'FOR', (row) => duration(row.ms)),
          ],
          style,
          { indent: INDENT.repeat(2) },
        ),
      );
    }
    return parts.join('');
  }

  return [
    heading('Usage summary', windowLabel(data.since, data.until)),
    section('Screens by views', screens.byViews, screenColumns),
    section('Screens by visible time', screens.byVisibleTime, screenColumns),
    section('Slowest screens to load', screens.slowest, (rows) => [
      { header: 'SCREEN', value: (row) => row.route, flex: true },
      right(rows, 'VIEWS', (row) => number(row.views)),
      right(rows, 'MEDIAN', (row) => latency(row.medianMs)),
      right(rows, 'P95', (row) => latency(row.p95Ms)),
    ]),
    unused(
      'Screens nobody opened',
      screens.unused,
      screens.byViews.length > 0,
      'all of them: no page view was recorded',
    ),
    section('Interface events', data.interface.events, (rows) => [
      { header: 'EVENT', value: (row) => row.name },
      { header: 'VALUE', value: (row) => row.value ?? '-', flex: true },
      right(rows, 'COUNT', (row) => number(row.count)),
    ]),
    unused(
      'Interface events that never happened',
      data.interface.unused,
      data.interface.events.length > 0,
      'all of them: no interface event was recorded',
    ),
    section('API calls by procedure', procedures.byCalls, procedureColumns),
    section('Slowest procedures', procedures.slowest, procedureColumns),
    section('Refused calls', procedures.refusals, (rows) => [
      { header: 'CODE', value: (row) => row.code },
      { header: 'PROCEDURE', value: (row) => row.procedure, flex: true },
      right(rows, 'COUNT', (row) => number(row.count)),
    ]),
    section('zamu commands', cli.commands, (rows) => [
      { header: 'COMMAND', value: (row) => row.command, flex: true },
      right(rows, 'RUNS', (row) => number(row.runs)),
      right(rows, 'FAILED', (row) => number(row.failed)),
    ]),
    section('Unknown zamu commands', cli.unknownCommands, (rows) => [
      { header: 'TYPED', value: (row) => row.name, flex: true },
      right(rows, 'COUNT', (row) => number(row.count)),
    ]),
    section('Unknown zamu flags', cli.unknownFlags, (rows) => [
      { header: 'COMMAND', value: (row) => row.command, flex: true },
      { header: 'TYPED', value: (row) => `${row.name.length === 1 ? '-' : '--'}${row.name}` },
      right(rows, 'COUNT', (row) => number(row.count)),
    ]),
    heading('Commands without an answer', `${number(cli.queued)} queued, ${number(cli.timedOut)} timed out`),
    section('Tasks read more than 3 times within an hour', data.repeatedReads, (rows) => [
      { header: 'TASK', value: (row) => row.task },
      { header: 'WHO', value: (row) => (row.actor ? personLabel(row.actor) : 'unknown'), flex: true },
      right(rows, 'MOST IN AN HOUR', (row) => number(row.reads)),
    ]),
    ...(data.projects.length ? data.projects.map(project) : [heading('Projects', 'none')]),
  ].join('\n');
}

export async function usageSummary(context: CommandContext, options: WindowOptions): Promise<void> {
  const input = parseWindow(context, options);
  parseInput(GetUsageSummaryInput, input);
  const summary = await readUsage(context, (client) => client.usage.summary(input));
  emit(context, 'usage.summary', summary, (data) =>
    summaryText(data, context.style, context.io.columns ?? SUMMARY_WIDTH),
  );
}
