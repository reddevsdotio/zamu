import { z } from 'zod';
import {
  ApiKeyScope,
  BacklogMappings,
  CommentKind,
  DashboardScope,
  HomeTab,
  MAX_COMMENT_LENGTH,
  MAX_WORK_ITEM_LENGTH,
  MAX_WORK_ITEMS,
  MAX_WORK_TEXT_LENGTH,
  NotificationSettings,
  TimelineFilter,
  WorkItemNumber,
} from './entities';
import {
  ArchiveAfterDays,
  AuthId,
  BacklogMode,
  CalendarDate,
  CommentId,
  CycleNumber,
  CycleSelector,
  CycleState,
  cycleLengthDays,
  DEFAULT_INBOX_LIMIT,
  DRIFT_KINDS,
  GateResultState,
  GitConnectionId,
  GitProvider,
  InboxTab,
  LabelColor,
  LabelId,
  MAX_CHECK_AGAIN_REASON_LENGTH,
  MAX_CYCLE_DAYS,
  MAX_GATE_DESCRIPTION_LENGTH,
  MAX_GATE_NOTE_LENGTH,
  MAX_INBOX_LIMIT,
  MAX_LABEL_NAME_LENGTH,
  MAX_MARK_NOTIFICATIONS,
  MAX_PLAN_URL_LENGTH,
  MAX_WAVE_NAME_LENGTH,
  MilestoneId,
  MilestoneStatus,
  NotificationId,
  Priority,
  ProjectKeyInput,
  ProjectPriority,
  TaskKeyInput,
  TaskRefInput,
  TaskStatus,
  Theme,
  UserId,
  WaveId,
  WorkspaceSlugInput,
} from './primitives';
import { MAX_REPOSITORY_URL_LENGTH, parseRepositoryUrl, REPOSITORY_URL_HINT } from './repository';

// Input schemas. Every entry point (API, server functions, CLI) parses with these.
// Use z.input<> for what a caller may send and z.output<> (the exported types) for the parsed value.

/**
 * Accepts one value or a list, always yields a de-duplicated list. Query strings carry either form.
 * Items may be numbers too (cycle numbers): they de-duplicate by value.
 */
function oneOrMany<T extends z.ZodType<string | number>>(item: T, error?: string) {
  return z
    .union([z.array(item).min(1), item], error ? { error } : undefined)
    .transform((value): z.output<T>[] => [...new Set(Array.isArray(value) ? value : [value])]);
}

/** At least one of the listed fields must be present. */
function requireOneOf<K extends string>(fields: readonly K[]) {
  return (value: Partial<Record<K, unknown>>) => fields.some((field) => value[field] !== undefined);
}

// ---------------------------------------------------------------------------
// Shared fields
// ---------------------------------------------------------------------------

export const ProjectName = z.string().trim().min(1, 'Name is required').max(100);
export const ProjectDescription = z.string().trim().max(2_000);
/** A clone URL (HTTPS or SSH), or '' for none. */
export const ProjectRepository = z
  .string()
  .trim()
  .max(MAX_REPOSITORY_URL_LENGTH)
  .refine((value) => value === '' || parseRepositoryUrl(value) !== null, REPOSITORY_URL_HINT);
export const TaskTitle = z.string().trim().min(1, 'Title is required').max(300);
/** Markdown. Not trimmed: leading indentation can be meaningful. */
export const TaskDescription = z.string().max(100_000);

/** `me` assigns the caller. Any other value is a user id. */
export const ASSIGNEE_ME = 'me';
export const AssigneeInput = z.union([z.literal(ASSIGNEE_ME), UserId]);

/** Filter value for tasks without an assignee, a milestone or a cycle. */
export const FILTER_NONE = 'none';

/**
 * One task list assignee filter value: the caller (`me`), any agent (`agents`), nobody (`none`,
 * M5), or a user id. ListTasksInput.assignee takes one or several; a task matches any of them.
 */
export const ASSIGNEE_AGENTS = 'agents';
export const AssigneeFilter = z.union(
  [z.literal(ASSIGNEE_ME), z.literal(ASSIGNEE_AGENTS), z.literal(FILTER_NONE), UserId],
  { error: 'Use me, agents, none or a user id' },
);

/** One task list milestone filter value: a milestone id, or `none` for tasks without one. */
export const MilestoneFilter = z.union([z.literal(FILTER_NONE), MilestoneId]);

/** One task list cycle filter value: a cycle number, `current`, `next`, or `none` for tasks without one. */
export const CycleFilter = z.union([z.literal(FILTER_NONE), CycleSelector], {
  error: 'Use a cycle number, current, next or none',
});

/** Sets a task's cycle: a number, `current` or `next`. Completed cycles are rejected by core. */
export const CycleInput = CycleSelector;

/**
 * Board position inside the target status column: right before or right after another task of
 * that column. Exactly one of the two.
 */
export const TaskPosition = z.union(
  [z.strictObject({ before: TaskKeyInput }), z.strictObject({ after: TaskKeyInput })],
  { error: 'Give exactly one of before or after' },
);
export type TaskPosition = z.output<typeof TaskPosition>;

/**
 * M3: tasks whose Backlog.md file is gone are hidden. Lists leave them out unless asked: `only`
 * lists just them, `include` lists them with the rest.
 */
export const HIDDEN_FILTERS = ['only', 'include'] as const;
export const HiddenFilter = z.enum(HIDDEN_FILTERS);
export type HiddenFilter = z.infer<typeof HiddenFilter>;

/**
 * M7: archived tasks. Lists leave them out unless asked (exclude, the default): `include` lists
 * them with the rest, `only` lists just them.
 */
export const ARCHIVED_FILTERS = ['exclude', 'include', 'only'] as const;
export const ArchivedFilter = z.enum(ARCHIVED_FILTERS);
export type ArchivedFilter = z.infer<typeof ArchivedFilter>;
export const DEFAULT_ARCHIVED_FILTER = 'exclude' satisfies ArchivedFilter;

/**
 * M7: check-again days. waiting: the day is after today. ready: the day is today or past (Ready to
 * check). set: any day. none: no day. Today is in APP_TIME_ZONE.
 */
export const CHECK_AGAIN_FILTERS = ['waiting', 'ready', 'set', 'none'] as const;
export const CheckAgainFilter = z.enum(CHECK_AGAIN_FILTERS);
export type CheckAgainFilter = z.infer<typeof CheckAgainFilter>;

/** M10: a status-drift filter value: one kind, or `any` for every task that drifts. */
export const DRIFT_ANY = 'any';
export const DRIFT_FILTERS = [DRIFT_ANY, ...DRIFT_KINDS] as const;
export const DriftFilter = z.enum(DRIFT_FILTERS);
export type DriftFilter = z.infer<typeof DriftFilter>;

/** M10: shortest ListTasksInput.text, in characters. */
export const MIN_SEARCH_TEXT_LENGTH = 2;

export const TASK_LIST_ORDERS = ['list', 'board'] as const;
/** list: status, the order across projects (M12), updated desc. board: status, then rank. */
export const TaskListOrder = z.enum(TASK_LIST_ORDERS);
export type TaskListOrder = z.infer<typeof TaskListOrder>;

/**
 * A yes/no filter. Query strings carry it as text, so `true` and `false` are accepted too (and
 * nothing else: z.coerce.boolean would read "false" as true).
 */
