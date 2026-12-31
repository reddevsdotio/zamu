// zamu tasks list | show | create | update | archive | restore.
import { ORPCError } from '@orpc/client';
import {
  ActivityList,
  ArchiveTasksInput,
  ASSIGNEE_ME,
  CreateCommentInput,
  CreateTaskInput,
  DRIFT_ANY,
  FILTER_NONE,
  GetTaskInput,
  LabelId,
  ListTasksInput,
  MilestoneId,
  type RelatedTask,
  RestoreTasksInput,
  TASK_STATUSES,
  type Task,
  type TaskBulkResult,
  Timeline,
  type TimelineCounts,
  type TimelineItem,
  UpdateTaskInput,
  WaveId,
  type WorkItem,
} from '@zamu/contracts';
import type { ApiClient } from '../client';
import { type CommandContext, emit } from '../context';
import { CliError, EXIT, serverError, toCliError, usageError } from '../errors';
import {
  assigneeLabel,
  checkAgainLabel,
  cycleLabel,
  cycleStateLabel,
  driftLabel,
  fields,
  formatDate,
  formatTime,
  indentBody,
  itemLines,
  itemProgress,
  mergedOpenText,
  milestoneStatusLabel,
  priorityLabel,
  pullRequestHowLabel,
  pullRequestStateLabel,
  requestRef,
  statusLabel,
  table,
  timelineText,
  waveLabel,
  waveLockText,
  workTextByline,
} from '../format';
import { refPrefix } from '../mirrored';
import { requireProject, resolveProject } from '../project';
import { QueuedWrite, queueBehind, statusBucket } from '../queue';
import { rememberedWaves } from '../waves-memory';
import { createTasksFromFile } from './batch';
import { resolveLabelIds } from './labels';
import { noteSummary, postNote } from './notes';
import {
  collectKeys,
  isNone,
  normalizeChoice,
  normalizeCycle,
  parseInput,
  resolveAssignee,
  resolveMilestone,
  type TaskRef,
  taskRef,
  withTaskRef,
} from './shared';
import { findWave } from './waves';
import {
  type CreateWorkOptions,
  checkStdinFlags,
  createWorkFields,
  resolveWaives,
  stdinReader,
  touchesItems,
  type UpdateWorkOptions,
  updateWorkFields,
  type WaiveToken,
} from './work';

// Kept here for callers that imported them from this module in M1.
export { collectList, normalizeChoice, resolveAssignee } from './shared';

/** "Webhooks v2 (Active, target 2026-11-14)". */
function milestoneField(milestone: NonNullable<Task['milestone']>): string {
  const target = milestone.targetDate ? `, target ${milestone.targetDate}` : '';
  return `${milestone.name} (${milestoneStatusLabel(milestone.status)}${target})`;
}

/** "Cycle 12 · Checkout rewrite (Current, 2026-10-12 to 2026-10-25)". */
function cycleField(cycle: NonNullable<Task['cycle']>): string {
  return `${cycleLabel(cycle)} (${cycleStateLabel(cycle.state)}, ${cycle.startsOn} to ${cycle.endsOn})`;
}

/** M8: "W4 · Rollout · locked until W3 passes". */
function waveField(context: CommandContext, wave: NonNullable<Task['wave']>): string {
  const lock = waveLockText(wave);
  return lock ? `${waveLabel(wave)} · ${context.style.warn(lock)}` : waveLabel(wave);
}

/** Milestone, wave (M8) and cycle lines, only for what the task has. */
function planningFields(
  context: CommandContext,
  task: Pick<Task, 'milestone' | 'cycle' | 'wave'>,
): [string, string][] {
  const entries: [string, string][] = [];
  if (task.milestone) entries.push(['Milestone', milestoneField(task.milestone)]);
  if (task.wave) entries.push(['Wave', waveField(context, task.wave)]);
  if (task.cycle) entries.push(['Cycle', cycleField(task.cycle)]);
  return entries;
}

/** "PAY-9  Settle refunds (In progress)", or "Removed task" for a task the caller can't see. */
function relatedLine(task: RelatedTask | null): string {
  return task ? `${task.key}  ${task.title} (${statusLabel(task.status)})` : 'Removed task';
}

/** "PAY-9, Removed task": relation keys on one line, for the create and update summaries. */
function relatedKeys(tasks: readonly (RelatedTask | null)[]): string {
  return tasks.map((task) => task?.key ?? 'Removed task').join(', ');
}

/** One entry per related task: the label on the first line, blank labels after it. */
function relatedEntries(label: string, tasks: readonly (RelatedTask | null)[]): [string, string][] {
  return tasks.map((task, i) => [i === 0 ? label : '', relatedLine(task)]);
}

/** "Todo", or "Todo · blocked" while a blocker is open. */
function statusField(context: CommandContext, task: Pick<Task, 'status' | 'blocked'>): string {
  const status = context.style.status(task.status, statusLabel(task.status));
  return task.blocked ? `${status} · ${context.style.warn('blocked')}` : status;
}

/** M5 lines, only for what the task has: labels, due date and parent. */
function fieldEntries(task: Pick<Task, 'labels' | 'dueDate' | 'parent'>): [string, string][] {
  const entries: [string, string][] = [];
  if (task.labels?.length) entries.push(['Labels', task.labels.map((label) => label.name).join(', ')]);
  if (task.dueDate) entries.push(['Due', task.dueDate]);
  if (task.parent) entries.push(['Parent', relatedLine(task.parent)]);
  return entries;
}

function taskSummary(context: CommandContext, verb: string, task: Task): string {
  const { style } = context;
  const head = `${verb} ${style.bold(task.key)}  ${task.title}`;
  const progress = task.subtaskProgress;
  return `${head}\n${fields(
    [
      ['Status', statusField(context, task)],
      ...archiveEntries(context, task),
      ['Priority', style.priority(task.priority, priorityLabel(task.priority))],
      ['Assignee', assigneeLabel(task.assignee)],
      ...checkAgainEntries(context, task),
      ...planningFields(context, task),
      ...fieldEntries(task),
      ...(task.blockedBy?.length ? [['Blocked by', relatedKeys(task.blockedBy)] as [string, string]] : []),
      ...(progress && progress.total > 0
        ? [['Subtasks', `${progress.done} of ${progress.total} done`] as [string, string]]
        : []),
      ...workProgressEntries(task),
    ],
    style,
  )}`;
}

