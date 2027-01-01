import type { HomeAgentAction, HomeDeadline, HomeItem, TaskListItem, UserRef } from '@zamu/contracts';
import { describe, expect, it } from 'vitest';
import {
  actionText,
  ageText,
  agoText,
  deadlineView,
  forText,
  groupHint,
  groupTitle,
  rowPill,
  shortAge,
  showsStatus,
} from './format';

const ANA: UserRef = { id: '00000000-0000-4000-8000-000000000001', name: 'Ana Ruiz', kind: 'person' };
const TOMAS: UserRef = { id: '00000000-0000-4000-8000-000000000002', name: 'Tomás Berg', kind: 'person' };
const CLAUDE = { id: '00000000-0000-4000-8000-000000000003', name: 'claude-dev', kind: 'agent' as const };
const PROJECT = {
  id: '10000000-0000-4000-8000-000000000001',
  key: 'PAY',
  name: 'Payments',
  priority: 'normal' as const,
};

const NOW = Date.parse('2026-11-03T10:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function task(overrides: Partial<TaskListItem> = {}): TaskListItem {
  return {
    id: '20000000-0000-4000-8000-000000000001',
    key: 'PAY-142',
    number: 142,
    project: PROJECT,
    title: 'Retry failed payouts',
    status: 'in_progress',
    priority: 'high',
    assignee: null,
    milestone: null,
    cycle: null,
    cycleAddedAt: null,
    rank: 'a',
    createdAt: minutesAgo(600),
    updatedAt: minutesAgo(60),
    labels: [],
    dueDate: null,
    blocked: false,
    ...overrides,
  } as TaskListItem;
}

function item(reason: HomeItem['reason'], overrides: Partial<HomeItem> = {}): HomeItem {
  return { task: task(), reason, relation: null, pills: [], ...overrides };
}

describe('times', () => {
  it('words how long ago and for how long', () => {
    expect(agoText(minutesAgo(0), NOW)).toBe('just now');
    expect(agoText(minutesAgo(40), NOW)).toBe('40 min ago');
    expect(agoText(minutesAgo(130), NOW)).toBe('2 h ago');
    expect(agoText(minutesAgo(26 * 60), NOW)).toBe('1 d ago');
    expect(forText(minutesAgo(22), NOW)).toBe('for 22 min');
    expect(forText(minutesAgo(190), NOW)).toBe('for 3 h');
  });

  it('shortens the age at the end of a row', () => {
    expect(shortAge(minutesAgo(0), NOW)).toBe('now');
    expect(shortAge(minutesAgo(40), NOW)).toBe('40 min');
    expect(shortAge(minutesAgo(21 * 60), NOW)).toBe('21 h');
    expect(shortAge(minutesAgo(6 * 24 * 60), NOW)).toBe('6 d');
    expect(shortAge(minutesAgo(35 * 24 * 60), NOW)).toBe('5 w');
  });
});

describe('groups', () => {
  it('names groups per tab and counts the projects of Everyone review', () => {
    expect(groupTitle('review', 'mine')).toBe('Needs your review');
    expect(groupTitle('review', 'everyone')).toBe('Needs review');
    const other = task({ project: { ...PROJECT, id: '10000000-0000-4000-8000-000000000002', key: 'WEB' } });
    const review = {
      kind: 'review',
      requestedBy: null,
      onBehalfOf: null,
      waitingOn: null,
      at: minutesAgo(1),
    } as const;
    expect(
      groupHint({ key: 'review', items: [item(review), item(review, { task: other })] }, 'everyone'),
    ).toBe('Across 2 projects');
    expect(groupHint({ key: 'blocked', items: [] }, 'mine')).toBe('Your tasks waiting on another task');
    expect(groupHint({ key: 'blocked', items: [] }, 'everyone')).toBe('');
    expect(groupHint({ key: 'assigned', items: [] }, 'mine')).toBe('By priority, then due date');
  });

  it('names the older reviews', () => {
    expect(groupTitle('reviewOlder', 'mine')).toBe('Older than a week');
  });
});

