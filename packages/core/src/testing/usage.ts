// Test helpers for usage events (M11): raw rows for read-side tests (the export, the life cycle
// counts, the summary, the prune), and a lookup of what was recorded. Test-only. Raw rows skip the
// recorder's checks; tests of those go through the recorder.
import { type Db, schema } from '@zamu/db';
import { asc, eq } from 'drizzle-orm';

export type UsageEventRow = typeof schema.usageEvent.$inferSelect;

/** Inserts a usage event. Defaults to a REST call of tasks.get by the CLI, now. */
export async function createUsageEventRow(
  db: Db,
  values: Partial<typeof schema.usageEvent.$inferInsert> & { workspaceId: string },
): Promise<UsageEventRow> {
  const [row] = await db
    .insert(schema.usageEvent)
    .values({
      kind: 'api',
      name: 'tasks.get',
      client: 'cli',
      occurredAt: new Date(),
      props: { transport: 'rest', method: 'GET' },
      ...values,
    })
    .returning();
  if (!row) throw new Error('usage event insert failed');
  return row;
}

/** A workspace's stored events, oldest first. */
export async function usageEventsOf(db: Db, workspaceId: string): Promise<UsageEventRow[]> {
  const { usageEvent } = schema;
  return db
    .select()
    .from(usageEvent)
    .where(eq(usageEvent.workspaceId, workspaceId))
    .orderBy(asc(usageEvent.occurredAt), asc(usageEvent.id));
}