export const QueryBoolean = z.union(
  [z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')],
  {
    error: 'Use true or false',
  },
);

/**
 * M5 due-date filter. overdue: open tasks due before today. soon: open tasks due today or within
 * DUE_SOON_DAYS after it. none: no due date. set: any due date. Today is in APP_TIME_ZONE.
 */
export const DUE_FILTERS = ['overdue', 'soon', 'none', 'set'] as const;
export const DueFilter = z.enum(DUE_FILTERS);
export type DueFilter = z.infer<typeof DueFilter>;

/**
 * M5 orderings ("Order by" in display options). priority: the order across projects (M12). due: soonest first, none
 * last. updated and created: newest first. manual: board rank. Ties fall back to the last update,
 * then the id. See ListTasksInput.sort.
 */
export const TASK_SORTS = ['priority', 'due', 'updated', 'created', 'manual'] as const;
export const TaskSort = z.enum(TASK_SORTS);
export type TaskSort = z.infer<typeof TaskSort>;

/** M5: most labels on one task, and most blockers added in one write. */
export const MAX_TASK_LABELS = 20;
export const MAX_TASK_BLOCKERS = 50;
/** M5: most tasks one POST /tasks/bulk changes. */
export const MAX_BULK_TASKS = 100;

export const DEFAULT_TASK_STATUS = 'todo' satisfies TaskStatus;
export const DEFAULT_TASK_PRIORITY = 'none' satisfies Priority;
export const DEFAULT_TASK_LIST_LIMIT = 50;
export const MAX_TASK_LIST_LIMIT = 200;

// ---------------------------------------------------------------------------
// Labels (M5)
// ---------------------------------------------------------------------------

/** A label name as typed: trimmed, 1 to 40 characters. Matched ignoring case. */
export const LabelName = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(MAX_LABEL_NAME_LENGTH, `Keep label names to ${MAX_LABEL_NAME_LENGTH} characters or fewer`);

/**
 * Labels of a task write, by name. Names that don't exist in the task's project are created (with
 * a colour the app picks). Repeats that differ only in case collapse to the first.
 */
export const LabelNames = z
  .array(LabelName)
  .max(MAX_TASK_LABELS, `Use ${MAX_TASK_LABELS} labels or fewer`)
  .transform((names) => {
    const seen = new Set<string>();
    return names.filter((name) => {
      const folded = name.toLowerCase();
      if (seen.has(folded)) return false;
      seen.add(folded);
      return true;
    });
  });

/** Task keys of a write (blockers), de-duplicated. Same project as the task; core checks. */
const TaskKeyList = z
  .array(TaskKeyInput)
  .max(MAX_TASK_BLOCKERS, `Use ${MAX_TASK_BLOCKERS} tasks or fewer`)
  .transform((keys) => [...new Set(keys)]);

// ---------------------------------------------------------------------------
// Work record (M6)
// ---------------------------------------------------------------------------

/** One line of text, trimmed, 1 to MAX_WORK_ITEM_LENGTH characters. */
function oneLine(required: string) {
  return z
    .string()
    .trim()
    .min(1, required)
    .max(MAX_WORK_ITEM_LENGTH, `Keep it to ${MAX_WORK_ITEM_LENGTH} characters or fewer`)
    .refine((value) => !/[\r\n]/.test(value), 'Keep it on one line');
}

/** A criterion or done item as typed: one line, trimmed, 1 to 500 characters. */
export const WorkItemText = oneLine('Write the item first');

/** Why an item is waived: one line, trimmed, 1 to 500 characters. */
export const WaiveReason = oneLine('Give a reason');

/** A new list of items (create, project defaults): at most MAX_WORK_ITEMS. */
export const WorkItemTexts = z
  .array(WorkItemText)
  .max(MAX_WORK_ITEMS, `Use ${MAX_WORK_ITEMS} items or fewer`);

/** The plan or the final summary: Markdown, not trimmed (like descriptions), up to 50,000 characters. */
export const WorkText = z
  .string()
  .max(MAX_WORK_TEXT_LENGTH, `Keep it under ${MAX_WORK_TEXT_LENGTH.toLocaleString('en-US')} characters`);

/** Item numbers of one operation, de-duplicated. */
const WorkItemNumbers = z
  .array(WorkItemNumber)
  .max(MAX_WORK_ITEMS, `Use ${MAX_WORK_ITEMS} items or fewer`)
  .transform((numbers) => [...new Set(numbers)]);

export const WorkItemWaive = z.object({ number: WorkItemNumber, reason: WaiveReason });
export type WorkItemWaive = z.output<typeof WorkItemWaive>;

export const WorkItemEdit = z.object({ number: WorkItemNumber, text: WorkItemText });
export type WorkItemEdit = z.output<typeof WorkItemEdit>;

export const WorkItemMove = z.object({ from: WorkItemNumber, to: WorkItemNumber });
export type WorkItemMove = z.output<typeof WorkItemMove>;

/** The item operations of one list on PATCH /tasks/{key}, named after the list (Criteria, DoneItems). */
const ITEM_OPERATION_NAMES = [
  'add',
  'check',
  'uncheck',
  'waive',
  'unwaive',
  'edit',
  'move',
  'remove',
] as const;
export const CRITERIA_OPERATION_FIELDS = ITEM_OPERATION_NAMES.map((name) => `${name}Criteria` as const);
export const DONE_ITEM_OPERATION_FIELDS = ITEM_OPERATION_NAMES.map((name) => `${name}DoneItems` as const);

const itemOperationShape = {
  add: WorkItemTexts.optional(),
  check: WorkItemNumbers.optional(),
  uncheck: WorkItemNumbers.optional(),
  waive: z.array(WorkItemWaive).max(MAX_WORK_ITEMS).optional(),
  unwaive: WorkItemNumbers.optional(),
  edit: z.array(WorkItemEdit).max(MAX_WORK_ITEMS).optional(),
  move: z.array(WorkItemMove).max(MAX_WORK_ITEMS).optional(),
  remove: WorkItemNumbers.optional(),
};

type ItemOperations = {
  [K in keyof typeof itemOperationShape]?: z.output<(typeof itemOperationShape)[K]>;
};

/** Refuses one request that both sets and clears the same item, or edits one item twice. */
function checkItemOperations(list: string, ops: ItemOperations, ctx: z.RefinementCtx) {
  const field = (name: string) => `${name}${list}`;
  const clash = (left: number[] | undefined, right: number[] | undefined, path: string, message: string) => {
    const other = new Set(right ?? []);
    for (const number of left ?? []) {
      if (other.has(number))
        ctx.addIssue({ code: 'custom', path: [path], message: `${message} (${number})` });
    }
  };
  const waived = ops.waive?.map((waive) => waive.number);
  clash(ops.check, ops.uncheck, field('uncheck'), 'Check or uncheck an item, not both');
  clash(ops.check, waived, field('waive'), 'Check or waive an item, not both');
  clash(waived, ops.unwaive, field('unwaive'), 'Waive or unwaive an item, not both');
  const seen = new Set<number>();
  for (const number of waived ?? []) {
    if (seen.has(number))
      ctx.addIssue({ code: 'custom', path: [field('waive')], message: `Waive item ${number} once` });
    seen.add(number);
  }
  seen.clear();
  for (const edit of ops.edit ?? []) {
    if (seen.has(edit.number)) {
      ctx.addIssue({ code: 'custom', path: [field('edit')], message: `Edit item ${edit.number} once` });
    }
    seen.add(edit.number);
  }
}

// ---------------------------------------------------------------------------
// Check again (M7)
// ---------------------------------------------------------------------------

/** Why to look at the task again: one line, trimmed, 1 to 200 characters. Required with the day. */
export const CheckAgainReason = z
  .string()
  .trim()
  .min(1, 'Say why to check again')
  .max(MAX_CHECK_AGAIN_REASON_LENGTH, `Keep it to ${MAX_CHECK_AGAIN_REASON_LENGTH} characters or fewer`)
  .refine((value) => !/[\r\n]/.test(value), 'Keep it on one line');

/**
 * A check-again day with its reason; both are required. Any day may be set, past days included.
 * On PATCH /tasks/{key}, null clears it.
 */
export const CheckAgainInput = z.object(
  {
    on: CalendarDate,
    reason: CheckAgainReason,
  },
  { error: 'Give a day and a reason' },
);
export type CheckAgainInput = z.output<typeof CheckAgainInput>;

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export const CreateProjectInput = z.object({
  name: ProjectName,
  key: ProjectKeyInput,
  description: ProjectDescription.optional(),
  /** Links the project to a git repository; '' or omitted for none. */
  repository: ProjectRepository.optional(),
  /** M12: the priority level; omitted for normal. Sending one, normal included, is for owners and admins. */
  priority: ProjectPriority.optional(),
});
export type CreateProjectInput = z.output<typeof CreateProjectInput>;

/** `project` is the current key (path parameter); `key` renames it while the project has no tasks. */
export const UpdateProjectInput = z
  .object({
    project: ProjectKeyInput,
    key: ProjectKeyInput.optional(),
    name: ProjectName.optional(),
    /** null clears the description. */
    description: ProjectDescription.nullable().optional(),
    usesMilestones: z.boolean().optional(),
    usesCycles: z.boolean().optional(),
    /** null or '' unlinks the repository. */
    repository: ProjectRepository.nullable().optional(),
    /**
     * M6: replaces the done items new tasks start with ([] clears them). Owners and admins only;
     * existing tasks keep theirs.
     */
    defaultDoneItems: WorkItemTexts.optional(),
    /**
     * M7: archive Done and Canceled tasks this many days after they closed (1 to 365); null turns
     * archiving off. Mirrored projects get 409 PROJECT_MIRRORED: Backlog.md's archive folder decides.
     */
    archiveAfterDays: ArchiveAfterDays.nullable().optional(),
    /**
     * M12: the priority level. Owners and admins only, whatever the project has now: a request with
     * this field from anyone else is refused whole. A new level clears the project's position.
     */
    priority: ProjectPriority.optional(),
  })
  .refine(
    requireOneOf([
      'key',
      'name',
      'description',
      'usesMilestones',
      'usesCycles',
      'repository',
      'defaultDoneItems',
      'archiveAfterDays',
      'priority',
    ]),
    {
      message:
        'Change at least one of key, name, description, usesMilestones, usesCycles, repository, ' +
        'defaultDoneItems, archiveAfterDays or priority',
    },
  );
export type UpdateProjectInput = z.output<typeof UpdateProjectInput>;

/** GET /projects/{project} (M12). */
export const GetProjectInput = z.object({ project: ProjectKeyInput });
export type GetProjectInput = z.output<typeof GetProjectInput>;

/**
 * DELETE /projects/{project}. `project` is the path parameter; confirmKey (the key typed again by the
 * person, any case) travels in the JSON body and must match it.
 */
export const DeleteProjectInput = z
  .object({
    project: ProjectKeyInput,
    confirmKey: z.string().trim().toUpperCase(),
  })
  .refine((value) => value.confirmKey === value.project, {
    path: ['confirmKey'],
    message: 'Type the project key to confirm',
  });
export type DeleteProjectInput = z.output<typeof DeleteProjectInput>;

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export const ListTasksInput = z.object({
  /** One or more project keys. Omitted: every project the caller can read in the workspace. */
  project: oneOrMany(ProjectKeyInput).optional(),
  status: oneOrMany(TaskStatus).optional(),
  priority: oneOrMany(Priority).optional(),
  /** M5: one value or several (any of them): me, agents, none (unassigned) or user ids. */
  assignee: oneOrMany(AssigneeFilter, 'Use me, agents, none or user ids').optional(),
  /** M5: one value or several (any of them): milestone ids or none. */
  milestone: oneOrMany(MilestoneFilter, 'Use milestone ids or none').optional(),
  /** M5: one value or several (any of them): numbers, current, next or none; current and next resolve per project. */
  cycle: oneOrMany(CycleFilter, 'Use a cycle number, current, next or none').optional(),
  /** Matches the title, the task key or the Backlog.md id. */
  q: z.string().trim().max(200).optional(),
  /**
   * M10: search: matches the title, the description, the task key or the Backlog.md id, ignoring
   * case. `q` stays the light one the command palette sends on every keystroke.
   */
  text: z
    .string()
    .trim()
    .min(MIN_SEARCH_TEXT_LENGTH, `Search for ${MIN_SEARCH_TEXT_LENGTH} characters or more`)
    .max(200, 'Keep the search to 200 characters or fewer')
    .optional(),
  /** M10: one value or several (any of them), see DriftFilter: tasks whose status is out of date. */
  drift: oneOrMany(DriftFilter, `Use ${DRIFT_FILTERS.join(', ')}`).optional(),
  /** Omitted: hidden tasks are left out. */
  hidden: HiddenFilter.optional(),
  /** M5: label ids; a task matches when it has any of them. */
  label: oneOrMany(LabelId).optional(),
  /** M5: see DueFilter. */
  due: DueFilter.optional(),
  /** M5: true: only tasks with an open blocker; false: only tasks without one. */
  blocked: QueryBoolean.optional(),
  /** M5: true: leave subtasks out (top-level tasks only); false or omitted: every task. */
  topLevel: QueryBoolean.optional(),
  /** M5: only the subtasks of this task (an app key). */
  parent: TaskKeyInput.optional(),
  /** M7: see ArchivedFilter. Omitted: exclude (archived tasks are left out). */
  archived: ArchivedFilter.optional(),
  /** M7: see CheckAgainFilter. */
  checkAgain: CheckAgainFilter.optional(),
  /** list (default) or board; ignored when `sort` is set. */
  order: TaskListOrder.default('list'),
  /**
   * M5: one ordering for the whole result, without the status-first grouping of `order`; the
   * client groups. Omitted: `order` applies as before (list: status, priority, updated; board:
   * status, rank).
   */
  sort: TaskSort.optional(),
  /** Only valid with the same order and filters it came from. */
  cursor: z.string().min(1).max(512).optional(),
  /** Query strings carry numbers as text, so this coerces. */
  limit: z.coerce.number<number>().int().min(1).max(MAX_TASK_LIST_LIMIT).default(DEFAULT_TASK_LIST_LIMIT),
});
export type ListTasksInput = z.output<typeof ListTasksInput>;

/**
 * Narrows a Backlog.md id lookup to one project. Ids like TASK-12 repeat across repositories, so
 * the CLI passes the project it resolved; app keys name their project already.
 */
const TaskRefProject = ProjectKeyInput.optional();

/** `key` is an app key (PAY-786.1) or a Backlog.md id (BACK-786.1); see TaskRefInput. */
export const GetTaskInput = z.object({
  key: TaskRefInput,
  project: TaskRefProject,
});
export type GetTaskInput = z.output<typeof GetTaskInput>;

export const ListTaskActivityInput = GetTaskInput;
export type ListTaskActivityInput = GetTaskInput;

/** M6: `show` narrows the items (omitted: all); the counts always cover every filter. */
export const ListTaskTimelineInput = GetTaskInput.extend({
  show: TimelineFilter.optional(),
});
export type ListTaskTimelineInput = z.output<typeof ListTaskTimelineInput>;

export const CreateTaskInput = z.object({
  project: ProjectKeyInput,
  title: TaskTitle,
  description: TaskDescription.optional(),
  status: TaskStatus.default(DEFAULT_TASK_STATUS),
  priority: Priority.default(DEFAULT_TASK_PRIORITY),
  /** Omitted or null leaves the task unassigned. */
  assignee: AssigneeInput.nullable().optional(),
  /** A milestone of the same project. Omitted or null: none. */
  milestone: MilestoneId.nullable().optional(),
  /** A cycle of the same project. Omitted or null: none. */
  cycle: CycleInput.nullable().optional(),
  /** M5: label names; missing ones are created in the project. */
  labels: LabelNames.optional(),
  /** M5: omitted or null: no due date. */
  dueDate: CalendarDate.nullable().optional(),
  /**
   * M5: makes the new task a subtask of this one (same project, itself top level). Without an
   * assignee, the subtask takes the parent's. Omitted or null: top level.
   */
  parent: TaskKeyInput.nullable().optional(),
  /** M5: tasks of the same project the new task waits on. */
  blockedBy: TaskKeyList.optional(),
  /** M6: acceptance criteria, numbered 1.. in this order. */
  criteria: WorkItemTexts.optional(),
  /** M6: done items, after the project's default ones (unless skipDefaultDoneItems). */
  doneItems: WorkItemTexts.optional(),
  /** M6: true leaves the project's default done items out. Omitted: false. */
  skipDefaultDoneItems: z.boolean().optional(),
  /** M6: the implementation plan, Markdown. */
  plan: WorkText.optional(),
  /** M7: a day to look at the task again, with its reason. Omitted or null: none. */
  checkAgain: CheckAgainInput.nullable().optional(),
  /**
   * M8: a wave of the task's milestone; without `milestone`, the wave's milestone becomes the
   * task's. An agent creating the task In progress or In review in a locked wave gets WAVE_LOCKED.
   * Omitted or null: no wave.
   */
  wave: WaveId.nullable().optional(),
});
export type CreateTaskInput = z.output<typeof CreateTaskInput>;

export const UpdateTaskInput = z
  .object({
    key: TaskRefInput,
    project: TaskRefProject,
    title: TaskTitle.optional(),
    /** null clears the description. */
    description: TaskDescription.nullable().optional(),
    status: TaskStatus.optional(),
    priority: Priority.optional(),
    /** null clears the assignee. */
    assignee: AssigneeInput.nullable().optional(),
    /** null clears the milestone. */
    milestone: MilestoneId.nullable().optional(),
    /** null clears the cycle. */
    cycle: CycleInput.nullable().optional(),
    /** Board placement in the target status column (the new status when `status` is set). */
    position: TaskPosition.optional(),
    /** M5: replaces every label (by name; [] clears them). Not with addLabels or removeLabels. */
    labels: LabelNames.optional(),
    /** M5: labels to add by name; missing ones are created. */
    addLabels: LabelNames.optional(),
    /** M5: labels to take off by name (ignoring case); names the task doesn't have are ignored. */
    removeLabels: LabelNames.optional(),
    /** M5: null clears the due date. */
    dueDate: CalendarDate.nullable().optional(),
    /**
     * M5: makes the task a subtask of this one (same project, one level: SUBTASK_DEPTH when either
     * side would nest deeper). null makes it top level.
     */
    parent: TaskKeyInput.nullable().optional(),
    /** M5: tasks of the same project this one starts waiting on. A loop fails with DEPENDENCY_LOOP. */
    addBlockers: TaskKeyList.optional(),
    /** M5: blockers to drop; keys that aren't blockers are ignored. */
    removeBlockers: TaskKeyList.optional(),
    // M6: item operations, one set per list. Numbers refer to the list as it was before the
    // request. Per list, core applies edits, checks, unchecks, waives and unwaives, then removes,
    // then moves in order (each on the list as it stands then), then adds at the end. Checking or
    // unwaiving a waived item clears its waiver. More than MAX_WORK_ITEMS items, or a number the
    // list doesn't have, fails as a validation problem. Mirrored tasks: TASK_MIRRORED.
    /** M6: new criteria, added at the end in this order. */
    addCriteria: itemOperationShape.add,
    checkCriteria: itemOperationShape.check,
    uncheckCriteria: itemOperationShape.uncheck,
    /** M6: each waiver needs a reason. */
    waiveCriteria: itemOperationShape.waive,
    unwaiveCriteria: itemOperationShape.unwaive,
    editCriteria: itemOperationShape.edit,
    moveCriteria: itemOperationShape.move,
    removeCriteria: itemOperationShape.remove,
    addDoneItems: itemOperationShape.add,
    checkDoneItems: itemOperationShape.check,
    uncheckDoneItems: itemOperationShape.uncheck,
    waiveDoneItems: itemOperationShape.waive,
    unwaiveDoneItems: itemOperationShape.unwaive,
    editDoneItems: itemOperationShape.edit,
    moveDoneItems: itemOperationShape.move,
    removeDoneItems: itemOperationShape.remove,
    /** M6: the implementation plan, Markdown; null clears it. */
    plan: WorkText.nullable().optional(),
    /** M6: the final summary, Markdown; null clears it. */
    finalSummary: WorkText.nullable().optional(),
    /**
     * M7: a day to look at the task again with its reason (both required); null clears it. Moving
     * the task to Done or Canceled clears it too.
     */
    checkAgain: CheckAgainInput.nullable().optional(),
    /**
     * M8: puts the task in a wave (its milestone becomes the wave's milestone, in the same activity
     * row); null takes it out. Changing `milestone` without `wave` takes the task out of its wave.
     */
    wave: WaveId.nullable().optional(),
    /**
     * The updatedAt the caller last saw. When the stored task is newer, the update fails with
     * TASK_CHANGED (409) and the current task. Compared at millisecond precision.
     */
    ifUpdatedAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value).toISOString())
      .optional(),
    /**
     * M6: the status the caller last saw (the CLI's offline queue sends it with a queued status
     * change). When the stored status differs, the update fails with TASK_CHANGED (409) and the
     * current task, and nothing is written. A precondition, not a change.
     */
    ifStatus: TaskStatus.optional(),
  })
  .refine(
    requireOneOf([
      'title',
      'description',
      'status',
      'priority',
      'assignee',
      'milestone',
      'cycle',
      'position',
      'labels',
      'addLabels',
      'removeLabels',
      'dueDate',
      'parent',
      'addBlockers',
      'removeBlockers',
      ...CRITERIA_OPERATION_FIELDS,
      ...DONE_ITEM_OPERATION_FIELDS,
      'plan',
      'finalSummary',
      'checkAgain',
      'wave',
    ]),
    {
      message:
        'Change at least one of title, description, status, priority, assignee, milestone, cycle, ' +
        'position, labels, dueDate, parent, blockers, criteria, done items, plan, finalSummary, ' +
        'checkAgain or wave',
    },
  )
  .refine((value) => value.labels === undefined || (!value.addLabels && !value.removeLabels), {
    path: ['labels'],
    message: 'Send labels alone, or addLabels and removeLabels',
  })
  .superRefine((value, ctx) => {
    checkItemOperations(
      'Criteria',
      {
        add: value.addCriteria,
        check: value.checkCriteria,
        uncheck: value.uncheckCriteria,
        waive: value.waiveCriteria,
        unwaive: value.unwaiveCriteria,
        edit: value.editCriteria,
        move: value.moveCriteria,
        remove: value.removeCriteria,
      },
      ctx,
    );
    checkItemOperations(
      'DoneItems',
      {
        add: value.addDoneItems,
        check: value.checkDoneItems,
        uncheck: value.uncheckDoneItems,
        waive: value.waiveDoneItems,
        unwaive: value.unwaiveDoneItems,
        edit: value.editDoneItems,
        move: value.moveDoneItems,
        remove: value.removeDoneItems,
      },
      ctx,
    );
  });