describe('rows', () => {
  const review = (overrides: Partial<TaskListItem> = {}, pills: HomeItem['pills'] = []) =>
    item(
      { kind: 'review', requestedBy: CLAUDE, onBehalfOf: ANA, waitingOn: ANA, at: minutesAgo(40) },
      { task: task({ status: 'in_review', ...overrides }), pills },
    );
  const open = (settled: number, total: number) => ({ settled, open: total - settled, waived: 0, total });

  it('draws one pill: blocked, then overdue, then open criteria, then blocks', () => {
    const all: HomeItem['pills'] = [
      { kind: 'blocks', count: 2 },
      { kind: 'overdue', daysOverdue: 3 },
      { kind: 'blocked' },
      { kind: 'cycle', cycle: { number: 12, name: null } },
    ];
    expect(rowPill(review({ criteriaProgress: open(3, 5) }, all), 'review')).toEqual({
      kind: 'pill',
      text: 'Blocked',
      tone: 'warn',
    });
    expect(rowPill(review({ criteriaProgress: open(3, 5) }, all.slice(0, 2)), 'review')).toEqual({
      kind: 'pill',
      text: '3 d overdue',
      tone: 'warn',
    });
    expect(rowPill(review({ criteriaProgress: open(3, 5) }, all.slice(0, 1)), 'review')).toEqual({
      kind: 'pill',
      text: '3 of 5 criteria',
      tone: 'default',
    });
    // Every criterion settled: nothing new to say, so blocks shows.
    expect(rowPill(review({ criteriaProgress: open(4, 4) }, all.slice(0, 1)), 'review')).toEqual({
      kind: 'pill',
      text: 'Blocks 2',
      tone: 'default',
    });
    // Cycle, question and unassigned stay in the peek.
    expect(
      rowPill(review({}, [{ kind: 'question' }, { kind: 'unassigned' }, all[3] as never]), 'review'),
    ).toBeNull();
  });

  it("puts the group's own marker first", () => {
    const blocker = (key: string) => ({ key, title: key, status: 'todo' as const, assignee: null });
    const blocked = item({ kind: 'blocked', blockers: [blocker('PAY-120'), blocker('PAY-138'), null] });
    expect(rowPill(blocked, 'blocked')).toEqual({
      kind: 'pill',
      text: 'Waits on PAY-120, PAY-138 +1',
      tone: 'default',
    });
    expect(rowPill(item({ kind: 'blocked', blockers: [null] }), 'blocked')).toMatchObject({
      text: 'Waits on a removed task',
    });
    const late = item(
      { kind: 'overdue', dueDate: '2026-11-01', daysOverdue: 2 },
      { task: task({ dueDate: '2026-11-01' }), pills: [{ kind: 'blocks', count: 1 }] },
    );
    expect(rowPill(late, 'overdue')).toEqual({ kind: 'due', dueDate: '2026-11-01' });
    const dated = item({ kind: 'assigned' }, { task: task({ dueDate: '2026-11-14' }) });
    expect(rowPill(dated, 'assigned')).toEqual({ kind: 'due', dueDate: '2026-11-14' });
    expect(rowPill(item({ kind: 'assigned' }), 'assigned')).toBeNull();
  });

  it('leaves the status out where the group says it', () => {
    expect(showsStatus('review')).toBe(false);
    expect(showsStatus('reviewOlder')).toBe(false);
    expect(showsStatus('mergedOpen')).toBe(false);
    expect(showsStatus('mentions')).toBe(true);
    expect(showsStatus('waiting')).toBe(true);
  });

  it('ends a row with its age, and names who it is about on mentions, Everyone and Agents', () => {
    expect(ageText(review(), 'mine', NOW)).toBe('40 min');
    expect(ageText(review(), 'everyone', NOW)).toBe('Ana · 40 min');
    expect(ageText(review(), 'agents', NOW)).toBe('for Ana · 40 min');
    expect(ageText(review(), 'mine', null)).toBe('');

    const mention = item({
      kind: 'mention',
      author: TOMAS,
      onBehalfOf: null,
      mentioned: ANA,
      comment: { id: '30000000-0000-4000-8000-000000000001', excerpt: 'Can you look?' },
      at: minutesAgo(26 * 60),
    });
    expect(ageText(mention, 'mine', NOW)).toBe('Tomás · 1 d');
    expect(ageText(mention, 'agents', NOW)).toBe('for Ana · 1 d');

    // Other rows count from the last update; Everyone names the assignee.
    const assigned = item(
      { kind: 'assigned' },
      { task: task({ assignee: { ...TOMAS, responsible: null } }) },
    );
    expect(ageText(assigned, 'mine', NOW)).toBe('1 h');
    expect(ageText(assigned, 'everyone', NOW)).toBe('Tomás · 1 h');
  });
});