/**
 * M7: "Archived  2026-11-24 08:00 by Ana Ruiz · read-only until restored" and the merged-with-open-items
 * flag, only for what the task has.
 */
function archiveEntries(
  context: CommandContext,
  task: Pick<Task, 'key' | 'archivedAt' | 'archivedBy' | 'mergedOpen' | 'locked'>,
): [string, string][] {
  const { style } = context;
  const entries: [string, string][] = [];
  if (task.mergedOpen) {
    entries.push([
      'Flag',
      style.warn(`${mergedOpenText(task.mergedOpen)} (${formatTime(task.mergedOpen.at)})`),
    ]);
  }
  if (task.archivedAt) {
    const by = task.archivedBy ? ` by ${task.archivedBy.name}` : '';
    // A mirrored task comes back when its file leaves archive/tasks/; others with zamu tasks restore.
    const how = task.locked?.length
      ? "read-only; it comes back when its file leaves Backlog.md's archive/tasks/"
      : `read-only until restored: zamu tasks restore ${task.key}`;
    entries.push(['Archived', `${formatTime(task.archivedAt)}${by} · ${style.dim(how)}`]);
  }
  return entries;
}

/** M7: "Check again  2026-12-01 · Wait for the bank's answer", the day marked once it has come. */
function checkAgainEntries(context: CommandContext, task: Pick<Task, 'checkAgain'>): [string, string][] {
  if (!task.checkAgain) return [];
  const label = checkAgainLabel(task.checkAgain);
  return [['Check again', task.checkAgain.on <= localToday() ? context.style.warn(label) : label]];
}

/**
 * M7: the work branch and the linked requests, newest first: "#482  Retry failed webhook deliveries
 * (Open, started on feat/webhook-retries)" with the address under it.
 */
function requestEntries(task: Pick<Task, 'workBranch' | 'pullRequests'>): [string, string][] {
  const entries: [string, string][] = [];
  if (task.workBranch) entries.push(['Branch', task.workBranch]);
  for (const [i, request] of (task.pullRequests ?? []).entries()) {
    const how = pullRequestHowLabel(request);
    entries.push([
      i === 0 ? 'Requests' : '',
      `${requestRef(request.provider, request.number)}  ${request.title} (${pullRequestStateLabel(request.state)}, ${how})`,
    ]);
    entries.push(['', request.url]);
  }
  return entries;
}

/** "Criteria  4 of 6 settled (1 waived)" and the same for done items, for lists that have items. */
function workProgressEntries(task: Pick<Task, 'criteria' | 'doneItems'>): [string, string][] {
  const entries: [string, string][] = [];
  if (task.criteria?.length) entries.push(['Criteria', itemProgress(task.criteria)]);
  if (task.doneItems?.length) entries.push(['Done items', itemProgress(task.doneItems)]);
  return entries;
}

/** A titled list of items: "Acceptance criteria  4 of 6 settled" then a line per item. */
function itemSection(context: CommandContext, title: string, items: readonly WorkItem[]): string {
  const { style } = context;
  const locked = items.some((item) => item.locked) ? style.dim(' · from Backlog.md, read-only') : '';
  return `\n${style.bold(title)}  ${style.dim(itemProgress(items))}${locked}\n${itemLines(items, style)}\n`;
}

/** The two item lists, for the lists that have items. */
function itemSections(context: CommandContext, task: Pick<Task, 'criteria' | 'doneItems'>): string {
  return [
    task.criteria?.length ? itemSection(context, 'Acceptance criteria', task.criteria) : '',
    task.doneItems?.length ? itemSection(context, 'Definition of done', task.doneItems) : '',
  ].join('');
}

/** A titled Markdown text (plan, final summary) with who wrote it, indented under the title. */
function textSection(
  context: CommandContext,
  title: string,
  text: string | null | undefined,
  meta: Task['planMeta'],
): string {
  if (!text?.trim()) return '';
  const { style } = context;
  const byline = workTextByline(meta);
  return `\n${style.bold(title)}${byline ? `  ${style.dim(byline)}` : ''}\n${indentBody(text)}\n`;
}

/**
 * M3: where a mirrored or imported task comes from, the fields Backlog.md owns, and whether its
 * file is gone. Nothing for native tasks.
 */
function backlogFields(task: Task): [string, string][] {
  const entries: [string, string][] = [];
  if (task.backlog) {
    entries.push([
      'Backlog.md',
      task.backlog.file ? `${task.backlog.id}  ${task.backlog.file}` : task.backlog.id,
    ]);
  }
  if (task.locked?.length) {
    entries.push(['Locked', `${task.locked.join(', ')} (change them in Backlog.md)`]);
  }
  if (task.hidden) entries.push(['Hidden', 'its file is gone from the default branch']);
  return entries;
}

/** The --append-notes values as one note, "-" read from stdin; undefined without the flag. */
async function joinedNotes(
  values: string[] | undefined,
  read: (value: string) => Promise<string>,
): Promise<string | undefined> {
  return values?.length ? (await Promise.all(values.map(read))).join('\n\n') : undefined;
}

/** "Added note <id>" under the summary of a create or update that wrote one. */
function addedNote(context: CommandContext, note: { id: string } | null): string {
  return note ? `\nAdded note ${context.style.bold(note.id)}\n` : '';
}

/** The value of --cycle as the API takes it: a number, current, next, or null for none. */
function cycleValue(value: string): string | null {
  const cycle = normalizeCycle(value);
  return cycle === FILTER_NONE ? null : cycle;
}

/** --due and --parent: the value as typed (trimmed), or null for none. */
function valueOrNull(value: string): string | null {
  return isNone(value) ? null : value.trim();
}