export type UpdateTaskInput = z.output<typeof UpdateTaskInput>;

/** The fields POST /tasks/bulk can change. Native projects only. */
const BULK_FIELDS = [
  'status',
  'priority',
  'assignee',
  'milestone',
  'cycle',
  'dueDate',
  'addLabels',
  'removeLabels',
] as const;

/**
 * M5: one change for up to MAX_BULK_TASKS tasks, in one transaction with one activity row per task
 * (tasks that already have the values get none). Any mirrored task fails the whole request with
 * TASK_MIRRORED. milestone and cycle need every task in one project (NOT_SAME_PROJECT); labels
 * resolve per project by name.
 */
export const BulkUpdateTasksInput = z
  .object({
    /** App keys, de-duplicated; the result keeps this order. */
    keys: z
      .array(TaskKeyInput)
      .min(1, 'Pick at least one task')
      .max(MAX_BULK_TASKS, `Change ${MAX_BULK_TASKS} tasks or fewer at once`)
      .transform((keys) => [...new Set(keys)]),
    status: TaskStatus.optional(),
    priority: Priority.optional(),
    /** null clears the assignee. */
    assignee: AssigneeInput.nullable().optional(),
    /** null clears the milestone. */
    milestone: MilestoneId.nullable().optional(),
    /** null clears the cycle. */
    cycle: CycleInput.nullable().optional(),
    /** null clears the due date. */
    dueDate: CalendarDate.nullable().optional(),
    addLabels: LabelNames.optional(),
    removeLabels: LabelNames.optional(),
  })
  .refine(requireOneOf(BULK_FIELDS), {
    message: 'Change at least one of status, priority, assignee, milestone, cycle, dueDate or labels',
  });
