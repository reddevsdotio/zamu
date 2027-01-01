// The ranking of a workspace's projects (M12), for the Projects page in workspace settings: who stands
// where, and a PUT that writes every level and position at once. It lives next to projects.ts and not
// in it because the preview reads Home, which the project service does not need.
// A position is the place in the list the client sent, so the whole ranking is written in one
// transaction. priority-order.ts sorts tasks by it.
import {
  OPEN_TASK_STATUSES,
  ProjectRanking,
  projectPriorityFromValue,
  projectPriorityToValue,
  RANKING_PREVIEW_LIMIT,
  SetProjectRankingInput,
} from '@zamu/contracts';
import { schema } from '@zamu/db';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { type Actor, authorize, can, isAdmin } from './authz';
import type { DbContext } from './context';
import type { ClockContext } from './cycles';
import { BadRequest, Forbidden, parseInput } from './errors';
import { assignedPreview } from './home';
import { openTaskCount } from './internal';

const { project, task } = schema;

type RankingContext = DbContext & ClockContext;

/** Whether the actor may rank a workspace with these projects: all of them, as a ranking moves each. */
function canRank(actor: Actor, projectIds: string[]): boolean {
  if (projectIds.length === 0) return can(actor, 'project.prioritize');
  return projectIds.every((projectId) => can(actor, 'project.prioritize', { type: 'project', projectId }));
}

function authorizeRanking(actor: Actor, projectIds: string[]): void {
  if (canRank(actor, projectIds)) return;
  const mayPrioritize = actor.kind === 'person' && isAdmin(actor) && actor.scope?.access === 'write';
  if (!mayPrioritize) authorize(actor, 'project.prioritize');
  throw new Forbidden('Ranking projects needs an API key that covers every project');
}

/**
 * The projects the actor can read in the order of the ranking, with their open task counts, whether
 * the actor may change it, and the tasks for the preview of their own Assigned group on Home.
 */
export async function getProjectRanking(ctx: RankingContext, actor: Actor): Promise<ProjectRanking> {
  authorize(actor, 'workspace.read');
  const [rows, preview] = await Promise.all([
    // Every project, those outside a key's scope too: canEdit depends on them.
    ctx.db
      .select({
        id: project.id,
        key: project.key,
        name: project.name,
        priority: project.priority,
        priorityPosition: project.priorityPosition,
        openCount: openTaskCount(...OPEN_TASK_STATUSES),
      })
      .from(project)
      .leftJoin(task, eq(task.projectId, project.id))
      .where(eq(project.workspaceId, actor.workspaceId))
      .groupBy(project.id)
      .orderBy(
        desc(project.priority),
        sql`${project.priorityPosition} asc nulls last`,
        sql`lower(${project.name})`,
        asc(project.key),
      ),
    assignedPreview(ctx, actor, RANKING_PREVIEW_LIMIT),
  ]);
  const projects = rows
    .filter((row) => can(actor, 'project.read', { type: 'project', projectId: row.id }))
    .map((row) => ({ ...row, priority: projectPriorityFromValue(row.priority) }));
  // The two queries don't share a snapshot, so a project may have come or gone between them.
  const listed = new Set(projects.map((row) => row.key));
  return ProjectRanking.parse({
    projects,
    canEdit: canRank(
      actor,
      rows.map((row) => row.id),
    ),
    preview: preview.filter((row) => listed.has(row.projectKey)),
  });
}

/**
 * Ranks the projects: each list holds the ranked projects of its level, which get the level and their
 * place in the list. A project in no list keeps its level and loses its position. BadRequest for a key
 * the workspace doesn't have; the input refuses a key named twice. Needs project.prioritize on every
 * project of the workspace. A refusal saves nothing.
 *
 * All project rows are locked in id order, the order bulk task changes lock them in, so two rankings
 * wait for each other. The lock is `no key update`: history rows that refer to a project can still be
 * inserted, so a transaction that writes them for several projects can't deadlock with this one.
 *
 * A project that only shifts by a place keeps updated_at, which the project list reads as its last
 * activity. A new level counts as a change, as it does in updateProject.
 */
export async function setProjectRanking(
  ctx: RankingContext,
  actor: Actor,
  input: z.input<typeof SetProjectRankingInput>,
): Promise<ProjectRanking> {
  const ranking = parseInput(SetProjectRankingInput, input);
  await ctx.db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: project.id,
        key: project.key,
        priority: project.priority,
        position: project.priorityPosition,
      })
      .from(project)
      .where(eq(project.workspaceId, actor.workspaceId))
      .orderBy(asc(project.id))
      .for('no key update');
    authorizeRanking(
      actor,
      rows.map((row) => row.id),
    );

    const known = new Set(rows.map((row) => row.key));
    const places = new Map<string, { priority: number; position: number }>();
    const issues: { path: string; message: string }[] = [];
    for (const level of ['high', 'normal', 'low'] as const) {
      for (const [position, key] of ranking[level].entries()) {
        if (!known.has(key)) {
          issues.push({ path: `${level}.${position}`, message: `Project ${key} not found` });
        }
        places.set(key, { priority: projectPriorityToValue(level), position });
      }
    }
    if (issues[0]) throw new BadRequest(issues[0].message, { issues });

    const changed = rows
      .map((row) => ({ row, next: places.get(row.key) ?? { priority: row.priority, position: null } }))
      .filter(({ row, next }) => next.priority !== row.priority || next.position !== row.position);
    if (changed.length === 0) return;
    await tx.execute(sql`
      update project p set priority = v.priority, priority_position = v.position,
        updated_at = case when p.priority <> v.priority then now() else p.updated_at end
      from unnest(
        ${sql.param(changed.map(({ row }) => row.id))}::uuid[],
        ${sql.param(changed.map(({ next }) => next.priority))}::smallint[],
        ${sql.param(changed.map(({ next }) => next.position))}::integer[]) as v(id, priority, position)
      where p.id = v.id and p.workspace_id = ${actor.workspaceId}::uuid`);
  });
  return getProjectRanking(ctx, actor);
}