/** Today on this machine as YYYY-MM-DD, to mark overdue dates in the list (colour only). */
function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// ---------------------------------------------------------------------------
// zamu tasks list
// ---------------------------------------------------------------------------

export interface ListOptions {
  project?: string[];
  mine?: boolean;
  status?: string[];
  assignee?: string;
  milestone?: string;
  cycle?: string;
  label?: string[];
  due?: string;
  blocked?: boolean;
  topLevel?: boolean;
  parent?: string;
  /** M7: --waiting and --ready-to-check (check-again days). */
  waiting?: boolean;
  readyToCheck?: boolean;
  /** M7: include or only; archived tasks are left out without it. */
  archived?: string;
  /** M10: text to find in the title, the description, the key or the Backlog.md id. */
  search?: string;
  /** M10: true without a value (every kind), else the kinds. */
  drift?: true | string[];
  sort?: string;
  limit?: string;
  cursor?: string;
}

/** The input fields that say where to look or how to page. Any other one narrows the search. */
const SCOPE_FIELDS = new Set(['project', 'text', 'archived', 'order', 'sort', 'limit', 'cursor']);

/**
 * A search that found nothing says where it looked, so nobody takes it for "there is no such task"
 * when another project, another filter or the archive could hold it.
 */
function nothingFound(input: ListTasksInput): string {
  const filtered = Object.keys(input).some((name) => !SCOPE_FIELDS.has(name));
  const scope = input.project
    ? `in ${input.project.join(', ')}`
    : 'in any project you can read in this workspace';
  const wider = [
    ...(input.project ? ['Leave --project out to search every project you can read.'] : []),
    ...(input.archived === undefined ? ['Archived tasks are left out: add --archived include.'] : []),
    ...(/\s/.test(input.text ?? '')
      ? ['The text is matched as one phrase: try a single word of it as well.']
      : []),
  ];
  return `No tasks match "${input.text}" ${scope}${filtered ? ' with the other filters you gave' : ''}.\n${wider
    .map((line) => `  ${line}\n`)
    .join('')}`;
}

