import type {
  HomeAgent,
  HomeAgentAction,
  HomeDeadline,
  HomeGroup,
  HomeGroupKey,
  HomeItem,
  HomeTab,
  TaskDrift,
  TaskStatus,
  UserRef,
} from '@zamu/contracts';
import { describeActivity } from '~/features/tasks/format';
import { progressText } from '~/features/views/work-progress';
import { formatShortDate, mergedOpenText, type PillTone, STATUS_LABELS } from '~/ui';

// The words of Home (frames 099–106, M7 frames 064 and 065, and the simplified Home in
// .agent/design/home-calm): group titles and hints, a row's one pill and its age, the deadlines
// strip and the agent cards. Pure, so the screen and its tests share them.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function elapsed(iso: string, now: number): number {
  return Math.max(0, now - new Date(iso).getTime());
}

/** "just now", "40 min ago", "2 h ago", "1 d ago". */
export function agoText(iso: string, now: number): string {
  const ms = elapsed(iso, now);
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  return `${Math.floor(ms / DAY)} d ago`;
}

/** "for 22 min", "for 3 h", "for 2 d": how long an agent has held its task. */
export function forText(iso: string, now: number): string {
  const ms = elapsed(iso, now);
  if (ms < HOUR) return `for ${Math.max(1, Math.floor(ms / MINUTE))} min`;
  if (ms < DAY) return `for ${Math.floor(ms / HOUR)} h`;
  return `for ${Math.floor(ms / DAY)} d`;
}

