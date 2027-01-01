// The ranking of a workspace's projects (M12): GET and PUT /projects/ranking, and the order of tasks
// across projects as a function. The server sorts with the SQL of packages/core/src/priority-order.ts.
// The Projects page in workspace settings sorts its preview with this function while a project is
// dragged, before anything is saved. Core's priority-order.test.ts compares the two over the same rows.
import { z } from 'zod';
import {
  Priority,
  ProjectId,
  ProjectKey,
  ProjectKeyInput,
  ProjectPriority,
  priorityToValue,
  projectPriorityToValue,
  TaskKey,
} from './primitives';

/** Rows the Home preview shows, and the most tasks of one project the ranking returns for it. */
export const RANKING_PREVIEW_LIMIT = 8;

/** A project as the ranking lists it. */
export const RankedProject = z.object({
  id: ProjectId,
  key: ProjectKey,
  name: z.string(),
  /** The level. */
  priority: ProjectPriority,
  /** The place inside the level, 0 first; null while the project is unranked. */
  priorityPosition: z.number().int().nonnegative().nullable(),
  /** Open tasks, without hidden and archived ones: openCount of GET /projects. */
  openCount: z.number().int().nonnegative(),
});
export type RankedProject = z.output<typeof RankedProject>;

/** A task of the caller that may show in the first rows of Assigned to you on Home. */
export const RankingPreviewTask = z.object({
  key: TaskKey,
  title: z.string(),
  priority: Priority,
  projectKey: ProjectKey,
  /**
   * The task's place by the keys Home sorts Assigned by after the order across projects (due date,
   * then last update). Smaller comes first. Unique in one answer and the same under every ranking.
   */
  tail: z.number().int().positive(),
});
export type RankingPreviewTask = z.output<typeof RankingPreviewTask>;

/** What GET and PUT /projects/ranking answer. */
export const ProjectRanking = z.object({
  /**
   * Every project the caller can read, the most important first: by level, then by position, then the
   * unranked ones of the level by name.
   */
  projects: z.array(RankedProject),
  /** Whether PUT /projects/ranking would be allowed for this caller. */
  canEdit: z.boolean(),
  /**
   * Up to RANKING_PREVIEW_LIMIT tasks per project from the caller's own Assigned group on Home (Mine
   * tab), by tail. rankingPreview turns them into the first rows of the group under any ranking.
   */
  preview: z.array(RankingPreviewTask),
});
export type ProjectRanking = z.output<typeof ProjectRanking>;

/**
 * PUT /projects/ranking: the ranked projects of each level, in order. All three lists are required, so
 * a list left out by mistake never unranks a level. A project in no list keeps its level and becomes
 * unranked.
 */
export const SetProjectRankingInput = z
  .strictObject({
    high: z.array(ProjectKeyInput),
    normal: z.array(ProjectKeyInput),
    low: z.array(ProjectKeyInput),
  })
  .superRefine((ranking, ctx) => {
    const seen = new Set<string>();
    for (const level of ['high', 'normal', 'low'] as const) {
      for (const [index, key] of ranking[level].entries()) {
        if (seen.has(key)) {
          ctx.addIssue({ code: 'custom', path: [level, index], message: `${key} is named twice` });
        }
        seen.add(key);
      }
    }
  });
export type SetProjectRankingInput = z.output<typeof SetProjectRankingInput>;

/** What the order across projects reads of a task and its project. */
export interface PriorityOrderRow {
  /** The task's priority. */
  priority: Priority;
  projectPriority: ProjectPriority;
  /** The project's place inside its level, or null while it is unranked. */
  projectPosition: number | null;
  /** The place among rows the other keys leave equal, smaller first. */
  tail: number;
}

const ANY_PROJECT_FROM = priorityToValue('high');

/**
 * Compares two tasks for Array.sort, by the keys of priority-order.ts in core and then by tail:
 * Urgent and then High tasks of any project, the project's level, the task's priority, the project's
 * position (unranked projects last, and equal to each other).
 */
export function comparePriorityOrder(a: PriorityOrderRow, b: PriorityOrderRow): number {
  const [taskA, taskB] = [priorityToValue(a.priority), priorityToValue(b.priority)];
  const first = (value: number) => (value >= ANY_PROJECT_FROM ? value : 0);
  return (
    first(taskB) - first(taskA) ||
    projectPriorityToValue(b.projectPriority) - projectPriorityToValue(a.projectPriority) ||
    taskB - taskA ||
    comparePositions(a.projectPosition, b.projectPosition) ||
    a.tail - b.tail
  );
}

function comparePositions(a: number | null, b: number | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a - b;
}

/**
 * The first `limit` rows of the caller's Assigned group on Home if `projects` had these levels and
 * positions. `tasks` is the `preview` of a ProjectRanking. Tasks of a project that `projects` doesn't
 * hold are left out.
 */
export function rankingPreview(
  tasks: readonly RankingPreviewTask[],
  projects: readonly Pick<RankedProject, 'key' | 'priority' | 'priorityPosition'>[],
  limit: number = RANKING_PREVIEW_LIMIT,
): RankingPreviewTask[] {
  const byKey = new Map(projects.map((project) => [project.key, project]));
  return tasks
    .flatMap((task) => {
      const project = byKey.get(task.projectKey);
      if (!project) return [];
      const { priority: projectPriority, priorityPosition: projectPosition } = project;
      return [{ task, row: { priority: task.priority, projectPriority, projectPosition, tail: task.tail } }];
    })
    .sort((a, b) => comparePriorityOrder(a.row, b.row))
    .slice(0, limit)
    .map(({ task }) => task);
}