export async function listTasks(context: CommandContext, options: ListOptions): Promise<void> {
  if (options.mine && options.assignee !== undefined) {
    throw usageError('Use either --mine or --assignee, not both.');
  }
  if (options.waiting && options.readyToCheck) {
    throw usageError('Use either --waiting or --ready-to-check, not both.');
  }
  const milestoneNone = options.milestone !== undefined && isNone(options.milestone);
  // Only a milestone name needs a project; then this clone's project fills in for --project.
  const milestoneName =
    options.milestone !== undefined &&
    !milestoneNone &&
    !MilestoneId.safeParse(options.milestone.trim()).success;
  // Label names are looked up the same way (label ids need no project).
  const labelName = options.label?.some((value) => !LabelId.safeParse(value).success) ?? false;
  const fallback =
    !options.project?.length && (milestoneName || labelName) ? await resolveProject(context) : null;
  const projects = options.project?.length ? options.project : fallback ? [fallback.key] : undefined;
  const draft = {
    ...(projects ? { project: projects } : {}),
    ...(options.status?.length ? { status: options.status } : {}),
    ...(options.mine ? { assignee: ASSIGNEE_ME } : {}),
    ...(milestoneNone ? { milestone: FILTER_NONE } : {}),
    ...(options.cycle !== undefined ? { cycle: normalizeCycle(options.cycle) } : {}),
    ...(options.due !== undefined ? { due: normalizeChoice(options.due) } : {}),
    ...(options.blocked !== undefined ? { blocked: options.blocked } : {}),
    ...(options.topLevel ? { topLevel: true } : {}),
    ...(options.parent !== undefined ? { parent: options.parent } : {}),
    ...(options.waiting ? { checkAgain: 'waiting' } : {}),
    ...(options.readyToCheck ? { checkAgain: 'ready' } : {}),
    ...(options.archived !== undefined ? { archived: normalizeChoice(options.archived) } : {}),
    ...(options.search !== undefined ? { text: options.search } : {}),
    ...(options.drift !== undefined ? { drift: options.drift === true ? DRIFT_ANY : options.drift } : {}),
    ...(options.sort !== undefined ? { sort: normalizeChoice(options.sort) } : {}),
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
  };
  // Validate what we can before touching the network (and before resolving names).
  const checked = parseInput(ListTasksInput, draft);
  const client = await context.client();
  const assignee =
    options.assignee === undefined
      ? undefined
      : await resolveAssignee(client, options.assignee, { allowAgents: true });
  const milestone =
    options.milestone === undefined || milestoneNone
      ? undefined
      : await resolveMilestone(
          client,
          checked.project?.length === 1 ? checked.project[0] : undefined,
          options.milestone,
        );
  const label = options.label?.length
    ? await resolveLabelIds(client, checked.project, options.label)
    : undefined;
  const input = parseInput(ListTasksInput, {
    ...draft,
    ...(assignee ? { assignee } : {}),
    ...(milestone ? { milestone } : {}),
    ...(label ? { label } : {}),
  });
  const page = await client.tasks.list(input);
  // A server before 0.16 ignores both filters and sends every task. Its rows have no drift field.
  if ((input.text !== undefined || input.drift) && page.items.some((item) => item.drift === undefined)) {
    const flags = [...(input.text !== undefined ? ['--search'] : []), ...(input.drift ? ['--drift'] : [])];
    throw serverError(`${flags.join(' and ')} needs Zamu 0.16 or newer on the server.`);
  }

  emit(context, 'tasks.list', page, (data) => {
    const { style } = context;
    if (data.items.length === 0) {
      if (input.text !== undefined) return nothingFound(input);
      return input.project ? `No tasks in ${input.project.join(', ')} match.\n` : 'No tasks match.\n';
    }
    // Milestone, cycle and the M5 columns appear only when some task has a value for them.
    type Row = (typeof data.items)[number];
    const withMilestone = data.items.some((t) => t.milestone);
    const withCycle = data.items.some((t) => t.cycle);
    const optional = (header: string, value: (t: Row) => string, style?: (t: Row, cell: string) => string) =>
      data.items.some((t) => value(t) !== '') ? [{ header, value, ...(style ? { style } : {}) }] : [];
    const today = localToday();
    const now = context.io.now?.() ?? Date.now();
    const rows = table(
      data.items,
      [
        { header: 'KEY', value: (t) => t.key, style: (_t, cell) => style.bold(cell) },
        {
          header: 'STATUS',
          value: (t) => statusLabel(t.status),
          style: (t, cell) => style.status(t.status, cell),
        },
        {
          header: 'PRIORITY',
          value: (t) => priorityLabel(t.priority),
          style: (t, cell) => style.priority(t.priority, cell),
        },
        // M10: why each task is here. Only asked for with --drift, so other lists keep their columns.
        ...(input.drift ? [{ header: 'DRIFT', value: (t: Row) => driftLabel(t.drift, t.status, now) }] : []),
        { header: 'ASSIGNEE', value: (t) => assigneeLabel(t.assignee) },
        ...(withMilestone
          ? [{ header: 'MILESTONE', value: (t: (typeof data.items)[number]) => t.milestone?.name ?? '' }]
          : []),
        // M8: the wave, with its lock.
        ...optional(
          'WAVE',
          (t) => (t.wave ? `W${t.wave.number}${t.wave.locked ? ' locked' : ''}` : ''),
          (t, cell) => (t.wave?.locked ? style.warn(cell) : cell),
        ),
        ...(withCycle
          ? [
              {
                header: 'CYCLE',
                value: (t: (typeof data.items)[number]) => (t.cycle ? `C${t.cycle.number}` : ''),
              },
            ]
          : []),
        ...optional(
          'DUE',
          (t) => t.dueDate ?? '',
          (t, cell) =>
            t.dueDate && t.dueDate < today && t.status !== 'done' && t.status !== 'canceled'
              ? style.warn(cell)
              : cell,
        ),
        ...optional('LABELS', (t) => (t.labels ?? []).map((l) => l.name).join(', ')),
        ...optional('PARENT', (t) => t.parentKey ?? ''),
        ...optional('SUBTASKS', (t) =>
          t.subtaskProgress && t.subtaskProgress.total > 0
            ? `${t.subtaskProgress.done}/${t.subtaskProgress.total}`
            : '',
        ),
        ...optional(
          'BLOCKED',
          (t) => (t.blocked ? 'blocked' : ''),
          (_t, cell) => style.warn(cell),
        ),
        // M7: the check-again day (marked once it has come), the newest request and the archive date.
        // A list asked for by check-again day has the day and the reason under each task instead (M10).
        ...(input.checkAgain
          ? []
          : optional(
              'CHECK AGAIN',
              (t) => t.checkAgain?.on ?? '',
              (t, cell) => (t.checkAgain && t.checkAgain.on <= today ? style.warn(cell) : cell),
            )),
        ...optional('REQUEST', (t) => {
          if (!t.pullRequest) return '';
          const more = (t.pullRequestCount ?? 1) - 1;
          const ref = requestRef(t.pullRequest.provider, t.pullRequest.number);
          return `${ref} ${pullRequestStateLabel(t.pullRequest.state)}${more > 0 ? ` +${more}` : ''}`;
        }),
        ...optional('ARCHIVED', (t) => (t.archivedAt ? formatDate(t.archivedAt) : '')),
        { header: 'TITLE', value: (t) => t.title },
      ],
      style,
      context.io.columns,
      (t) => (input.checkAgain && t.checkAgain ? checkAgainLabel(t.checkAgain) : null),
    );
    const counts = TASK_STATUSES.filter((status) => data.counts[status] > 0)
      .map((status) => `${statusLabel(status)} ${data.counts[status]}`)
      .join(' · ');
    const footer = [`${data.items.length} shown${counts ? ` · ${counts}` : ''}`];
    if (data.nextCursor) footer.push(`More: add --cursor ${data.nextCursor}`);
    return `${rows}${style.dim(footer.join('\n'))}\n`;
  });
}

// ---------------------------------------------------------------------------
// zamu tasks show
// ---------------------------------------------------------------------------

interface LoadedTimeline {
  items: TimelineItem[];
  counts?: TimelineCounts;
}

/**
 * The task's timeline. A server older than M2 has no /timeline route: fall back to the activity
 * list so zamu tasks show still works there.
 */
async function loadTimeline(client: ApiClient, input: GetTaskInput): Promise<LoadedTimeline> {
  try {
    const timeline = Timeline.parse(await client.tasks.timeline(input));
    return { items: timeline.items, ...(timeline.counts ? { counts: timeline.counts } : {}) };
  } catch (error) {
    if (!(error instanceof ORPCError) || error.status !== 404) throw error;
    const activity = ActivityList.parse(await client.tasks.activity(input)).items;
    return { items: activity.map((entry) => ({ ...entry, kind: 'activity' as const })) };
  }
}

/** "History · 4 notes · 2 comments · 9 changes": the timeline heading with its counts. */
function historyHeading(counts: TimelineCounts | undefined): string {
  if (!counts) return 'History';
  const part = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return [
    'History',
    part(counts.notes, 'note', 'notes'),
    part(counts.comments, 'comment', 'comments'),
    part(counts.history, 'change', 'changes'),
  ].join(' · ');
}

/** "Subtasks  1 of 2 done" then one line per subtask, canceled ones included. */
function subtaskEntries(task: Pick<Task, 'subtasks' | 'subtaskProgress'>): [string, string][] {
  const subtasks = task.subtasks ?? [];
  if (subtasks.length === 0) return [];
  const progress = task.subtaskProgress ?? { done: 0, total: 0 };
  return [
    ['Subtasks', `${progress.done} of ${progress.total} done`],
    ...subtasks.map((subtask): [string, string] => ['', relatedLine(subtask)]),
  ];
}

