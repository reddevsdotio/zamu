// Application tables: projects, tasks, milestones, cycles, comments and activity.
// See section 5 "Domain model" of the M1 plan, section 5 "Domain model changes" of the M2 plan and
// section 5 "Domain model and behaviour" of the M3 plan (Backlog.md tables live in ./backlog),
// section 4 "Data model" of the M5 plan (labels, due dates, blockers and subtasks), and the M6 work
// record (acceptance criteria and done items in task_item, plan and final summary on task, notes as
// comments of kind note, and the machine and branch a CLI change came from), and M7 (the work branch,
// when a task closed, archiving, the merged-with-open-items flag, check-again days, the archive
// setting of a project, and the cause of activity rows a git host or a job wrote), and M8 (the plan
// link of a milestone and the wave of a task), and M12 (the priority level of a project and its position
// inside the level). Repository links and pull requests live in ./pull-requests; waves and gate
// results in ./waves.
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organization, user } from './auth';
import { wave } from './waves';

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Priority is stored as 0 to 4: none, low, medium, high, urgent. */
export const PRIORITY_MIN = 0;
export const PRIORITY_MAX = 4;

/** M12: a project's priority level is stored as 0 to 2: low, normal, high. Projects start at normal. */
export const PROJECT_PRIORITY_MIN = 0;
export const PROJECT_PRIORITY_MAX = 2;
export const PROJECT_PRIORITY_DEFAULT = 1;

export const ACTIVITY_TYPES = [
  'task.created',
  'task.updated',
  'cycle.ended',
  // M3. The project.* types have no task (task_id null).
  'task.hidden',
  'task.restored',
  'project.backlog_imported',
  'project.backlog_detached',
  // 0.6.0
  'project.backlog_webhook_secret_reissued',
  // M7: archiving by hand, by the nightly job or from Backlog.md's archive folder, and its reverse.
  'task.archived',
  'task.unarchived',
  // M7: a pull or merge request linked to the task or unlinked from it.
  'task.pull_request_linked',
  'task.pull_request_unlinked',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/**
 * Who wrote an activity row: the app (a person, an agent or the system), a Backlog.md refresh, or
 * (M7) a git host event about a pull or merge request.
 */
export const ACTIVITY_ORIGINS = ['app', 'backlog', 'git'] as const;
export type ActivityOrigin = (typeof ACTIVITY_ORIGINS)[number];

/**
 * task.key_suffix: the part after the number for Backlog.md subtasks, without the leading dot
 * (`1` for PAY-786.1, `1.2` for PAY-786.1.2). Each part 1 to 99999, no leading zeros.
 */
export const KEY_SUFFIX_SQL_PATTERN = '^[1-9][0-9]{0,4}(\\.[1-9][0-9]{0,4})*$';

/**
 * One entry of activity.changes. Field changes carry from and to; M6 work-record changes
 * (criterion.checked, doneItem.waived, ...) carry the item's number and text instead, plus their
 * own fields (see ActivityChange in @zamu/contracts).
 */
export interface ActivityChange {
  field: string;
  from?: unknown;
  to?: unknown;
  [key: string]: unknown;
}

/**
 * M7: activity.cause, why the system made a change: a pull or merge request event, or the archive
 * job. The contract shape (ActivityCause in @zamu/contracts) validates it on writes; the database
 * only stores it.
 */
export type StoredActivityCause =
  | {
      kind: 'pull_request';
      provider: string;
      number: number;
      url: string;
      title: string;
      event: string;
      by: string | null;
    }
  | { kind: 'archive'; afterDays: number };

/** M7: longest work branch kept on a task, in characters. */
export const WORK_BRANCH_MAX_LENGTH = 255;
/** M7: longest check-again reason, in characters. */
export const CHECK_AGAIN_REASON_MAX_LENGTH = 200;
/** M7: project.archive_after_days allows 1 to 365 days; null turns archiving off. */
export const ARCHIVE_AFTER_DAYS_MIN = 1;
export const ARCHIVE_AFTER_DAYS_MAX = 365;

/** M6: the two lists of a task's work record: acceptance criteria and definition-of-done items. */
export const TASK_ITEM_KINDS = ['criterion', 'done'] as const;
export type TaskItemKind = (typeof TASK_ITEM_KINDS)[number];

/** M6: an item is open until someone checks it or waives it with a reason. */
export const TASK_ITEM_STATES = ['open', 'checked', 'waived'] as const;
export type TaskItemState = (typeof TASK_ITEM_STATES)[number];

/** M6: app items are written in the app; backlog items come from a mirrored Backlog.md file. */
export const TASK_ITEM_SOURCES = ['app', 'backlog'] as const;
export type TaskItemSource = (typeof TASK_ITEM_SOURCES)[number];

/** M6: a note is a work note an agent or person writes while working; it shows quietly in the timeline. */
export const COMMENT_KINDS = ['comment', 'note'] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];

