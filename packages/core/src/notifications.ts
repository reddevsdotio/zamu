// Notifications (M9): the Inbox of each person and agent, the per-person switches, and every write
// of a notification row. Writes happen only here, inside the transaction of the change that causes
// them (a comment, a task write, a move a request made), so a rolled-back change leaves none; the
// daily job writes the check-again and due rows, and another deletes rows past the retention period.
//
// Rules (section 6 of the M9 plan):
// - Nobody is notified about their own change. An agent's change does notify the person it acts for.
// - mention: each newly mentioned member. assigned: the new assignee.
// - agent_finished: an agent moved the task to In review or Done; its responsible person gets it.
// - review: otherwise a move to In review notifies the person the task waits on (Home's rule).
// - check_again and due: the job at 07:00 APP_TIME_ZONE, once per task, kind and day.
// - Agents receive mention and assigned only. A switched-off kind writes no row. Archived tasks get
//   no new notifications, and recipients must still be members of the workspace.
// - Backlog.md refreshes write nothing: they never call in here.
//
// Grouping is a read-time rule: rows for the same recipient, task, actor and kind within
// NOTIFICATION_GROUP_MINUTES of the group's first share a groupId (the first row's id). Groups are
// decided over every row, read or not, so a row keeps its group in both tabs.
import {
  CommentKind,
  formatTaskKey,
  InboxCount,
  InboxPage,
  ListInboxInput,
  MAX_NOTIFICATION_EXCERPT_LENGTH,
  MarkAllReadInput,
  MarkNotificationsInput,
  NOTIFICATION_GROUP_MINUTES,
  NOTIFICATION_KIND_SETTINGS,
  NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_SETTING_KEYS,
  type Notification as NotificationEntity,
  type NotificationKind,
  type NotificationSettingKey,
  NotificationSettings,
  type NotificationSettingsPatch,
  type NotificationStatusTo,
  OPEN_TASK_STATUSES,
  type TaskStatus,
} from '@zamu/contracts';
import { type DbOrTx, type NotificationSettingKind, schema, type Tx } from '@zamu/db';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Actor, authorize } from './authz';
import type { DbContext } from './context';
import { type ClockContext, calendarDateIn, clockNow, DEFAULT_TIME_ZONE } from './cycles';
import { mentionExcerpt } from './dashboard';
import { Invalid, parseInput } from './errors';
import { loadUsers, toDate, userRef } from './internal';

const { comment, notification, notificationSetting, project, task } = schema;

const GROUP_MS = NOTIFICATION_GROUP_MINUTES * 60_000;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** The stored kind of each switch (notification_setting.kind). */
const SETTING_KINDS: Record<NotificationSettingKey, NotificationSettingKind> = {
  mention: 'mention',
  assigned: 'assigned',
  review: 'review',
  agentFinished: 'agent_finished',
  dates: 'dates',
};

const SETTING_KEYS = Object.fromEntries(
  NOTIFICATION_SETTING_KEYS.map((key) => [SETTING_KINDS[key], key]),
) as Record<NotificationSettingKind, NotificationSettingKey>;

/** The stored switch that decides whether `kind` reaches a person. */
function settingKindOf(kind: NotificationKind): NotificationSettingKind {
  return SETTING_KINDS[NOTIFICATION_KIND_SETTINGS[kind]];
}

/** The switches of `userId`: every kind on unless a row switched it off. */
export async function loadNotificationSettings(db: DbOrTx, userId: string): Promise<NotificationSettings> {
  const rows = await db
    .select({ kind: notificationSetting.kind, enabled: notificationSetting.enabled })
    .from(notificationSetting)
    .where(eq(notificationSetting.userId, userId));
  const settings: NotificationSettings = {
    mention: true,
    assigned: true,
    review: true,
    agentFinished: true,
    dates: true,
  };
  for (const row of rows) settings[SETTING_KEYS[row.kind]] = row.enabled;
  return NotificationSettings.parse(settings);
}

