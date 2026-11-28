import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { batchSummary, batchText, Notifier, notificationPath, notificationText, planIds } from './notify';
import type { InboxItem } from './poller';

const base = {
  createdAt: '2026-11-28T09:41:00.000Z',
  task: { key: 'PAY-142', projectKey: 'PAY', title: 'Retry failed payouts' },
  actor: { name: 'Tomás Ferrer' },
};
const mention: InboxItem = {
  ...base,
  id: 'n1',
  kind: 'mention',
  excerpt: '@Ana Ruiz can you check the backoff numbers before I merge?',
  commentId: 'c1',
  commentDeleted: false,
};

describe('notificationText', () => {
  it('words each kind plainly', () => {
    expect(notificationText(mention)).toEqual({
      title: 'Tomás Ferrer mentioned you · PAY-142',
      body: '@Ana Ruiz can you check the backoff numbers before I merge?',
    });
    expect(notificationText({ ...mention, commentDeleted: true }).body).toBe('Comment deleted');
    expect(notificationText({ ...base, id: 'n2', kind: 'assigned' })).toEqual({
      title: 'Tomás Ferrer assigned you PAY-142',
      body: 'Retry failed payouts',
    });
    expect(
      notificationText({
        ...base,
        id: 'n3',
        kind: 'agent_finished',
        actor: { name: 'claude-dev' },
        statusTo: 'in_review',
        summaryFirstLine: 'Failed payouts now retry up to 8 times.',
      }),
    ).toEqual({
      title: 'claude-dev finished PAY-142',
      body: 'In review, waits on you. Failed payouts now retry up to 8 times.',
    });
    expect(
      notificationText({
        ...base,
        id: 'n4',
        kind: 'review',
        actor: null,
        cause: 'https://github.com/n/p/pull/482',
      }),
    ).toEqual({ title: 'PAY-142 needs your review', body: '#482 opened. Retry failed payouts' });
    expect(
      notificationText({
        ...base,
        id: 'n5',
        kind: 'check_again',
        actor: null,
        checkAgainReason: 'Bank answers',
      }),
    ).toEqual({ title: 'Check again today · PAY-142', body: 'Bank answers' });
    expect(notificationText({ ...base, id: 'n6', kind: 'due', actor: null }).title).toBe(
      'Due today · PAY-142',
    );
  });

  it('never uses exclamation marks and cuts long text', () => {
    const long = notificationText({ ...mention, excerpt: 'word '.repeat(100) });
    expect([...long.body].length).toBeLessThanOrEqual(180);
    expect(long.body.endsWith('…')).toBe(true);
    expect(JSON.stringify(notificationText(mention))).not.toContain('!');
  });
});

describe('batch', () => {
  it('counts per kind and names the task when there is one', () => {
    const items: InboxItem[] = [
      mention,
      { ...mention, id: 'm2' },
      { ...mention, id: 'm3' },
      { ...base, id: 'a', kind: 'assigned', task: { ...base.task, key: 'PAY-151' } },
      { ...base, id: 'c', kind: 'check_again' },
    ];
    expect(batchSummary(items)).toBe(
      '3 mentions on PAY-142, 1 assignment on PAY-151, 1 check-again day on PAY-142',
    );
    expect(batchText(5, items).title).toBe('5 new notifications');
    expect(batchText(5, items).body).toContain('Click to open your Inbox.');
  });
});

describe('notificationPath', () => {
  it('opens the task with ?n= and lands on the comment of a mention', () => {
    expect(notificationPath({ kind: 'single', item: mention }, 'acme')).toBe(
      '/w/acme/p/PAY/PAY-142?n=n1&comment=c1',
    );
    expect(notificationPath({ kind: 'single', item: { ...mention, commentDeleted: true } }, 'acme')).toBe(
      '/w/acme/p/PAY/PAY-142?n=n1',
    );
    expect(notificationPath({ kind: 'single', item: { ...base, id: 'x', kind: 'assigned' } }, 'acme')).toBe(
      '/w/acme/p/PAY/PAY-142?n=x',
    );
  });

  it('opens the Inbox for a batch', () => {
    expect(notificationPath({ kind: 'batch', count: 3, items: [mention] }, 'acme')).toBe('/w/acme/inbox');
    expect(planIds({ kind: 'batch', count: 3, items: [mention, { ...mention, id: 'm2' }] })).toEqual([
      'n1',
      'm2',
    ]);
  });
});

describe('Notifier', () => {
  const fake = () => {
    const made: (EventEmitter & { options: unknown; show: () => void })[] = [];
    const create = vi.fn((options: unknown) => {
      const n = Object.assign(new EventEmitter(), { options, show: vi.fn() });
      made.push(n);
      return n as unknown as Electron.Notification;
    });
    return { made, create };
  };
  const target = { serverId: 's1', serverName: 'Northwind', workspace: 'acme' };

  it('opens the task on click and marks read from the macOS action', () => {
    const { made, create } = fake();
    const open = vi.fn();
    const markRead = vi.fn();
    new Notifier({ create, isSupported: () => true, platform: 'mac', open, markRead }).show(target, [
      { kind: 'single', item: mention },
    ]);
    expect(made[0]?.options).toMatchObject({
      subtitle: 'Northwind',
      actions: [{ type: 'button', text: 'Mark read' }],
    });
    made[0]?.emit('click');
    expect(open).toHaveBeenCalledWith('s1', '/w/acme/p/PAY/PAY-142?n=n1&comment=c1');
    made[0]?.emit('action');
    expect(markRead).toHaveBeenCalledWith('s1', 'acme', ['n1']);
  });

  it('shows nothing where the OS has no notifications', () => {
    const { create } = fake();
    new Notifier({
      create,
      isSupported: () => false,
      platform: 'linux',
      open: vi.fn(),
      markRead: vi.fn(),
    }).show(target, [{ kind: 'single', item: mention }]);
    expect(create).not.toHaveBeenCalled();
  });
});
