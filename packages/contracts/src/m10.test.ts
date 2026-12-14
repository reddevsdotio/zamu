// M10 contract additions: text search and the drift filter of GET /tasks, the drift field of list
// rows, the Home drift group with its reason and pill, POST /tasks/batch with the rules between its
// entries and the paths of its problems, and the CLI shape of zamu tasks create --from.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { cliOutput, parseCliOutput } from './cli';
import { contract } from './contract';
import { HOME_GROUPS_BY_TAB, HomeCounts, HomePill, HomeReason, TaskDrift, TaskListItem } from './entities';
import { ListTasksInput } from './inputs';
import { DRIFT_KINDS, DRIFT_QUIET_DAYS } from './primitives';
import { toProblemIssues } from './problem';
import {
  batchIssuePath,
  CreateTasksBatchInput,
  MAX_BATCH_TASKS,
  parseBatchIssuePath,
  tasksBatchIssues,
} from './tasks-batch';
import { taskListItemFixture } from './testing/fixtures';

const SINCE = '2026-12-01T09:00:00.000Z';

describe('GET /tasks inputs', () => {
  it('takes a search text of 2 to 200 characters, trimmed, next to q', () => {
    expect(ListTasksInput.parse({ text: '  kopia password ' }).text).toBe('kopia password');
    expect(ListTasksInput.parse({ q: 'k' })).toMatchObject({ q: 'k' });
    expect(ListTasksInput.safeParse({ text: ' k ' }).success).toBe(false);
    expect(ListTasksInput.safeParse({ text: 'x'.repeat(201) }).success).toBe(false);
  });

  it('takes one drift filter or several', () => {
    expect(ListTasksInput.parse({ drift: 'any' }).drift).toEqual(['any']);
    expect(ListTasksInput.parse({ drift: ['quiet', 'settled', 'quiet'] }).drift).toEqual([
      'quiet',
      'settled',
    ]);
    const refused = ListTasksInput.safeParse({ drift: 'stale' });
    expect(refused.error?.issues[0]?.message).toBe('Use any, settled, started, quiet');
  });
});

describe('drift', () => {
  it('names three kinds, checked in this order, and the quiet limit', () => {
    expect(DRIFT_KINDS).toEqual(['settled', 'started', 'quiet']);
    expect(DRIFT_QUIET_DAYS).toBe(7);
    expect(TaskDrift.parse({ kind: 'quiet', since: new Date(SINCE) })).toEqual({
      kind: 'quiet',
      since: SINCE,
    });
  });

  it('sits on list rows; a row from an older server has none', () => {
    expect(
      TaskListItem.parse({ ...taskListItemFixture, drift: { kind: 'started', since: null } }).drift,
    ).toEqual({ kind: 'started', since: null });
    expect(TaskListItem.parse({ ...taskListItemFixture, drift: null }).drift).toBeNull();
    expect(TaskListItem.parse(taskListItemFixture).drift).toBeUndefined();
  });

  it('has a Home group before Assigned on Mine and last on Everyone, in no count', () => {
    expect(HOME_GROUPS_BY_TAB.mine.slice(-2)).toEqual(['drift', 'assigned']);
    expect(HOME_GROUPS_BY_TAB.everyone.at(-1)).toBe('drift');
    expect(
      Object.keys(HomeCounts.parse({ review: 0, mentions: 0, blocked: 0, overdue: 0, total: 0 })),
    ).not.toContain('drift');
  });

  it('has a Home reason and a pill with the kind', () => {
    const quiet = { kind: 'drift', drift: 'quiet', since: SINCE } as const;
    expect(HomeReason.parse(quiet)).toEqual(quiet);
    expect(HomePill.parse({ kind: 'drift', drift: 'settled', since: null })).toEqual({
      kind: 'drift',
      drift: 'settled',
      since: null,
    });
    expect(HomeReason.safeParse({ kind: 'drift', drift: 'stale', since: null }).success).toBe(false);
  });
});

