// The Home preview of Settings › Projects (M12): the first rows of Assigned to you, which of them change
// place while a project or a line is moved, and the sentence under them.
import {
  RANKING_PREVIEW_LIMIT,
  type RankedProject,
  type RankingPreviewTask,
  rankingPreview,
} from '@zamu/contracts';
import { countWord } from '~/ui';
import { LEVEL_NAMES, type RankingDrop } from './ranking';

export interface PreviewRow {
  task: RankingPreviewTask;
  /** The level of its project under the ranking shown. */
  level: string;
  /** The row changes place with the move. */
  changed: boolean;
}

export interface Preview {
  rows: PreviewRow[];
  /** The sentence under the rows, or null when there is nothing to say. */
  sentence: string | null;
}

/** The preview of the ranking as saved, or of the drop a lifted project or line would make. */
export function previewOf(
  tasks: readonly RankingPreviewTask[],
  projects: readonly RankedProject[],
  move: { id: string; drop: RankingDrop } | null,
): Preview {
  if (!move) {
    const shown = rankingPreview(tasks, projects);
    return { rows: toRows(shown, projects, new Set()), sentence: orderSentence(shown, projects) };
  }
  const { drop, id } = move;
  // A line has no project of its own: the ones it passes move.
  const movedProjects = drop.crossed.length > 0 ? drop.crossed : [id];
  const change = compare(tasks, projects, drop.projects, new Set(movedProjects));
  return {
    rows: toRows(change.shown, drop.projects, change.changed),
    sentence: `${moveLead(drop, movedProjects, projects)}, ${change.clause}.`,
  };
}

function toRows(
  tasks: readonly RankingPreviewTask[],
  projects: readonly RankedProject[],
  changed: ReadonlySet<string>,
): PreviewRow[] {
  const levels = new Map(projects.map((project) => [project.key, LEVEL_NAMES[project.priority]]));
  return tasks.map((task) => ({
    task,
    level: levels.get(task.projectKey) ?? '',
    changed: changed.has(task.key),
  }));
}

/** "Atlas", "Atlas and CLI", "Atlas, CLI and 3 more". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

const verb = (subjects: readonly unknown[], one: string, many: string) =>
  subjects.length === 1 ? one : many;

/** Why the order is what it is, while nothing moves. */
function orderSentence(
  shown: readonly RankingPreviewTask[],
  projects: readonly RankedProject[],
): string | null {
  const level = projects[0]?.priority;
  if (level && projects.every((project) => project.priority === level && project.priorityPosition === null)) {
    return `Every project is ${LEVEL_NAMES[level]}, so task priority alone sorts the list.`;
  }
  const rank = new Map(
    projects.map((project) => [project.key, ['high', 'normal', 'low'].indexOf(project.priority)]),
  );
  const rankOf = (task: RankingPreviewTask) => rank.get(task.projectKey) ?? 0;
  const risen = shown.find(
    (task, index) =>
      (task.priority === 'high' || task.priority === 'urgent') &&
      shown.slice(index + 1).some((other) => rankOf(other) < rankOf(task)),
  );
  const project = projects.find((each) => each.key === risen?.projectKey);
  if (!risen || !project) return null;
  const priority = risen.priority === 'urgent' ? 'Urgent' : 'High';
  return `${risen.key} is marked ${priority}, so it rises out of a ${LEVEL_NAMES[project.priority]} project.`;
}

/** "With Atlas and CLI in High", or "With Atlas above CLI" for a move inside a level. */
function moveLead(
  drop: RankingDrop,
  movedProjects: readonly string[],
  projects: readonly RankedProject[],
): string {
  const names = movedProjects.map((key) => projects.find((project) => project.key === key)?.name ?? key);
  const level = drop.projects.find((project) => project.key === drop.crossed[0])?.priority;
  return `With ${listed(names)} ${level ? `in ${LEVEL_NAMES[level]}` : drop.place}`;
}

/**
 * The rows before and after the move. A task of a moved project changes place when it passes a task of
 * another project. The tasks it passes are not marked. Other rows are marked when they enter the list, or when
 * ranking a whole level orders tasks that tied before.
 */