describe('M10 drift', () => {
  const days = (count: number) => minutesAgo(count * 24 * 60);
  const drifting = (
    drift: 'settled' | 'started' | 'quiet',
    overrides: Partial<TaskListItem> = {},
    since: string | null = null,
  ) => item({ kind: 'drift', drift, since }, { task: task(overrides) });
  const text = (text: string) => ({ kind: 'pill', text, tone: 'default' });

  it('names the group, and says on Mine whose tasks it holds', () => {
    expect(groupTitle('drift', 'mine')).toBe('Status out of date');
    expect(groupTitle('drift', 'everyone')).toBe('Status out of date');
    expect(groupHint({ key: 'drift', items: [] }, 'mine')).toBe("Your tasks and your agents'");
    expect(groupHint({ key: 'drift', items: [] }, 'everyone')).toBe('');
    expect(showsStatus('drift')).toBe(true);
  });

  it('says why the status is out of date, before any other pill', () => {
    const open = { settled: 1, open: 2, waived: 0, total: 3 };
    expect(rowPill(drifting('settled'), 'drift', NOW)).toEqual(text('All items settled'));
    expect(rowPill(drifting('started', { status: 'todo', criteriaProgress: open }), 'drift', NOW)).toEqual(
      text('Started, still Todo'),
    );
    expect(rowPill(drifting('started', { status: 'backlog' }), 'drift', NOW)).toEqual(
      text('Started, still Backlog'),
    );
    const blocked = { ...drifting('quiet', {}, days(12)), pills: [{ kind: 'blocked' as const }] };
    expect(rowPill(blocked, 'drift', NOW)).toEqual(text('Quiet for 12 days'));
  });

  it('counts the quiet days only once the clock is known', () => {
    const quiet = drifting('quiet', {}, days(7.9));
    expect(rowPill(quiet, 'drift', null)).toEqual(text('Quiet'));
    expect(rowPill(quiet, 'drift', NOW)).toEqual(text('Quiet for 7 days'));
    // A browser clock that runs behind, and a row whose drift ended while Home was read.
    expect(rowPill(drifting('quiet', {}, days(1)), 'drift', NOW)).toEqual(text('Quiet for 1 day'));
    expect(rowPill(drifting('quiet'), 'drift', NOW)).toEqual(text('Quiet'));
  });

  it('drops "Started, still …" once the task is moved, before Home loads again', () => {
    expect(rowPill(drifting('started', { status: 'in_progress' }), 'drift', NOW)).toBeNull();
  });

  it('comes last in the other groups', () => {
    const mention = (pills: HomeItem['pills'], overrides: Partial<TaskListItem> = {}) =>
      item(
        {
          kind: 'mention',
          author: TOMAS,
          onBehalfOf: null,
          mentioned: ANA,
          comment: { id: '30000000-0000-4000-8000-000000000001', excerpt: 'Can you look?' },
          at: minutesAgo(5),
        },
        { task: task(overrides), pills },
      );
    const drift = { kind: 'drift', drift: 'quiet', since: days(9) } as const;
    expect(rowPill(mention([drift]), 'mentions', NOW)).toEqual(text('Quiet for 9 days'));
    expect(rowPill(mention([drift, { kind: 'blocked' }]), 'mentions', NOW)).toMatchObject({
      text: 'Blocked',
    });
    expect(rowPill(mention([drift, { kind: 'overdue', daysOverdue: 3 }]), 'mentions', NOW)).toMatchObject({
      text: '3 d overdue',
    });
    expect(rowPill(mention([drift, { kind: 'blocks', count: 2 }]), 'mentions', NOW)).toMatchObject({
      text: 'Blocks 2',
    });
    const criteriaProgress = { settled: 1, open: 2, waived: 0, total: 3 };
    expect(rowPill(mention([drift], { criteriaProgress }), 'mentions', NOW)).toMatchObject({
      text: '1 of 3 criteria',
    });
    // The groups with a marker of their own keep it.
    const check = item(
      { kind: 'checkAgain', on: '2026-11-03', reason: 'Wait for the bank', daysAgo: 0 },
      { pills: [drift] },
    );
    expect(rowPill(check, 'checkAgain', NOW)).toMatchObject({ kind: 'checkAgain' });
    const late = item(
      { kind: 'overdue', dueDate: '2026-11-01', daysOverdue: 2 },
      { task: task({ dueDate: '2026-11-01' }), pills: [drift] },
    );
    expect(rowPill(late, 'overdue', NOW)).toEqual({ kind: 'due', dueDate: '2026-11-01' });
  });

  it('counts the age of a quiet task from the day its pill counts from', () => {
    // Updated later than it was last commented on, or the other way round: the server sends the later.
    expect(ageText(drifting('quiet', { updatedAt: days(30) }, days(12)), 'mine', NOW)).toBe('1 w');
    expect(ageText(drifting('settled', { updatedAt: days(2) }), 'mine', NOW)).toBe('2 d');
    const held = { assignee: { ...CLAUDE, responsible: ANA }, updatedAt: days(2) };
    expect(ageText(drifting('settled', held), 'everyone', NOW)).toBe('claude-dev · 2 d');
  });
});

