import { describe, expect, it, vi } from 'vitest';
import {
  BACKOFF_MS,
  createInboxClient,
  HIDDEN_INTERVAL_MS,
  HttpError,
  type InboxClient,
  type InboxItem,
  InboxPoller,
  markRead,
  type NotificationPlan,
  newItemsSince,
  PAUSE_MS,
  type PollTarget,
  planNotifications,
  type Timers,
  VISIBLE_INTERVAL_MS,
} from './poller';

const item = (id: string, minute: number, kind = 'mention'): InboxItem => ({
  id,
  kind,
  createdAt: new Date(Date.UTC(2026, 10, 28, 9, minute)).toISOString(),
  task: { key: 'PAY-142', projectKey: 'PAY', title: 'Retry failed payouts' },
  actor: { name: 'Tomás Ferrer' },
});

/** Timers driven by the test: advance(ms) runs what falls due, in order. */
function fakeTimers(start = Date.UTC(2026, 10, 28, 9, 30)) {
  let now = start;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = ++seq;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle) => {
      pending.delete(handle as number);
    },
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    timers,
    now: () => now,
    nextDelay: () => {
      const next = [...pending.values()].sort((a, b) => a.at - b.at)[0];
      return next ? next.at - now : null;
    },
    async advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        for (let i = 0; i < 5; i++) await flush();
      }
      now = until;
      for (let i = 0; i < 5; i++) await flush();
    },
  };
}

const target: PollTarget = {
  serverId: 's1',
  serverName: 'Northwind',
  url: 'https://projects.northwind.test',
  workspace: 'acme',
};

function setup(initial: InboxItem[] = []) {
  const clock = fakeTimers();
  let unread = [...initial];
  let fail: Error | null = null;
  const client: InboxClient = {
    count: vi.fn(async () => {
      if (fail) throw fail;
      return unread.length;
    }),
    unread: vi.fn(async (_t, limit: number) => {
      if (fail) throw fail;
      return [...unread].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    }),
  };
  const shown: NotificationPlan[][] = [];
  const poller = new InboxPoller({
    client,
    timers: clock.timers,
    notify: (_target, plans) => shown.push(plans),
  });
  return {
    clock,
    client,
    shown,
    poller,
    set: (items: InboxItem[]) => {
      unread = items;
    },
    failWith: (error: Error | null) => {
      fail = error;
    },
    current: () => unread,
  };
}

describe('newItemsSince and planNotifications', () => {
  it('keeps unseen items at or after the newest seen one', () => {
    const items = [item('c', 12), item('b', 10), item('a', 5)];
    const seen = new Set(['b']);
    expect(newItemsSince(items, seen, Date.parse(item('b', 10).createdAt)).map((i) => i.id)).toEqual(['c']);
    expect(newItemsSince(items, new Set(), null).map((i) => i.id)).toEqual(['c', 'b', 'a']);
  });

  it('shows one or two items one by one, newest first', () => {
    expect(planNotifications([item('a', 1), item('b', 2)])).toEqual([
      { kind: 'single', item: item('b', 2) },
      { kind: 'single', item: item('a', 1) },
    ]);
  });

  it('folds three or more into one batch, counted by the larger of items and the rise', () => {
    const plans = planNotifications([item('a', 1), item('b', 2), item('c', 3)]);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ kind: 'batch', count: 3 });
    expect(planNotifications([item('a', 1), item('b', 2), item('c', 3)], 40)[0]).toMatchObject({ count: 40 });
    expect(planNotifications([])).toEqual([]);
  });
});