/** M5: label.color is one of the nine palette hues, --label-1 to --label-9. */
export const LABEL_COLOR_MIN = 1;
export const LABEL_COLOR_MAX = 9;
/** M5: longest label name in characters. */
export const LABEL_NAME_MAX_LENGTH = 40;
/** M5: app labels are created in the app; backlog labels come from Backlog.md files (name locked). */
export const LABEL_SOURCES = ['app', 'backlog'] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

export const MILESTONE_STATUSES = ['planned', 'active', 'completed'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

/** M8: longest milestone plan link (a URL or a file path), in characters. */
export const PLAN_URL_MAX_LENGTH = 2_000;

/** Longest cycle in days, both ends included. */
export const MAX_CYCLE_DAYS = 56;

export const taskStatus = pgEnum('task_status', TASK_STATUSES);
export const milestoneStatus = pgEnum('milestone_status', MILESTONE_STATUSES);

const id = () => uuid('id').default(sql`uuidv7()`).primaryKey();
const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

export const project = pgTable(
  'project',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /** 2 to 6 characters, A-Z and 0-9, starting with a letter. Unique per workspace. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** Next task number; taken with UPDATE ... RETURNING inside the task insert transaction. */
    nextTaskNumber: integer('next_task_number').default(1).notNull(),
    /** Turning a feature off hides it in the UI and API inputs; the data stays. */
    usesMilestones: boolean('uses_milestones').default(true).notNull(),
    usesCycles: boolean('uses_cycles').default(true).notNull(),
    /** Next cycle number; taken like nextTaskNumber, under the project row lock. */
    nextCycleNumber: integer('next_cycle_number').default(1).notNull(),
    /** Clone URL of the linked git repository, as entered. */
    repository: text('repository'),
    /** parseRepositoryUrl(repository).key: host/path in lowercase. Unique per workspace. */
    repositoryKey: text('repository_key'),
    /** M6: done items every new task of the project starts with, in order. Owners and admins edit them. */
    defaultDoneItems: jsonb('default_done_items').$type<string[]>().default([]).notNull(),
    /**
     * M7: Done and Canceled tasks are archived this many days after they closed; null is off. No
     * database default: upgraded projects stay off, and core gives new projects 14 days.
     */
    archiveAfterDays: smallint('archive_after_days'),
    /** M12: the priority level, PROJECT_PRIORITY_MIN to PROJECT_PRIORITY_MAX. Owners and admins set it. */
    priority: smallint('priority').default(PROJECT_PRIORITY_DEFAULT).notNull(),
    /**
     * M12: the project's place inside its level, 0 first. Null while the project is unranked, which
     * sorts after every ranked project of the level. Changing the level clears it.
     */
    priorityPosition: integer('priority_position'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('project_workspaceId_key_unique').on(table.workspaceId, table.key),
    uniqueIndex('project_workspaceId_repositoryKey_unique').on(table.workspaceId, table.repositoryKey),
    check('project_repository_check', sql`(${table.repository} is null) = (${table.repositoryKey} is null)`),
    check('project_key_check', sql`${table.key} ~ '^[A-Z][A-Z0-9]{1,5}$'`),
    check('project_next_task_number_check', sql`${table.nextTaskNumber} >= 1`),
    check('project_next_cycle_number_check', sql`${table.nextCycleNumber} >= 1`),
    check('project_default_done_items_check', sql`jsonb_typeof(${table.defaultDoneItems}) = 'array'`),
    check(
      'project_archive_after_days_check',
      sql`${table.archiveAfterDays} between ${sql.raw(String(ARCHIVE_AFTER_DAYS_MIN))} and ${sql.raw(String(ARCHIVE_AFTER_DAYS_MAX))}`,
    ),
    check(
      'project_priority_check',
      sql`${table.priority} between ${sql.raw(String(PROJECT_PRIORITY_MIN))} and ${sql.raw(String(PROJECT_PRIORITY_MAX))}`,
    ),
    check('project_priority_position_check', sql`${table.priorityPosition} >= 0`),
  ],
);

export const milestone = pgTable(
  'milestone',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** 1 to 100 characters, unique per project ignoring case. */
    name: text('name').notNull(),
    /** Markdown. */
    description: text('description'),
    /** Calendar date, no time zone. */
    targetDate: date('target_date', { mode: 'string' }),
    status: milestoneStatus('status').default('planned').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** M3: the Backlog.md milestone id (m-3), or the name for legacy config milestones. */
    backlogId: text('backlog_id'),
    /** M3: set while the milestone's file is gone from the default branch. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    /**
     * M8: where the plan for the milestone lives: a web address or a file path, as typed (one line).
     * Not a Backlog.md field, so mirrored milestones may have one too. Null when none.
     */
    planUrl: text('plan_url'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('milestone_projectId_name_unique').on(table.projectId, sql`lower(${table.name})`),
    index('milestone_projectId_backlogId_idx').on(table.projectId, table.backlogId),
    // 0.6.0: the dashboard project rows' next milestone (open milestones of a project by date).
    index('milestone_projectId_status_targetDate_idx').on(table.projectId, table.status, table.targetDate),
    check('milestone_name_check', sql`char_length(${table.name}) between 1 and 100`),
    check(
      'milestone_plan_url_check',
      sql`char_length(${table.planUrl}) between 1 and ${sql.raw(String(PLAN_URL_MAX_LENGTH))} and ${table.planUrl} !~ '[\\r\\n]'`,
    ),
  ],
);

export const cycle = pgTable(
  'cycle',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** Per-project counter from project.next_cycle_number: Cycle 12. */
    number: integer('number').notNull(),
    name: text('name'),
    /** First day, included. */
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    /** Last day, included. The cycle ends at midnight after it, in APP_TIME_ZONE. */
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    /** Set when the cycle ends, by hand or by the hourly job. State is derived from it and the dates. */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /** Who ended the cycle; null when the hourly job did (or while it runs). */
    endedById: uuid('ended_by_id').references(() => user.id, { onDelete: 'restrict' }),
    // Summary written when the cycle ends; null before.
    scopeCount: integer('scope_count'),
    completedCount: integer('completed_count'),
    rolledOverCount: integer('rolled_over_count'),
    canceledCount: integer('canceled_count'),
    addedAfterStartCount: integer('added_after_start_count'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('cycle_projectId_number_unique').on(table.projectId, table.number),
    check('cycle_number_check', sql`${table.number} >= 1`),
    check(
      'cycle_dates_check',
      sql`${table.endsOn} >= ${table.startsOn} and ${table.endsOn} - ${table.startsOn} < ${sql.raw(String(MAX_CYCLE_DAYS))}`,
    ),
  ],
);

export const task = pgTable(
  'task',
  {
    id: id(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /**
     * Per-project counter; the task key is `${project.key}-${number}`, plus `.${keySuffix}` when
     * set. Mirrored tasks take the Backlog.md number.
     */
    number: integer('number').notNull(),
    /** M3: Backlog.md subtask suffix without the leading dot (`1`, `1.2`); null for every other task. */
    keySuffix: text('key_suffix'),
    /** M3: the Backlog.md id in uppercase without zero padding (BACK-786.1); kept after detach. */
    backlogId: text('backlog_id'),
    /** M3: the read-only Backlog.md block (fields the app has no column for). */
    backlogData: jsonb('backlog_data').$type<Record<string, unknown>>(),
    /** M3: set while the task's file is gone from the default branch. Hidden tasks stay out of lists. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    title: text('title').notNull(),
    /** Markdown. */
    description: text('description'),
    status: taskStatus('status').default('todo').notNull(),
    priority: smallint('priority').default(0).notNull(),
    assigneeId: uuid('assignee_id').references(() => user.id, { onDelete: 'set null' }),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** The responsible human when an agent created the task, otherwise null. */
    createdOnBehalfOfId: uuid('created_on_behalf_of_id').references(() => user.id, {
      onDelete: 'restrict',
    }),
    milestoneId: uuid('milestone_id').references((): AnyPgColumn => milestone.id, { onDelete: 'set null' }),
    cycleId: uuid('cycle_id').references((): AnyPgColumn => cycle.id, { onDelete: 'set null' }),
    /** Set whenever cycle_id changes. Later than the start of starts_on means "added after start". */
    cycleAddedAt: timestamp('cycle_added_at', { withTimezone: true }),
    /**
     * Position inside the task's status column on the board, ascending. Core sets it explicitly
     * (new tasks: column minimum - 1; moves: midpoint of the neighbours). The default only keeps
     * raw inserts (seeds, tests) valid.
     */
    rank: doublePrecision('rank').default(0).notNull(),
    /** M5: optional due day, no time or zone. Overdue is judged in APP_TIME_ZONE, open tasks only. */
    dueDate: date('due_date', { mode: 'string' }),
    /**
     * M5: the parent task for subtasks. One level, same project: core enforces both (a parent has
     * no parent itself). Deleting the parent turns its subtasks into top-level tasks.
     */
    parentId: uuid('parent_id').references((): AnyPgColumn => task.id, { onDelete: 'set null' }),
    /**
     * M6: the implementation plan, Markdown; null when none. Who wrote it and when comes from the
     * latest activity change of the field.
     */
    plan: text('plan'),
    /** M6: the final summary, Markdown; null when none. Author and time come from activity, like plan. */
    finalSummary: text('final_summary'),
    /**
     * M7: the git branch the task was started on, from the CLI's x-zamu-branch on a move to In
     * progress or In review (never the default branch). Requests with this head branch link to it.
     */
    workBranch: text('work_branch'),
    /** M7: when the task entered Done or Canceled; null while open. The archive job counts from it. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** M7: set while archived. Archived tasks are read-only and stay out of lists, boards and Home. */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** M7: who archived it; null for the nightly job and Backlog.md's archive folder. */
    archivedById: uuid('archived_by_id').references(() => user.id, { onDelete: 'restrict' }),
    /**
     * M7: a merge moved the task to Done while criteria or done items were open. Home lists it until
     * the items are settled; reopening the task clears it.
     */
    mergedDoneAt: timestamp('merged_done_at', { withTimezone: true }),
    /** M7: the day to look at the task again, with its reason. Both set or both null. */
    checkAgainOn: date('check_again_on', { mode: 'string' }),
    checkAgainReason: text('check_again_reason'),
    /**
     * M8: the wave of the task's milestone it belongs to; null when in no wave. Core keeps it inside
     * the task's milestone (leaving the milestone clears it). Removing the wave clears it.
     */
    waveId: uuid('wave_id').references((): AnyPgColumn => wave.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // NULLS NOT DISTINCT: tasks without a suffix keep the M1 rule of one task per number.
    unique('task_projectId_number_keySuffix_unique')
      .on(table.projectId, table.number, table.keySuffix)
      .nullsNotDistinct(),
    index('task_projectId_status_idx').on(table.projectId, table.status),
    index('task_projectId_backlogId_idx').on(table.projectId, table.backlogId),
    index('task_projectId_hidden_idx').on(table.projectId).where(sql`${table.hiddenAt} is not null`),
    index('task_projectId_status_rank_idx').on(table.projectId, table.status, table.rank),
    index('task_assigneeId_idx').on(table.assigneeId),
    index('task_milestoneId_idx').on(table.milestoneId),
    index('task_cycleId_idx').on(table.cycleId),
    // M5: due-date filters and sorts, and Home's overdue and due-soon groups.
    index('task_projectId_dueDate_idx')
      .on(table.projectId, table.dueDate)
      .where(sql`${table.dueDate} is not null`),
    // M5: subtasks of a parent, and the top-level filter.
    index('task_parentId_idx').on(table.parentId),
    check('task_parent_check', sql`${table.parentId} <> ${table.id}`),
    check('task_priority_check', sql`${table.priority} between 0 and 4`),
    check('task_number_check', sql`${table.number} >= 1`),
    check('task_key_suffix_check', sql`${table.keySuffix} ~ ${sql.raw(`'${KEY_SUFFIX_SQL_PATTERN}'`)}`),
    // M7: the nightly archive job (closed tasks of a project by when they closed).
    index('task_projectId_status_closedAt_idx')
      .on(table.projectId, table.status, table.closedAt)
      .where(sql`${table.archivedAt} is null and ${table.status} in ('done', 'canceled')`),
    // M7: Home's check-again group and the Waiting and Ready to check filters.
    index('task_assigneeId_checkAgainOn_idx')
      .on(table.assigneeId, table.checkAgainOn)
      .where(sql`${table.checkAgainOn} is not null`),
    // M7: Home's merged-with-open-items group.
    index('task_projectId_mergedDone_idx').on(table.projectId).where(sql`${table.mergedDoneAt} is not null`),
    // M7: tasks a request links by its head branch.
    index('task_projectId_workBranch_idx')
      .on(table.projectId, table.workBranch)
      .where(sql`${table.workBranch} is not null`),
    // M7: the Archived filter.
    index('task_projectId_archived_idx').on(table.projectId).where(sql`${table.archivedAt} is not null`),
    // M8: the tasks of a wave.
    index('task_waveId_idx').on(table.waveId).where(sql`${table.waveId} is not null`),
    check(
      'task_work_branch_check',
      sql`char_length(${table.workBranch}) between 1 and ${sql.raw(String(WORK_BRANCH_MAX_LENGTH))}`,
    ),
    check('task_archived_check', sql`${table.archivedAt} is not null or ${table.archivedById} is null`),
    check(
      'task_check_again_check',
      sql`(${table.checkAgainOn} is null and ${table.checkAgainReason} is null) or (${table.checkAgainOn} is not null and ${table.checkAgainReason} is not null and char_length(${table.checkAgainReason}) between 1 and ${sql.raw(String(CHECK_AGAIN_REASON_MAX_LENGTH))})`,
    ),
  ],
);

/**
 * M5: a project's labels. Created on use (a task write naming a label that does not exist yet) or
 * in project settings. Names are unique per project ignoring case. Mirrored projects get labels
 * from the files with source backlog: their name is locked, their colour stays editable.
 */
export const label = pgTable(
  'label',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** 1 to 40 characters, as typed (trimmed). */
    name: text('name').notNull(),
    /** Palette hue 1 to 9 (--label-1 to --label-9). Core picks the least used one for new labels. */
    color: smallint('color').notNull(),
    source: text('source', { enum: LABEL_SOURCES }).default('app').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('label_projectId_name_unique').on(table.projectId, sql`lower(${table.name})`),
    check(
      'label_name_check',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(LABEL_NAME_MAX_LENGTH))}`,
    ),
    check(
      'label_color_check',
      sql`${table.color} between ${sql.raw(String(LABEL_COLOR_MIN))} and ${sql.raw(String(LABEL_COLOR_MAX))}`,
    ),
    check('label_source_check', sql`${table.source} in ('app', 'backlog')`),
  ],
);

/** M5: labels on tasks. Core keeps both sides in the same project. */
export const taskLabel = pgTable(
  'task_label',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .notNull()
      .references(() => label.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.labelId] }),
    // Usage counts, the label filter and deletes.
    index('task_label_labelId_idx').on(table.labelId),
  ],
);

/**
 * M5: "blocked by" links. task_id waits on blocker_id. Same project and no loops: core enforces
 * both, the loop check under the project lock. A task is blocked while any blocker is open.
 */
export const taskDependency = pgTable(
  'task_dependency',
  {
    /** The blocked task. */
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    /** The task it waits on. */
    blockerId: uuid('blocker_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.blockerId] }),
    // The reverse direction ("Blocks ...") and the loop check.
    index('task_dependency_blockerId_idx').on(table.blockerId),
    check('task_dependency_self_check', sql`${table.taskId} <> ${table.blockerId}`),
  ],
);

/**
 * M6: one acceptance criterion (kind criterion) or definition-of-done item (kind done) of a task.
 * An item's number is its position, counted from 1 per task and kind, as in Backlog.md; core
 * renumbers after removes and moves. The unique constraint on (task_id, kind, position) is
 * DEFERRABLE INITIALLY DEFERRED (set by hand in the m6_work_record migration: Drizzle has no
 * builder for it), so a renumbering inside one transaction may pass through duplicates. Mirrored
 * tasks get backlog items from their file; core refuses app writes to them.
 */
export const taskItem = pgTable(
  'task_item',
  {
    id: id(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: TASK_ITEM_KINDS }).notNull(),
    /** 1-based, contiguous per task and kind. */
    position: integer('position').notNull(),
    /** One line. Core limits it to 500 characters on writes; file items are stored as read. */
    text: text('text').notNull(),
    state: text('state', { enum: TASK_ITEM_STATES }).default('open').notNull(),
    /** Required while waived, null otherwise. */
    waivedReason: text('waived_reason'),
    /** Who waived it; null when not waived (or when a waiver came in without a member). */
    waivedById: uuid('waived_by_id').references(() => user.id, { onDelete: 'restrict' }),
    source: text('source', { enum: TASK_ITEM_SOURCES }).default('app').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // Also the index for reading a task's lists in order.
    unique('task_item_taskId_kind_position_unique').on(table.taskId, table.kind, table.position),
    check('task_item_kind_check', sql`${table.kind} in ('criterion', 'done')`),
    check('task_item_state_check', sql`${table.state} in ('open', 'checked', 'waived')`),
    check('task_item_source_check', sql`${table.source} in ('app', 'backlog')`),
    check('task_item_position_check', sql`${table.position} >= 1`),
    check('task_item_text_check', sql`${table.text} <> '' and ${table.text} !~ '[\\r\\n]'`),
    check(
      'task_item_waived_check',
      sql`(${table.state} = 'waived') = (${table.waivedReason} is not null) and (${table.state} = 'waived' or ${table.waivedById} is null)`,
    ),
  ],
);

export const activity = pgTable(
  'activity',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** Null for project-level events (project.backlog_imported, project.backlog_detached). */
    taskId: uuid('task_id').references(() => task.id, { onDelete: 'cascade' }),
    /**
     * Null means the system: the hourly job that ends cycles or the archive job (origin app, shown as
     * Zamu), a Backlog.md refresh (origin backlog), or a request event (origin git, shown as the host).
     */
    actorId: uuid('actor_id').references(() => user.id, { onDelete: 'restrict' }),
    /** The agent's responsible human; null when a person acted. */
    onBehalfOfId: uuid('on_behalf_of_id').references(() => user.id, { onDelete: 'restrict' }),
    type: text('type', { enum: ACTIVITY_TYPES }).notNull(),
    changes: jsonb('changes').$type<ActivityChange[]>().default([]).notNull(),
    /** M3: app for everything written in the app, backlog for rows a Backlog.md refresh wrote. */
    origin: text('origin', { enum: ACTIVITY_ORIGINS }).default('app').notNull(),
    /** M3: the commit hash a Backlog.md refresh read, or (M7) the request URL for git rows; null for app rows. */
    originRef: text('origin_ref'),
    /** M6: the machine the change came from (the CLI's x-zamu-machine header); null otherwise. */
    machine: text('machine'),
    /** M6: the git branch the CLI ran on (x-zamu-branch); null otherwise. */
    branch: text('branch'),
    /**
     * M7: why the system made the change: a request event (origin git, origin_ref the request URL)
     * or the archive job. Null for changes people and agents make.
     */
    cause: jsonb('cause').$type<StoredActivityCause>(),
    createdAt: createdAt(),
  },
  (table) => [
    index('activity_taskId_createdAt_idx').on(table.taskId, table.createdAt),
    index('activity_projectId_createdAt_idx').on(table.projectId, table.createdAt),
    // 0.6.0: the dashboard agents strip (an agent's newest activity).
    index('activity_actorId_createdAt_idx').on(table.actorId, table.createdAt),
    check('activity_origin_check', sql`${table.origin} in ('app', 'backlog', 'git')`),
  ],
);

/** One row per unfinished task when a cycle ends. The completed cycle page reads them. */
export const cycleRollover = pgTable(
  'cycle_rollover',
  {
    cycleId: uuid('cycle_id')
      .notNull()
      .references(() => cycle.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    /** The cycle the task moved to; null when the caller chose "No cycle". */
    toCycleId: uuid('to_cycle_id').references(() => cycle.id, { onDelete: 'set null' }),
    statusAtEnd: taskStatus('status_at_end').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.cycleId, table.taskId] }),
    index('cycle_rollover_taskId_idx').on(table.taskId),
  ],
);

export const comment = pgTable(
  'comment',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** The agent's responsible human when an agent wrote it; null for people. */
    onBehalfOfId: uuid('on_behalf_of_id').references(() => user.id, { onDelete: 'restrict' }),
    /** Markdown, mentions as [@Name](mention:<userId>). Null once deleted. */
    body: text('body'),
    /** M6: comment, or note (a work note). Notes notify only the people they mention. */
    kind: text('kind', { enum: COMMENT_KINDS }).default('comment').notNull(),
    /** M6: the machine the CLI ran on (x-zamu-machine); null otherwise. */
    machine: text('machine'),
    /** M6: the git branch the CLI ran on (x-zamu-branch); null otherwise. */
    branch: text('branch'),
    createdAt: createdAt(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    /** Soft delete: body becomes null and the timeline shows a placeholder. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('comment_taskId_createdAt_idx').on(table.taskId, table.createdAt),
    // 0.6.0: the dashboard agents strip (an agent's newest comment).
    index('comment_authorId_createdAt_idx').on(table.authorId, table.createdAt),
    check('comment_body_check', sql`(${table.body} is null) = (${table.deletedAt} is not null)`),
    check('comment_kind_check', sql`${table.kind} in ('comment', 'note')`),
  ],
);

/** Who a comment mentions. Rewritten on edit; kept for later notifications. */
export const commentMention = pgTable(
  'comment_mention',
  {
    commentId: uuid('comment_id')
      .notNull()
      .references(() => comment.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.commentId, table.userId] }),
    index('comment_mention_userId_idx').on(table.userId),
  ],
);