export type BulkUpdateTasksInput = z.output<typeof BulkUpdateTasksInput>;

// ---------------------------------------------------------------------------
// Archive and pull requests (M7)
// ---------------------------------------------------------------------------

/**
 * POST /tasks/archive and POST /tasks/restore: up to MAX_BULK_TASKS app keys, all or nothing, in
 * one transaction with one activity row per task. Tasks of a mirrored project fail the request with
 * TASK_MIRRORED (Backlog.md's archive folder decides). Returns the tasks in the order sent.
 */
export const ArchiveTasksInput = z.object({
  keys: z
    .array(TaskKeyInput)
    .min(1, 'Pick at least one task')
    .max(MAX_BULK_TASKS, `Change ${MAX_BULK_TASKS} tasks or fewer at once`)
    .transform((keys) => [...new Set(keys)]),
});
export type ArchiveTasksInput = z.output<typeof ArchiveTasksInput>;

export const RestoreTasksInput = ArchiveTasksInput;
export type RestoreTasksInput = ArchiveTasksInput;

/** Longest request URL accepted, in characters. */
export const MAX_REQUEST_URL_LENGTH = 500;

function isWebAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * The web address of a pull or merge request, as pasted. Only the form is checked here; core reads
 * it with parseRequestUrl and answers 422 NOT_A_REQUEST or REQUEST_OTHER_REPOSITORY.
 */
export const PullRequestUrl = z
  .string()
  .trim()
  .min(1, 'Paste the pull request address')
  .max(MAX_REQUEST_URL_LENGTH)
  .refine(isWebAddress, 'Use the address of a pull or merge request, starting with https://');

/**
 * POST /tasks/{key}/pull-requests: links a request of the project's repository by hand. dryRun
 * returns the request as it would link (the preview) or the refusal, and writes nothing.
 */
export const LinkPullRequestInput = z.object({
  key: TaskRefInput,
  project: TaskRefProject,
  url: PullRequestUrl,
  dryRun: z.boolean().optional(),
});
export type LinkPullRequestInput = z.output<typeof LinkPullRequestInput>;

