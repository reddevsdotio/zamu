// M9 tables: the notification feed and the kinds a person switched off. A notification is one row
// per recipient and event, written by core in the transaction of the change that causes it, so a
// rolled-back change leaves none. Grouping ("mentioned you 3 times") is a read-time rule, so there
// is no group column. The daily jobs (check again, due) write at most one row per recipient, task,
// kind and day, which the partial unique index enforces. notification_setting holds only the kinds
// someone switched off; a missing row means on.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { comment, task } from './app';
import { organization, user } from './auth';

/** Builds `column in ('a', 'b')` for a check constraint. Values are constants, never input. */
function oneOf(column: unknown, values: readonly string[]) {
  return sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`;
}

/**
 * What a notification is about. mention: a comment or note mentions the recipient. assigned: the
 * task was assigned to them. review: the task moved to In review and waits on them. agent_finished:
 * an agent acting for them moved the task to In review or Done. check_again and due: the task's
 * check-again day or due date is today (the daily job).
 */
export const NOTIFICATION_KINDS = [
  'mention',
  'assigned',
  'review',
  'agent_finished',
  'check_again',
  'due',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** The kinds the daily job writes; only these carry on_date. */
export const NOTIFICATION_DATE_KINDS = ['check_again', 'due'] as const;

/** The kinds that carry status_to: the status the task moved to. */
export const NOTIFICATION_STATUS_KINDS = ['review', 'agent_finished'] as const;

/** status_to of a review (in_review) or agent_finished (in_review or done) notification. */
export const NOTIFICATION_STATUSES_TO = ['in_review', 'done'] as const;
export type NotificationStatusTo = (typeof NOTIFICATION_STATUSES_TO)[number];

/** The switches a person has. dates covers check_again and due together. */
export const NOTIFICATION_SETTING_KINDS = [
  'mention',
  'assigned',
  'review',
  'agent_finished',
  'dates',
] as const;
export type NotificationSettingKind = (typeof NOTIFICATION_SETTING_KINDS)[number];

export const notification = pgTable(
  'notification',
  {
    id: uuid('id').default(sql`uuidv7()`).primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /** A person or an agent. */
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFICATION_KINDS }).notNull(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    /**
     * mention only: the comment or note. Comments are deleted softly, so this stays set and the
     * Inbox shows "Comment deleted"; it becomes null only if the row itself goes.
     */
    commentId: uuid('comment_id').references(() => comment.id, { onDelete: 'set null' }),
    /** Who made the change; null for the daily job and for moves a git host made. */
    actorId: uuid('actor_id').references(() => user.id, { onDelete: 'set null' }),
    /** The person an agent actor acts for; null when a person acted or there is no actor. */
    onBehalfOfId: uuid('on_behalf_of_id').references(() => user.id, { onDelete: 'set null' }),
    /** review and agent_finished: the status the task moved to. Null for the other kinds. */
    statusTo: text('status_to', { enum: NOTIFICATION_STATUSES_TO }),
    /** Why the system made the change, such as the request URL of a git move; null otherwise. */
    cause: text('cause'),
    /** check_again and due: the day the notification is about. Null for the other kinds. */
    onDate: date('on_date', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    /** Null while unread. */
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => [
    // The Inbox list: a recipient's rows in a workspace, newest first.
    index('notification_recipientId_workspaceId_createdAt_idx').on(
      table.recipientId,
      table.workspaceId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    // The unread count.
    index('notification_recipientId_workspaceId_unread_idx')
      .on(table.recipientId, table.workspaceId)
      .where(sql`${table.readAt} is null`),
    // A re-run of the daily job sends nothing twice.
    uniqueIndex('notification_recipientId_taskId_kind_onDate_unique')
      .on(table.recipientId, table.taskId, table.kind, table.onDate)
      .where(sql`${table.onDate} is not null`),
    // Pruning rows older than the retention period.
    index('notification_createdAt_idx').on(table.createdAt),
    // Deleting a task cascades here.
    index('notification_taskId_idx').on(table.taskId),
    check('notification_kind_check', oneOf(table.kind, NOTIFICATION_KINDS)),
    check(
      'notification_status_to_check',
      sql`(${table.statusTo} is null or ${oneOf(table.statusTo, NOTIFICATION_STATUSES_TO)}) and (${oneOf(table.kind, NOTIFICATION_STATUS_KINDS)}) = (${table.statusTo} is not null)`,
    ),
    check(
      'notification_on_date_check',
      sql`(${oneOf(table.kind, NOTIFICATION_DATE_KINDS)}) = (${table.onDate} is not null)`,
    ),
    check('notification_comment_check', sql`${table.commentId} is null or ${table.kind} = 'mention'`),
  ],
);

/** A notification kind someone switched off. Rows exist only for switched-off kinds (enabled false). */
export const notificationSetting = pgTable(
  'notification_setting',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFICATION_SETTING_KINDS }).notNull(),
    enabled: boolean('enabled').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.kind] }),
    check('notification_setting_kind_check', oneOf(table.kind, NOTIFICATION_SETTING_KINDS)),
  ],
);