/**
 * Applies a switches patch for `userId`: a kind switched off gets its row, a kind switched back on
 * loses it. Nothing comes back for the time it was off.
 */
export async function saveNotificationSettings(
  tx: Tx,
  userId: string,
  patch: NotificationSettingsPatch,
): Promise<void> {
  const off: NotificationSettingKind[] = [];
  const on: NotificationSettingKind[] = [];
  for (const key of NOTIFICATION_SETTING_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    (value ? on : off).push(SETTING_KINDS[key]);
  }
  if (on.length > 0) {
    await tx
      .delete(notificationSetting)
      .where(and(eq(notificationSetting.userId, userId), inArray(notificationSetting.kind, on)));
  }
  if (off.length > 0) {
    await tx
      .insert(notificationSetting)
      .values(off.map((kind) => ({ userId, kind, enabled: false })))
      .onConflictDoUpdate({
        target: [notificationSetting.userId, notificationSetting.kind],
        set: { enabled: false },
      });
  }
}

// ---------------------------------------------------------------------------
// Writing notifications (inside the caller's transaction)
// ---------------------------------------------------------------------------

/**
 * One row to write if its recipient passes the rules. review rows carry no recipient: the person
 * the task waits on is read from the task after the change.
 */
interface Candidate {
  taskId: string;
  recipient: string | null;
  kind: Exclude<NotificationKind, 'check_again' | 'due'>;
  statusTo: NotificationStatusTo | null;
  commentId: string | null;
  actor: Actor | null;
  cause: string | null;
}

/** The time a written row carries: the injected clock in tests, else the transaction's now(). */
function createdAtSql(clock: ClockContext): SQL {
  return clock.now ? sql`${clockNow(clock).toISOString()}::timestamptz` : sql`now()`;
}

/**
 * Who an In review task under alias t waits on, read after the change: its agent assignee (ua)'s
 * responsible person, else its creator (the person an agent creator acted for). The same rule as
 * WAITING_ON in home.ts.
 */
const WAITING_ON = sql.raw(
  `case when ua.kind = 'agent' and ua.responsible_user_id is not null then ua.responsible_user_id ` +
    `else coalesce(t.created_on_behalf_of_id, t.created_by_id) end`,
);

/**
 * Writes the candidates of one workspace in one statement. A candidate is dropped when its
 * recipient is its actor's user, is not a member of the workspace, is an agent and the kind is not
 * for agents, or switched the kind off, and when its task is archived or outside the workspace.
 * Returns the number of rows written.
 */
async function writeCandidates(
  tx: Tx,
  clock: ClockContext,
  workspaceId: string,
  candidates: Candidate[],
): Promise<number> {
  if (candidates.length === 0) return 0;
  const values = sql.join(
    candidates.map(
      (c) =>
        sql`(${c.taskId}::uuid, ${c.recipient}::uuid, ${c.kind}::text, ${c.statusTo}::text, ${settingKindOf(c.kind)}::text, ${c.commentId}::uuid, ${c.actor?.userId ?? null}::uuid, ${c.actor?.onBehalfOfId ?? null}::uuid, ${c.cause}::text)`,
    ),
    sql`, `,
  );
  const rows = await tx.execute<{ id: string }>(
    sql`insert into notification
        (workspace_id, recipient_id, kind, task_id, comment_id, actor_id, on_behalf_of_id, status_to, cause, created_at)
      select ${workspaceId}::uuid, r.id, c.kind, t.id, c.comment_id, c.actor_id, c.on_behalf_of_id, c.status_to,
        c.cause, ${createdAtSql(clock)}
      from (values ${values})
        as c(task_id, recipient_id, kind, status_to, setting, comment_id, actor_id, on_behalf_of_id, cause)
      join task t on t.id = c.task_id and t.archived_at is null
      join project p on p.id = t.project_id and p.workspace_id = ${workspaceId}::uuid
      left join "user" ua on ua.id = t.assignee_id
      cross join lateral (
        select case when c.kind = 'review' then ${WAITING_ON} else c.recipient_id end as id) r
      join "user" u on u.id = r.id
      where r.id is distinct from c.actor_id
        and (c.kind in ('mention', 'assigned') or u.kind = 'person')
        and exists (
          select 1 from member m where m.organization_id = ${workspaceId}::uuid and m.user_id = r.id)
        and not exists (
          select 1 from notification_setting s
          where s.user_id = r.id and s.kind = c.setting and not s.enabled)
      returning id`,
    'objects',
  );
  return rows.length;
}