/** The host's number of a request: #482, or the iid of a GitLab merge request. Path text coerces. */
export const PullRequestNumber = z.coerce
  .number<number>({ error: 'Use the request number, like 482' })
  .int('Use the request number, like 482')
  .min(1, 'Use the request number, like 482')
  .max(2_147_483_647);

/**
 * DELETE /tasks/{key}/pull-requests/{number}: removes the link. It never comes back by branch or
 * description; linking it by hand again restores it.
 */
export const UnlinkPullRequestInput = z.object({
  key: TaskRefInput,
  project: TaskRefProject,
  number: PullRequestNumber,
});
export type UnlinkPullRequestInput = z.output<typeof UnlinkPullRequestInput>;

/** GET /projects/{project}/repository, POST .../webhook-secret and POST .../sync. */
export const RepositoryProjectInput = z.object({
  project: ProjectKeyInput,
});
export type RepositoryProjectInput = z.output<typeof RepositoryProjectInput>;

export const GetRepositorySettingsInput = RepositoryProjectInput;
export type GetRepositorySettingsInput = RepositoryProjectInput;
export const NewRepositoryWebhookSecretInput = RepositoryProjectInput;
export type NewRepositoryWebhookSecretInput = RepositoryProjectInput;
export const SyncRepositoryInput = RepositoryProjectInput;
export type SyncRepositoryInput = RepositoryProjectInput;

/**
 * PATCH /projects/{project}/repository (owners and admins). connectionId picks the token Zamu
 * reads with (a connection for the repository's host); null reads it as a public repository.
 * closeOnMerge turns the Done step of a merge on or off. The repository URL itself changes with
 * PATCH /projects/{project}.
 */
export const UpdateRepositoryInput = z
  .object({
    project: ProjectKeyInput,
    connectionId: GitConnectionId.nullable().optional(),
    closeOnMerge: z.boolean().optional(),
  })
  .refine(requireOneOf(['connectionId', 'closeOnMerge']), {
    message: 'Change at least one of connectionId or closeOnMerge',
  });
export type UpdateRepositoryInput = z.output<typeof UpdateRepositoryInput>;

/** GET /projects/{project}/archive-preview?days=N. Query strings carry the number as text. */
export const ArchivePreviewInput = z.object({
  project: ProjectKeyInput,
  days: z.coerce.number<number>().pipe(ArchiveAfterDays),
});
export type ArchivePreviewInput = z.output<typeof ArchivePreviewInput>;

// ---------------------------------------------------------------------------
// Labels (M5): /projects/{project}/labels
// ---------------------------------------------------------------------------

export const ListLabelsInput = z.object({
  project: ProjectKeyInput,
});
export type ListLabelsInput = z.output<typeof ListLabelsInput>;

/** Fails with LABEL_EXISTS when the project has the name already (ignoring case). */
export const CreateLabelInput = z.object({
  project: ProjectKeyInput,
  name: LabelName,
  /** Omitted: the app picks the least used hue of the project. */
  color: LabelColor.optional(),
});
export type CreateLabelInput = z.output<typeof CreateLabelInput>;

/**
 * Rename (LABEL_EXISTS on a clash, LABEL_MIRRORED for labels from Backlog.md) or recolour. Writes
 * no activity: task history keeps the name it recorded.
 */
export const UpdateLabelInput = z
  .object({
    project: ProjectKeyInput,
    id: LabelId,
    name: LabelName.optional(),
    color: LabelColor.optional(),
  })
  .refine(requireOneOf(['name', 'color']), { message: 'Change at least one of name or color' });
export type UpdateLabelInput = z.output<typeof UpdateLabelInput>;

/** Takes the label off every task, without activity rows. LABEL_MIRRORED for labels from Backlog.md. */
export const DeleteLabelInput = z.object({
  project: ProjectKeyInput,
  id: LabelId,
});
export type DeleteLabelInput = z.output<typeof DeleteLabelInput>;

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export const DEFAULT_DASHBOARD_SCOPE = 'mine' satisfies DashboardScope;

/**
 * GET /dashboard?scope=mine|everyone. DashboardScope lives in entities because Dashboard echoes it.
 * The whole input may be omitted: a bare GET reads the default scope.
 */
export const GetDashboardInput = z
  .object({
    scope: DashboardScope.default(DEFAULT_DASHBOARD_SCOPE),
  })
  .prefault({});
export type GetDashboardInput = z.output<typeof GetDashboardInput>;

// ---------------------------------------------------------------------------
// Home (M5)
// ---------------------------------------------------------------------------

export const DEFAULT_HOME_TAB = 'mine' satisfies HomeTab;

/**
 * GET /home?tab=mine|everyone|agents, with the Home filters. The whole input may be omitted: a
 * bare GET reads Mine. Filters narrow groups, counts and deadlines alike; the tab counts follow them.
 */
export const GetHomeInput = z
  .object({
    tab: HomeTab.default(DEFAULT_HOME_TAB),
    /** Project keys. */
    project: oneOrMany(ProjectKeyInput).optional(),
    /** Label names, matched ignoring case across projects (Home merges labels by name); any of them. */
    label: oneOrMany(LabelName).optional(),
    priority: oneOrMany(Priority).optional(),
  })
  .prefault({});
export type GetHomeInput = z.output<typeof GetHomeInput>;

// ---------------------------------------------------------------------------
// Me
// ---------------------------------------------------------------------------

/**
 * M9: the notification switches to change; the others keep their value. Switching a kind off stops
 * new notifications of it; switching it back on brings nothing back.
 */
export const NotificationSettingsPatch = NotificationSettings.partial().refine(
  (patch) => Object.values(patch).some((value) => value !== undefined),
  { message: 'Change at least one notification switch' },
);
export type NotificationSettingsPatch = z.output<typeof NotificationSettingsPatch>;

/** PATCH /me: the theme, the notification switches (M9), or both. Sessions only: API keys get 403. */
export const UpdateMeInput = z
  .object({
    theme: Theme.optional(),
    notifications: NotificationSettingsPatch.optional(),
  })
  .refine(requireOneOf(['theme', 'notifications']), {
    message: 'Change at least one of theme or notifications',
  });
export type UpdateMeInput = z.output<typeof UpdateMeInput>;

// ---------------------------------------------------------------------------
// Inbox (M9)
// ---------------------------------------------------------------------------

export const DEFAULT_INBOX_TAB = 'unread' satisfies InboxTab;

/**
 * GET /inbox?tab=unread|all&cursor&limit: the caller's notifications in the workspace, newest
 * first. The whole input may be omitted: a bare GET reads the first 50 unread.
 */
export const ListInboxInput = z
  .object({
    tab: InboxTab.default(DEFAULT_INBOX_TAB),
    /** Only valid with the tab it came from. */
    cursor: z.string().min(1).max(512).optional(),
    /** Query strings carry numbers as text, so this coerces. */
    limit: z.coerce.number<number>().int().min(1).max(MAX_INBOX_LIMIT).default(DEFAULT_INBOX_LIMIT),
  })
  .prefault({});
export type ListInboxInput = z.output<typeof ListInboxInput>;

/**
 * POST /inbox/read and POST /inbox/unread: 1 to 200 notification ids, de-duplicated. Ids of other
 * recipients or workspaces are skipped without an error.
 */
export const MarkNotificationsInput = z.object({
  ids: z
    .array(NotificationId)
    .min(1, 'Pick at least one notification')
    .max(MAX_MARK_NOTIFICATIONS, `Mark ${MAX_MARK_NOTIFICATIONS} notifications or fewer at once`)
    .transform((ids) => [...new Set(ids)]),
});
export type MarkNotificationsInput = z.output<typeof MarkNotificationsInput>;

/**
 * POST /inbox/read-all: marks every unread notification created before `before` (when the page
 * loaded), so rows that arrived since stay unread.
 */
export const MarkAllReadInput = z.object({
  before: z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString()),
});
export type MarkAllReadInput = z.output<typeof MarkAllReadInput>;

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

/**
 * Markdown, 1 to 20,000 characters after trimming. Mentions are [@Name](mention:<userId>); API
 * callers may also write @agent-name or @email, which core rewrites to that form.
 */
export const CommentBody = z
  .string()
  .trim()
  .min(1, 'Write something first')
  .max(MAX_COMMENT_LENGTH, `Keep comments under ${MAX_COMMENT_LENGTH.toLocaleString('en-US')} characters`);

export const ListCommentsInput = GetTaskInput;
export type ListCommentsInput = GetTaskInput;

