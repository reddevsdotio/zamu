// zamu inbox and zamu inbox read (M9): the caller's notifications in the workspace, unread by default,
// and marking them read. An agent reads its Inbox here to learn that a person mentioned it or
// assigned it a task. Grouping is for the web Inbox; here every notification is its own line.
import {
  ListInboxInput,
  MAX_MARK_NOTIFICATIONS,
  MarkAllReadInput,
  MarkNotificationsInput,
  type Notification,
  TASK_STATUS_LABELS,
} from '@zamu/contracts';
import { type CommandContext, emit } from '../context';
import { usageError } from '../errors';
import { elapsed, type GridColumn, grid, plainMentions } from '../format';
import { parseInput } from './shared';

/** Characters of the text column before it is cut; --json has the whole excerpt. */
const TEXT_LENGTH = 100;

/** What happened, in a few words (the line has the ID too): "mentioned you", "due 2026-11-28". */
export function notificationWhat(item: Notification): string {
  switch (item.kind) {
    case 'mention':
      return item.commentKind === 'note' ? 'mentioned you in a note' : 'mentioned you';
    case 'assigned':
      return 'assigned you';
    case 'review':
      return 'needs your review';
    case 'agent_finished':
      return `finished: ${TASK_STATUS_LABELS[item.statusTo ?? 'in_review']}`;
    case 'check_again':
      return item.onDate ? `check again ${item.onDate}` : 'check again';
    case 'due':
      return item.onDate ? `due ${item.onDate}` : 'due';
  }
}

/** Who made the change: "claude-dev for Ana Ruiz", "git" for a request, "Zamu" for the daily job. */
export function notificationWho(item: Notification): string {
  if (item.actor) return item.onBehalfOf ? `${item.actor.name} for ${item.onBehalfOf.name}` : item.actor.name;
  return item.cause ? 'git' : 'Zamu';
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  return chars.length <= TEXT_LENGTH ? flat : `${chars.slice(0, TEXT_LENGTH - 1).join('')}…`;
}

/** The excerpt that fits the kind (the comment, the summary, the reason, the request), else the title. */
export function notificationText(item: Notification): string {
  if (item.kind === 'mention') {
    if (item.commentDeleted) return 'Comment deleted';
    if (item.excerpt) return short(plainMentions(item.excerpt));
  }
  if (item.kind === 'agent_finished' && item.summaryFirstLine) return short(item.summaryFirstLine);
  if (item.kind === 'check_again' && item.checkAgainReason) return short(item.checkAgainReason);
  if (item.kind === 'review' && item.cause) return item.cause;
  return short(item.task.title);
}

export async function showInbox(
  context: CommandContext,
  options: { all?: boolean; limit?: string; cursor?: string },
): Promise<void> {
  const input = parseInput(ListInboxInput, {
    tab: options.all ? 'all' : 'unread',
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
  });
  const client = await context.client();
  const page = await client.inbox.list(input);
  const now = new Date(context.io.now?.() ?? Date.now()).toISOString();

  emit(context, 'inbox', page, (data) => {
    const { style } = context;
    if (data.items.length === 0) {
      return `${options.all ? 'Nothing here yet.' : 'Nothing new.'}\n`;
    }
    const unread = (item: Notification) => item.readAt === null;
    const strong = (item: Notification, cell: string) => (unread(item) ? style.bold(cell) : cell);
    const columns: GridColumn<Notification>[] = [
      // With --all, read rows lose the dot and the bold, as in the web Inbox.
      ...(options.all ? [{ header: ' ', value: (item: Notification) => (unread(item) ? '•' : ' ') }] : []),
      { header: 'KEY', value: (item) => item.task.key, style: (_item, cell) => style.bold(cell) },
      { header: 'WHAT', value: notificationWhat, style: strong },
      { header: 'WHO', value: notificationWho },
      { header: 'WHEN', value: (item) => `${elapsed(item.createdAt, now)} ago` },
      { header: 'TEXT', value: notificationText, flex: true },
      { header: 'ID', value: (item) => item.id, style: (_item, cell) => style.dim(cell) },
    ];
    const rows = grid(data.items, columns, style, context.io.columns ? { maxWidth: context.io.columns } : {});
    const footer = [
      data.unread === 0
        ? 'Nothing unread.'
        : `${data.unread} unread. Mark what you handled read: zamu inbox read ID..., or zamu inbox read --all.`,
    ];
    if (data.nextCursor) footer.push(`More: add --cursor ${data.nextCursor}`);
    return `${rows}${style.dim(footer.join('\n'))}\n`;
  });
}

export async function readInbox(
  context: CommandContext,
  ids: string[],
  options: { all?: boolean },
): Promise<void> {
  if (options.all && ids.length > 0) {
    throw usageError('Pass notification ids or --all, not both.');
  }
  if (!options.all && ids.length === 0) {
    throw usageError('Name the notifications to mark read, or pass --all.', undefined, [
      'zamu inbox lists them with their ids.',
    ]);
  }
  // Up to 200 ids per request: more go in several, and the results add up.
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += MAX_MARK_NOTIFICATIONS) {
    chunks.push(ids.slice(i, i + MAX_MARK_NOTIFICATIONS));
  }
  const inputs = chunks.map((chunk) => parseInput(MarkNotificationsInput, { ids: chunk }));
  const client = await context.client();
  let marked: string[] = [];
  if (options.all) {
    // Only what is there now: a notification that arrives meanwhile stays unread.
    const before = new Date(context.io.now?.() ?? Date.now()).toISOString();
    marked = (await client.inbox.readAll(parseInput(MarkAllReadInput, { before }))).ids;
  } else {
    for (const input of inputs) marked.push(...(await client.inbox.read(input)).ids);
    marked = [...new Set(marked)];
  }

  emit(context, 'inbox.read', { marked: marked.length, ids: marked }, (data) => {
    if (data.marked === 0) {
      return options.all
        ? 'Nothing to mark: every notification is read.\n'
        : "Nothing to mark: those are read already, or aren't yours in this workspace.\n";
    }
    const count = data.marked === 1 ? '1 notification' : `${data.marked} notifications`;
    const skipped = options.all ? 0 : new Set(ids).size - data.marked;
    const rest =
      skipped > 0
        ? ` ${skipped} ${skipped === 1 ? 'was' : 'were'} read already, or not yours in this workspace.`
        : '';
    return `Marked ${count} read.${rest}\n`;
  });
}