describe('InboxPoller', () => {
  it('starts from what is unread without notifying', async () => {
    const t = setup([item('old1', 1), item('old2', 2)]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    expect(t.shown).toEqual([]);
    expect(t.poller.state()).toMatchObject({ status: 'ok', unread: 2 });
    expect(t.poller.state().latest.map((i) => i.id)).toEqual(['old2', 'old1']);
  });

  it('notifies new items once, and only when the count changes', async () => {
    const t = setup([item('old', 1)]);
    t.poller.setTarget(target);
    t.poller.setVisible(true);
    t.poller.start();
    await t.clock.advance(0);
    t.set([...t.current(), item('new', 31)]);
    await t.clock.advance(VISIBLE_INTERVAL_MS);
    expect(t.shown).toEqual([[{ kind: 'single', item: item('new', 31) }]]);
    const listCalls = vi.mocked(t.client.unread).mock.calls.length;
    await t.clock.advance(VISIBLE_INTERVAL_MS);
    expect(t.shown).toHaveLength(1);
    expect(vi.mocked(t.client.unread).mock.calls.length).toBe(listCalls);
  });

  it('does not notify an old item marked unread again', async () => {
    const t = setup([item('a', 10), item('b', 20)]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    t.set([item('b', 20)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    t.set([item('a', 10), item('b', 20)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown).toEqual([]);
  });

  it('batches three or more new items into one notification', async () => {
    const t = setup([]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    t.set([item('n1', 31), item('n2', 32), item('n3', 33), item('n4', 34)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown).toHaveLength(1);
    expect(t.shown[0]?.[0]).toMatchObject({ kind: 'batch', count: 4 });
  });

  it('polls every 30 seconds while visible and every 60 from the tray', async () => {
    const t = setup([]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    expect(t.clock.nextDelay()).toBe(HIDDEN_INTERVAL_MS);
    t.poller.setVisible(true);
    expect(t.clock.nextDelay()).toBe(VISIBLE_INTERVAL_MS);
    await t.clock.advance(VISIBLE_INTERVAL_MS);
    expect(t.clock.nextDelay()).toBe(VISIBLE_INTERVAL_MS);
  });

  it('shows nothing while paused for an hour, and nothing that arrived meanwhile after', async () => {
    const t = setup([]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    t.poller.pause();
    expect(t.poller.state().pausedUntil).toBe(t.clock.now() + PAUSE_MS);
    t.set([item('during', 40)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown).toEqual([]);
    expect(t.poller.state().unread).toBe(1);
    await t.clock.advance(PAUSE_MS);
    expect(t.poller.isPaused()).toBe(false);
    expect(t.poller.state().pausedUntil).toBeNull();
    t.set([...t.current(), item('after', 59)]);
    t.clock.timers.now();
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown.flat().map((plan) => (plan.kind === 'single' ? plan.item.id : 'batch'))).toEqual([
      'after',
    ]);
  });

  it('shows nothing while notifications are switched off, and resumes when on', async () => {
    const t = setup([]);
    t.poller.setTarget(target);
    t.poller.setEnabled(false);
    t.poller.start();
    await t.clock.advance(0);
    t.set([item('x', 40)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown).toEqual([]);
    t.poller.setEnabled(true);
    t.set([item('x', 40), item('y', 41)]);
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.shown).toHaveLength(1);
  });

  it('backs off to 5 minutes on failure and never notifies', async () => {
    const t = setup([]);
    t.poller.setTarget(target);
    t.poller.setVisible(true);
    t.poller.start();
    await t.clock.advance(0);
    t.failWith(new Error('offline'));
    await t.clock.advance(VISIBLE_INTERVAL_MS);
    expect(t.poller.state().status).toBe('failing');
    expect(t.clock.nextDelay()).toBe(BACKOFF_MS);
    t.poller.setVisible(false);
    t.poller.setVisible(true);
    expect(t.clock.nextDelay()).toBe(BACKOFF_MS);
    t.set([item('a', 50)]);
    t.failWith(null);
    await t.clock.advance(BACKOFF_MS);
    expect(t.poller.state().status).toBe('ok');
    expect(t.shown).toHaveLength(1);
    expect(t.clock.nextDelay()).toBe(VISIBLE_INTERVAL_MS);
  });

  it('reads 401 as signed out and clears the count', async () => {
    const t = setup([item('a', 1)]);
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    t.failWith(new HttpError(401));
    await t.clock.advance(HIDDEN_INTERVAL_MS);
    expect(t.poller.state()).toMatchObject({ status: 'signed-out', unread: null, latest: [] });
    expect(t.shown).toEqual([]);
  });

  it('waits for a workspace and starts over on a new target', async () => {
    const t = setup([item('a', 1)]);
    t.poller.setTarget({ ...target, workspace: null });
    t.poller.start();
    await t.clock.advance(0);
    expect(t.poller.state().status).toBe('no-workspace');
    expect(t.client.count).not.toHaveBeenCalled();
    t.poller.setTarget(target);
    await t.clock.advance(0);
    expect(t.poller.state()).toMatchObject({ status: 'ok', unread: 1 });
    expect(t.shown).toEqual([]);
  });

  it('drops an answer for the target it left', async () => {
    const t = setup([]);
    let release: (n: number) => void = () => {};
    vi.mocked(t.client.count).mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    t.poller.setTarget(target);
    t.poller.start();
    await t.clock.advance(0);
    t.poller.setTarget({ ...target, workspace: 'globex' });
    release(99);
    await t.clock.advance(0);
    expect(t.poller.state().unread).toBe(0);
  });
});

describe('createInboxClient and markRead', () => {
  it('sends the workspace header with the session cookie', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      Response.json(
        url.endsWith('/count') ? { unread: 3 } : { items: [item('a', 1), { bad: true }], unread: 3 },
      ),
    );
    const client = createInboxClient(() => fetchFn);
    const bound = { ...target, workspace: 'acme' };
    await expect(client.count(bound)).resolves.toBe(3);
    await expect(client.unread(bound, 25)).resolves.toEqual([item('a', 1)]);
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'https://projects.northwind.test/api/v1/inbox/count',
      expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({ 'x-zamu-workspace': 'acme' }),
      }),
    );
    expect(fetchFn.mock.calls[1]?.[0]).toBe(
      'https://projects.northwind.test/api/v1/inbox?tab=unread&limit=25',
    );
  });

  it('throws HttpError on a refusal', async () => {
    const client = createInboxClient(() => async () => new Response('no', { status: 401 }));
    await expect(client.count({ ...target, workspace: 'acme' })).rejects.toMatchObject({ status: 401 });
  });

  it('marks read with the server as Origin, which the CSRF check needs', async () => {
    const fetchFn = vi.fn(async () => Response.json({ marked: 1, ids: ['a'] }));
    await expect(markRead(fetchFn, { ...target, workspace: 'acme' }, ['a'])).resolves.toBe(1);
    expect(fetchFn).toHaveBeenCalledWith(
      'https://projects.northwind.test/api/v1/inbox/read',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ids: ['a'] }),
        headers: expect.objectContaining({
          origin: 'https://projects.northwind.test',
          'x-zamu-workspace': 'acme',
        }),
      }),
    );
  });
});
