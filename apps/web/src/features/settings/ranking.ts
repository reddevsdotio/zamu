// The ladder of Settings › Projects (M12) as data: every project of the workspace and the two lines
// "Normal starts here" and "Low starts here" in one list. A drop moves one of them, and this module works
// out the ranking it leaves and the three lists PUT /projects/ranking gets. Pure, so that the page, its
// preview and the tests share one rule.
import type { ProjectPriority, RankedProject, SetProjectRankingInput } from '@zamu/contracts';

/** Ids of the two lines. A project's id is its key, which never holds a colon. */
export const NORMAL_LINE = 'line:normal';
export const LOW_LINE = 'line:low';

/** From the most important to the least. */
const LEVELS = ['high', 'normal', 'low'] as const satisfies readonly ProjectPriority[];

export const LEVEL_NAMES: Record<ProjectPriority, string> = { high: 'High', normal: 'Normal', low: 'Low' };

/** Where a drop lands: next to a project or a line. */
export interface LadderTarget {
  id: string;
  position: 'before' | 'after';
}

export type LadderRow =
  | {
      kind: 'project';
      id: string;
      project: RankedProject;
      /** Counted down the whole list; null while the project is unranked. */
      number: number | null;
      /** The first unranked project of its level: the "Not ranked" note sits above it. */
      startsUnranked: boolean;
      /** The row above is a project too, so a thin rule divides them. */
      followsProject: boolean;
    }
  | {
      kind: 'line';
      id: string;
      /** The level that starts here. */
      level: 'normal' | 'low';
      /** The level above the line has no project. */
      emptyAbove: ProjectPriority | null;
      /** Low has no project. Only for the Low line: nothing follows it that could say so. */
      emptyBelow: 'low' | null;
    };

const ofLevel = (projects: readonly RankedProject[], level: ProjectPriority) =>
  projects.filter((project) => project.priority === level);

/** The ids of the list, top to bottom. `projects` come in the order the API lists them. */
function ladderOf(projects: readonly RankedProject[]): string[] {
  const keys = (level: ProjectPriority) => ofLevel(projects, level).map((project) => project.key);
  return [...keys('high'), NORMAL_LINE, ...keys('normal'), LOW_LINE, ...keys('low')];
}

/** The rows the page draws. */
export function ladderRows(projects: readonly RankedProject[]): LadderRow[] {
  const byKey = new Map(projects.map((project) => [project.key, project]));
  const isEmpty = (level: ProjectPriority) => ofLevel(projects, level).length === 0;
  let ranked = 0;
  let previous: LadderRow | undefined;
  return ladderOf(projects).map((id) => {
    const project = byKey.get(id);
    const above = previous?.kind === 'project' ? previous : undefined;
    let row: LadderRow;
    if (project) {
      const isRanked = project.priorityPosition !== null;
      if (isRanked) ranked += 1;
      row = {
        kind: 'project',
        id,
        project,
        number: isRanked ? ranked : null,
        // Below another unranked project the note is there already.
        startsUnranked: !isRanked && above?.number !== null,
        followsProject: above !== undefined,
      };
    } else if (id === NORMAL_LINE) {
      row = {
        kind: 'line',
        id,
        level: 'normal',
        emptyAbove: isEmpty('high') ? 'high' : null,
        emptyBelow: null,
      };
    } else {
      row = {
        kind: 'line',
        id,
        level: 'low',
        emptyAbove: isEmpty('normal') ? 'normal' : null,
        emptyBelow: isEmpty('low') ? 'low' : null,
      };
    }
    previous = row;
    return row;
  });
}

/** The list after the move, or null when the target is unknown or would put Normal below Low. */
function moveInLadder(ladder: readonly string[], id: string, target: LadderTarget): string[] | null {
  if (!ladder.includes(id) || !ladder.includes(target.id)) return null;
  if (target.id === id) return [...ladder];
  const moved = ladder.filter((other) => other !== id);
  moved.splice(moved.indexOf(target.id) + (target.position === 'after' ? 1 : 0), 0, id);
  return moved.indexOf(NORMAL_LINE) < moved.indexOf(LOW_LINE) ? moved : null;
}