/** What --section takes. notes, comments and history (the changes) come from the timeline. */
export const SHOW_SECTIONS = [
  'criteria',
  'dod',
  'description',
  'plan',
  'summary',
  'notes',
  'comments',
  'history',
] as const;

type ShowSection = (typeof SHOW_SECTIONS)[number];

const TIMELINE_SECTIONS: readonly ShowSection[] = ['notes', 'comments', 'history'];

export interface ShowOptions {
  project?: string;
  section?: string[];
  brief?: boolean;
  newestFirst?: boolean;
}

/** The --section names, checked before any request; null without the flag. */
function chosenSections(options: ShowOptions): ShowSection[] | null {
  if (options.section === undefined) return null;
  if (options.brief) throw usageError('Use either --brief or --section, not both.');
  const names = options.section.map((name) => name.toLowerCase());
  const unknown = names.find((name) => !SHOW_SECTIONS.some((section) => section === name));
  if (unknown !== undefined || names.length === 0) {
    throw usageError(
      `${unknown === undefined ? '--section needs a name' : `Unknown section "${unknown}"`}. ` +
        `Sections: ${SHOW_SECTIONS.join(', ')}.`,
    );
  }
  return SHOW_SECTIONS.filter((section) => names.includes(section));
}

/** One section of --section. An empty one reads "Plan  none", so it is not taken for a missing line. */
function sectionText(
  context: CommandContext,
  section: ShowSection,
  task: Task,
  timeline: TimelineItem[],
): string {
  const { style } = context;
  const orNone = (title: string, text: string) => text || `\n${style.bold(title)}  ${style.dim('none')}\n`;
  const items = (title: string, list: WorkItem[] | undefined) =>
    orNone(title, list?.length ? itemSection(context, title, list) : '');
  const entries = (title: string, kind: TimelineItem['kind']) => {
    const found = timeline.filter((item) => item.kind === kind);
    const heading = `\n${style.bold(title)}  ${style.dim(String(found.length))}\n`;
    return orNone(title, found.length ? `${heading}${timelineText(found, style)}` : '');
  };
  switch (section) {
    case 'criteria':
      return items('Acceptance criteria', task.criteria);
    case 'dod':
      return items('Definition of done', task.doneItems);
    case 'description':
      return orNone('Description', textSection(context, 'Description', task.description, null));
    case 'plan':
      return orNone('Plan', textSection(context, 'Plan', task.plan, task.planMeta));
    case 'summary':
      return orNone(
        'Final summary',
        textSection(context, 'Final summary', task.finalSummary, task.finalSummaryMeta),
      );
    case 'notes':
      return entries('Notes', 'note');
    case 'comments':
      return entries('Comments', 'comment');
    case 'history':
      return entries('History', 'activity');
  }
}

/** The label and value lines under the title of zamu tasks show. */
function showFields(context: CommandContext, t: Task): string {
  const createdBy = t.createdOnBehalfOf
    ? `${t.createdBy.name} for ${t.createdOnBehalfOf.name}`
    : t.createdBy.name;
  return fields(
    [
      ['Status', statusField(context, t)],
      ...archiveEntries(context, t),
      ['Priority', context.style.priority(t.priority, priorityLabel(t.priority))],
      ['Assignee', assigneeLabel(t.assignee)],
      ...checkAgainEntries(context, t),
      ...planningFields(context, t),
      ...fieldEntries(t),
      ...subtaskEntries(t),
      ...relatedEntries('Blocked by', t.blockedBy ?? []),
      ...relatedEntries('Blocks', t.blocks ?? []),
      ...requestEntries(t),
      ...workProgressEntries(t),
      ['Project', `${t.project.key}  ${t.project.name}`],
      ...backlogFields(t),
      ['Created', `${formatTime(t.createdAt)} by ${createdBy}`],
      ['Updated', formatTime(t.updatedAt)],
    ],
    context.style,
  );
}

export async function showTask(
  context: CommandContext,
  key: string,
  options: ShowOptions = {},
): Promise<void> {
  const sections = chosenSections(options);
  const ref = await taskRef(context, key, options.project);
  parseInput(GetTaskInput, ref);
  const client = await context.client();
  // --section and --brief shape the text only: --json always carries the whole task and its timeline.
  const needsTimeline =
    context.json ||
    (sections ? sections.some((section) => TIMELINE_SECTIONS.includes(section)) : !options.brief);
  const noTimeline: LoadedTimeline = { items: [] };
  const [task, loaded] = await withTaskRef(context, ref, (r) => {
    const input = parseInput(GetTaskInput, r);
    return Promise.all([client.tasks.get(input), needsTimeline ? loadTimeline(client, input) : noTimeline]);
  });
  const timeline = loaded.items;
  const activity = timeline.filter((item) => item.kind === 'activity');
  const counts = loaded.counts ? { timelineCounts: loaded.counts } : {};

  emit(context, 'tasks.show', { task, activity, timeline, ...counts }, (data) => {
    const { style } = context;
    const t = data.task;
    const entries = options.newestFirst ? (data.timeline ?? []).toReversed() : (data.timeline ?? []);
    const head = `${style.bold(t.key)}  ${style.bold(t.title)}\n`;
    if (sections) {
      return head + sections.map((section) => sectionText(context, section, t, entries)).join('');
    }
    if (options.brief) return head + showFields(context, t) + itemSections(context, t);
    // As on the task page: the summary first, then the description, the lists and the plan.
    const parts = [
      head,
      showFields(context, t),
      textSection(context, 'Final summary', t.finalSummary, t.finalSummaryMeta),
    ];
    if (t.description?.trim()) parts.push(`\n${t.description.replace(/\s+$/, '')}\n`);
    parts.push(itemSections(context, t));
    parts.push(textSection(context, 'Plan', t.plan, t.planMeta));
    const history = timelineText(entries, style);
    if (history) parts.push(`\n${style.dim(historyHeading(data.timelineCounts))}\n`, history);
    return parts.join('');
  });
}

// ---------------------------------------------------------------------------
// zamu tasks create
// ---------------------------------------------------------------------------