export const CreateCommentInput = z.object({
  key: TaskRefInput,
  project: TaskRefProject,
  body: CommentBody,
  /** M6: note writes a work note. Omitted: comment. */
  kind: CommentKind.optional(),
});
export type CreateCommentInput = z.output<typeof CreateCommentInput>;

export const UpdateCommentInput = z.object({
  id: CommentId,
  body: CommentBody,
});
export type UpdateCommentInput = z.output<typeof UpdateCommentInput>;

export const DeleteCommentInput = z.object({
  id: CommentId,
});
export type DeleteCommentInput = z.output<typeof DeleteCommentInput>;

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

/** Unique per project, ignoring case, so the CLI can address milestones by name. */
export const MilestoneName = z.string().trim().min(1, 'Name is required').max(100);
/** Markdown. */
export const MilestoneDescription = z.string().max(10_000);

export const ListMilestonesInput = z.object({
  project: ProjectKeyInput,
  status: oneOrMany(MilestoneStatus).optional(),
});
export type ListMilestonesInput = z.output<typeof ListMilestonesInput>;

export const GetMilestoneInput = z.object({
  id: MilestoneId,
});
export type GetMilestoneInput = z.output<typeof GetMilestoneInput>;

export const CreateMilestoneInput = z.object({
  project: ProjectKeyInput,
  name: MilestoneName,
  description: MilestoneDescription.nullable().optional(),
  targetDate: CalendarDate.nullable().optional(),
});
export type CreateMilestoneInput = z.output<typeof CreateMilestoneInput>;

/**
 * M8: where the milestone's plan lives: a web address (http:// or https://) or a file path, one
 * line, trimmed, 1 to 2,000 characters. planUrlKind tells how it shows.
 */
export const PlanUrl = z
  .string()
  .trim()
  .min(1, 'Add a link or a path to the plan')
  .max(MAX_PLAN_URL_LENGTH, `Keep it to ${MAX_PLAN_URL_LENGTH.toLocaleString('en-US')} characters or fewer`)
  .refine((value) => !/[\r\n]/.test(value), 'Keep it on one line');

export const UpdateMilestoneInput = z
  .object({
    id: MilestoneId,
    name: MilestoneName.optional(),
    /** null clears the description. */
    description: MilestoneDescription.nullable().optional(),
    /** null clears the target date. */
    targetDate: CalendarDate.nullable().optional(),
    /** completed marks it done by hand; leaving completed sets active. */
    status: MilestoneStatus.optional(),
    /** M8: the plan link; null clears it. Allowed on mirrored milestones (not a Backlog.md field). */
    planUrl: PlanUrl.nullable().optional(),
  })
  .refine(requireOneOf(['name', 'description', 'targetDate', 'status', 'planUrl']), {
    message: 'Change at least one of name, description, targetDate, status or planUrl',
  });
export type UpdateMilestoneInput = z.output<typeof UpdateMilestoneInput>;

export const DeleteMilestoneInput = GetMilestoneInput;
export type DeleteMilestoneInput = GetMilestoneInput;

// ---------------------------------------------------------------------------
// Waves and gates (M8)
// ---------------------------------------------------------------------------

/** A wave's name: one line, trimmed, 1 to 100 characters, unique per milestone ignoring case. */
export const WaveName = z
  .string()
  .trim()
  .min(1, 'Name the wave')
  .max(MAX_WAVE_NAME_LENGTH, `Keep it to ${MAX_WAVE_NAME_LENGTH} characters or fewer`)
  .refine((value) => !/[\r\n]/.test(value), 'Keep it on one line');

/**
 * What a wave's gate checks: Markdown, not trimmed, up to 4,000 characters. Blank text reads as
 * null (no description).
 */
export const GateDescription = z
  .string()
  .max(
    MAX_GATE_DESCRIPTION_LENGTH,
    `Keep it to ${MAX_GATE_DESCRIPTION_LENGTH.toLocaleString('en-US')} characters or fewer`,
  )
  .transform((value) => (value.trim() === '' ? null : value));

/** What was checked: Markdown, trimmed, 1 to 10,000 characters. Every gate result needs one. */
export const GateNote = z
  .string()
  .trim()
  .min(1, 'Say what was checked')
  .max(
    MAX_GATE_NOTE_LENGTH,
    `Keep it to ${MAX_GATE_NOTE_LENGTH.toLocaleString('en-US')} characters or fewer`,
  );

/**
 * Where a wave goes, from 1 (first). Past the last wave it goes last. An input bound only: core
 * keeps the numbers dense.
 */
export const WavePosition = z.number().int('Use a whole number').min(1, 'Waves count from 1').max(10_000);

/** GET /milestones/{id}/plan. */
export const GetMilestonePlanInput = z.object({
  id: MilestoneId,
});
export type GetMilestonePlanInput = z.output<typeof GetMilestonePlanInput>;

/** POST /milestones/{milestone}/waves: a wave at the end, or at `position` (the others move down). */
export const CreateWaveInput = z.object({
  milestone: MilestoneId,
  name: WaveName,
  /** Omitted or null: no description. */
  gateDescription: GateDescription.nullable().optional(),
  position: WavePosition.optional(),
});
export type CreateWaveInput = z.output<typeof CreateWaveInput>;

/** PATCH /waves/{id}: rename, describe the gate (null clears), or move to `position`. */
export const UpdateWaveInput = z
  .object({
    id: WaveId,
    name: WaveName.optional(),
    gateDescription: GateDescription.nullable().optional(),
    position: WavePosition.optional(),
  })
  .refine(requireOneOf(['name', 'gateDescription', 'position']), {
    message: 'Change at least one of name, gateDescription or position',
  });
export type UpdateWaveInput = z.output<typeof UpdateWaveInput>;

/** DELETE /waves/{id}: removes the wave; its tasks go to Not in a wave and the rest renumber. */
export const DeleteWaveInput = z.object({
  id: WaveId,
});
export type DeleteWaveInput = z.output<typeof DeleteWaveInput>;

/**
 * POST /milestones/{milestone}/wave-tasks: puts up to MAX_BULK_TASKS tasks in a wave of the
 * milestone (wave null takes them out of their wave), all or nothing, one activity row per changed
 * task. Tasks of another milestone move to this one with it.
 */
export const PutTasksInWaveInput = z.object({
  milestone: MilestoneId,
  wave: WaveId.nullable(),
  keys: z
    .array(TaskKeyInput)
    .min(1, 'Pick at least one task')
    .max(MAX_BULK_TASKS, `Change ${MAX_BULK_TASKS} tasks or fewer at once`)
    .transform((keys) => [...new Set(keys)]),
});
export type PutTasksInWaveInput = z.output<typeof PutTasksInWaveInput>;

/**
 * POST /waves/{id}/gate: records a result with its note. A pass while a task of the wave is open
 * fails with GATE_TASKS_OPEN; a fail is accepted at any time and changes no task.
 */
export const RecordGateInput = z.object({
  id: WaveId,
  state: GateResultState,
  note: GateNote,
});
export type RecordGateInput = z.output<typeof RecordGateInput>;

// ---------------------------------------------------------------------------
// Cycles
// ---------------------------------------------------------------------------

export const CycleName = z.string().trim().min(1, 'Name is required').max(100);

/** Adds the date rules when both dates are present: order and length 1 to 56 days. */
function checkCycleDates(value: { startsOn?: string; endsOn?: string }, ctx: z.RefinementCtx) {
  if (!value.startsOn || !value.endsOn) return;
  const days = cycleLengthDays(value.startsOn, value.endsOn);
  if (days < 1) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'End on or after the start date' });
  else if (days > MAX_CYCLE_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['endsOn'],
      message: `Keep cycles to ${MAX_CYCLE_DAYS} days or fewer`,
    });
  }
}

export const ListCyclesInput = z.object({
  project: ProjectKeyInput,
  state: oneOrMany(CycleState).optional(),
});
export type ListCyclesInput = z.output<typeof ListCyclesInput>;

/** Addresses one cycle: /cycles/{project}/{number}. `number` also takes current or next. */
export const GetCycleInput = z.object({
  project: ProjectKeyInput,
  number: CycleSelector,
});
export type GetCycleInput = z.output<typeof GetCycleInput>;

/**
 * Omitted dates default from the last cycle: start the day after it ends, same length. The first
 * cycle starts next Monday and lasts 14 days. Cycles never overlap.
 */
export const CreateCycleInput = z
  .object({
    project: ProjectKeyInput,
    name: CycleName.nullable().optional(),
    startsOn: CalendarDate.optional(),
    endsOn: CalendarDate.optional(),
  })
  .superRefine(checkCycleDates);
export type CreateCycleInput = z.output<typeof CreateCycleInput>;

