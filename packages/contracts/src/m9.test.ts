// M9 contract additions: notification kinds and settings, the Inbox entities, the inputs of the
// /inbox routes and PATCH /me, the routes themselves, the CLI shapes of zamu inbox and zamu open,
// the desktop marker file and the zamu:// link conversion.

import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CLI_DESKTOP_MARKER_FILE_NAME,
  CLI_OPEN_TARGETS,
  cliOutput,
  DesktopMarkerFile,
  parseCliOutput,
} from './cli';
import { contract } from './contract';
import {
  DESKTOP_URL_SCHEME,
  desktopLinkFromWebUrl,
  stayInBrowser,
  taskWebPath,
  webUrlFromDesktopLink,
} from './desktop-links';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  InboxCount,
  InboxMarkResult,
  InboxPage,
  Me,
  Notification,
  NotificationSettings,
} from './entities';
import {
  ListInboxInput,
  MarkAllReadInput,
  MarkNotificationsInput,
  NotificationSettingsPatch,
  UpdateMeInput,
} from './inputs';
import {
  DEFAULT_INBOX_LIMIT,
  INBOX_TABS,
  MAX_INBOX_LIMIT,
  MAX_MARK_NOTIFICATIONS,
  NOTIFICATION_GROUP_MINUTES,
  NOTIFICATION_KIND_SETTINGS,
  NOTIFICATION_KINDS,
  NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_SETTING_KEYS,
  NOTIFICATION_STATUSES_TO,
} from './primitives';
import {
  agentFinishedNotificationFixture,
  assignedNotificationFixture,
  checkAgainNotificationFixture,
  dueNotificationFixture,
  groupedMentionNotificationFixture,
  inboxCountFixture,
  inboxMarkResultFixture,
  inboxPageFixture,
  meFixture,
  mentionNotificationFixture,
  notificationIds,
  notificationSettingsFixture,
  reviewNotificationFixture,
} from './testing/fixtures';

const issuePaths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

/** The input schema of a contract procedure. */
function input(procedure: { '~orpc': { inputSchema?: unknown } }): z.ZodType {
  return procedure['~orpc'].inputSchema as z.ZodType;
}

/** n distinct uuidv7-shaped ids. */
function ids(n: number): string[] {
  return Array.from(
    { length: n },
    (_, index) => `0190a1b2-c3d4-7e5f-8a9b-${index.toString(16).padStart(12, '0')}`,
  );
}

describe('M9 primitives', () => {
  it('names the kinds, the statuses, the switches, the tabs and the limits', () => {
    expect(NOTIFICATION_KINDS).toEqual([
      'mention',
      'assigned',
      'review',
      'agent_finished',
      'check_again',
      'due',
    ]);
    expect(NOTIFICATION_STATUSES_TO).toEqual(['in_review', 'done']);
    expect(NOTIFICATION_SETTING_KEYS).toEqual(['mention', 'assigned', 'review', 'agentFinished', 'dates']);
    expect(INBOX_TABS).toEqual(['unread', 'all']);
    expect([DEFAULT_INBOX_LIMIT, MAX_INBOX_LIMIT, MAX_MARK_NOTIFICATIONS]).toEqual([50, 100, 200]);
    expect([NOTIFICATION_GROUP_MINUTES, NOTIFICATION_RETENTION_DAYS]).toEqual([30, 90]);
  });

  it('maps every kind to the switch that decides it, dates covering check again and due', () => {
    expect(NOTIFICATION_KIND_SETTINGS).toEqual({
      mention: 'mention',
      assigned: 'assigned',
      review: 'review',
      agent_finished: 'agentFinished',
      check_again: 'dates',
      due: 'dates',
    });
    expect(new Set(Object.values(NOTIFICATION_KIND_SETTINGS))).toEqual(new Set(NOTIFICATION_SETTING_KEYS));
  });
});