export interface CreateOptions extends CreateWorkOptions {
  project?: string;
  description?: string;
  priority?: string;
  assignee?: string;
  status?: string;
  milestone?: string;
  cycle?: string;
  label?: string[];
  due?: string;
  parent?: string;
  blockedBy?: string[];
  /** --title, for the title given as a flag instead of the argument. */
  title?: string;
  /** --append-notes: a work note written on the new task; repeated ones join into one note. */
  appendNotes?: string[];
  /** M10: --from: a JSON file with several tasks, or "-" for stdin (batch.ts). */
  from?: string;
  /** M10: --dry-run: with --from, check the file and create nothing. */
  dryRun?: boolean;
}

/** The note of tasks create failed: the task exists, so the error names it and how to add the note. */
function noteLost(context: CommandContext, key: string, cause: unknown): unknown {
  if (cause instanceof QueuedWrite) {
    context.io.stderr(`${key} was created. Only its note waits in the offline queue.\n`);
    return cause;
  }
  const error = toCliError(cause, context.url);
  const detail = `${key} was created, but its note was not saved: ${error.message}`;
  const hint = `Add the note with zamu notes add ${key} "text". Don't create the task again.`;
  return new CliError({ ...error.problem, detail }, error.exitCode, [...error.hints, hint], detail);
}

export async function createTask(
  context: CommandContext,
  titleWords: string[],
  options: CreateOptions,
): Promise<void> {
  if (options.from !== undefined) {
    return createTasksFromFile(context, titleWords, { ...options, from: options.from });
  }
  if (options.dryRun) throw usageError('--dry-run goes with --from FILE.');
  if (options.title !== undefined && titleWords.length) {
    throw usageError('Give the title once: as the argument or with --title, not both.');
  }
  const title = options.title ?? titleWords.join(' ');
  if (!title.trim()) throw usageError('The task needs a title: zamu tasks create "Title".');
  const milestoneNone = options.milestone !== undefined && isNone(options.milestone);
  checkStdinFlags(options);
  const read = stdinReader(context);
  const project = await requireProject(context, options.project);
  context.target = { ...context.target, project };
  const notes = await joinedNotes(options.appendNotes, read);
  // Checked before the task is created, with a key that only has to look like one.
  if (notes !== undefined) parseInput(CreateCommentInput, { key: `${project}-1`, body: notes, kind: 'note' });
  const draft = {
    project,
    title,
    ...(options.description !== undefined ? { description: await read(options.description) } : {}),
    ...(options.priority !== undefined ? { priority: normalizeChoice(options.priority) } : {}),
    ...(options.status !== undefined ? { status: normalizeChoice(options.status) } : {}),
    ...(options.cycle !== undefined ? { cycle: cycleValue(options.cycle) } : {}),
    ...(options.label?.length ? { labels: options.label } : {}),
    ...(options.due !== undefined ? { dueDate: valueOrNull(options.due) } : {}),
    ...(options.parent !== undefined ? { parent: valueOrNull(options.parent) } : {}),
    ...(options.blockedBy?.length ? { blockedBy: options.blockedBy } : {}),
    ...(await createWorkFields(options, read)),
  };
  const checked = parseInput(CreateTaskInput, draft);
  const client = await context.client();
  const assignee =
    options.assignee === undefined
      ? undefined
      : await resolveAssignee(client, options.assignee, { allowAgents: false });
  const milestone =
    options.milestone === undefined || milestoneNone
      ? undefined
      : await resolveMilestone(client, checked.project, options.milestone);
  const input = parseInput(CreateTaskInput, {
    ...draft,
    ...(assignee ? { assignee } : {}),
    ...(milestone ? { milestone } : {}),
  });
  const task = await client.tasks.create(input);
  const note =
    notes === undefined
      ? null
      : await postNote(context, client, { key: task.key }, notes).catch((error: unknown) => {
          throw noteLost(context, task.key, error);
        });
  emit(context, 'tasks.create', task, (data) =>
    [taskSummary(context, 'Created', data), itemSections(context, data), addedNote(context, note)].join(''),
  );
}

// ---------------------------------------------------------------------------
// zamu tasks update
// ---------------------------------------------------------------------------

export interface UpdateOptions extends UpdateWorkOptions {
  project?: string;
  status?: string;
  priority?: string;
  assignee?: string;
  unassign?: boolean;
  title?: string;
  description?: string;
  milestone?: string;
  cycle?: string;
  label?: string[];
  removeLabel?: string[];
  due?: string;
  parent?: string;
  blockedBy?: string[];
  unblock?: string[];
  /**
   * --waive-ac, --waive-dod, --reason, --check-again and --no-check-again in typed order (all of
   * them hold the same list).
   */
  waiveAc?: WaiveToken[];
  waiveDod?: WaiveToken[];
  reason?: WaiveToken[];
  checkAgain?: WaiveToken[];
  /** --append-notes: a work note written after the update; repeated ones join into one note. */
  appendNotes?: string[];
  /** M8: --wave <number, W3, name or id>; --no-wave (false) takes the task out of its wave. */
  wave?: string | false;
}

/** The statuses that start a task, for the locked-wave warning (M8). */
const STARTED = new Set(['in_progress', 'in_review']);

/** A network failure with the reason nothing was queued, under the message and in the detail. */
function notQueued(error: CliError, why: string): CliError {
  const detail = [error.problem.detail ?? error.message, why].join(' ');
  return new CliError({ ...error.problem, detail }, error.exitCode, [...error.hints, why], error.message);
}

/**
 * The wave id of --wave <ref> from what zamu remembers (waves-memory.ts), for when the server doesn't
 * answer: the milestone from --milestone or the task's last seen one, the wave by id, number or
 * name. Null when zamu hasn't seen it.
 */