/** Dates change only while the cycle is Upcoming; the name any time before it ends. */
export const UpdateCycleInput = z
  .object({
    project: ProjectKeyInput,
    number: CycleSelector,
    /** null clears the name. */
    name: CycleName.nullable().optional(),
    startsOn: CalendarDate.optional(),
    endsOn: CalendarDate.optional(),
  })
  .refine(requireOneOf(['name', 'startsOn', 'endsOn']), {
    message: 'Change at least one of name, startsOn or endsOn',
  })
  .superRefine(checkCycleDates);
export type UpdateCycleInput = z.output<typeof UpdateCycleInput>;

export const MOVE_TO_NONE = 'none';

/**
 * Ends a cycle now. Unfinished tasks move to `moveTo`: a cycle number, or `none` to clear their
 * cycle. Omitted: the next upcoming cycle, or a new one of the same length.
 */
export const EndCycleInput = z.object({
  project: ProjectKeyInput,
  number: CycleSelector,
  moveTo: z.union([z.literal(MOVE_TO_NONE), CycleNumber], { error: 'Use a cycle number or none' }).optional(),
});
export type EndCycleInput = z.output<typeof EndCycleInput>;

// ---------------------------------------------------------------------------
// Settings (server functions in the web app, not /api/v1)
// ---------------------------------------------------------------------------

export const AGENT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Agent names show in activity next to every change, so they are short slugs like `docs-bot`. */
export const AgentName = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(AGENT_NAME_PATTERN, 'Use lowercase letters, numbers and dashes');

export const ApiKeyName = z.string().trim().min(1, 'Name is required').max(100);

export const CreateAgentInput = z.object({
  name: AgentName,
  responsibleUserId: UserId,
  /** Scope of the agent's first API key. */
  scope: ApiKeyScope,
  /** Name of the first API key; core picks one from the agent name when omitted. */
  keyName: ApiKeyName.optional(),
});
export type CreateAgentInput = z.output<typeof CreateAgentInput>;

export const CreateApiKeyInput = z.object({
  name: ApiKeyName,
  /** Defaults to the caller. Another user id only for an agent the caller is responsible for, or by admins. */
  ownerId: UserId.optional(),
  scope: ApiKeyScope,
});
export type CreateApiKeyInput = z.output<typeof CreateApiKeyInput>;

export const RevokeApiKeyInput = z.object({
  id: AuthId,
});
export type RevokeApiKeyInput = z.output<typeof RevokeApiKeyInput>;

export const InvitationRole = z.enum(['member', 'admin']);
export type InvitationRole = z.infer<typeof InvitationRole>;

export const CreateInvitationInput = z.object({
  email: z.email(),
  role: InvitationRole.default('member'),
});
export type CreateInvitationInput = z.output<typeof CreateInvitationInput>;

export const CancelInvitationInput = z.object({ id: AuthId });
export type CancelInvitationInput = z.output<typeof CancelInvitationInput>;

export const RemoveMemberInput = z.object({ userId: UserId });
export type RemoveMemberInput = z.output<typeof RemoveMemberInput>;

/** Which keys to list: every key in the workspace (admins), your own, or one member's. */
export const ListApiKeysInput = z.object({
  owner: z.union([z.literal('all'), z.literal('me'), UserId]).default('me'),
});
export type ListApiKeysInput = z.output<typeof ListApiKeysInput>;

// ---------------------------------------------------------------------------
// Sign-in, first-run setup and invitation accept (web forms and server functions)
// ---------------------------------------------------------------------------

/**
 * Same value as MIN_PASSWORD_LENGTH in @zamu/auth, which Better Auth enforces. @zamu/auth does not
 * depend on this package, so a web test keeps the two equal.
 */
export const MIN_PASSWORD_LENGTH = 12;
/** Better Auth's default maximum password length. */
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_PERSON_NAME_LENGTH = 100;
export const MAX_WORKSPACE_NAME_LENGTH = 64;

/** Field messages of the sign-in, setup and invitation forms. */
export const AUTH_FIELD_MESSAGES = {
  name: 'Enter your name.',
  nameTooLong: `Use ${MAX_PERSON_NAME_LENGTH} characters or fewer.`,
  email: 'Enter a valid email address.',
  password: 'Enter your password.',
  newPassword: `Use ${MIN_PASSWORD_LENGTH} characters or more.`,
  passwordTooLong: `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`,
  workspaceName: 'Enter a workspace name.',
  workspaceNameTooLong: `Use ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer.`,
} as const;

const PersonName = z
  .string()
  .trim()
  .min(1, AUTH_FIELD_MESSAGES.name)
  .max(MAX_PERSON_NAME_LENGTH, AUTH_FIELD_MESSAGES.nameTooLong);
const SignInEmail = z.string().trim().pipe(z.email(AUTH_FIELD_MESSAGES.email));
const NewPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, AUTH_FIELD_MESSAGES.newPassword)
  .max(MAX_PASSWORD_LENGTH, AUTH_FIELD_MESSAGES.passwordTooLong);

export const SignInFields = z.object({
  email: SignInEmail,
  password: z.string().min(1, AUTH_FIELD_MESSAGES.password),
});
export type SignInFields = z.input<typeof SignInFields>;

export const AccountFields = z.object({ name: PersonName, email: SignInEmail, password: NewPassword });
export type AccountFields = z.input<typeof AccountFields>;

export const WorkspaceFields = z.object({
  workspaceName: z
    .string()
    .trim()
    .min(1, AUTH_FIELD_MESSAGES.workspaceName)
    .max(MAX_WORKSPACE_NAME_LENGTH, AUTH_FIELD_MESSAGES.workspaceNameTooLong),
});
export type WorkspaceFields = z.input<typeof WorkspaceFields>;

// ---------------------------------------------------------------------------
// Workspaces (0.10, PM-39; server functions in the web app, not /api/v1)
// ---------------------------------------------------------------------------
// Each one acts on the workspace the request names, except create. Core checks the role, the
// creation policy, reserved and taken slugs, and the last owner.

/** A workspace name: what the switcher and the setup form show. */
export const WorkspaceName = z
  .string()
  .trim()
  .min(1, AUTH_FIELD_MESSAGES.workspaceName)
  .max(MAX_WORKSPACE_NAME_LENGTH, AUTH_FIELD_MESSAGES.workspaceNameTooLong);

/** New workspace dialog. Without a slug, core suggests one from the name (suggestWorkspaceSlug). */
export const CreateWorkspaceInput = z.object({
  name: WorkspaceName,
  slug: WorkspaceSlugInput.optional(),
});
export type CreateWorkspaceInput = z.output<typeof CreateWorkspaceInput>;

/**
 * General settings: rename the workspace or change its slug (owners and admins). The old slug
 * becomes an alias, so links made with it keep working.
 */
export const UpdateWorkspaceInput = z
  .object({
    name: WorkspaceName.optional(),
    slug: WorkspaceSlugInput.optional(),
  })
  .refine(requireOneOf(['name', 'slug']), { message: 'Change the name or the slug' });
export type UpdateWorkspaceInput = z.output<typeof UpdateWorkspaceInput>;

/** Leave the workspace. Refused for its last owner (LAST_OWNER). */
export const LeaveWorkspaceInput = z.object({});
export type LeaveWorkspaceInput = z.output<typeof LeaveWorkspaceInput>;

export const DELETE_WORKSPACE_CONFIRM_MESSAGE = 'Type the workspace slug to confirm.';

/**
 * Delete the workspace (owners). `confirmSlug` is the slug typed again, any case; core compares it
 * with the current slug.
 */
export const DeleteWorkspaceInput = z.object({
  confirmSlug: z.string().trim().toLowerCase().min(1, DELETE_WORKSPACE_CONFIRM_MESSAGE),
});
export type DeleteWorkspaceInput = z.output<typeof DeleteWorkspaceInput>;

/** Input of the setup server function: both steps of the first-run form. */
export const SetupInput = AccountFields.extend(WorkspaceFields.shape);
export type SetupInput = z.output<typeof SetupInput>;

export const InviteFields = z.object({ name: PersonName, password: NewPassword });
export type InviteFields = z.input<typeof InviteFields>;

/** Input of the invitation accept server function. The email always comes from the invitation. */
export const AcceptInvitationInput = InviteFields.extend({ invitationId: z.uuid() });
export type AcceptInvitationInput = z.output<typeof AcceptInvitationInput>;

// ---------------------------------------------------------------------------
// Git connections (M3, server functions)
// ---------------------------------------------------------------------------

/** Unique per workspace ignoring case. */
export const GitConnectionName = z.string().trim().min(1, 'Name is required').max(100);