describe('POST /tasks/batch', () => {
  const file = {
    project: 'pay',
    tasks: [
      {
        ref: 'ledger',
        title: 'Ledger entries for payouts',
        priority: 'high',
        milestone: 'Payouts v2',
        wave: 1,
        labels: ['core'],
        description: 'Markdown.',
        criteria: ['Entries balance for every payout in the staging run'],
      },
      {
        ref: 'screens',
        title: 'Payout screens',
        milestone: 'Payouts v2',
        wave: 'W2',
        blockedBy: ['ledger', 'pay-12', 'ledger'],
        doneItems: ['Screenshot in the pull request'],
      },
      { title: 'Empty state for payouts', parent: 'screens' },
    ],
  } satisfies z.input<typeof CreateTasksBatchInput>;

  const issuesOf = (tasks: Record<string, unknown>[], project = 'PAY') =>
    tasksBatchIssues(
      CreateTasksBatchInput.parse({ project, tasks: tasks.map((task) => ({ title: 'A task', ...task })) }),
    );

  it('is a 201 route of its own', () => {
    const { route } = contract.tasks.createBatch['~orpc'];
    expect(`${route.method} ${route.path} ${route.successStatus}`).toBe('POST /api/v1/tasks/batch 201');
  });

  it('reads the fields of a single create with its defaults, refs and names', () => {
    const batch = CreateTasksBatchInput.parse(file);
    expect(batch.project).toBe('PAY');
    expect(batch.tasks[0]).toMatchObject({ ref: 'ledger', status: 'todo', priority: 'high', wave: '1' });
    expect(batch.tasks[1]).toMatchObject({ blockedBy: ['ledger', 'pay-12'], wave: 'W2', priority: 'none' });
    expect(tasksBatchIssues(batch)).toEqual([]);
  });

  it('refuses an empty file, more than 100 tasks, and fields it does not know', () => {
    const many = (count: number) => ({
      project: 'PAY',
      tasks: Array.from({ length: count }, (_, n) => ({ title: `Task ${n}` })),
    });
    expect(CreateTasksBatchInput.safeParse(many(0)).success).toBe(false);
    expect(CreateTasksBatchInput.safeParse(many(MAX_BATCH_TASKS)).success).toBe(true);
    expect(CreateTasksBatchInput.safeParse(many(MAX_BATCH_TASKS + 1)).success).toBe(false);
    const typo = CreateTasksBatchInput.safeParse({
      project: 'PAY',
      tasks: [{ title: 'One' }, { title: 'Two', blocked_by: ['x'] }],
    });
    expect(toProblemIssues(typo.error?.issues ?? [])).toEqual([
      { path: 'tasks[1]', message: 'Unrecognized key: "blocked_by"' },
    ]);
  });

  it('names the entry and the field in validation paths, and leaves other paths dotted', () => {
    const bad = CreateTasksBatchInput.safeParse({
      project: 'PAY',
      tasks: [{ title: 'One' }, { title: ' ' }, { title: 'Three', criteria: ['Fine', ''], ref: 'a b' }],
    });
    expect(toProblemIssues(bad.error?.issues ?? []).map((issue) => issue.path)).toEqual([
      'tasks[1].title',
      'tasks[2].criteria.1',
      'tasks[2].ref',
    ]);
    expect(toProblemIssues([{ path: ['scope', 'projects', 0], message: 'x' }])[0]?.path).toBe(
      'scope.projects.0',
    );
    expect(batchIssuePath(3, 'parent')).toBe('tasks[3].parent');
    expect(parseBatchIssuePath('tasks[3].parent')).toEqual({ index: 3, field: 'parent' });
    expect(parseBatchIssuePath('tasks[3]')).toEqual({ index: 3, field: '' });
    expect(parseBatchIssuePath('assignee')).toBeNull();
  });

  it('refuses repeated refs and refs that read as a task key of the project', () => {
    expect(issuesOf([{ ref: 'a' }, { ref: 'b' }, { ref: 'a' }])).toEqual([
      { path: 'tasks[2].ref', message: 'The ref a is used by tasks[0] too' },
    ]);
    expect(issuesOf([{ ref: 'pay-12' }])[0]?.path).toBe('tasks[0].ref');
    // step-1 would be a key of a project STEP, but blockers and parents stay in PAY: no doubt here.
    expect(issuesOf([{ ref: 'step-1' }, { blockedBy: ['step-1'] }])).toEqual([]);
  });

  it('refuses a parent or blocker that is neither a ref nor a key, and the entry itself', () => {
    expect(issuesOf([{ ref: 'a', parent: 'nope' }, { blockedBy: ['PAY-1', 'gone'] }])).toEqual([
      { path: 'tasks[0].parent', message: 'No task in the file has the ref nope, and it is not a task key' },
      {
        path: 'tasks[1].blockedBy',
        message: 'No task in the file has the ref gone, and it is not a task key',
      },
    ]);
    expect(issuesOf([{ ref: 'a', parent: 'a', blockedBy: ['a'] }]).map((issue) => issue.path)).toEqual([
      'tasks[0].parent',
      'tasks[0].blockedBy',
    ]);
  });

  it('refuses a subtask of a subtask, whichever comes first, also under an existing task', () => {
    expect(issuesOf([{ parent: 'b' }, { ref: 'b', parent: 'c' }, { ref: 'c' }])).toEqual([
      { path: 'tasks[0].parent', message: 'b is a subtask itself. Subtasks go one level deep' },
    ]);
    expect(issuesOf([{ ref: 'b', parent: 'PAY-1' }, { parent: 'b' }])[0]?.path).toBe('tasks[1].parent');
  });

  it('refuses blocker loops once each, and takes refs to later entries', () => {
    expect(issuesOf([{ ref: 'a', blockedBy: ['b'] }, { ref: 'b' }])).toEqual([]);
    expect(
      issuesOf([
        { ref: 'x', blockedBy: ['c'] },
        { ref: 'a', blockedBy: ['b'] },
        { ref: 'b', blockedBy: ['c'] },
        { ref: 'c', blockedBy: ['a'] },
      ]),
    ).toEqual([{ path: 'tasks[1].blockedBy', message: 'These tasks wait on each other: a → b → c → a' }]);
    // A parent may wait on its own subtask, as with single creates.
    expect(
      issuesOf([
        { ref: 'a', blockedBy: ['b'] },
        { ref: 'b', parent: 'a' },
      ]),
    ).toEqual([]);
  });

  it('needs the milestone of a wave number or name, not of a wave id', () => {
    expect(issuesOf([{ wave: 2 }, { wave: crypto.randomUUID() }, { wave: 2, milestone: 'M' }])).toEqual([
      { path: 'tasks[0].wave', message: 'Name the milestone of the wave too, or use the wave id' },
    ]);
  });

  it('prints as zamu.v1.tasks.batch, with null keys on a dry run', () => {
    const out = cliOutput('tasks.batch', {
      project: 'PAY',
      dryRun: true,
      tasks: [{ ref: null, key: null, title: 'One' }],
    });
    expect(out.schema).toBe('zamu.v1.tasks.batch');
    expect(parseCliOutput(out, 'tasks.batch')).toEqual(out);
  });
});