describe('M7 groups', () => {
  const merged = (provider: 'github' | 'gitlab', openDoneItems: number) =>
    item({
      kind: 'mergedOpen',
      pullRequest: { provider, number: 482, title: 'Retry', url: 'https://example.com/pull/482' },
      openCriteria: 2,
      openDoneItems,
      at: minutesAgo(26 * 60),
    });

  it('names the groups and explains them', () => {
    expect(groupTitle('mergedOpen', 'mine')).toBe('Merged with open criteria');
    expect(groupTitle('mergedOpen', 'everyone')).toBe('Merged with open criteria');
    expect(groupTitle('checkAgain', 'mine')).toBe('Check again');
    expect(groupHint({ key: 'mergedOpen', items: [] }, 'mine')).toBe(
      'Done through a merge. Check the criteria, waive them or reopen the task.',
    );
    expect(groupHint({ key: 'mergedOpen', items: [] }, 'everyone')).toBe(
      'Done through a merge, with criteria still open.',
    );
    expect(groupHint({ key: 'checkAgain', items: [] }, 'mine')).toBe('The day you set has come.');
  });

  it('gives merged rows their pill and counts from the merge', () => {
    expect(rowPill(merged('github', 0), 'mergedOpen')).toEqual({
      kind: 'pill',
      text: 'Merged with 2 open criteria',
      tone: 'accent',
    });
    expect(rowPill(merged('github', 1), 'mergedOpen')).toMatchObject({ text: 'Merged with 3 open items' });
    expect(ageText(merged('github', 0), 'mine', NOW)).toBe('1 d');
  });

  it('gives a check-again row its chip, with the reason for the hover', () => {
    const row = item({ kind: 'checkAgain', on: '2026-11-03', reason: 'Wait for the bank', daysAgo: 0 });
    expect(rowPill(row, 'checkAgain')).toEqual({
      kind: 'checkAgain',
      on: '2026-11-03',
      reason: 'Wait for the bank',
    });
  });
});

describe('deadlines', () => {
  it('words milestones, cycles and tasks', () => {
    const milestone: HomeDeadline = {
      kind: 'milestone',
      project: PROJECT,
      milestone: {
        id: '40000000-0000-4000-8000-000000000001',
        name: 'Mobile app release',
        targetDate: '2026-11-14',
      },
      daysLeft: 11,
      progress: { done: 6, total: 10 },
    };
    expect(deadlineView(milestone)).toMatchObject({
      name: 'Mobile app release',
      meta: 'Nov 14 · 60%',
      when: 'in 11 days',
    });
    const cycle: HomeDeadline = {
      kind: 'cycle',
      project: PROJECT,
      cycle: { number: 12, name: null, startsOn: '2026-10-27', endsOn: '2026-11-09' },
      daysLeft: 7,
      progress: { done: 1, total: 4 },
    };
    expect(deadlineView(cycle)).toMatchObject({ name: 'Cycle 12', meta: 'ends Nov 9', when: 'in 6 days' });
    const late: HomeDeadline = {
      kind: 'task',
      task: { key: 'PAY-142', title: 'Retry failed payouts', status: 'todo', project: PROJECT },
      dueDate: '2026-10-31',
      daysLeft: -3,
    };
    expect(deadlineView(late)).toMatchObject({ name: 'PAY-142', when: '3 days overdue', overdue: true });
  });
});

describe('agent actions', () => {
  const ref = { key: 'PAY-120', title: 'Idempotency keys', status: 'in_review' as const, project: PROJECT };
  it('words status moves, other changes and comments', () => {
    const moved: HomeAgentAction = {
      kind: 'activity',
      id: '1',
      task: ref,
      type: 'task.updated',
      changes: [{ field: 'status', from: 'in_progress', to: 'in_review' }],
      at: minutesAgo(120),
    };
    expect(actionText(moved)).toBe('moved to In review');
    const asked: HomeAgentAction = {
      kind: 'comment',
      id: '30000000-0000-4000-8000-000000000002',
      task: ref,
      excerpt: 'Should the retry cap be 5?',
      mentions: [ANA],
      at: minutesAgo(60),
    };
    expect(actionText(asked)).toBe('asked Ana a question');
    expect(actionText({ ...asked, mentions: [] })).toBe('commented');
  });
});
