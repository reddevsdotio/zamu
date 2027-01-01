// The project ranking (M12): what a PUT writes for the projects it lists and leaves out, what it refuses
// with the stored rows read back to show that nothing was saved, rankings at the same time, and the
// preview, which must give the first rows of Assigned on Home under every ranking.
import {
  type Home,
  type Priority,
  type ProjectPriority,
  priorityToValue,
  projectPriorityToValue,
  RANKING_PREVIEW_LIMIT,
  rankingPreview,
} from '@zamu/contracts';
import { schema } from '@zamu/db';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from './authz';
import { addCalendarDays, type ClockContext, todayIn } from './cycles';
import { BadRequest, Forbidden, Invalid } from './errors';
import { getHome } from './home';
import { getProjectRanking, setProjectRanking } from './project-ranking';
import { listProjects, updateProject } from './projects';
import { bulkUpdateTasks } from './tasks';
import {
  addMember,
  addTaskBlockers,
  createCommentRow,
  createTaskItemRows,
  createTaskRow,
  createUser,
  createWorld,
  projectRow,
  scopeOf,
  type TestContext,
  testContext,
} from './testing/fixtures';

const NOW = new Date('2026-11-20T10:00:00.000Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

let ctx: TestContext;
let clocked: TestContext & ClockContext;

beforeAll(() => {
  ctx = testContext();
  clocked = { ...ctx, timeZone: 'UTC', now: () => NOW };
});
afterAll(async () => {
  await ctx?.close();
});

const day = (days: number) => addCalendarDays(todayIn(clocked), days);

type Place = [level: ProjectPriority, position: number | null];

/** A world of its own with these projects; a project's name is `<key> project` unless given. */
async function setup(projects: Record<string, Place>, names: Record<string, string> = {}) {
  const world = await createWorld(ctx.db);
  for (const [key, [level, position]] of Object.entries(projects)) {
    await ctx.db.insert(schema.project).values({
      workspaceId: world.workspaceId,
      key,
      name: names[key] ?? `${key} project`,
      priority: projectPriorityToValue(level),
      priorityPosition: position,
      updatedAt: ago(3),
    });
  }
  const row = (key: string) => projectRow(ctx.db, world.workspaceId, key);
  /** Every project row of the workspace, whole. */
  const rows = () =>
    ctx.db
      .select()
      .from(schema.project)
      .where(eq(schema.project.workspaceId, world.workspaceId))
      .orderBy(asc(schema.project.key));
  /** Level and position by key, as stored. */
  const stored = async () =>
    Object.fromEntries(
      (await rows()).map(({ key, priority, priorityPosition }) => [key, [priority, priorityPosition]]),
    );
  return { world, row, rows, stored };
}

const withKey = (actor: Actor, scope: NonNullable<Actor['scope']>): Actor => ({
  ...actor,
  apiKeyId: crypto.randomUUID(),
  scope,
});
const ALL = { projects: 'all', access: 'write' } as const;

describe('setProjectRanking', () => {
  it('gives each listed project the level of its list and its place in it', async () => {
    const { world, stored } = await setup({
      AAA: ['normal', null],
      BBB: ['normal', null],
      CCC: ['normal', null],
      DDD: ['normal', null],
    });
    const answer = await setProjectRanking(ctx, world.ownerActor, {
      high: [],
      normal: ['CCC', 'aaa', 'DDD', 'BBB'],
      low: [],
    });
    expect(await stored()).toEqual({ AAA: [1, 1], BBB: [1, 3], CCC: [1, 0], DDD: [1, 2] });
    expect(answer.projects.map((item) => item.key)).toEqual(['CCC', 'AAA', 'DDD', 'BBB']);
    expect(answer).toEqual(await getProjectRanking(ctx, world.ownerActor));
  });

  it('moves projects between levels, for an admin and through a key for every project too', async () => {
    const { world, stored } = await setup({
      AAA: ['high', 0],
      BBB: ['normal', 0],
      CCC: ['normal', 1],
      DDD: ['low', null],
    });
    const admin = await addMember(
      ctx.db,
      world.workspaceId,
      await createUser(ctx.db, { name: 'Ada' }),
      'admin',
    );
    await setProjectRanking(ctx, admin, { high: ['CCC', 'AAA'], normal: ['DDD'], low: ['BBB'] });
    expect(await stored()).toEqual({ AAA: [2, 1], BBB: [0, 0], CCC: [2, 0], DDD: [1, 0] });
    await setProjectRanking(ctx, withKey(world.ownerActor, ALL), {
      high: [],
      normal: [],
      low: ['DDD', 'CCC', 'BBB', 'AAA'],
    });
    expect(await stored()).toEqual({ AAA: [0, 3], BBB: [0, 2], CCC: [0, 1], DDD: [0, 0] });
  });

  it('leaves the level of a project in no list and takes its position', async () => {
    const { world, stored } = await setup({
      AAA: ['high', 0],
      BBB: ['high', 1],
      CCC: ['normal', 0],
      DDD: ['low', 0],
      EEE: ['low', null],
    });
    await setProjectRanking(ctx, world.ownerActor, { high: ['BBB'], normal: [], low: [] });
    expect(await stored()).toEqual({
      AAA: [2, null],
      BBB: [2, 0],
      CCC: [1, null],
      DDD: [0, null],
      EEE: [0, null],
    });
  });

  it('touches updated_at for a new level only', async () => {
    const { world, rows } = await setup({ AAA: ['normal', 0], BBB: ['normal', 1], CCC: ['normal', 2] });
    await setProjectRanking(ctx, world.ownerActor, { high: ['CCC'], normal: ['BBB', 'AAA'], low: [] });
    const [a, b, c] = await rows();
    expect([a?.priorityPosition, b?.priorityPosition]).toEqual([1, 0]);
    expect([a?.updatedAt, b?.updatedAt]).toEqual([ago(3), ago(3)]);
    expect(Date.now() - (c?.updatedAt.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it('refuses a key named twice, in one list or two, and saves nothing', async () => {
    const { world, rows } = await setup({ AAA: ['normal', 0], BBB: ['low', 3] });
    const before = await rows();
    for (const [ranking, path] of [
      [{ high: ['BBB', 'AAA', 'bbb'], normal: [], low: [] }, 'high.2'],
      [{ high: ['BBB'], normal: ['AAA'], low: ['BBB'] }, 'low.0'],
    ] as const) {
      const error = await setProjectRanking(ctx, world.ownerActor, {
        high: [...ranking.high],
        normal: [...ranking.normal],
        low: [...ranking.low],
      }).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(Invalid);
      expect((error as Invalid).issues).toEqual([{ path, message: 'BBB is named twice' }]);
      expect(await rows()).toEqual(before);
    }
  });

  it('refuses a key the workspace does not have, and saves nothing', async () => {
    const { world, rows } = await setup({ AAA: ['normal', 0], BBB: ['low', 3] });
    await setup({ ELSE: ['normal', null] });
    const before = await rows();
    const error = await setProjectRanking(ctx, world.ownerActor, {
      high: ['BBB'],
      normal: ['AAA', 'NOPE'],
      low: ['ELSE'],
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(BadRequest);
    expect((error as BadRequest).issues).toEqual([
      { path: 'normal.1', message: 'Project NOPE not found' },
      { path: 'low.0', message: 'Project ELSE not found' },
    ]);
    expect(await rows()).toEqual(before);
  });

  it('refuses members, agents and keys that leave a project out, and saves nothing', async () => {
    const { world, rows, row } = await setup({ AAA: ['normal', 0], BBB: ['low', 3] });
    const before = await rows();
    const [aaa, bbb] = [(await row('AAA')).id, (await row('BBB')).id];
    const roles = "Only owners and admins set a project's priority";
    const coverage = 'Ranking projects needs an API key that covers every project';
    const refused: [string, Actor, string][] = [
      ["a member's session", world.memberActor, roles],
      ["a member's key", withKey(world.memberActor, ALL), roles],
      ["an agent's key", world.agentActor, roles],
      ['an agent that acts for the owner', { ...world.agentActor, onBehalfOfId: world.owner.id }, roles],
      ['an agent with the owner role', { ...world.agentActor, role: 'owner' }, roles],
      [
        "an owner's key for one project",
        withKey(world.ownerActor, { projects: [aaa], access: 'write' }),
        coverage,
      ],
      [
        "an owner's key for no project",
        withKey(world.ownerActor, { projects: [], access: 'write' }),
        coverage,
      ],
      [
        "an owner's read-only key",
        withKey(world.ownerActor, { projects: 'all', access: 'read' }),
        'This API key is read-only',
      ],
    ];
    for (const [who, actor, message] of refused) {
      // The key's own project alone is refused too: the ranking would unrank the other one.
      for (const ranking of [
        { high: ['BBB', 'AAA'], normal: [], low: [] },
        { high: ['AAA'], normal: [], low: [] },
        { high: ['NOPE'], normal: [], low: [] },
      ]) {
        await expect(setProjectRanking(ctx, actor, ranking), who).rejects.toThrow(new Forbidden(message));
      }
      expect(await rows(), who).toEqual(before);
      expect((await getProjectRanking(ctx, actor)).canEdit, who).toBe(false);
    }
    // A key that names every project covers them all.
    const named = withKey(world.ownerActor, { projects: [aaa, bbb], access: 'write' });
    expect((await setProjectRanking(ctx, named, { high: ['BBB'], normal: [], low: [] })).canEdit).toBe(true);
  });

  it('lets rankings at the same time both finish, and keeps one of them whole', async () => {
    const keys = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];
    const { world, row, stored } = await setup(
      Object.fromEntries(keys.map((key) => [key, ['normal', null]])),
    );
    const up = { high: keys, normal: [], low: [] };
    const down = { high: [], normal: [], low: [...keys].reverse() };
    const outcomes = [
      Object.fromEntries(keys.map((key, index) => [key, [2, index]])),
      Object.fromEntries(keys.map((key, index) => [key, [0, keys.length - 1 - index]])),
    ];
    for (let round = 0; round < 10; round++) {
      await Promise.all([up, down].map((ranking) => setProjectRanking(ctx, world.ownerActor, ranking)));
      expect(outcomes).toContainEqual(await stored());
    }

    // The same with bulk changes across the projects, which lock several project rows too.
    const tasks: string[] = [];
    for (const key of [...keys].reverse()) {
      const task = await createTaskRow(ctx.db, (await row(key)).id, { createdById: world.owner.id });
      tasks.push(`${key}-${task.number}`);
    }
    for (const priority of ['low', 'medium', 'high'] as const) {
      await Promise.all([
        setProjectRanking(ctx, world.ownerActor, up),
        bulkUpdateTasks(ctx, world.ownerActor, { keys: tasks, priority }),
        setProjectRanking(ctx, world.ownerActor, down),
        updateProject(ctx, world.ownerActor, { project: 'CCC', name: `Renamed ${priority}` }),
      ]);
      expect(outcomes).toContainEqual(await stored());
    }
  });

  it('leaves a PATCH of the level to clear the position it gave', async () => {
    const { world, stored } = await setup({ AAA: ['normal', null], BBB: ['normal', null] });
    await setProjectRanking(ctx, world.ownerActor, { high: [], normal: ['BBB', 'AAA'], low: [] });
    await updateProject(ctx, world.ownerActor, { project: 'BBB', priority: 'high' });
    expect(await stored()).toEqual({ AAA: [1, 1], BBB: [2, null] });
  });
});

describe('getProjectRanking', () => {
  it('lists projects by level, position and name with the open counts of the project list', async () => {
    const { world, row } = await setup(
      {
        LOW: ['low', 0],
        ZED: ['normal', null],
        ALF: ['normal', null],
        TWO: ['normal', 1],
        ONE: ['normal', 0],
        TOP: ['high', null],
      },
      { ZED: 'apples', ALF: 'Berries' },
    );
    const project = await row('ONE');
    const add = (values: Partial<typeof schema.task.$inferInsert>) =>
      createTaskRow(ctx.db, project.id, { createdById: world.owner.id, ...values });
    for (const status of ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const) {
      await add({ status, ...(status === 'done' || status === 'canceled' ? { closedAt: ago(1) } : {}) });
    }
    await add({ hiddenAt: ago(1) });
    await add({ archivedAt: ago(1) });

    const ranking = await getProjectRanking(ctx, world.memberActor);
    expect(ranking.projects.map((item) => [item.key, item.priority, item.priorityPosition])).toEqual([
      ['TOP', 'high', null],
      ['ONE', 'normal', 0],
      ['TWO', 'normal', 1],
      ['ZED', 'normal', null],
      ['ALF', 'normal', null],
      ['LOW', 'low', 0],
    ]);
    expect(ranking.projects[1]).toEqual({
      id: project.id,
      key: 'ONE',
      name: 'ONE project',
      priority: 'normal',
      priorityPosition: 0,
      openCount: 4,
    });
    const listed = (await listProjects(ctx, world.memberActor)).items;
    const counts = (items: { key: string; openCount: number }[]) =>
      Object.fromEntries(items.map((item) => [item.key, item.openCount]));
    expect(counts(ranking.projects)).toEqual(counts(listed));
  });

  it('says who may rank, and shows a key only its projects', async () => {
    const { world, row } = await setup({ AAA: ['normal', null], BBB: ['normal', null] });
    const aaa = await row('AAA');
    const read = async (actor: Actor) => {
      const { projects, canEdit } = await getProjectRanking(ctx, actor);
      return [projects.map((item) => item.key), canEdit];
    };
    expect(await read(world.ownerActor)).toEqual([['AAA', 'BBB'], true]);
    expect(await read(withKey(world.ownerActor, ALL))).toEqual([['AAA', 'BBB'], true]);
    expect(await read(world.memberActor)).toEqual([['AAA', 'BBB'], false]);
    expect(await read(withKey(world.ownerActor, { projects: [aaa.id], access: 'write' }))).toEqual([
      ['AAA'],
      false,
    ]);
    expect(await read(withKey(world.ownerActor, { projects: [], access: 'write' }))).toEqual([[], false]);
  });

  it('answers in a workspace without projects', async () => {
    const { world } = await setup({});
    expect(await getProjectRanking(ctx, world.ownerActor)).toEqual({
      projects: [],
      canEdit: true,
      preview: [],
    });
    expect((await getProjectRanking(ctx, world.memberActor)).canEdit).toBe(false);
    await expect(
      setProjectRanking(ctx, world.memberActor, { high: [], normal: [], low: [] }),
    ).rejects.toBeInstanceOf(Forbidden);
  });
});

describe('the preview of Assigned to you', () => {
  const assigned = (home: Home) =>
    home.groups.find((group) => group.key === 'assigned')?.items.map((item) => item.task.key) ?? [];

  it('gives the first rows of Home under every ranking, from one answer', async () => {
    const { world, row } = await setup({
      PAY: ['normal', null],
      OPS: ['normal', null],
      WEB: ['normal', null],
      LAB: ['normal', null],
    });
    const me = world.member.id;
    const add = async (
      key: string,
      priority: Priority,
      values: Partial<typeof schema.task.$inferInsert> = {},
    ) =>
      createTaskRow(ctx.db, (await row(key)).id, {
        createdById: world.owner.id,
        assigneeId: me,
        title: `${key} ${priority}`,
        priority: priorityToValue(priority),
        updatedAt: ago(2),
        ...values,
      });
    // PAY alone has more than eight, the ones that come first added last.
    for (let n = 0; n < 6; n++) await add('PAY', 'low', { updatedAt: ago(1 + (n % 3)) });
    for (let n = 0; n < 7; n++) await add('PAY', 'medium', { dueDate: n % 2 ? day(20 - n) : null });
    await add('PAY', 'high');
    for (const key of ['OPS', 'WEB', 'LAB']) {
      await add(key, 'none', { dueDate: day(5) });
      await add(key, 'medium');
      await add(key, 'medium', { dueDate: day(15) });
      await add(key, 'low', { dueDate: day(9) });
    }
    await add('LAB', 'high', { dueDate: day(30) });
    await add('LAB', 'urgent');
    await add('OPS', 'medium', { assigneeId: null, createdById: me });

    // None of these is in Assigned, and each would come first if it were.
    const elsewhere = { dueDate: day(1), priority: 4 };
    const outside = new Set<string>();
    const out = async (values: Partial<typeof schema.task.$inferInsert>) => {
      const task = await add('OPS', 'urgent', { ...elsewhere, ...values });
      outside.add(`OPS-${task.number}`);
      return task;
    };
    await out({ dueDate: day(-1) });
    await out({ checkAgainOn: day(0), checkAgainReason: 'Ask again' });
    await out({ assigneeId: world.owner.id });
    await out({ status: 'done', closedAt: ago(1) });
    await out({ hiddenAt: ago(1) });
    await out({ archivedAt: ago(1) });
    await out({ status: 'in_progress', updatedAt: ago(20) });
    const blocked = await out({});
    await addTaskBlockers(ctx.db, blocked.id, [(await out({ assigneeId: world.owner.id })).id]);
    await createTaskItemRows(ctx.db, (await out({})).id, 'criterion', [{ text: 'Ok', state: 'checked' }]);
    const asked = await out({});
    const comment = await createCommentRow(ctx.db, scopeOf(await row('OPS')), {
      taskId: asked.id,
      authorId: world.owner.id,
    });
    await ctx.db.insert(schema.commentMention).values({ commentId: comment.id, userId: me });

    const first = await getProjectRanking(clocked, world.memberActor);
    const perProject = new Map<string, number>();
    for (const task of first.preview) {
      expect(outside).not.toContain(task.key);
      perProject.set(task.projectKey, (perProject.get(task.projectKey) ?? 0) + 1);
    }
    expect(Object.fromEntries(perProject)).toEqual({ PAY: RANKING_PREVIEW_LIMIT, OPS: 5, WEB: 4, LAB: 6 });
    expect(first.preview[0]).toEqual({
      key: expect.stringMatching(/^(OPS|WEB|LAB)-\d+$/),
      title: expect.stringMatching(/ none$/),
      priority: 'none',
      projectKey: expect.any(String),
      tail: 1,
    });

    const rankings = [
      { high: [], normal: [], low: [] },
      // Two projects of one level, where the position alone decides between their Medium tasks.
      { high: ['OPS', 'WEB'], normal: [], low: [] },
      { high: ['WEB', 'OPS'], normal: [], low: [] },
      { high: [], normal: ['LAB'], low: ['PAY', 'OPS'] },
      { high: ['PAY'], normal: [], low: ['WEB'] },
      { high: [], normal: ['WEB', 'LAB', 'OPS', 'PAY'], low: [] },
    ];
    const seen: string[] = [];
    for (const ranking of rankings) {
      const saved = await setProjectRanking(clocked, world.ownerActor, ranking);
      const home = assigned(await getHome(clocked, world.memberActor, { tab: 'mine' }));
      expect(home).toHaveLength(14 + 5 + 4 + 6);
      const expected = home.slice(0, RANKING_PREVIEW_LIMIT);
      // The tasks of the first answer, before any ranking, sorted with the levels and positions saved now.
      expect(rankingPreview(first.preview, saved.projects).map((task) => task.key)).toEqual(expected);
      const now = await getProjectRanking(clocked, world.memberActor);
      expect(now.preview).toEqual(first.preview);
      expect(rankingPreview(now.preview, now.projects).map((task) => task.key)).toEqual(expected);
      seen.push(expected.join(' '));
    }
    expect(new Set(seen).size).toBe(rankings.length);
  });

  it('holds only projects the key covers, and nothing for a person without an open task', async () => {
    const { world, row } = await setup({ PAY: ['normal', 0], OPS: ['normal', 1] });
    const [pay, ops] = [await row('PAY'), await row('OPS')];
    for (const project of [pay, ops]) {
      await createTaskRow(ctx.db, project.id, { createdById: world.owner.id, assigneeId: world.member.id });
    }
    const keys = async (actor: Actor) =>
      (await getProjectRanking(ctx, actor)).preview.map((task) => task.projectKey).sort();
    expect(await keys(world.memberActor)).toEqual(['OPS', 'PAY']);
    expect(await keys(withKey(world.memberActor, { projects: [ops.id], access: 'read' }))).toEqual(['OPS']);
    expect(await keys(world.ownerActor)).toEqual([]);
  });
});
