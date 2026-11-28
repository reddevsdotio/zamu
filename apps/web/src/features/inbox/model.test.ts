import { describe, expect, it } from 'vitest';
import { CLAUDE, notification, REVIEW_BOT } from './fixtures';
import {
  dayOf,
  foldNotifications,
  openSearch,
  requestNumber,
  sectionsOf,
  sourceText,
  taskKeysOf,
  timeText,
  unreadIdsOf,
} from './model';

// The Inbox's rules on their own: folding by group, the day headings at midnight in the browser's zone,
// display times, the words for rows without an actor and the address a row opens. The clock is passed
// in, never read.

// Nov 28, 2026, 9:45 in the browser's zone.
const NOW = new Date(2026, 10, 28, 9, 45).getTime();
const local = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();

describe('folding', () => {
  it('folds mentions that share a group under the newest, in its place, and keeps other kinds apart', () => {
    const head = notification({
      kind: 'mention',
      actor: REVIEW_BOT,
      groupId: 'g1',
      createdAt: local(28, 8, 50),
    });
    const assigned = notification({ kind: 'assigned', createdAt: local(28, 8, 45) });
    const older = notification({
      kind: 'mention',
      actor: REVIEW_BOT,
      groupId: 'g1',
      createdAt: local(28, 8, 41),
      readAt: local(28, 9),
    });
    const finishedA = notification({ kind: 'agent_finished', actor: CLAUDE, groupId: 'g2' });
    const finishedB = notification({ kind: 'agent_finished', actor: CLAUDE, groupId: 'g2' });
    const rows = foldNotifications([head, assigned, older, finishedA, finishedB]);
    expect(rows.map((row) => row.id)).toEqual([head.id, assigned.id, finishedA.id, finishedB.id]);
    expect(rows[0]?.items.map((item) => item.id)).toEqual([head.id, older.id]);
    // One unread member keeps the group unread; only the unread ids are marked.
    expect(rows[0]?.unread).toBe(true);
    expect(unreadIdsOf([rows[0] as never])).toEqual([head.id]);
  });

  it('lists each task once for J / K, in row order', () => {
    const rows = foldNotifications([
      notification({ kind: 'assigned', task: { ...notification({ kind: 'due' }).task, key: 'PAY-1' } }),
      notification({ kind: 'assigned' }),
      notification({ kind: 'due', task: { ...notification({ kind: 'due' }).task, key: 'PAY-1' } }),
    ]);
    expect(taskKeysOf(rows)).toEqual(['PAY-1', 'PAY-142']);
  });
});

describe('days and times', () => {
  it('splits at local midnight: today, yesterday, earlier', () => {
    expect(dayOf(local(28, 0, 0), NOW)).toBe('today');
    expect(dayOf(local(27, 23, 59), NOW)).toBe('yesterday');
    expect(dayOf(local(27, 0, 0), NOW)).toBe('yesterday');
    expect(dayOf(local(26, 23, 59), NOW)).toBe('earlier');
  });

  it('shows the time today and yesterday, the day before that', () => {
    expect(timeText(local(28, 9, 41), NOW)).toBe('9:41');
    expect(timeText(local(27, 16, 20), NOW)).toBe('16:20');
    expect(timeText(local(25, 7, 0), NOW)).toBe('Nov 25');
  });

  it('counts every notification of a group under its day', () => {
    const rows = foldNotifications([
      notification({ kind: 'mention', groupId: 'g', createdAt: local(28, 8) }),
      notification({ kind: 'mention', groupId: 'g', createdAt: local(28, 7) }),
      notification({ kind: 'assigned', createdAt: local(27, 12) }),
    ]);
    expect(sectionsOf(rows, NOW).map((section) => [section.day, section.count, section.rows.length])).toEqual(
      [
        ['today', 2, 1],
        ['yesterday', 1, 1],
      ],
    );
  });
});

describe('words', () => {
  it('names the request of a git move to In review as opened, never merged', () => {
    const git = notification({
      kind: 'review',
      actor: null,
      cause: 'https://github.com/northwind/payments/pull/482',
    });
    expect(sourceText(git)).toBe('#482 opened');
    expect(sourceText({ ...git, cause: 'https://gitlab.example/a/b/-/merge_requests/17' })).toBe(
      '#17 opened',
    );
    expect(sourceText({ ...git, cause: null })).toBe('A pull request opened');
    expect(sourceText({ ...git, actor: CLAUDE })).toBeNull();
    expect(sourceText(notification({ kind: 'due', actor: null }))).toBeNull();
    expect(sourceText(notification({ kind: 'mention', actor: null }))).toBe('Someone');
    expect(requestNumber('https://codeberg.org/a/b/pulls/9')).toBe('9');
  });
});

describe('opening', () => {
  it('passes ?n= always and ?comment= for a mention whose comment is still there', () => {
    const mention = notification({ kind: 'mention', commentId: '70000000-0000-4000-8000-000000000001' });
    expect(openSearch(mention)).toEqual({ n: mention.id, comment: mention.commentId });
    expect(openSearch({ ...mention, commentDeleted: true })).toEqual({ n: mention.id });
    const assigned = notification({ kind: 'assigned' });
    expect(openSearch(assigned)).toEqual({ n: assigned.id });
  });
});
