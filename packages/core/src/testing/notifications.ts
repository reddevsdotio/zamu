// Test helpers for M9 notifications: raw rows for read-side tests (grouping, paging, pruning) and
// a lookup of what a change wrote. Test-only. Raw rows skip the write rules on purpose; tests of
// the rules go through the services.
import { type Db, schema } from '@zamu/db';
import { and, asc, eq } from 'drizzle-orm';

export type NotificationRow = typeof schema.notification.$inferSelect;

/** Inserts a notification row. Kind defaults to mention, created_at to now. */
export async function createNotificationRow(
  db: Db,
  values: Partial<typeof schema.notification.$inferInsert> & {
    workspaceId: string;
    recipientId: string;
    taskId: string;
  },
): Promise<NotificationRow> {
  const [row] = await db
    .insert(schema.notification)
    .values({ kind: 'mention', ...values })
    .returning();
  if (!row) throw new Error('notification insert failed');
  return row;
}

/** A recipient's notification rows in a workspace, oldest first, optionally for one task. */
export async function notificationsOf(
  db: Db,
  workspaceId: string,
  recipientId: string,
  taskId?: string,
): Promise<NotificationRow[]> {
  const { notification } = schema;
  return db
    .select()
    .from(notification)
    .where(
      and(
        eq(notification.workspaceId, workspaceId),
        eq(notification.recipientId, recipientId),
        taskId ? eq(notification.taskId, taskId) : undefined,
      ),
    )
    .orderBy(asc(notification.createdAt), asc(notification.id));
}

/** Every notification row about a task, oldest first. */
export async function notificationsOfTask(db: Db, taskId: string): Promise<NotificationRow[]> {
  const { notification } = schema;
  return db
    .select()
    .from(notification)
    .where(eq(notification.taskId, taskId))
    .orderBy(asc(notification.createdAt), asc(notification.id));
}