describe('notification settings on /me', () => {
  it('starts with every switch on', () => {
    expect(DEFAULT_NOTIFICATION_SETTINGS).toEqual({
      mention: true,
      assigned: true,
      review: true,
      agentFinished: true,
      dates: true,
    });
    expect(Object.keys(DEFAULT_NOTIFICATION_SETTINGS)).toEqual([...NOTIFICATION_SETTING_KEYS]);
  });

  it('needs every switch as a boolean in Me', () => {
    expect(NotificationSettings.parse(notificationSettingsFixture)).toEqual(notificationSettingsFixture);
    expect(NotificationSettings.safeParse({ ...notificationSettingsFixture, dates: undefined }).success).toBe(
      false,
    );
    expect(NotificationSettings.safeParse({ ...notificationSettingsFixture, dates: 'off' }).success).toBe(
      false,
    );
  });

  it('carries the switches on Me, missing reading as before M9', () => {
    const me = Me.parse({ ...meFixture, notifications: DEFAULT_NOTIFICATION_SETTINGS });
    expect(me.notifications).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(Me.parse(meFixture).notifications).toBeUndefined();
  });

  it('changes the theme, some switches, or both on PATCH /me', () => {
    expect(UpdateMeInput.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
    expect(UpdateMeInput.parse({ notifications: { dates: false } })).toEqual({
      notifications: { dates: false },
    });
    expect(UpdateMeInput.parse({ theme: 'light', notifications: { mention: false, review: true } })).toEqual({
      theme: 'light',
      notifications: { mention: false, review: true },
    });
    expect(input(contract.me.update)).toBe(UpdateMeInput);
  });

  it('refuses a PATCH /me that changes nothing, an empty switch list and unknown values', () => {
    expect(UpdateMeInput.safeParse({}).success).toBe(false);
    expect(UpdateMeInput.safeParse({ notifications: {} }).success).toBe(false);
    expect(NotificationSettingsPatch.safeParse({}).success).toBe(false);
    expect(UpdateMeInput.safeParse({ notifications: { dates: 'no' } }).success).toBe(false);
    expect(UpdateMeInput.safeParse({ notifications: { mention: null } }).success).toBe(false);
    expect(UpdateMeInput.safeParse({ theme: 'sepia', notifications: { dates: true } }).success).toBe(false);
  });
});

describe('Inbox entities', () => {
  it.each([
    ['mention', mentionNotificationFixture],
    ['mention of a deleted note', groupedMentionNotificationFixture],
    ['assigned', assignedNotificationFixture],
    ['review by a git move', reviewNotificationFixture],
    ['agent_finished', agentFinishedNotificationFixture],
    ['check_again', checkAgainNotificationFixture],
    ['due on an archived task', dueNotificationFixture],
  ])('reads a %s notification', (_name, fixture) => {
    const parsed = Notification.parse(fixture);
    expect(parsed.id).toBe(fixture.id);
    expect(parsed.createdAt).toBe(fixture.createdAt.toISOString());
    expect(parsed.readAt).toBe(fixture.readAt ? fixture.readAt.toISOString() : null);
    expect(parsed.task).toEqual(fixture.task);
  });

  it('needs every field, nullable ones as null', () => {
    const { checkAgainReason: _reason, ...missing } = checkAgainNotificationFixture;
    expect(issuePaths(Notification.safeParse(missing))).toEqual(['checkAgainReason']);
    const { groupId: _group, ...noGroup } = mentionNotificationFixture;
    expect(issuePaths(Notification.safeParse(noGroup))).toEqual(['groupId']);
    expect(Notification.safeParse({ ...mentionNotificationFixture, groupId: '' }).success).toBe(false);
  });

  it('checks the kind, the status moved to, the day and the comment kind', () => {
    expect(issuePaths(Notification.safeParse({ ...mentionNotificationFixture, kind: 'comment' }))).toEqual([
      'kind',
    ]);
    expect(
      issuePaths(Notification.safeParse({ ...agentFinishedNotificationFixture, statusTo: 'in_progress' })),
    ).toEqual(['statusTo']);
    expect(issuePaths(Notification.safeParse({ ...dueNotificationFixture, onDate: '28/11/2026' }))).toEqual([
      'onDate',
    ]);
    expect(
      issuePaths(Notification.safeParse({ ...mentionNotificationFixture, commentKind: 'reply' })),
    ).toEqual(['commentKind']);
    expect(
      issuePaths(Notification.safeParse({ ...mentionNotificationFixture, task: { key: 'PAY-142' } })).sort(),
    ).toEqual(['task.archived', 'task.projectKey', 'task.status', 'task.title']);
  });

  it('folds rows that share a groupId', () => {
    const page = InboxPage.parse(inboxPageFixture);
    const groups = Map.groupBy(page.items, (item) => item.groupId);
    expect(groups.get(notificationIds.mention)?.map((item) => item.id)).toEqual([
      notificationIds.mention,
      notificationIds.mentionAgain,
    ]);
    expect(groups.size).toBe(page.items.length - 1);
  });

  it('pages the Inbox with a cursor and the unread count', () => {
    const page = InboxPage.parse({ ...inboxPageFixture, nextCursor: 'opaque' });
    expect(page).toMatchObject({ nextCursor: 'opaque', unread: 6 });
    expect(InboxPage.safeParse({ ...inboxPageFixture, unread: -1 }).success).toBe(false);
    expect(InboxPage.safeParse({ ...inboxPageFixture, unread: 1.5 }).success).toBe(false);
    expect(InboxCount.parse(inboxCountFixture)).toEqual({ unread: 6 });
    expect(InboxCount.safeParse({ unread: -1 }).success).toBe(false);
  });

  it('returns the ids marked, counted', () => {
    expect(InboxMarkResult.parse(inboxMarkResultFixture)).toEqual(inboxMarkResultFixture);
    expect(InboxMarkResult.parse({ marked: 0, ids: [] })).toEqual({ marked: 0, ids: [] });
    expect(issuePaths(InboxMarkResult.safeParse({ marked: 2, ids: [notificationIds.due] }))).toEqual([
      'marked',
    ]);
    expect(InboxMarkResult.safeParse({ marked: 1, ids: ['not-a-uuid'] }).success).toBe(false);
  });
});

describe('Inbox inputs', () => {
  it('reads the first 50 unread when the whole input is omitted', () => {
    expect(ListInboxInput.parse(undefined)).toEqual({ tab: 'unread', limit: 50 });
    expect(ListInboxInput.parse({})).toEqual({ tab: 'unread', limit: 50 });
  });

  it('takes the tab, a cursor and a limit of 1 to 100 from the query string', () => {
    expect(ListInboxInput.parse({ tab: 'all', cursor: 'abc', limit: '100' })).toEqual({
      tab: 'all',
      cursor: 'abc',
      limit: 100,
    });
    expect(ListInboxInput.parse({ limit: '1' })).toMatchObject({ limit: 1 });
    for (const limit of ['0', '101', '2.5', 'lots']) {
      expect(issuePaths(ListInboxInput.safeParse({ limit })), limit).toEqual(['limit']);
    }
    expect(issuePaths(ListInboxInput.safeParse({ tab: 'read' }))).toEqual(['tab']);
    expect(issuePaths(ListInboxInput.safeParse({ cursor: '' }))).toEqual(['cursor']);
    expect(issuePaths(ListInboxInput.safeParse({ cursor: 'x'.repeat(513) }))).toEqual(['cursor']);
    expect(ListInboxInput.parse({ cursor: 'x'.repeat(512) }).cursor).toHaveLength(512);
  });

  it('marks 1 to 200 ids, de-duplicated', () => {
    const [first, second] = ids(2) as [string, string];
    expect(MarkNotificationsInput.parse({ ids: [first, second, first] })).toEqual({ ids: [first, second] });
    expect(MarkNotificationsInput.parse({ ids: ids(MAX_MARK_NOTIFICATIONS) }).ids).toHaveLength(200);
    const empty = MarkNotificationsInput.safeParse({ ids: [] });
    expect(empty.error?.issues[0]?.message).toBe('Pick at least one notification');
    const tooMany = MarkNotificationsInput.safeParse({ ids: ids(MAX_MARK_NOTIFICATIONS + 1) });
    expect(tooMany.error?.issues[0]?.message).toBe('Mark 200 notifications or fewer at once');
    expect(issuePaths(MarkNotificationsInput.safeParse({ ids: ['PAY-142'] }))).toEqual(['ids.0']);
    expect(MarkNotificationsInput.safeParse({}).success).toBe(false);
  });

  it('marks all read before a moment with an offset, normalised to UTC', () => {
    expect(MarkAllReadInput.parse({ before: '2026-11-28T10:00:00+01:00' })).toEqual({
      before: '2026-11-28T09:00:00.000Z',
    });
    expect(MarkAllReadInput.parse({ before: '2026-11-28T09:00:00.123Z' })).toEqual({
      before: '2026-11-28T09:00:00.123Z',
    });
    for (const before of [undefined, '', '2026-11-28', 'yesterday', '2026-11-28T09:00:00']) {
      expect(issuePaths(MarkAllReadInput.safeParse({ before })), String(before)).toEqual(['before']);
    }
  });
});

describe('Inbox routes', () => {
  it('declares every route with its method, path, tag and schemas', () => {
    const routes = Object.entries(contract.inbox).map(([name, procedure]) => {
      const def = procedure['~orpc'];
      return [name, `${def.route.method} ${def.route.path}`, def.route.tags, def.route.successStatus];
    });
    expect(routes).toEqual([
      ['list', 'GET /api/v1/inbox', ['inbox'], undefined],
      ['count', 'GET /api/v1/inbox/count', ['inbox'], undefined],
      ['read', 'POST /api/v1/inbox/read', ['inbox'], undefined],
      ['unread', 'POST /api/v1/inbox/unread', ['inbox'], undefined],
      ['readAll', 'POST /api/v1/inbox/read-all', ['inbox'], undefined],
    ]);
    expect(input(contract.inbox.list)).toBe(ListInboxInput);
    expect(contract.inbox.count['~orpc'].inputSchema).toBeUndefined();
    expect(input(contract.inbox.read)).toBe(MarkNotificationsInput);
    expect(input(contract.inbox.unread)).toBe(MarkNotificationsInput);
    expect(input(contract.inbox.readAll)).toBe(MarkAllReadInput);
    expect(contract.inbox.list['~orpc'].outputSchema).toBe(InboxPage);
    expect(contract.inbox.count['~orpc'].outputSchema).toBe(InboxCount);
    for (const name of ['read', 'unread', 'readAll'] as const) {
      expect(contract.inbox[name]['~orpc'].outputSchema, name).toBe(InboxMarkResult);
    }
  });

  it('describes the switches on /me', () => {
    expect(contract.me.get['~orpc'].route.description).toContain('notification switches');
    expect(contract.me.update['~orpc'].route.description).toContain('notification switches');
  });
});

describe('M9 CLI output', () => {
  it('prints zamu inbox as zamu.v1.inbox', () => {
    const out = cliOutput('inbox', inboxPageFixture);
    expect(out.schema).toBe('zamu.v1.inbox');
    expect(out.data.items).toHaveLength(7);
    expect(out.data.items[0]?.createdAt).toBe('2026-11-28T09:40:00.000Z');
    expect(parseCliOutput(JSON.parse(JSON.stringify(out)), 'inbox')).toEqual(out);
    expect(() => cliOutput('inbox', { items: [], nextCursor: null } as never)).toThrow();
  });

  it('prints zamu inbox read as zamu.v1.inbox.read', () => {
    const out = cliOutput('inbox.read', inboxMarkResultFixture);
    expect(out).toEqual({ schema: 'zamu.v1.inbox.read', data: inboxMarkResultFixture });
    expect(parseCliOutput(out).schema).toBe('zamu.v1.inbox.read');
    expect(() => cliOutput('inbox.read', { marked: 1, ids: [] })).toThrow();
  });

  it('prints zamu open as zamu.v1.open with how the task opened', () => {
    expect(CLI_OPEN_TARGETS).toEqual(['app', 'browser', 'printed']);
    for (const [url, opened] of [
      ['zamu://projects.northwind.test/w/northwind/p/PAY/PAY-142', 'app'],
      ['https://projects.northwind.test/w/northwind/p/PAY/PAY-142', 'browser'],
      ['http://localhost:3000/w/acme/p/PAY/PAY-142', 'printed'],
    ] as const) {
      expect(cliOutput('open', { url, opened })).toEqual({ schema: 'zamu.v1.open', data: { url, opened } });
    }
    expect(() => cliOutput('open', { url: 'PAY-142', opened: 'app' })).toThrow();
    expect(() => cliOutput('open', { url: 'zamu://h/x', opened: 'tab' as 'app' })).toThrow();
  });
});

describe('the desktop app marker file and zamu:// links', () => {
  it('reads the marker file the desktop app writes', () => {
    expect(CLI_DESKTOP_MARKER_FILE_NAME).toBe('desktop.json');
    expect(DesktopMarkerFile.parse({ version: '0.14.0', scheme: 'zamu' })).toEqual({
      version: '0.14.0',
      scheme: 'zamu',
    });
    expect(DesktopMarkerFile.safeParse({ version: '', scheme: 'zamu' }).success).toBe(false);
    expect(DesktopMarkerFile.safeParse({ version: '0.14.0', scheme: 'zamu-dev' }).success).toBe(false);
  });

  it('builds task paths as the web routes have them', () => {
    expect(taskWebPath('northwind', 'PAY', 'PAY-142')).toBe('/w/northwind/p/PAY/PAY-142');
    expect(taskWebPath('northwind', 'PAY', 'PAY-142.1')).toBe('/w/northwind/p/PAY/PAY-142.1');
  });

  it('swaps the scheme for zamu://, keeping host, port, path, query and fragment', () => {
    expect(DESKTOP_URL_SCHEME).toBe('zamu');
    expect(desktopLinkFromWebUrl('https://projects.northwind.test/w/northwind/p/PAY/PAY-142?n=abc')).toBe(
      'zamu://projects.northwind.test/w/northwind/p/PAY/PAY-142?n=abc',
    );
    expect(desktopLinkFromWebUrl('http://localhost:3000/w/acme/p/PAY/PAY-142#c')).toBe(
      'zamu://localhost:3000/w/acme/p/PAY/PAY-142#c',
    );
    expect(desktopLinkFromWebUrl('mailto:ana@example.com')).toBeNull();
    expect(desktopLinkFromWebUrl('not a url')).toBeNull();
  });

  it('reads a zamu:// link back as https, or http for a local server', () => {
    expect(webUrlFromDesktopLink('zamu://projects.northwind.test/w/northwind/p/PAY/PAY-142?n=abc')).toBe(
      'https://projects.northwind.test/w/northwind/p/PAY/PAY-142?n=abc',
    );
    expect(webUrlFromDesktopLink('zamu://projects.northwind.test:8443/w/northwind')).toBe(
      'https://projects.northwind.test:8443/w/northwind',
    );
    expect(webUrlFromDesktopLink('zamu://localhost:3000/w/acme/p/PAY/PAY-142')).toBe(
      'http://localhost:3000/w/acme/p/PAY/PAY-142',
    );
    expect(webUrlFromDesktopLink('zamu://127.0.0.1:3000/w/acme')).toBe('http://127.0.0.1:3000/w/acme');
    expect(webUrlFromDesktopLink('zamu://[::1]:3000/w/acme')).toBe('http://[::1]:3000/w/acme');
    expect(webUrlFromDesktopLink('zamu://projects.northwind.test')).toBe('https://projects.northwind.test/');
    expect(webUrlFromDesktopLink('https://projects.northwind.test/w/northwind')).toBeNull();
    expect(webUrlFromDesktopLink('zamu:///w/northwind')).toBeNull();
    expect(webUrlFromDesktopLink('zamu')).toBeNull();
  });

  it('round-trips a task address', () => {
    const web = `https://projects.northwind.test${taskWebPath('northwind', 'PAY', 'PAY-142')}?n=${notificationIds.mention}`;
    const link = desktopLinkFromWebUrl(web);
    expect(link?.startsWith('zamu://')).toBe(true);
    expect(webUrlFromDesktopLink(link as string)).toBe(web);
  });

  it('marks a task address that stays in the browser, and nothing else', () => {
    const task = 'https://projects.northwind.test/w/acme/p/PAY/PAY-142';
    expect(stayInBrowser(task)).toBe(`${task}?open=browser`);
    expect(stayInBrowser(`${task}?n=1#c`)).toBe(`${task}?n=1&open=browser#c`);
    expect(stayInBrowser(`${task}.1?open=browser`)).toBe(`${task}.1?open=browser`);
    for (const other of [
      'https://projects.northwind.test/w/acme/p/PAY/milestones',
      'https://example.com/docs',
      'mailto:ana@example.com',
      'not a url',
    ]) {
      expect(stayInBrowser(other)).toBe(other);
    }
  });
});