export interface MentionNotice {
  workspaceId: string;
  taskId: string;
  /** The comment or note that mentions them. */
  commentId: string;
  /** The author. */
  actor: Actor;
  /** Newly mentioned members: every mention on create, only the added ones on edit. */
  userIds: string[];
}

/**
 * mention rows for a comment or note, in the caller's transaction (comments.ts, after
 * replaceMentions). The author is skipped. Returns the number of rows written.
 */
export async function notifyMentions(tx: Tx, ctx: ClockContext, notice: MentionNotice): Promise<number> {
  return writeCandidates(
    tx,
    ctx,
    notice.workspaceId,
    [...new Set(notice.userIds)].map((recipient) => ({
      taskId: notice.taskId,
      recipient,
      kind: 'mention',
      statusTo: null,
      commentId: notice.commentId,
      actor: notice.actor,
      cause: null,
    })),
  );
}

/** What a task write changed that notifications care about; a key is present only when it changed. */
export interface TaskChanges {
  /** The new assignee; null when the task was unassigned. */
  assignee?: string | null;
  /** The new status. */
  status?: TaskStatus;
}

export interface TaskChangeNotice {
  workspaceId: string;
  /** The task as it is after the change, in the caller's transaction. */
  task: { id: string };
  /** Null for moves the system made (a request). */
  actor: Actor | null;
  changes: TaskChanges;
  /** Why the system made the change: the request URL of a git move. */
  cause?: string | null;
}

/** The candidates of one task write (see notifyTaskChange). */
function taskChangeCandidates(notice: TaskChangeNotice): Candidate[] {
  const { actor, changes } = notice;
  const base = { taskId: notice.task.id, commentId: null, actor, cause: notice.cause ?? null };
  const candidates: Candidate[] = [];
  if (changes.assignee) {
    candidates.push({ ...base, recipient: changes.assignee, kind: 'assigned', statusTo: null });
  }
  const status = changes.status;
  if (status === 'in_review' || status === 'done') {
    if (actor?.kind === 'agent') {
      if (actor.onBehalfOfId) {
        candidates.push({ ...base, recipient: actor.onBehalfOfId, kind: 'agent_finished', statusTo: status });
      }
    } else if (status === 'in_review') {
      candidates.push({ ...base, recipient: null, kind: 'review', statusTo: 'in_review' });
    }
  }
  return candidates;
}

/**
 * assigned, agent_finished and review rows for one task write, in one statement and the caller's
 * transaction (applyTaskPatch, createTask, setStatusFromSource). No query runs when the change
 * notifies nobody. Returns the number of rows written.
 * - assigned: the new assignee.
 * - agent_finished: an agent moved the task to In review or Done; the person it acts for.
 * - review: anyone else (or a request) moved it to In review; the person it waits on.
 */
export async function notifyTaskChange(tx: Tx, ctx: ClockContext, notice: TaskChangeNotice): Promise<number> {
  return writeCandidates(tx, ctx, notice.workspaceId, taskChangeCandidates(notice));
}

/**
 * notifyTaskChange for many task writes (a bulk change) in one statement per workspace. Returns
 * the number of rows written.
 */