/** People by first name ("Tomás"), agents by their whole name ("claude-dev"). */
export function shortName(user: Pick<UserRef, 'name' | 'kind'>): string {
  if (user.kind === 'agent') return user.name;
  return user.name.trim().split(/\s+/)[0] ?? user.name;
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

const GROUP_TITLES: Record<HomeGroupKey, string> = {
  review: 'Needs your review',
  reviewOlder: 'Older than a week',
  mergedOpen: 'Merged with open criteria',
  checkAgain: 'Check again',
  mentions: 'Mentions',
  blocked: 'Blocked',
  overdue: 'Overdue',
  drift: 'Status out of date',
  assigned: 'Assigned to you',
  dueThisWeek: 'Due this week',
  waiting: 'Waiting on a person',
};

/** Group header: "Needs your review" on Mine, "Needs review" on Everyone. */
export function groupTitle(key: HomeGroupKey, tab: HomeTab): string {
  if (key === 'review' && tab === 'everyone') return 'Needs review';
  return GROUP_TITLES[key];
}

/** The quiet hint after the count; empty when the design has none. */
export function groupHint(group: Pick<HomeGroup, 'key' | 'items'>, tab: HomeTab): string {
  switch (group.key) {
    case 'review': {
      if (tab !== 'everyone') return 'Agents and teammates asked you to look';
      const projects = new Set(group.items.map((item) => item.task.project.key)).size;
      return projects === 1 ? 'In 1 project' : `Across ${projects} projects`;
    }
    case 'mergedOpen':
      return tab === 'mine'
        ? 'Done through a merge. Check the criteria, waive them or reopen the task.'
        : 'Done through a merge, with criteria still open.';
    case 'checkAgain':
      return 'The day you set has come.';
    case 'mentions':
      return 'Unanswered';
    case 'blocked':
      return tab === 'mine' ? 'Your tasks waiting on another task' : '';
    case 'drift':
      // Blocked, Overdue and Assigned hold the viewer's own tasks only.
      return tab === 'mine' ? "Your tasks and your agents'" : '';
    case 'assigned':
      return 'By priority, then due date';
    case 'waiting':
      return 'Agents asked a question or need a review';
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** Groups whose rows all share a status: their rows leave the status glyph out. */
const ONE_STATUS_GROUPS: ReadonlySet<HomeGroupKey> = new Set(['review', 'reviewOlder', 'mergedOpen']);

/** Whether a row in `group` draws its status glyph. */
export function showsStatus(group: HomeGroupKey): boolean {
  return !ONE_STATUS_GROUPS.has(group);
}

/** The one pill a row draws, or null. */
export type RowPill =
  | { kind: 'pill'; text: string; tone: PillTone }
  | { kind: 'due'; dueDate: string }
  | { kind: 'checkAgain'; on: string; reason: string };

const MAX_BLOCKERS = 2;

/**
 * A row's one pill, in this order: the group's own marker ("Merged with 2 open criteria", the
 * check-again chip, the due chip in Overdue, Due this week and Assigned, "Waits on PAY-120" in
 * Blocked, why the status is out of date in its group), then blocked, overdue, open criteria ("3 of 5
 * criteria", left out once none is open), blocks N, and last an out of date status: a hint that never
 * takes another pill's place. Cycle, unassigned and question show in the peek and the task view only;
 * Urgent and High are the mark before the title (HomeRow). `now` is useNow()'s value, which "Quiet for
 * 12 days" needs.
 */
export function rowPill(item: HomeItem, group: HomeGroupKey, now: number | null = null): RowPill | null {
  const { reason, task } = item;
  if (reason.kind === 'drift') {
    return driftPill({ kind: reason.drift, since: reason.since }, task.status, now);
  }
  if (reason.kind === 'mergedOpen') return { kind: 'pill', text: mergedOpenText(reason), tone: 'accent' };
  if (reason.kind === 'checkAgain') return { kind: 'checkAgain', on: reason.on, reason: reason.reason };
  if (reason.kind === 'blocked') {
    const keys = reason.blockers.map((blocker) => blocker?.key ?? 'a removed task');
    const more = keys.length > MAX_BLOCKERS ? ` +${keys.length - MAX_BLOCKERS}` : '';
    return {
      kind: 'pill',
      text: `Waits on ${keys.slice(0, MAX_BLOCKERS).join(', ')}${more}`,
      tone: 'default',
    };
  }
  if ((group === 'overdue' || group === 'dueThisWeek' || group === 'assigned') && task.dueDate) {
    return { kind: 'due', dueDate: task.dueDate };
  }
  const pills = item.pills;
  if (pills.some((pill) => pill.kind === 'blocked')) return { kind: 'pill', text: 'Blocked', tone: 'warn' };
  const overdue = pills.find((pill) => pill.kind === 'overdue');
  if (overdue) return { kind: 'pill', text: `${overdue.daysOverdue} d overdue`, tone: 'warn' };
  const criteria = task.criteriaProgress;
  if (criteria && criteria.open > 0) {
    return { kind: 'pill', text: progressText('criteria', criteria), tone: 'default' };
  }
  const blocks = pills.find((pill) => pill.kind === 'blocks');
  if (blocks) return { kind: 'pill', text: `Blocks ${blocks.count}`, tone: 'default' };
  const drift = pills.find((pill) => pill.kind === 'drift');
  return drift ? driftPill({ kind: drift.drift, since: drift.since }, task.status, now) : null;
}

/** An out of date status as a pill, in the quiet tone: nobody waits on it. */
function driftPill(drift: TaskDrift, status: TaskStatus, now: number | null): RowPill | null {
  const text = driftText(drift, status, now);
  return text ? { kind: 'pill', text, tone: 'default' } : null;
}

/**
 * Why a status is out of date: "All items settled", "Started, still Todo", "Quiet for 12 days". Plain
 * "Quiet" until the browser's clock is known. Null for a started task that was just moved out of
 * Backlog and Todo: the cached row has the new status before Home loads again.
 */
export function driftText(drift: TaskDrift, status: TaskStatus, now: number | null): string | null {
  switch (drift.kind) {
    case 'settled':
      return 'All items settled';
    case 'started':
      return status === 'backlog' || status === 'todo' ? `Started, still ${STATUS_LABELS[status]}` : null;
    case 'quiet': {
      const days = now == null || drift.since == null ? 0 : Math.floor(elapsed(drift.since, now) / DAY);
      return days === 0 ? 'Quiet' : `Quiet for ${days} ${days === 1 ? 'day' : 'days'}`;
    }
  }
}

/** "now", "40 min", "21 h", "6 d", "5 w": the short age at the end of a row. */
export function shortAge(iso: string, now: number): string {
  const ms = elapsed(iso, now);
  if (ms < MINUTE) return 'now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`;
  const days = Math.floor(ms / DAY);
  return days < 7 ? `${days} d` : `${Math.floor(days / 7)} w`;
}

/**
 * The end of a row: how long it has waited, and on some rows who it is about. Reviews count from
 * the move to In review, mentions from the comment, merged tasks from the merge, quiet tasks from
 * the last update or comment (as their pill does), the rest from the last update. Mentions name the
 * author ("Tomás · 2 h"), Everyone names who a row waits on ("Ana · 21 h"), and Agents names the
 * person ("for Ana · 3 h"). Empty until the browser's clock is known.
 */
export function ageText(item: HomeItem, tab: HomeTab, now: number | null): string {
  if (now == null) return '';
  const { reason, task } = item;
  const at =
    reason.kind === 'review' || reason.kind === 'mention' || reason.kind === 'mergedOpen'
      ? reason.at
      : reason.kind === 'drift' && reason.since
        ? reason.since
        : task.updatedAt;
  const age = shortAge(at, now);
  let who: string | null = null;
  if (tab === 'agents') {
    const person =
      reason.kind === 'review' ? reason.waitingOn : reason.kind === 'mention' ? reason.mentioned : null;
    who = person ? `for ${shortName(person)}` : null;
  } else if (reason.kind === 'mention') {
    who = shortName(reason.author);
  } else if (tab === 'everyone') {
    const person = reason.kind === 'review' ? reason.waitingOn : task.assignee;
    who = person ? shortName(person) : null;
  }
  return who ? `${who} · ${age}` : age;
}

// ---------------------------------------------------------------------------
// Deadlines strip
// ---------------------------------------------------------------------------

export interface DeadlineView {
  id: string;
  kind: HomeDeadline['kind'];
  name: string;
  meta: string;
  when: string;
  overdue: boolean;
  /** Where it leads. */
  to:
    | { kind: 'milestone'; projectKey: string; milestoneId: string }
    | { kind: 'cycle'; projectKey: string; cycleNumber: number }
    | { kind: 'task'; projectKey: string; taskKey: string };
}

function inDays(days: number): string {
  if (days < 0) return days === -1 ? '1 day overdue' : `${-days} days overdue`;
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

function percent(progress: { done: number; total: number }): string {
  return `${progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100)}%`;
}

export function deadlineView(deadline: HomeDeadline, today?: string): DeadlineView {
  switch (deadline.kind) {
    case 'milestone':
      return {
        id: `milestone:${deadline.milestone.id}`,
        kind: 'milestone',
        name: deadline.milestone.name,
        meta: `${formatShortDate(deadline.milestone.targetDate, today)} · ${percent(deadline.progress)}`,
        when: inDays(deadline.daysLeft),
        overdue: deadline.daysLeft < 0,
        to: { kind: 'milestone', projectKey: deadline.project.key, milestoneId: deadline.milestone.id },
      };
    case 'cycle':
      return {
        id: `cycle:${deadline.project.key}:${deadline.cycle.number}`,
        kind: 'cycle',
        name: `Cycle ${deadline.cycle.number}`,
        meta: `ends ${formatShortDate(deadline.cycle.endsOn, today)}`,
        // daysLeft counts today: 1 on the last day.
        when: inDays(deadline.daysLeft - 1),
        overdue: false,
        to: { kind: 'cycle', projectKey: deadline.project.key, cycleNumber: deadline.cycle.number },
      };
    case 'task':
      return {
        id: `task:${deadline.task.key}`,
        kind: 'task',
        name: deadline.task.key,
        meta: deadline.task.title,
        when: inDays(deadline.daysLeft),
        overdue: deadline.daysLeft < 0,
        to: { kind: 'task', projectKey: deadline.task.project.key, taskKey: deadline.task.key },
      };
  }
}

// ---------------------------------------------------------------------------
// Agent cards
// ---------------------------------------------------------------------------

function listNames(users: readonly UserRef[]): string {
  const names = users.map(shortName);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** One line of an agent's log: "moved to In review", "asked Ana a question", "commented". */
export function actionText(action: HomeAgentAction): string {
  if (action.kind === 'comment') {
    if (action.mentions.length === 0) return 'commented';
    const names = listNames(action.mentions);
    return action.excerpt.includes('?') ? `asked ${names} a question` : `mentioned ${names}`;
  }
  const [only, ...rest] = action.changes;
  if (action.type !== 'task.created' && only?.field === 'status' && rest.length === 0 && only.to) {
    return `moved to ${STATUS_LABELS[only.to]}`;
  }
  return describeActivity(action);
}

/** "acts for Ana"; empty when the agent has no responsible human. */
export function actsForText(agent: HomeAgent['agent']): string {
  return agent.responsible ? `acts for ${shortName(agent.responsible)}` : '';
}