function compare(
  tasks: readonly RankingPreviewTask[],
  before: readonly RankedProject[],
  after: readonly RankedProject[],
  moved: ReadonlySet<string>,
): { shown: RankingPreviewTask[]; changed: Set<string>; clause: string } {
  const orderBefore = rankingPreview(tasks, before, tasks.length);
  const orderAfter = rankingPreview(tasks, after, tasks.length);
  const shownBefore = orderBefore.slice(0, RANKING_PREVIEW_LIMIT);
  const shown = orderAfter.slice(0, RANKING_PREVIEW_LIMIT);
  const seen = new Set([...shownBefore, ...shown].map((task) => task.key));
  const keysOf = (order: readonly RankingPreviewTask[]) => order.map((task) => task.key);
  const was = keysOf(orderBefore).filter((key) => seen.has(key));
  const now = keysOf(orderAfter).filter((key) => seen.has(key));
  const ofMoved = new Set(tasks.filter((task) => moved.has(task.projectKey)).map((task) => task.key));
  const others = now.filter((key) => !ofMoved.has(key));
  const isAbove = (order: readonly string[], a: string, b: string) => order.indexOf(a) < order.indexOf(b);
  /** Tasks of other projects `key` used to be below and is above now. */
  const passedUp = (key: string) => others.filter((o) => isAbove(was, o, key) && isAbove(now, key, o));
  const passedDown = (key: string) => others.filter((o) => isAbove(was, key, o) && isAbove(now, o, key));

  const visible = keysOf(shown);
  const up = visible.filter((key) => ofMoved.has(key) && passedUp(key).length > 0);
  const down = visible.filter((key) => ofMoved.has(key) && passedDown(key).length > 0);
  const entered = visible.filter((key) => !shownBefore.some((task) => task.key === key));
  const reordered = [
    ...outOfPlace(
      was.filter((key) => !ofMoved.has(key)),
      others,
    ),
    ...outOfPlace(
      was.filter((key) => ofMoved.has(key)),
      now.filter((key) => ofMoved.has(key)),
    ),
  ];
  const changed = new Set([...up, ...down, ...entered, ...reordered].filter((key) => visible.includes(key)));
  const left = keysOf(shownBefore).filter((key) => ofMoved.has(key) && !visible.includes(key));

  const clauses: string[] = [];
  if (up.length > 0 && down.length > 0) {
    clauses.push(`${listed(visible.filter((key) => up.includes(key) || down.includes(key)))} change places`);
  } else if (up.length > 0) {
    const passed = others.find((other) => up.every((key) => passedUp(key).includes(other)));
    clauses.push(`${listed(up)} ${verb(up, 'moves', 'move')} ${passed ? `above ${passed}` : 'up'}`);
  } else if (down.length > 0) {
    const passed = others.findLast((other) => down.every((key) => passedDown(key).includes(other)));
    clauses.push(`${listed(down)} ${verb(down, 'moves', 'move')} ${passed ? `below ${passed}` : 'down'}`);
  }
  if (left.length > 0) {
    clauses.push(
      `${listed(left)} ${verb(left, 'leaves', 'leave')} the first ${countWord(RANKING_PREVIEW_LIMIT)}`,
    );
  }
  if (clauses.length === 0 && changed.size > 0) {
    const rows = visible.filter((key) => changed.has(key));
    clauses.push(`${listed(rows)} ${verb(rows, 'changes place', 'change places')}`);
  }
  return { shown, changed, clause: clauses.join(' and ') || 'these tasks keep their order' };
}

/** The fewest items of `now` that explain how it differs from `was`: those outside the longest common order. */
function outOfPlace(was: readonly string[], now: readonly string[]): string[] {
  const longest: string[][] = [];
  for (const [index, key] of now.entries()) {
    const best = now
      .slice(0, index)
      .flatMap((other, at) => (was.indexOf(other) < was.indexOf(key) ? [longest[at] ?? []] : []))
      .reduce<string[]>((a, b) => (b.length > a.length ? b : a), []);
    longest.push([...best, key]);
  }
  const kept = longest.reduce<string[]>((a, b) => (b.length > a.length ? b : a), []);
  return now.filter((key) => !kept.includes(key));
}
