// OS notifications for new Inbox items (frames 075–082). One item reads "Tomás Ferrer mentioned you ·
// PAY-142" with the comment below; three or more read "5 new notifications" with a count per kind.
// Clicking one shows the window on the task with ?n=<id> (the task page marks it read) and, for a
// mention, &comment=<id>; clicking the batch opens the Inbox. On macOS a notification also offers Mark
// read, which the main process sends itself.

import { taskWebPath } from '@zamu/contracts/desktop-links';
import type { InboxItem, NotificationPlan } from './poller';

export interface NotificationText {
  title: string;
  body: string;
}

const MAX_BODY = 180;

function clip(text: string, max = MAX_BODY): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('')}…`;
}

function who(item: InboxItem): string {
  return item.actor?.name ?? 'Someone';
}

function requestNumber(url: string | null | undefined): string | null {
  if (!url) return null;
  return /\/(?:pull|pulls|merge_requests)\/(\d+)(?:[/?#]|$)/.exec(url)?.[1] ?? null;
}

/** The title and body of one item's notification. */
export function notificationText(item: InboxItem): NotificationText {
  const key = item.task.key;
  const title = item.task.title;
  switch (item.kind) {
    case 'mention': {
      const body = item.commentDeleted ? 'Comment deleted' : (item.excerpt ?? title);
      return { title: `${who(item)} mentioned you · ${key}`, body: clip(body) };
    }
    case 'assigned':
      return { title: `${who(item)} assigned you ${key}`, body: clip(title) };
    case 'review': {
      if (item.actor)
        return { title: `${who(item)} moved ${key} to In review`, body: clip(`Waits on you. ${title}`) };
      const number = requestNumber(item.cause);
      const source = number ? `#${number} opened` : 'A pull request opened';
      return { title: `${key} needs your review`, body: clip(`${source}. ${title}`) };
    }
    case 'agent_finished': {
      const status = item.statusTo === 'done' ? 'Done.' : 'In review, waits on you.';
      return {
        title: `${who(item)} finished ${key}`,
        body: clip(`${status} ${item.summaryFirstLine ?? title}`),
      };
    }
    case 'check_again':
      return { title: `Check again today · ${key}`, body: clip(item.checkAgainReason ?? title) };
    case 'due':
      return { title: `Due today · ${key}`, body: clip(title) };
    default:
      return { title: `${key} · ${who(item)}`, body: clip(title) };
  }
}

const KIND_WORDS: Record<string, [string, string]> = {
  mention: ['mention', 'mentions'],
  assigned: ['assignment', 'assignments'],
  review: ['review', 'reviews'],
  agent_finished: ['finished task', 'finished tasks'],
  check_again: ['check-again day', 'check-again days'],
  due: ['due date', 'due dates'],
};

/** "3 mentions on PAY-142, 1 assignment, 1 check-again day": counts per kind, in order of the first. */
export function batchSummary(items: readonly InboxItem[]): string {
  const groups = new Map<string, InboxItem[]>();
  for (const item of items) {
    const list = groups.get(item.kind) ?? [];
    list.push(item);
    groups.set(item.kind, list);
  }
  const parts: string[] = [];
  for (const [kind, list] of groups) {
    const [one, many] = KIND_WORDS[kind] ?? ['notification', 'notifications'];
    const keys = new Set(list.map((item) => item.task.key));
    const on = keys.size === 1 ? ` on ${list[0]?.task.key}` : '';
    parts.push(`${list.length} ${list.length === 1 ? one : many}${on}`);
  }
  return parts.join(', ');
}

/** The batch notification of three or more new items. */
export function batchText(count: number, items: readonly InboxItem[]): NotificationText {
  return {
    title: `${count} new notifications`,
    body: clip(`${batchSummary(items)}. Click to open your Inbox.`),
  };
}

/** The page a click opens: the task with ?n= (and &comment= for a mention), or the Inbox. */
export function notificationPath(plan: NotificationPlan, workspace: string): string {
  if (plan.kind === 'batch') return `/w/${encodeURIComponent(workspace)}/inbox`;
  const { item } = plan;
  const search = new URLSearchParams({ n: item.id });
  if (item.kind === 'mention' && item.commentId && !item.commentDeleted)
    search.set('comment', item.commentId);
  return `${taskWebPath(workspace, item.task.projectKey, item.task.key)}?${search.toString()}`;
}

export function planText(plan: NotificationPlan): NotificationText {
  return plan.kind === 'batch' ? batchText(plan.count, plan.items) : notificationText(plan.item);
}

/** The ids a Mark read action marks. */
export function planIds(plan: NotificationPlan): string[] {
  return plan.kind === 'batch' ? plan.items.map((item) => item.id) : [plan.item.id];
}

export interface ShowDeps {
  /** Electron's Notification, injected so tests and platforms without notifications can swap it. */
  create: (options: Electron.NotificationConstructorOptions) => Electron.Notification;
  isSupported: () => boolean;
  platform: 'mac' | 'win' | 'linux';
  open: (serverId: string, path: string) => void;
  markRead: (serverId: string, workspace: string, ids: string[]) => void;
}

/** Shows notifications and keeps them referenced until they close, so their clicks still arrive. */
export class Notifier {
  private readonly live = new Set<Electron.Notification>();

  constructor(private readonly deps: ShowDeps) {}

  show(
    target: { serverId: string; serverName: string; workspace: string },
    plans: readonly NotificationPlan[],
  ): void {
    if (!this.deps.isSupported()) return;
    for (const plan of plans) {
      const text = planText(plan);
      const path = notificationPath(plan, target.workspace);
      const mac = this.deps.platform === 'mac';
      const notification = this.deps.create({
        title: text.title,
        body: text.body,
        ...(mac ? { subtitle: target.serverName, actions: [{ type: 'button', text: 'Mark read' }] } : {}),
      });
      this.live.add(notification);
      const done = () => this.live.delete(notification);
      notification.on('click', () => {
        done();
        this.deps.open(target.serverId, path);
      });
      notification.on('action', () => {
        done();
        this.deps.markRead(target.serverId, target.workspace, planIds(plan));
      });
      notification.on('close', done);
      notification.on('failed', done);
      notification.show();
    }
  }
}
