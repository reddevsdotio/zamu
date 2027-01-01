// What the site screenshots show beyond the dev seed, written into the database of the run. server.ts runs it with
// tsx, on SITE_DATABASE_URL and at SITE_CLOCK, before it starts the web server of the pictures:
//
// - It moves every time and date of the seed so that the seed ran at SITE_CLOCK, and spreads the tasks the seed
//   wrote in those few seconds over the days before it.
// - It turns PAY-120 ("Retry failed payouts") into PAY-142, the task the landing page talks about: six criteria
//   (four checked, one waived by Ana, one she added after the agent finished), two done items, a plan, a work
//   note and a summary by claude-dev.
// - It gives PAY-13, which an open pull request moved to In review, a description and a note.
// - It moves a task of Mobile app and one of Help center to In review, so Home's first group spans projects.
//
// The changes go through the core services, so the history reads as the app writes it. Each one is then moved to
// its time directly: Postgres has its own clock. The seed itself stays as it is, so the store screenshots do too.
import { type Actor, createComment, updateTask } from '../../packages/core/src';
import { createDb, type Db } from '../../packages/db/src';

const TASK = {
  seeded: 120,
  number: 142,
  key: 'PAY-142',
  title: 'Retry failed payouts with exponential backoff',
};
const BRANCH = 'feat/payout-retries';

const DESCRIPTION =
  'Payouts that fail at the provider are dropped today. Retry them on a schedule so merchants are paid ' +
  'without support stepping in.\n\n' +
  '- Retry with backoff, capped at 6 hours\n- Stop on permanent errors such as a closed account';

const CRITERIA = [
  'A failed payout is retried up to 8 times, waiting from 1 minute to 6 hours with jitter',
  "Every attempt reuses the payout's idempotency key, and a retry never pays twice",
  'After the 8th attempt the payout is marked failed and on-call is alerted once',
  'A payout that fails with account_closed skips the retries and alerts straight away',
  'The schedule holds under a load test of 10,000 failed payouts',
];
const LATE_CRITERION = 'The on-call runbook describes the alert and how to retry by hand';

const PLAN = [
  '1. Sort the provider errors into temporary and permanent ones.',
  '2. Store the attempt count and the next run on the payout row.',
  '3. Pick up due retries every minute, with backoff and jitter up to 6 hours.',
  '4. Send every attempt with the idempotency key of the payout.',
  '5. Mark the payout failed after the 8th attempt and alert on-call once.',
  '6. Skip the retries for account_closed and alert straight away.',
  '7. Log each attempt with the provider response.',
  "8. Replay last week's failed payouts in the sandbox.",
].join('\n');

const SUMMARY = [
  'Failed payouts now retry on a backoff schedule from 1 minute to 6 hours, eight attempts at most, and ' +
    "on-call is alerted once after the last one. Every attempt reuses the payout's idempotency key.",
  "Checked with the full test suite, a replay of last week's 219 failed payouts in the provider sandbox (212 " +
    'recovered by attempt 4, the other 7 were closed accounts) and a manual run of the alert.',
];
const STILL_OPEN =
  'Still open: the on-call runbook entry (criterion 6), which Ana added after the review. Refunds are out of ' +
  'scope: they go out through another client.';

const REQUEST_TASK = {
  key: 'PAY-13',
  description:
    "The payout client waits for the bank without a limit. When the bank's API stops answering, the payout run " +
    'hangs and every payout behind it waits too.\n\n' +
    '- Give up after 10 seconds and try once more\n- Mark the payout as waiting, so the next run picks it up',
  note: 'Ran the payout suite against a bank stub that never answers: each call gives up after 10 seconds, and the run goes on with the next payout.',
};

const databaseUrl = process.env.SITE_DATABASE_URL;
const clock = new Date(process.env.SITE_CLOCK ?? '');
if (!databaseUrl || Number.isNaN(clock.getTime())) {
  throw new Error('SITE_DATABASE_URL and SITE_CLOCK are not set: run pnpm site:screenshots');
}
const { db, pool } = createDb(databaseUrl);

const rows = async <T>(query: string, values: unknown[] = []): Promise<T[]> =>
  (await pool.query(query, values)).rows as T[];
async function one<T>(query: string, values: unknown[] = []): Promise<T> {
  const [row] = await rows<T>(query, values);
  if (!row) throw new Error(`no row: ${query}`);
  return row;
}

/** Every table of the app with its columns of the given types. */
async function columnsOf(types: string[]): Promise<Map<string, string[]>> {
  const found = await rows<{ table: string; column: string }>(
    `select c.table_name as "table", c.column_name as "column" from information_schema.columns c
     join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = any($1)
     order by 1, 2`,
    [types],
  );
  const tables = new Map<string, string[]>();
  for (const { table, column } of found) tables.set(table, [...(tables.get(table) ?? []), column]);
  return tables;
}
const TIMES = ['timestamp with time zone', 'timestamp without time zone'];