function levelsOf(ladder: readonly string[]): Record<ProjectPriority, string[]> {
  const normal = ladder.indexOf(NORMAL_LINE);
  const low = ladder.indexOf(LOW_LINE);
  return { high: ladder.slice(0, normal), normal: ladder.slice(normal + 1, low), low: ladder.slice(low + 1) };
}

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Whether the list takes a drop there. A row's own place has two names, above it and below it. Only the
 * one below counts, where a keyboard move starts, so the first press of ↑ goes past the row above.
 */
export function canDrop(projects: readonly RankedProject[], id: string, target: LadderTarget): boolean {
  const ladder = ladderOf(projects);
  const above = ladder[ladder.indexOf(id) - 1];
  const isOwnTop = target.position === 'before' ? target.id === id : target.id === above;
  return !isOwnTop && moveInLadder(ladder, id, target) !== null;
}

/** What dropping a project or a line somewhere does. */
export interface RankingDrop {
  /** The body of PUT /projects/ranking. */
  input: SetProjectRankingInput;
  /** The projects as the drop leaves them, in the API's order. */
  projects: RankedProject[];
  /** Keys of the projects that get another level, top to bottom. */
  crossed: string[];
  /** The place in words: "above Marketing site", "below Payments". */
  place: string;
}

/**
 * The ranking after a drop, or null when nothing would change (or the drop is refused). A level that
 * gained a project or changed its order is ranked as shown, all of it. A level that only lost projects,
 * or kept them, is sent with the projects it had ranked, in their order: a project the request leaves out
 * loses its position.
 */
export function dropRanking(
  projects: readonly RankedProject[],
  id: string,
  target: LadderTarget,
): RankingDrop | null {
  const ladder = ladderOf(projects);
  const moved = moveInLadder(ladder, id, target);
  if (!moved || sameOrder(ladder, moved)) return null;
  const byKey = new Map(projects.map((project) => [project.key, project]));
  const was = levelsOf(ladder);
  const now = levelsOf(moved);
  const input: SetProjectRankingInput = { high: [], normal: [], low: [] };
  const after: RankedProject[] = [];
  const crossed: string[] = [];
  for (const level of LEVELS) {
    const stayed = was[level].filter((key) => now[level].includes(key));
    const isAsBefore = sameOrder(stayed, now[level]);
    input[level] = isAsBefore
      ? stayed.filter((key) => byKey.get(key)?.priorityPosition !== null)
      : [...now[level]];
    for (const key of now[level]) {
      const project = byKey.get(key);
      if (!project) continue;
      const position = input[level].indexOf(key);
      after.push({ ...project, priority: level, priorityPosition: position < 0 ? null : position });
      if (project.priority !== level) crossed.push(key);
    }
  }
  return { input, projects: after, crossed, place: placeIn(moved, id, byKey) };
}

/** The place of `id` by its neighbour: a project names one of its own level, a line the one it starts at. */
function placeIn(ladder: readonly string[], id: string, byKey: ReadonlyMap<string, RankedProject>): string {
  const at = ladder.indexOf(id);
  const below = byKey.get(ladder[at + 1] ?? '');
  if (below) return `above ${below.name}`;
  const above = byKey.get(ladder[at - 1] ?? '');
  if (above) return `below ${above.name}`;
  const level = LEVELS.find((each) => levelsOf(ladder)[each].includes(id));
  if (level) return `to ${LEVEL_NAMES[level]}`;
  return id === NORMAL_LINE ? 'above the Low line' : 'below the Normal line';
}

/** "Harbor", "the Normal line". */
export function nameOfRow(row: LadderRow): string {
  return row.kind === 'project' ? row.project.name : `the ${LEVEL_NAMES[row.level]} line`;
}