async function rememberedWaveId(
  context: CommandContext,
  ref: TaskRef,
  value: string,
  milestoneOption: string | undefined,
): Promise<string | null> {
  const memory = await rememberedWaves(context.io, statusBucket(context.url ?? '', context.workspaceId));
  let milestoneId: string | null | undefined;
  if (milestoneOption === undefined) milestoneId = memory.tasks[ref.key.trim().toUpperCase()]?.milestone;
  else if (MilestoneId.safeParse(milestoneOption.trim()).success) milestoneId = milestoneOption.trim();
  else {
    const project = (ref.project ?? refPrefix(ref.key)).toUpperCase();
    const name = milestoneOption.trim().toLowerCase();
    milestoneId = Object.entries(memory.milestones).find(
      ([, milestone]) => milestone.project === project && milestone.name.trim().toLowerCase() === name,
    )?.[0];
  }
  const milestone = milestoneId ? memory.milestones[milestoneId] : undefined;
  if (!milestone) return null;
  try {
    return findWave(milestone.waves, value, milestone.name).id;
  } catch {
    return null;
  }
}

/**
 * --wave <ref> as a wave id: looked up among the waves of --milestone, else of the task's milestone.
 * Returns the task's app key too (the command may name a Backlog.md id). When the server doesn't
 * answer, the waves zamu remembers stand in, so the update can still be queued.
 */
async function resolveTaskWave(
  context: CommandContext,
  client: ApiClient,
  ref: TaskRef,
  value: string,
  milestoneOption: string | undefined,
): Promise<{ id: string; target: TaskRef }> {
  try {
    const current = await withTaskRef(context, ref, (r) => client.tasks.get(parseInput(GetTaskInput, r)));
    const target: TaskRef = { key: current.key };
    context.target = { ...context.target, task: target };
    let milestoneId: string;
    if (milestoneOption !== undefined) {
      milestoneId = await resolveMilestone(client, current.project.key, milestoneOption);
    } else if (current.milestone) {
      milestoneId = current.milestone.id;
    } else {
      throw usageError(
        `${current.key} has no milestone, so --wave ${value} names no wave. Add --milestone <name> to ` +
          'look the wave up in that milestone.',
      );
    }
    const plan = await client.milestones.plan({ id: milestoneId });
    return { id: findWave(plan.waves, value, plan.milestone.name).id, target };
  } catch (error) {
    if (!(error instanceof CliError) || error.exitCode !== EXIT.server) throw error;
    const id = await rememberedWaveId(context, ref, value, milestoneOption);
    if (id) return { id, target: ref };
    const key = ref.key.trim().toUpperCase();
    throw notQueued(
      error,
      `Nothing was queued: zamu hasn't seen the waves of ${key}'s milestone on this machine, so ` +
        `--wave ${value} couldn't be looked up. Run zamu milestones show <milestone> once the server ` +
        'answers, or pass the wave id.',
    );
  }
}

/**
 * M10: one line after an update whose items and status no longer agree, or nothing. "Every item is
 * settled" wins over "still Todo". Tasks of a mirrored project get none: their status changes in the
 * Backlog.md files.
 */
function driftHint(task: Task, work: Record<string, unknown>): string {
  if (task.locked?.length || !touchesItems(work)) return '';
  const waiting = task.status === 'backlog' || task.status === 'todo';
  if (!waiting && task.status !== 'in_progress') return '';
  const items = [...(task.criteria ?? []), ...(task.doneItems ?? [])];
  if (items.length > 0 && items.every((item) => item.state !== 'open')) {
    return `\nHint: every item of ${task.key} is settled. Move it to In review with --status in_review.\n`;
  }
  if (waiting && ('checkCriteria' in work || 'checkDoneItems' in work)) {
    return `\nHint: ${task.key} is still ${statusLabel(task.status)}. Add --status in_progress when you start it.\n`;
  }
  return '';
}

