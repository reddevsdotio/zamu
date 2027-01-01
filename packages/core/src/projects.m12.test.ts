// M12 projects: the priority level on create, read and update, who may set it and that a refusal
// saves nothing, the position a new level clears, and the level in every shape that names a project.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectPriority } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { migrationsFolder } from '@zamu/db/migrate';
import { createTestDatabase, type TestDatabase } from '@zamu/db/test';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from './authz';
import { createComment } from './comments';
import { createCycle, listCycles } from './cycles';
import { Forbidden } from './errors';
import { getHome } from './home';
import { getMe } from './me';
import { createMilestone } from './milestones';
import { createProject, getProject, listProjects, updateProject } from './projects';
import { bulkUpdateTasks, createTask, getTask, listTasks } from './tasks';
import { createMirroredProject } from './testing/backlog';
import {
  addMember,
  createUser,
  createWorld,
  isoDate,
  keyActor,
  projectRow,
  randomProjectKey,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';

const MIGRATION = '20270101014337_m12_project_priority';
const REFUSAL = "Only owners and admins set a project's priority";

let ctx: TestContext;
let world: World;

beforeAll(async () => {
  ctx = testContext();
  world = await createWorld(ctx.db);
});
afterAll(async () => {
  await ctx?.close();
});

const rowOf = (key: string) => projectRow(ctx.db, world.workspaceId, key);

async function newProject(priority?: ProjectPriority): Promise<string> {
  const key = randomProjectKey();
  await createProject(ctx, world.ownerActor, { key, name: `Harbor ${key}`, priority });
  return key;
}

const rank = (key: string, position: number) =>
  ctx.db.update(schema.project).set({ priorityPosition: position }).where(eq(schema.project.key, key));

/** Everyone who may not set a level in this workspace. */
function refused(): [string, Actor][] {
  return [
    ["a member's session", world.memberActor],
    [
      "a member's key",
      { ...world.memberActor, apiKeyId: crypto.randomUUID(), scope: { projects: 'all', access: 'write' } },
    ],
    ["an agent's key", world.agentActor],
    ['an agent that acts for the owner', { ...world.agentActor, onBehalfOfId: world.owner.id }],
    ['an agent with the admin role', { ...world.agentActor, role: 'admin' }],
  ];
}

describe('M12: the level of a new or upgraded project', () => {
  it('is normal without a position', async () => {
    const created = await createProject(ctx, world.memberActor, { key: randomProjectKey(), name: 'Plain' });
    expect(created).toMatchObject({ priority: 'normal', priorityPosition: null });
    expect(await rowOf(created.key)).toMatchObject({ priority: 1, priorityPosition: null });
  });

  it('keeps the database to the three levels and positions from 0', async () => {
    const row = await rowOf(await newProject());
    const set = (values: Partial<typeof schema.project.$inferInsert>) =>
      ctx.db.update(schema.project).set(values).where(eq(schema.project.id, row.id));
    for (const values of [{ priority: 3 }, { priority: -1 }, { priorityPosition: -1 }]) {
      await expect(set(values)).rejects.toMatchObject({ cause: { code: '23514' } });
    }
    await set({ priority: 0, priorityPosition: 0 });
  });

  describe('on a database that had projects before', () => {
    let database: TestDatabase;
    beforeAll(async () => {
      database = await createTestDatabase({ prefix: 'pm_core_m12' });
    }, 60_000);
    afterAll(async () => {
      await database?.drop();
    });

    it('is normal without a position after the migration', async () => {
      const { db } = database;
      const old = await createWorld(db, 'Northwind');
      // Back to the table of 0.17.0, a project in it, then the migration itself.
      await db.execute(sql`alter table project drop column priority, drop column priority_position`);
      await db.execute(sql`insert into project (workspace_id, key, name)
        values (${old.workspaceId}::uuid, 'PAY', 'Payments')`);
      await db.execute(sql.raw(readFileSync(join(migrationsFolder, MIGRATION, 'migration.sql'), 'utf8')));
      const read = await getProject({ db }, old.ownerActor, { project: 'PAY' });
      expect(read).toMatchObject({ key: 'PAY', priority: 'normal', priorityPosition: null });
    });
  });
});

describe('M12: setting the level', () => {
  it('lets an owner and an admin create a project at a level', async () => {
    const admin = await addMember(
      ctx.db,
      world.workspaceId,
      await createUser(ctx.db, { name: 'Ada Admin' }),
      'admin',
    );
    for (const actor of [world.ownerActor, admin]) {
      const created = await createProject(ctx, actor, {
        key: randomProjectKey(),
        name: 'Ranked',
        priority: 'high',
      });
      expect(created).toMatchObject({ priority: 'high', priorityPosition: null });
      expect((await rowOf(created.key)).priority).toBe(2);
      const low = await updateProject(ctx, actor, { project: created.key, priority: 'low' });
      expect(low.priority).toBe('low');
    }
  });

  it('lets an owner set it through a key that covers only that project', async () => {
    const key = await newProject();
    const row = await rowOf(key);
    const scoped = (projects: string[]): Actor => ({
      ...world.ownerActor,
      apiKeyId: crypto.randomUUID(),
      scope: { projects, access: 'write' },
    });
    const changed = await updateProject(ctx, scoped([row.id]), { project: key, priority: 'high' });
    expect(changed.priority).toBe('high');
    const other = await rowOf(await newProject());
    await expect(
      updateProject(ctx, scoped([other.id]), { project: key, priority: 'low' }),
    ).rejects.toBeInstanceOf(Forbidden);
    expect((await rowOf(key)).priority).toBe(2);
  });

  it('refuses everyone else and saves no other field of the request', async () => {
    const key = await newProject('high');
    await rank(key, 4);
    const before = await rowOf(key);
    for (const [who, actor] of refused()) {
      // The level the project has is refused too: the field decides, not the change.
      for (const priority of ['low', 'high'] as const) {
        await expect(
          updateProject(ctx, actor, { project: key, name: 'Taken over', description: 'x', priority }),
          who,
        ).rejects.toThrow(new Forbidden(REFUSAL));
      }
      expect(await rowOf(key), who).toEqual(before);
    }
    // Without the level the same people still change the project.
    const renamed = await updateProject(ctx, world.agentActor, { project: key, name: 'Renamed' });
    expect(renamed).toMatchObject({ name: 'Renamed', priority: 'high', priorityPosition: 4 });
  });

  it('refuses everyone else who creates a project with a level, and creates none', async () => {
    for (const [who, actor] of refused()) {
      for (const priority of ['high', 'normal'] as const) {
        const key = randomProjectKey();
        await expect(createProject(ctx, actor, { key, name: 'Mine', priority }), who).rejects.toThrow(
          new Forbidden(REFUSAL),
        );
        await expect(rowOf(key), who).rejects.toThrow('not found');
      }
    }
  });

  it('clears the position with a new level and keeps it with the same one', async () => {
    const key = await newProject();
    await rank(key, 2);
    const ranked = await rowOf(key);
    const same = await updateProject(ctx, world.ownerActor, { project: key, priority: 'normal' });
    expect(same).toMatchObject({ priority: 'normal', priorityPosition: 2 });
    expect(await rowOf(key)).toEqual(ranked);
    const raised = await updateProject(ctx, world.ownerActor, { project: key, priority: 'high' });
    expect(raised).toMatchObject({ priority: 'high', priorityPosition: null });
    expect(await rowOf(key)).toMatchObject({ priority: 2, priorityPosition: null });
  });

  it('works on a project that mirrors Backlog.md', async () => {
    const mirror = await createMirroredProject(ctx.db, world);
    const changed = await updateProject(ctx, world.ownerActor, { project: mirror.key, priority: 'low' });
    expect(changed).toMatchObject({ priority: 'low', backlog: { mode: 'mirror' } });
  });
});

describe('M12: reading the level', () => {
  it('is on the project in the list and on its own, for everyone who reads it', async () => {
    const key = await newProject('high');
    await rank(key, 1);
    for (const actor of [world.ownerActor, world.memberActor, world.agentActor]) {
      const listed = (await listProjects(ctx, actor)).items.find((item) => item.key === key);
      expect(listed).toMatchObject({ priority: 'high', priorityPosition: 1 });
      expect(await getProject(ctx, actor, { project: key })).toMatchObject({
        key,
        priority: 'high',
        priorityPosition: 1,
        currentCycle: null,
      });
    }
    await expect(getProject(ctx, world.ownerActor, { project: 'NOPE9' })).rejects.toThrow('not found');
    const other = await rowOf(await newProject());
    await expect(
      getProject(ctx, keyActor(world, { projects: [other.id], access: 'read' }), { project: key }),
    ).rejects.toBeInstanceOf(Forbidden);
    // A project of another workspace does not exist here.
    const elsewhere = await createWorld(ctx.db);
    await expect(getProject(ctx, elsewhere.ownerActor, { project: key })).rejects.toThrow('not found');
  });

  it('is on every shape that names the project', async () => {
    const key = await newProject('low');
    const row = await rowOf(key);
    const owner = world.ownerActor;
    const created = await createTask(ctx, owner, {
      project: key,
      title: 'Refunds',
      assignee: world.owner.id,
      dueDate: isoDate(1),
    });
    expect(created.project.priority).toBe('low');
    expect((await getTask(ctx, owner, { key: created.key })).project.priority).toBe('low');
    expect((await listTasks(ctx, owner, { project: key })).items[0]?.project.priority).toBe('low');
    const bulk = await bulkUpdateTasks(ctx, owner, { keys: [created.key], priority: 'medium' });
    expect(bulk.items[0]?.project.priority).toBe('low');

    const milestone = await createMilestone(ctx, owner, {
      project: key,
      name: 'Launch',
      targetDate: isoDate(1),
    });
    expect(milestone.project.priority).toBe('low');
    await createCycle(ctx, owner, { project: key, startsOn: isoDate(-3), endsOn: isoDate(1) });
    expect((await listCycles(ctx, owner, { project: key })).items[0]?.project.priority).toBe('low');
    await bulkUpdateTasks(ctx, owner, { keys: [created.key], milestone: milestone.id, cycle: 'current' });

    const me = await getMe(ctx, keyActor(world, { projects: [row.id], access: 'read' }));
    expect(me.auth.scope?.projects).toEqual([{ id: row.id, key, name: row.name, priority: 'low' }]);

    const home = await getHome(ctx, owner, { tab: 'mine', project: [key] });
    const rows = home.groups.flatMap((group) => group.items.map((item) => item.task.project.priority));
    expect(rows).toEqual(['low']);
    const deadlines = home.deadlines.map((item) => [
      item.kind,
      (item.kind === 'task' ? item.task : item).project.priority,
    ]);
    expect(deadlines.sort()).toEqual([
      ['cycle', 'low'],
      ['milestone', 'low'],
      ['task', 'low'],
    ]);
  });

  it("is on the agents' tasks on Home", async () => {
    const key = await newProject('high');
    const task = await createTask(ctx, world.agentActor, {
      project: key,
      title: 'Ledger',
      status: 'in_progress',
      assignee: world.agent.id,
    });
    await createComment(ctx, world.agentActor, { key: task.key, body: 'Started' });
    const home = await getHome(ctx, world.ownerActor, { tab: 'agents', project: [key] });
    const card = home.agents?.find((entry) => entry.agent.id === world.agent.id);
    expect(card?.currentTask?.project.priority).toBe('high');
    expect(card?.recent.map((action) => [action.kind, action.task.project.priority])).toEqual([
      ['comment', 'high'],
      ['activity', 'high'],
    ]);
  });
});