/** Where the seconds the seed ran for end up: this long before the clock. */
const RUN_SECONDS = 20;

/**
 * Moves the seeded data to the clock. The seed counts back from the moment it ran; the newest comment of its
 * Inbox sample is 12 minutes old, which tells that moment. What the seed wrote without a time of its own is
 * from the seconds it ran for: that goes into the last few seconds before the clock, in the same order.
 */
async function moveToClock(): Promise<void> {
  const { from, seeded } = await one<{ from: Date; seeded: Date }>(
    `select (select max(c.created_at) + interval '12 minutes' from comment c
             join task t on t.id = c.task_id where t.title = 'Retry failed payouts') as "from",
            (select min(created_at) from "user") as seeded`,
  );
  const times = await columnsOf(TIMES);
  const days = await columnsOf(['date']);
  const now = new Date();
  for (const table of new Set([...times.keys(), ...days.keys()])) {
    const set = [
      ...(times.get(table) ?? []).map(
        (column) =>
          `"${column}" = case when "${column}" between $3 and $4
             then $2::timestamptz - interval '${RUN_SECONDS} seconds' + ("${column}" - $3) / 100
             else "${column}" - ($1::timestamptz - $2::timestamptz) end`,
      ),
      ...(days.get(table) ?? []).map(
        (column) =>
          `"${column}" = "${column}" - (($1::timestamptz at time zone 'UTC')::date - ($2::timestamptz at time zone 'UTC')::date)`,
      ),
    ];
    await pool.query(
      `update "${table}" set ${set.join(', ')}
       where $1::timestamptz is not null and $2::timestamptz is not null
         and $3::timestamptz is not null and $4::timestamptz is not null`,
      [from, clock, seeded, now],
    );
  }
  // The daily job of the Inbox sample runs at 7:00 on a real server.
  await pool.query(
    `update notification set created_at = date_trunc('day', $1::timestamptz, 'UTC') + interval '7 hours'
     where kind in ('check_again', 'due') and read_at is null`,
    [clock],
  );
}

/**
 * The seed writes its tasks within seconds, so each of them would read "now". This gives every one a time of its
 * own, in the order they were made, 40 minutes apart; what a pull request did takes the time of the request.
 */
async function spreadTasks(): Promise<void> {
  const start = new Date(clock.getTime() - RUN_SECONDS * 1_000);
  await pool.query(
    `with seeded as (
       select id, $2::timestamptz - interval '3 hours'
         - interval '40 minutes' * (row_number() over (order by created_at desc, number desc)) as at
       from task where updated_at >= $1
     ), history as (
       update activity a set created_at = s.at - interval '1 minute' + (a.created_at - $1) / 10
       from seeded s where a.task_id = s.id and a.created_at >= $1 and a.origin <> 'git'
     )
     update task t set updated_at = s.at, created_at = least(t.created_at, s.at - interval '1 minute'),
       closed_at = case when t.closed_at >= $1 then s.at else t.closed_at end
     from seeded s where t.id = s.id`,
    [start, clock],
  );
  await pool.query(
    `update activity a set created_at = case when a.type = 'task.pull_request_linked' then p.opened_at
         else coalesce(p.merged_at, p.opened_at) end
     from pull_request p where a.origin = 'git' and a.origin_ref = p.web_url`,
  );
  await pool.query(
    `update task t set updated_at = a.at
     from (select task_id, max(created_at) as at from activity where origin = 'git' group by task_id) a
     where t.id = a.task_id and t.updated_at < a.at`,
  );
}

/** Runs `write` with the clock `minutesAgo` back and dates everything it wrote to that time. */
async function at(minutesAgo: number, write: (ctx: { db: Db; now: () => Date }) => Promise<unknown>) {
  const time = new Date(clock.getTime() - minutesAgo * 60_000);
  const { since } = await one<{ since: Date }>('select clock_timestamp() as since');
  await write({ db, now: () => time });
  for (const [table, columns] of await columnsOf(TIMES)) {
    for (const column of columns) {
      await pool.query(`update "${table}" set "${column}" = $1 where "${column}" >= $2`, [time, since]);
    }
  }
}

async function people() {
  const actor = async (name: string, kind: 'person' | 'agent'): Promise<Actor> => {
    const row = await one<Pick<Actor, 'userId' | 'workspaceId' | 'role' | 'onBehalfOfId'>>(
      `select u.id as "userId", m.organization_id as "workspaceId", m.role, u.responsible_user_id as "onBehalfOfId"
       from "user" u join member m on m.user_id = u.id where u.name = $1 and u.kind = $2`,
      [name, kind],
    );
    return { ...row, kind };
  };
  const agent = await actor('claude-dev', 'agent');
  return {
    ana: await actor('Ana Ruiz', 'person'),
    // As the CLI sends it, so the notes name the machine.
    agent: { ...agent, source: { machine: 'claude-dev-laptop', branch: BRANCH } } satisfies Actor,
  };
}