export async function notifyTaskChanges(
  tx: Tx,
  ctx: ClockContext,
  notices: TaskChangeNotice[],
): Promise<number> {
  const byWorkspace = new Map<string, Candidate[]>();
  for (const notice of notices) {
    const candidates = taskChangeCandidates(notice);
    if (candidates.length === 0) continue;
    const list = byWorkspace.get(notice.workspaceId) ?? [];
    list.push(...candidates);
    byWorkspace.set(notice.workspaceId, list);
  }
  let written = 0;
  for (const [workspaceId, candidates] of byWorkspace) {
    written += await writeCandidates(tx, ctx, workspaceId, candidates);
  }
  return written;
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

const OPEN_STATUSES_SQL = sql.raw(OPEN_TASK_STATUSES.map((value) => `'${value}'`).join(', '));

/**
 * The daily job (notifications.dates, 07:00 in APP_TIME_ZONE): check_again rows for open tasks
 * whose check-again day is today, due rows for open tasks due today. The recipient is the
 * assignee, or the responsible person of an agent assignee, else the creator. Archived and hidden
 * tasks are skipped, and so are recipients who switched dates off or left the workspace. A re-run
 * on the same day writes nothing twice (the unique index).
 */
export async function sendDateNotifications(
  ctx: DbContext,
  options: { now?: Date } = {},
): Promise<{ checkAgain: number; due: number }> {
  const now = options.now ?? clockNow(ctx);
  const today = calendarDateIn(ctx.timeZone ?? DEFAULT_TIME_ZONE, now);
  const rows = await ctx.db.execute<{ kind: 'check_again' | 'due' }>(
    sql`insert into notification (workspace_id, recipient_id, kind, task_id, on_date, created_at)
      select d.workspace_id, d.recipient_id, d.kind, d.task_id, d.on_date, ${now.toISOString()}::timestamptz
      from (
        select p.workspace_id, t.id as task_id, k.kind, k.on_date,
          case
            when ua.kind = 'agent' then coalesce(ua.responsible_user_id, t.created_on_behalf_of_id, t.created_by_id)
            when ua.id is not null then ua.id
            else coalesce(t.created_on_behalf_of_id, t.created_by_id)
          end as recipient_id
        from task t
        join project p on p.id = t.project_id
        left join "user" ua on ua.id = t.assignee_id
        cross join lateral (values ('check_again', t.check_again_on), ('due', t.due_date)) as k(kind, on_date)
        where (t.check_again_on = ${today}::date or t.due_date = ${today}::date)
          and k.on_date = ${today}::date
          and t.status in (${OPEN_STATUSES_SQL})
          and t.archived_at is null and t.hidden_at is null
      ) d
      join "user" u on u.id = d.recipient_id and u.kind = 'person'
      where exists (
          select 1 from member m where m.organization_id = d.workspace_id and m.user_id = d.recipient_id)
        and not exists (
          select 1 from notification_setting s
          where s.user_id = d.recipient_id and s.kind = 'dates' and not s.enabled)
      on conflict (recipient_id, task_id, kind, on_date) where on_date is not null do nothing
      returning kind`,
    'objects',
  );
  return {
    checkAgain: rows.filter((row) => row.kind === 'check_again').length,
    due: rows.filter((row) => row.kind === 'due').length,
  };
}

/** Rows one pruning statement deletes, so a large backlog never holds long locks. */
const PRUNE_BATCH = 5_000;

/**
 * The daily job (notifications.prune, 03:00 in APP_TIME_ZONE): deletes notifications older than
 * NOTIFICATION_RETENTION_DAYS, read or not, in batches.
 */
export async function pruneNotifications(
  ctx: DbContext,
  options: { now?: Date } = {},
): Promise<{ deleted: number }> {
  const now = options.now ?? clockNow(ctx);
  const cutoff = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS).toISOString();
  let deleted = 0;
  for (;;) {
    const rows = await ctx.db.execute<{ id: string }>(
      sql`delete from notification where id in (
          select id from notification where created_at < ${cutoff}::timestamptz limit ${PRUNE_BATCH})
        returning id`,
      'objects',
    );
    deleted += rows.length;
    if (rows.length < PRUNE_BATCH) return { deleted };
  }
}