const HOST_PATTERN =
  /^(?=.{1,253}(?::|$))[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?$/;
const HOST_MESSAGE = 'Use a host like gitlab.com or git.example.com:3000, without a path';

/**
 * A git host: lowercase name with an optional port, no scheme or path. A pasted
 * `https://GitLab.example.com/` becomes `gitlab.example.com`.
 */
export const GitHost = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, ''))
  .pipe(z.string().max(260).regex(HOST_PATTERN, HOST_MESSAGE));

/** An access token as pasted. Read-only scopes are enough. Never echoed back. */
export const GitToken = z
  .string()
  .trim()
  .min(1, 'Paste the access token')
  .max(4_096)
  .regex(/^\S+$/, 'The token has spaces in it; paste it again');

export const CreateGitConnectionInput = z.object({
  provider: GitProvider,
  host: GitHost,
  name: GitConnectionName,
  token: GitToken,
});
export type CreateGitConnectionInput = z.output<typeof CreateGitConnectionInput>;

/** A new token replaces the stored one; provider and host stay (delete and re-add to change them). */
export const UpdateGitConnectionInput = z
  .object({
    id: GitConnectionId,
    name: GitConnectionName.optional(),
    token: GitToken.optional(),
  })
  .refine(requireOneOf(['name', 'token']), { message: 'Change at least one of name or token' });
export type UpdateGitConnectionInput = z.output<typeof UpdateGitConnectionInput>;

export const DeleteGitConnectionInput = z.object({
  id: GitConnectionId,
});
export type DeleteGitConnectionInput = z.output<typeof DeleteGitConnectionInput>;

/**
 * Tests a token without saving it (the add dialog), a saved connection, or a saved connection with
 * a replacement token (the edit dialog). Testing a saved connection stores the result.
 */
export const TestGitConnectionInput = z.union(
  [
    z.strictObject({ provider: GitProvider, host: GitHost, token: GitToken }),
    z.strictObject({ id: GitConnectionId, token: GitToken.optional() }),
  ],
  { error: 'Give a saved connection id, or a provider, host and token' },
);
export type TestGitConnectionInput = z.output<typeof TestGitConnectionInput>;

// ---------------------------------------------------------------------------
// Backlog.md (M3): /api/v1 routes
// ---------------------------------------------------------------------------

export const DEFAULT_BACKLOG_PROBLEM_LIMIT = 50;
export const MAX_BACKLOG_PROBLEM_LIMIT = 200;

/** GET /projects/{project}/backlog. The problem list is paged. */
export const GetBacklogStatusInput = z.object({
  project: ProjectKeyInput,
  /** From a previous page's problems.nextCursor. */
  problemsCursor: z.string().min(1).max(512).optional(),
  problemsLimit: z.coerce
    .number<number>()
    .int()
    .min(1)
    .max(MAX_BACKLOG_PROBLEM_LIMIT)
    .default(DEFAULT_BACKLOG_PROBLEM_LIMIT),
});
export type GetBacklogStatusInput = z.output<typeof GetBacklogStatusInput>;

/** POST /projects/{project}/backlog/refresh: trigger cli. */
export const RefreshBacklogInput = z.object({
  project: ProjectKeyInput,
});
export type RefreshBacklogInput = z.output<typeof RefreshBacklogInput>;

/** M6: GET /projects/{project}/backlog/export. Native and switched projects only. */
export const ExportBacklogInput = z.object({
  project: ProjectKeyInput,
});
export type ExportBacklogInput = z.output<typeof ExportBacklogInput>;

// ---------------------------------------------------------------------------
// Backlog.md (M3): setup and settings server functions
// ---------------------------------------------------------------------------

/**
 * A Backlog.md folder relative to the repository root: backlog, .backlog, docs/backlog. Leading
 * `./` and trailing slashes are dropped.
 */
export const BacklogFolder = z
  .string()
  .trim()
  .transform((value) => value.replace(/^(?:\.\/)+/, '').replace(/\/+$/, ''))
  .pipe(
    z
      .string()
      .min(1, 'Name a folder, e.g. backlog')
      .max(200)
      .refine((value) => !value.startsWith('/'), 'Use a path inside the repository, without a leading /')
      .refine((value) => !value.includes('\\'), 'Use / between folders')
      .refine(
        (value) => value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
        'Use a plain folder path without . or .. parts',
      ),
  );

const BacklogProjectKey = ProjectKeyInput;

/** Setup step 2: what the connection sees in the project's repository. */
export const DetectBacklogInput = z.object({
  projectKey: BacklogProjectKey,
  connectionId: GitConnectionId,
  /** Omitted: backlog_directory from backlog.config.yml, else backlog/, else .backlog/. */
  folderOverride: BacklogFolder.optional(),
});
export type DetectBacklogInput = z.output<typeof DetectBacklogInput>;

/**
 * New project from Backlog.md: what the connection sees in a repository before the project exists,
 * so the dialog can prefill the name and key from config.yml.
 */
export const DetectBacklogRepositoryInput = z.object({
  /** A clone URL as typed (HTTPS or SSH); read with parseRepositoryUrl. */
  repository: ProjectRepository.refine((value) => value !== '', 'Paste the repository URL'),
  connectionId: GitConnectionId,
  folderOverride: BacklogFolder.optional(),
});
export type DetectBacklogRepositoryInput = z.output<typeof DetectBacklogRepositoryInput>;

/** Setup step 4: a dry run with the mappings from step 3. */
export const PreviewBacklogInput = DetectBacklogInput.extend({
  mappings: BacklogMappings,
});
export type PreviewBacklogInput = z.output<typeof PreviewBacklogInput>;

/** Setup step 5: creates the source and enqueues the first read. Import detaches after it. */
export const StartBacklogInput = PreviewBacklogInput.extend({
  mode: BacklogMode,
});
export type StartBacklogInput = z.output<typeof StartBacklogInput>;

/**
 * New project from Backlog.md: creates the project (key defaults to the prefix when it is a valid
 * project key) and opens setup at the mappings step.
 */
export const CreateProjectFromBacklogInput = z.object({
  repository: ProjectRepository.refine((value) => value !== '', 'Paste the repository URL'),
  connectionId: GitConnectionId,
  name: ProjectName,
  key: ProjectKeyInput,
  mode: BacklogMode,
  folderOverride: BacklogFolder.optional(),
});
export type CreateProjectFromBacklogInput = z.output<typeof CreateProjectFromBacklogInput>;

/** Settings: new mappings, applied to every task on the next refresh. */
export const UpdateBacklogMappingsInput = z.object({
  projectKey: BacklogProjectKey,
  mappings: BacklogMappings,
});
export type UpdateBacklogMappingsInput = z.output<typeof UpdateBacklogMappingsInput>;

/** Settings: null goes back to detecting the folder. */
export const SetBacklogFolderInput = z.object({
  projectKey: BacklogProjectKey,
  folderOverride: BacklogFolder.nullable(),
});
export type SetBacklogFolderInput = z.output<typeof SetBacklogFolderInput>;

/** Settings: read through another connection (a paused mirror whose connection was deleted). */
export const SetBacklogConnectionInput = z.object({
  projectKey: BacklogProjectKey,
  connectionId: GitConnectionId,
});
export type SetBacklogConnectionInput = z.output<typeof SetBacklogConnectionInput>;

/** Settings: Refresh now (trigger manual), webhook info and status for the settings page. */
export const BacklogProjectInput = z.object({
  projectKey: BacklogProjectKey,
});
export type BacklogProjectInput = z.output<typeof BacklogProjectInput>;

export const RefreshBacklogNowInput = BacklogProjectInput;
export type RefreshBacklogNowInput = BacklogProjectInput;

export const BacklogWebhookInfoInput = BacklogProjectInput;
export type BacklogWebhookInfoInput = BacklogProjectInput;

/** Detach for good. confirmKey is the project key typed by the person (any case). */
export const DetachBacklogInput = z
  .object({
    projectKey: BacklogProjectKey,
    confirmKey: z.string().trim().toUpperCase(),
  })
  .refine((value) => value.confirmKey === value.projectKey, {
    path: ['confirmKey'],
    message: 'Type the project key to confirm',
  });
export type DetachBacklogInput = z.output<typeof DetachBacklogInput>;

/**
 * Settings: issue a new webhook secret for a mirrored source (owners and admins). The webhook URL
 * stays; the old secret stops working at once.
 */
export const ReissueBacklogWebhookSecretInput = BacklogProjectInput;
export type ReissueBacklogWebhookSecretInput = BacklogProjectInput;