export async function updateTask(
  context: CommandContext,
  key: string,
  options: UpdateOptions,
): Promise<void> {
  if (options.assignee !== undefined && options.unassign) {
    throw usageError('Use either --assignee or --unassign, not both.');
  }
  checkStdinFlags(options);
  const read = stdinReader(context);
  const waives = resolveWaives(
    options.waiveAc ?? options.waiveDod ?? options.reason ?? options.checkAgain ?? [],
  );
  const milestoneNone = options.milestone !== undefined && isNone(options.milestone);
  // M8: --no-wave and --wave none take the task out of its wave; an id needs no lookup.
  const waveOut = options.wave === false || (typeof options.wave === 'string' && isNone(options.wave));
  const waveRef = typeof options.wave === 'string' && !waveOut ? options.wave.trim() : undefined;
  const waveId = waveRef && WaveId.safeParse(waveRef).success ? waveRef : undefined;
  if (milestoneNone && waveRef) {
    throw usageError(
      'A task in a wave is in its milestone. Use either --milestone none or --wave, not both.',
    );
  }
  const ref = await taskRef(context, key, options.project);
  const work = await updateWorkFields(options, waives, read);
  const notes = await joinedNotes(options.appendNotes, read);
  const draft = {
    ...ref,
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.description !== undefined ? { description: await read(options.description) } : {}),
    ...(options.status !== undefined ? { status: normalizeChoice(options.status) } : {}),
    ...(options.priority !== undefined ? { priority: normalizeChoice(options.priority) } : {}),
    ...(options.unassign ? { assignee: null } : {}),
    ...(milestoneNone ? { milestone: null } : {}),
    ...(options.cycle !== undefined ? { cycle: cycleValue(options.cycle) } : {}),
    ...(options.label?.length ? { addLabels: options.label } : {}),
    ...(options.removeLabel?.length ? { removeLabels: options.removeLabel } : {}),
    ...(options.due !== undefined ? { dueDate: valueOrNull(options.due) } : {}),
    ...(options.parent !== undefined ? { parent: valueOrNull(options.parent) } : {}),
    ...(options.blockedBy?.length ? { addBlockers: options.blockedBy } : {}),
    ...(options.unblock?.length ? { removeBlockers: options.unblock } : {}),
    ...(waives.checkAgain !== undefined ? { checkAgain: waives.checkAgain } : {}),
    ...(waveOut ? { wave: null } : {}),
    ...(waveId ? { wave: waveId } : {}),
    ...work,
  };
  if (typeof draft.status === 'string') context.target = { ...context.target, status: draft.status };
  const changes = Object.keys(draft).some((name) => name !== 'key' && name !== 'project');
  const stub = {
    ...(options.assignee !== undefined ? { assignee: ASSIGNEE_ME } : {}),
    ...(options.milestone !== undefined ? { milestone: null } : {}),
    ...(waveRef && !waveId ? { wave: null } : {}),
  };

  // Only --append-notes: the note is the whole command.
  if (notes !== undefined && !changes && Object.keys(stub).length === 0) {
    parseInput(CreateCommentInput, { ...ref, body: notes, kind: 'note' });
    const client = await context.client();
    const note = await postNote(context, client, ref, notes);
    emit(context, 'notes.add', note, (data) => noteSummary(context, data));
    return;
  }
  if (notes !== undefined) parseInput(CreateCommentInput, { ...ref, body: notes, kind: 'note' });

  // `me` and null stand in for names still to be resolved, so "change at least one field" passes.
  parseInput(UpdateTaskInput, { ...draft, ...stub });
  const client = await context.client();
  const assignee =
    options.assignee === undefined
      ? undefined
      : await resolveAssignee(client, options.assignee, { allowAgents: false });
  // Milestone names are looked up in the task's own project, so a name needs the task first (a
  // Backlog.md id does not name its project). Its app key then addresses the update.
  let target: TaskRef = ref;
  let milestone: string | undefined;
  let wave: string | undefined;
  if (waveRef && !waveId) {
    // The wave decides the milestone: --milestone only says where to look the wave up.
    const resolved = await resolveTaskWave(context, client, ref, waveRef, options.milestone);
    wave = resolved.id;
    target = resolved.target;
  } else if (options.milestone !== undefined && !milestoneNone) {
    const value = options.milestone;
    if (MilestoneId.safeParse(value.trim()).success) milestone = value.trim();
    else {
      const current = await withTaskRef(context, ref, (r) => client.tasks.get(parseInput(GetTaskInput, r)));
      target = { key: current.key };
      context.target = { ...context.target, task: target };
      milestone = await resolveMilestone(client, current.project.key, value);
    }
  }
  const task = await withTaskRef(context, target, (r) =>
    client.tasks.update(
      parseInput(UpdateTaskInput, {
        ...draft,
        key: r.key,
        project: r.project,
        ...(assignee ? { assignee } : {}),
        ...(milestone ? { milestone } : {}),
        ...(wave ? { wave } : {}),
      }),
    ),
  ).catch((error: unknown) =>
    // Offline queue (M6): an update queued because the server didn't answer queues its note behind it.
    notes === undefined
      ? Promise.reject(error)
      : queueBehind(error, 'comments.create', { ...target, body: notes, kind: 'note' }),
  );
  // The note goes after the update, so a refused update writes no note.
  const note = notes === undefined ? null : await postNote(context, client, { key: task.key }, notes);
  emit(context, 'tasks.update', task, (data) =>
    [
      taskSummary(context, 'Updated', data),
      touchesItems(work) ? itemSections(context, data) : '',
      addedNote(context, note),
      driftHint(data, work),
    ].join(''),
  );
  // M8: a person may start a task in a locked wave (an agent is refused with WAVE_LOCKED): say so.
  if (typeof draft.status === 'string' && STARTED.has(draft.status) && task.wave?.locked) {
    const until = task.wave.lockedUntil ? ` until W${task.wave.lockedUntil.number} passes` : '';
    context.io.stderr(`Warning: ${task.key} is in W${task.wave.number}, which is locked${until}.\n`);
  }
}

// ---------------------------------------------------------------------------
// zamu tasks archive | restore (M7)
// ---------------------------------------------------------------------------

/** Task keys from the arguments, each one also comma-separated: `PAY-12 PAY-13` or `PAY-12,PAY-13`. */
function bulkKeys(values: readonly string[]): string[] {
  return values.reduce<string[]>((keys, value) => collectKeys(value, keys), []);
}

/** "Archived 2 tasks" then one line per task. */
function bulkSummary(context: CommandContext, head: string, data: TaskBulkResult, tail = ''): string {
  const { style } = context;
  const count = data.items.length === 1 ? '1 task' : `${data.items.length} tasks`;
  const lines = data.items.map(
    (task) =>
      `  ${style.bold(task.key)}  ${task.title} (${style.status(task.status, statusLabel(task.status))})`,
  );
  return `${head} ${count}.${tail}\n${lines.join('\n')}\n`;
}

/** The key the error messages name when the command works on one task. */
function singleTarget(context: CommandContext, keys: readonly string[]): void {
  const [only] = keys;
  if (keys.length === 1 && only) context.target = { ...context.target, task: { key: only } };
}

/**
 * zamu tasks archive KEY...: archives tasks in any status, all or nothing. Archived tasks leave lists,
 * boards and Home and refuse every write until restored.
 */
export async function archiveTasks(context: CommandContext, values: string[]): Promise<void> {
  const input = parseInput(ArchiveTasksInput, { keys: bulkKeys(values) });
  singleTarget(context, input.keys);
  const client = await context.client();
  const result = await client.tasks.archive(input);
  emit(context, 'tasks.archive', result, (data) =>
    bulkSummary(
      context,
      'Archived',
      data,
      ` Archived tasks are read-only and left out of lists; zamu tasks restore ${data.items.map((t) => t.key).join(' ')} brings them back.`,
    ),
  );
}

/** zamu tasks restore KEY...: takes tasks out of the archive, all or nothing. */
export async function restoreTasks(context: CommandContext, values: string[]): Promise<void> {
  const input = parseInput(RestoreTasksInput, { keys: bulkKeys(values) });
  singleTarget(context, input.keys);
  const client = await context.client();
  const result = await client.tasks.restore(input);
  emit(context, 'tasks.restore', result, (data) => bulkSummary(context, 'Restored', data));
}