// ---------------------------------------------------------------------------
// Reading the Inbox
// ---------------------------------------------------------------------------

/** Only notifications about tasks in projects the actor's key covers; undefined for full access. */
function scopeCondition(db: DbOrTx, actor: Actor): SQL | undefined {
  const projects = actor.scope?.projects;
  if (!Array.isArray(projects)) return undefined;
  if (projects.length === 0) return sql`false`;
  return inArray(
    notification.taskId,
    db.select({ id: task.id }).from(task).where(inArray(task.projectId, projects)),
  );
}

/** The actor's own notifications in their workspace. */
function mine(db: DbOrTx, actor: Actor): SQL {
  return and(
    eq(notification.recipientId, actor.userId),
    eq(notification.workspaceId, actor.workspaceId),
    scopeCondition(db, actor),
  ) as SQL;
}

/** A page boundary: the tab and the last row's (created_at with microseconds, id). */
const InboxCursor = z.tuple([z.enum(['unread', 'all']), z.string().min(1), z.uuid()]);
type InboxCursor = z.infer<typeof InboxCursor>;

function invalidCursor(): Invalid {
  return new Invalid('The cursor is not valid', { issues: [{ path: 'cursor', message: 'Invalid cursor' }] });
}

function encodeCursor(cursor: InboxCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string, tab: InboxCursor[0]): InboxCursor {
  let cursor: InboxCursor;
  try {
    cursor = InboxCursor.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    throw invalidCursor();
  }
  if (cursor[0] !== tab || Number.isNaN(Date.parse(cursor[1]))) throw invalidCursor();
  return cursor;
}