/** Keeps the Inbox as the seed wrote it: runs `write` and removes the notifications it caused. */
async function quietly(write: () => Promise<void>): Promise<void> {
  const before = (await rows<{ id: string }>('select id from notification')).map((row) => row.id);
  await write();
  await pool.query('delete from notification where id <> all($1::uuid[])', [before]);
}

const HOUR = 60;
const DAY = 24 * HOUR;

async function writeWorkRecord(): Promise<void> {
  const { ana, agent } = await people();
  const { id } = await one<{ id: string }>(
    `update task set number = $2, title = $3, description = $4, status = 'in_progress', plan = null,
       final_summary = null, created_at = $5
     where number = $1 and project_id = (select id from project where key = 'PAY') returning id`,
    [
      TASK.seeded,
      TASK.number,
      TASK.title,
      DESCRIPTION,
      new Date(clock.getTime() - 2 * DAY * 60_000 - 3 * HOUR * 60_000),
    ],
  );
  await pool.query(`update project set next_task_number = $1 where key = 'PAY'`, [TASK.number + 1]);
  await pool.query('delete from task_item where task_id = $1', [id]);
  const { milestone } = await one<{ milestone: string }>(
    `select id as milestone from milestone where name = 'Payouts v2'`,
  );
  const { due } = await one<{ due: string }>(`select (($1::timestamptz)::date + 3)::text as due`, [clock]);

  const key = TASK.key;
  await quietly(async () => {
    await at(2 * DAY + 3 * HOUR, (ctx) =>
      updateTask(ctx, ana, {
        key,
        milestone,
        cycle: 'current',
        dueDate: due,
        labels: ['payouts', 'reliability', 'backend'],
        addCriteria: CRITERIA,
        addDoneItems: ['Tests and lint pass', 'Changelog has a line'],
      }),
    );
    // What came with the task is not history.
    await pool.query(`delete from activity where task_id = $1 and type <> 'task.created'`, [id]);
    await pool.query(
      `update activity set created_at = (select created_at from task where id = $1) where task_id = $1`,
      [id],
    );
    await at(DAY + 2 * HOUR, (ctx) => updateTask(ctx, agent, { key, plan: PLAN }));
    await at(3 * HOUR, (ctx) =>
      updateTask(ctx, ana, {
        key,
        waiveCriteria: [{ number: 5, reason: "load test replaced by a replay of last week's traffic" }],
      }),
    );
    await at(60, (ctx) =>
      createComment(ctx, agent, {
        key,
        kind: 'note',
        body: "Replayed last week's 219 failed payouts in the sandbox: 212 went through by attempt 4, 7 were closed accounts.",
      }),
    );
    await at(46, (ctx) =>
      updateTask(ctx, agent, { key, checkCriteria: [1, 2, 3, 4], checkDoneItems: [1, 2] }),
    );
    await at(45, (ctx) =>
      updateTask(ctx, agent, { key, status: 'in_review', finalSummary: SUMMARY.join('\n\n') }),
    );
    await at(30, (ctx) => updateTask(ctx, ana, { key, addCriteria: [LATE_CRITERION] }));
    await at(20, (ctx) =>
      updateTask(ctx, agent, { key, finalSummary: [...SUMMARY, STILL_OPEN].join('\n\n') }),
    );
  });
}

/** The other tasks the pictures show: the one with a pull request, and two in review in other projects. */
async function writeOtherTasks(): Promise<void> {
  const { ana, agent } = await people();
  const cli = { ...agent, source: { machine: 'claude-dev-laptop', branch: 'claude/pay-payout-timeout' } };
  await quietly(async () => {
    await pool.query(
      `update task set description = $1
       where number = 13 and project_id = (select id from project where key = 'PAY')`,
      [REQUEST_TASK.description],
    );
    await at(170, (ctx) =>
      createComment(ctx, cli, { key: REQUEST_TASK.key, kind: 'note', body: REQUEST_TASK.note }),
    );
    await at(7 * HOUR + 5, (ctx) =>
      updateTask(ctx, ana, { key: 'MOB-1', assignee: agent.userId, status: 'in_progress' }),
    );
    await at(7 * HOUR, (ctx) => updateTask(ctx, agent, { key: 'MOB-1', status: 'in_review' }));
    await at(DAY + 2 * HOUR, (ctx) => updateTask(ctx, ana, { key: 'HLP-1', assignee: agent.userId }));
    await at(DAY + HOUR, (ctx) => updateTask(ctx, agent, { key: 'HLP-1', status: 'in_review' }));
  });
}

try {
  await moveToClock();
  await spreadTasks();
  await writeWorkRecord();
  await writeOtherTasks();
} finally {
  await pool.end();
}
