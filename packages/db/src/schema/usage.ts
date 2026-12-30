// M11 table: usage events. One row per page view, interface event, API call or CLI command, written
// in batches by core's recorder while USAGE_ANALYTICS is on, and deleted after 180 days. No column
// holds content: a row carries names from fixed lists, keys, codes, numbers and who did it. Project
// and task keys are text as the request named them, so recording needs no lookup and a deleted task
// keeps its events.
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organization, user } from './auth';

/** view: a page. ui: a part of a page. api: an API call or server function. cli: a zamu command. */
export const USAGE_EVENT_KINDS = ['view', 'ui', 'api', 'cli'] as const;
export type UsageEventKind = (typeof USAGE_EVENT_KINDS)[number];

/** What sent the event. other: an API key used by something that is not the zamu CLI. */
export const USAGE_EVENT_CLIENTS = ['browser', 'desktop', 'cli', 'other'] as const;
export type UsageEventClient = (typeof USAGE_EVENT_CLIENTS)[number];

export const usageEvent = pgTable(
  'usage_event',
  {
    id: uuid('id').default(sql`uuidv7()`).primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: USAGE_EVENT_KINDS }).notNull(),
    /** view: the route pattern. ui: the event name. api: the procedure. cli: the command path. */
    name: text('name').notNull(),
    /** When it happened: the server's time for api, the client's (within limits) for the others. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    /** A person or an agent. Null once the account is gone. */
    actorId: uuid('actor_id').references(() => user.id, { onDelete: 'set null' }),
    /** The person an agent acted for; null when a person acted. */
    onBehalfOfId: uuid('on_behalf_of_id').references(() => user.id, { onDelete: 'set null' }),
    client: text('client', { enum: USAGE_EVENT_CLIENTS }).notNull(),
    clientVersion: text('client_version'),
    /** The route pattern of the page an API call or interface event came from. Never a URL. */
    route: text('route'),
    projectKey: text('project_key'),
    taskKey: text('task_key'),
    /** The HTTP status (api) or the exit code (cli). */
    status: integer('status'),
    /** The problem code or CLI error code of a refusal. */
    code: text('code'),
    /** Load time (view), handler time (api) or run time (cli). */
    durationMs: integer('duration_ms'),
    /** What the CLI sent in x-zamu-machine and x-zamu-branch. */
    machine: text('machine'),
    branch: text('branch'),
    /** Fixed keys per kind: usagePropsSchemas in @zamu/contracts. */
    props: jsonb('props').$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    // The export: a workspace's events in time order.
    index('usage_event_workspaceId_occurredAt_id_idx').on(table.workspaceId, table.occurredAt, table.id),
    // The summary: one kind, grouped by name.
    index('usage_event_workspaceId_kind_name_occurredAt_idx').on(
      table.workspaceId,
      table.kind,
      table.name,
      table.occurredAt,
    ),
    // The life cycle report: what happened on a task in an interval.
    index('usage_event_workspaceId_taskKey_occurredAt_idx').on(
      table.workspaceId,
      table.taskKey,
      table.occurredAt,
    ),
    // Pruning events older than the retention period.
    index('usage_event_occurredAt_idx').on(table.occurredAt),
    check('usage_event_kind_check', sql`${table.kind} in ('view', 'ui', 'api', 'cli')`),
    check('usage_event_client_check', sql`${table.client} in ('browser', 'desktop', 'cli', 'other')`),
  ],
);