/** created_at as UTC text with microseconds, so a cursor never skips rows within a millisecond. */
const CREATED_AT_TEXT = sql<string>`to_char(${notification.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

async function unreadCount(db: DbOrTx, actor: Actor): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notification)
    .where(and(mine(db, actor), isNull(notification.readAt)));
  return row?.n ?? 0;
}

/** The first non-blank line of a final summary, as plain text. */
function summaryFirstLine(summary: string | null): string | null {
  if (!summary) return null;
  const line = summary.split(/\r?\n/).find((text) => text.trim() !== '');
  if (!line) return null;
  const plain = mentionExcerpt(line, MAX_NOTIFICATION_EXCERPT_LENGTH);
  return plain === '' ? null : plain;
}

interface GroupRow {
  id: string;
  taskId: string;
  actorId: string | null;
  kind: NotificationKind;
  createdAt: Date;
}

/**
 * The group of each row in `page`: the id of the first row of its run. Reads the recipient's
 * rows of the page's tasks up to the page's newest row, oldest first: a row starts a group unless
 * it falls within NOTIFICATION_GROUP_MINUTES of the current group's first row for the same task,
 * actor and kind.
 */
async function groupIds(db: DbOrTx, actor: Actor, page: GroupRow[]): Promise<Map<string, string>> {
  const groups = new Map<string, string>();
  if (page.length === 0) return groups;
  // Rows carry microseconds; the margin keeps the newest page row in when its Date was truncated.
  const newest = new Date(Math.max(...page.map((row) => toDate(row.createdAt).getTime())));
  const rows = await db
    .select({
      id: notification.id,
      taskId: notification.taskId,
      actorId: notification.actorId,
      kind: notification.kind,
      createdAt: notification.createdAt,
    })
    .from(notification)
    .where(
      and(
        eq(notification.recipientId, actor.userId),
        eq(notification.workspaceId, actor.workspaceId),
        inArray(notification.taskId, [...new Set(page.map((row) => row.taskId))]),
        sql`${notification.createdAt} <= ${newest.toISOString()}::timestamptz + interval '1 millisecond'`,
      ),
    )
    .orderBy(asc(notification.createdAt), asc(notification.id));
  const keyOf = (row: GroupRow) => `${row.taskId}|${row.actorId ?? ''}|${row.kind}`;
  const wanted = new Set(page.map(keyOf));
  const open = new Map<string, { id: string; at: number }>();
  for (const row of [...rows, ...page]) {
    if (groups.has(row.id)) continue;
    const key = keyOf(row);
    if (!wanted.has(key)) continue;
    const at = toDate(row.createdAt).getTime();
    const first = open.get(key);
    if (first && at - first.at <= GROUP_MS) groups.set(row.id, first.id);
    else {
      open.set(key, { id: row.id, at });
      groups.set(row.id, row.id);
    }
  }
  return groups;
}

/**
 * The actor's notifications in their workspace, newest first, with group ids and the unread
 * count. tab unread (the default) shows unread rows only. An API key scoped to some projects sees
 * the notifications of those projects only.
 */
export async function listInbox(
  { db }: DbContext,
  actor: Actor,
  input: z.input<typeof ListInboxInput> = {},
): Promise<InboxPage> {
  authorize(actor, 'workspace.read');
  const { tab, cursor: rawCursor, limit } = parseInput(ListInboxInput, input);
  const cursor = rawCursor ? decodeCursor(rawCursor, tab) : null;
  const after = cursor
    ? sql`(${notification.createdAt}, ${notification.id}) < (${cursor[1]}::timestamptz, ${cursor[2]}::uuid)`
    : undefined;

  const [rows, unread] = await Promise.all([
    db
      .select({
        id: notification.id,
        kind: notification.kind,
        createdAt: notification.createdAt,
        createdAtText: CREATED_AT_TEXT,
        readAt: notification.readAt,
        taskId: notification.taskId,
        commentId: notification.commentId,
        actorId: notification.actorId,
        onBehalfOfId: notification.onBehalfOfId,
        statusTo: notification.statusTo,
        cause: notification.cause,
        onDate: notification.onDate,
        projectKey: project.key,
        taskNumber: task.number,
        keySuffix: task.keySuffix,
        title: task.title,
        status: task.status,
        archivedAt: task.archivedAt,
        checkAgainReason: task.checkAgainReason,
        finalSummary: sql<
          string | null
        >`case when ${notification.kind} = 'agent_finished' then ${task.finalSummary} end`,
        commentBody: comment.body,
        commentKind: comment.kind,
        commentDeletedAt: comment.deletedAt,
      })
      .from(notification)
      .innerJoin(task, eq(task.id, notification.taskId))
      .innerJoin(project, eq(project.id, task.projectId))
      .leftJoin(comment, eq(comment.id, notification.commentId))
      .where(and(mine(db, actor), tab === 'unread' ? isNull(notification.readAt) : undefined, after))
      .orderBy(desc(notification.createdAt), desc(notification.id))
      .limit(limit + 1),
    unreadCount(db, actor),
  ]);

  const pageRows = rows.slice(0, limit);
  const last = rows.length > limit ? pageRows[pageRows.length - 1] : undefined;
  const [groups, users] = await Promise.all([
    groupIds(db, actor, pageRows),
    loadUsers(
      db,
      pageRows.flatMap((row) => [row.actorId, row.onBehalfOfId]).filter((id): id is string => id !== null),
    ),
  ]);
  const ref = (id: string | null) => {
    const row = id ? users.get(id) : undefined;
    return row ? userRef(row) : null;
  };

  const items = pageRows.map((row): z.input<typeof NotificationEntity> => {
    const isMention = row.kind === 'mention';
    const deleted = isMention && (row.commentId === null || row.commentDeletedAt !== null);
    return {
      id: row.id,
      kind: row.kind,
      createdAt: row.createdAt,
      readAt: row.readAt,
      groupId: groups.get(row.id) ?? row.id,
      task: {
        key: formatTaskKey(row.projectKey, row.taskNumber, row.keySuffix),
        projectKey: row.projectKey,
        title: row.title,
        status: row.status,
        archived: row.archivedAt !== null,
      },
      actor: ref(row.actorId),
      onBehalfOf: ref(row.onBehalfOfId),
      statusTo: row.statusTo,
      cause: row.cause,
      onDate: row.onDate,
      excerpt:
        isMention && !deleted && row.commentBody !== null
          ? mentionExcerpt(row.commentBody, MAX_NOTIFICATION_EXCERPT_LENGTH)
          : null,
      commentId: isMention ? row.commentId : null,
      commentKind: isMention && row.commentKind ? CommentKind.parse(row.commentKind) : null,
      commentDeleted: deleted,
      summaryFirstLine: row.kind === 'agent_finished' ? summaryFirstLine(row.finalSummary) : null,
      checkAgainReason: row.kind === 'check_again' ? row.checkAgainReason : null,
    };
  });

  return InboxPage.parse({
    items,
    nextCursor: last ? encodeCursor([tab, last.createdAtText, last.id]) : null,
    unread,
  });
}

/** The actor's unread notifications in their workspace: the sidebar count and the desktop poll. */
export async function inboxCount({ db }: DbContext, actor: Actor): Promise<InboxCount> {
  authorize(actor, 'workspace.read');
  return InboxCount.parse({ unread: await unreadCount(db, actor) });
}

// ---------------------------------------------------------------------------
// Marking read and unread
// ---------------------------------------------------------------------------

export interface MarkResult {
  marked: number;
  ids: string[];
}

/** Keeps the order the caller sent. */
function inOrder(sent: string[], changed: { id: string }[]): MarkResult {
  const set = new Set(changed.map((row) => row.id));
  const ids = sent.filter((id) => set.has(id));
  return { marked: ids.length, ids };
}

/**
 * Marks the actor's notifications with these ids read. Ids of other recipients or workspaces, and
 * rows already read, are skipped without an error; the result lists the rows that changed.
 */
export async function markRead(
  ctx: DbContext,
  actor: Actor,
  input: z.input<typeof MarkNotificationsInput>,
): Promise<MarkResult> {
  authorize(actor, 'inbox.mark');
  const { ids } = parseInput(MarkNotificationsInput, input);
  const rows = await ctx.db
    .update(notification)
    .set({ readAt: clockNow(ctx) })
    .where(and(inArray(notification.id, ids), mine(ctx.db, actor), isNull(notification.readAt)))
    .returning({ id: notification.id });
  return inOrder(ids, rows);
}

/** Marks the actor's notifications with these ids unread again (Undo); same rules as markRead. */
export async function markUnread(
  ctx: DbContext,
  actor: Actor,
  input: z.input<typeof MarkNotificationsInput>,
): Promise<MarkResult> {
  authorize(actor, 'inbox.mark');
  const { ids } = parseInput(MarkNotificationsInput, input);
  const rows = await ctx.db
    .update(notification)
    .set({ readAt: null })
    .where(and(inArray(notification.id, ids), mine(ctx.db, actor), isNotNull(notification.readAt)))
    .returning({ id: notification.id });
  return inOrder(ids, rows);
}

/**
 * Marks every unread notification of the actor in the workspace created before `before` (when
 * the page loaded) read, so rows that arrived since stay unread. Returns their ids, newest first,
 * for Undo.
 */
export async function markAllRead(
  ctx: DbContext,
  actor: Actor,
  input: z.input<typeof MarkAllReadInput>,
): Promise<MarkResult> {
  authorize(actor, 'inbox.mark');
  const { before } = parseInput(MarkAllReadInput, input);
  const rows = await ctx.db
    .update(notification)
    .set({ readAt: clockNow(ctx) })
    .where(
      and(mine(ctx.db, actor), isNull(notification.readAt), lt(notification.createdAt, new Date(before))),
    )
    .returning({ id: notification.id, createdAt: notification.createdAt });
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  return { marked: rows.length, ids: rows.map((row) => row.id) };
}
