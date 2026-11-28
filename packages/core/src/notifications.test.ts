// M9 notifications on Postgres: who each kind reaches and when it is skipped (self, agents acting
// for their person, the agent_finished and review exclusion, settings, archived tasks, bulk
// changes, git moves, Backlog.md refreshes), the date and pruning jobs with an injected clock, and
// the Inbox reads and marks (grouping at the 30-minute edge, paging, workspace and recipient
// isolation, key scope). Every clock is injected; nothing compares with the real date.
import { type ActivityCause, MAX_NOTIFICATION_EXCERPT_LENGTH } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from './authz';
import { refreshBacklogSource } from './backlog/refresh';
import {
  configFile,
  createMirror,
  FakeProvider,
  FakeRepository,
  mirrorContext,
  taskFile,
  taskPath,
} from './backlog/testing';
import { createComment, deleteComment, updateComment } from './comments';
import { Forbidden, Invalid } from './errors';
import { runJob } from './job-handlers';
import { NOTIFICATIONS_DATES, NOTIFICATIONS_PRUNE } from './jobs';
import { updateMe } from './me';
import { formatMention } from './mentions';
import {
  inboxCount,
  listInbox,
  markAllRead,
  markRead,
  markUnread,
  notifyMentions,
  notifyTaskChange,
  pruneNotifications,
  sendDateNotifications,
} from './notifications';
import { createProject } from './projects';
import { bulkUpdateTasks, createTask, setStatusFromSource, updateTask } from './tasks';
import {
  addMember,
  createTaskRow,
  createUser,
  createWorld,
  keyActor,
  projectRow,
  randomProjectKey,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';
import { createNotificationRow, notificationsOf, notificationsOfTask } from './testing/notifications';

let ctx: TestContext;
let world: World;

beforeAll(async () => {
  ctx = testContext();
  world = await createWorld(ctx.db);
});
afterAll(async () => {
  await ctx?.close();
});

async function newProject(w: World = world) {
  const key = randomProjectKey();
  await createProject(ctx, w.ownerActor, { name: `Payments ${key}`, key });
  return projectRow(ctx.db, w.workspaceId, key);
}

const mention = (user: { id: string; name: string }) => formatMention(user.name, user.id);

const kindsOf = (rows: { kind: string }[]) => rows.map((row) => row.kind);

async function withSettings(actor: Actor, notifications: Parameters<typeof updateMe>[2]['notifications']) {
  await updateMe(ctx, actor, { notifications });
}

// ---------------------------------------------------------------------------
// Mentions
// ---------------------------------------------------------------------------

describe('mention notifications', () => {
  it('notify each mentioned member, people and agents, but never the author', async () => {
    const p = await newProject();
    const task = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Retry webhooks' });
    const comment = await createComment(ctx, world.ownerActor, {
      key: task.key,
      body: `${mention(world.member)} and ${mention(world.agent)} please look, ${mention(world.owner)} too`,
    });
    const memberRows = await notificationsOf(ctx.db, world.workspaceId, world.member.id, task.id);
    expect(memberRows).toEqual([
      expect.objectContaining({
        kind: 'mention',
        commentId: comment.id,
        actorId: world.owner.id,
        onBehalfOfId: null,
        statusTo: null,
        onDate: null,
        readAt: null,
      }),
    ]);
    expect(kindsOf(await notificationsOf(ctx.db, world.workspaceId, world.agent.id, task.id))).toEqual([
      'mention',
    ]);
    expect(await notificationsOf(ctx.db, world.workspaceId, world.owner.id, task.id)).toEqual([]);
  });

  it('notify only newly mentioned members on edit, and keep rows when the comment is deleted', async () => {
    const p = await newProject();
    const task = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Edit mentions' });
    const comment = await createComment(ctx, world.ownerActor, {
      key: task.key,
      body: `${mention(world.member)} first`,
    });
    // Same body: no edit, nothing new.
    await updateComment(ctx, world.ownerActor, { id: comment.id, body: comment.body ?? '' });
    await updateComment(ctx, world.ownerActor, {
      id: comment.id,
      body: `${mention(world.member)} first, ${mention(world.agent)} now too`,
    });
    expect(await notificationsOf(ctx.db, world.workspaceId, world.member.id, task.id)).toHaveLength(1);
    expect(await notificationsOf(ctx.db, world.workspaceId, world.agent.id, task.id)).toHaveLength(1);

    await deleteComment(ctx, world.ownerActor, { id: comment.id });
    const page = await listInbox(ctx, world.memberActor, { tab: 'all' });
    const item = page.items.find((entry) => entry.commentId === comment.id);
    expect(item).toMatchObject({
      kind: 'mention',
      commentDeleted: true,
      excerpt: null,
      commentKind: 'comment',
    });
  });

  it('notify the person an agent acts for, and skip the agent mentioning itself', async () => {
    const p = await newProject();
    const task = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Agent mentions' });
    await createComment(ctx, world.agentActor, {
      key: task.key,
      kind: 'note',
      body: `${mention(world.member)} migration written, ${mention(world.agent)} noted`,
    });
    const rows = await notificationsOf(ctx.db, world.workspaceId, world.member.id, task.id);
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'mention', actorId: world.agent.id, onBehalfOfId: world.member.id }),
    ]);
    expect(await notificationsOf(ctx.db, world.workspaceId, world.agent.id, task.id)).toEqual([]);
    const page = await listInbox(ctx, world.memberActor, { tab: 'all' });
    expect(page.items.find((item) => item.task.key === task.key)).toMatchObject({
      commentKind: 'note',
      actor: { id: world.agent.id, kind: 'agent' },
      onBehalfOf: { id: world.member.id },
    });
  });

  it('write nothing while the switch is off, and bring nothing back when it is on again', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const task = await createTask(ctx, w.ownerActor, { project: p.key, title: 'Quiet' });
    await withSettings(w.memberActor, { mention: false });
    await createComment(ctx, w.ownerActor, { key: task.key, body: `${mention(w.member)} one` });
    expect(await notificationsOf(ctx.db, w.workspaceId, w.member.id)).toEqual([]);
    await withSettings(w.memberActor, { mention: true });
    expect(await notificationsOf(ctx.db, w.workspaceId, w.member.id)).toEqual([]);
    await createComment(ctx, w.ownerActor, { key: task.key, body: `${mention(w.member)} two` });
    expect(kindsOf(await notificationsOf(ctx.db, w.workspaceId, w.member.id))).toEqual(['mention']);
  });

  it('leave nothing behind when the change rolls back', async () => {
    const p = await newProject();
    const t = await createTaskRow(ctx.db, p.id, { createdById: world.owner.id });
    await expect(
      ctx.db.transaction(async (tx) => {
        const [c] = await tx
          .insert(schema.comment)
          .values({
            workspaceId: world.workspaceId,
            projectId: p.id,
            taskId: t.id,
            authorId: world.owner.id,
            body: 'x',
          })
          .returning();
        const written = await notifyMentions(tx, ctx, {
          workspaceId: world.workspaceId,
          taskId: t.id,
          commentId: c?.id as string,
          actor: world.ownerActor,
          userIds: [world.member.id],
        });
        expect(written).toBe(1);
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await notificationsOfTask(ctx.db, t.id)).toEqual([]);
  });

  it('skip members of other workspaces', async () => {
    const other = await createWorld(ctx.db);
    const p = await newProject();
    const t = await createTaskRow(ctx.db, p.id, { createdById: world.owner.id });
    const written = await ctx.db.transaction((tx) =>
      notifyMentions(tx, ctx, {
        workspaceId: world.workspaceId,
        taskId: t.id,
        commentId: null as unknown as string,
        actor: world.ownerActor,
        userIds: [other.member.id],
      }),
    );
    expect(written).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task changes
// ---------------------------------------------------------------------------

describe('task change notifications', () => {
  it('notify a new assignee, agents included, but not someone assigning themselves', async () => {
    const p = await newProject();
    const task = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Assign me' });
    await updateTask(ctx, world.ownerActor, { key: task.key, assignee: 'me' });
    expect(await notificationsOfTask(ctx.db, task.id)).toEqual([]);
    await updateTask(ctx, world.ownerActor, { key: task.key, assignee: world.member.id });
    await updateTask(ctx, world.ownerActor, { key: task.key, assignee: world.agent.id });
    await updateTask(ctx, world.ownerActor, { key: task.key, assignee: null });
    const rows = await notificationsOfTask(ctx.db, task.id);
    expect(rows.map((row) => [row.recipientId, row.kind, row.actorId])).toEqual([
      [world.member.id, 'assigned', world.owner.id],
      [world.agent.id, 'assigned', world.owner.id],
    ]);
  });

  it('notify the assignee of a new task, including one inherited from the parent', async () => {
    const p = await newProject();
    const parent = await createTask(ctx, world.ownerActor, {
      project: p.key,
      title: 'Parent',
      assignee: world.member.id,
    });
    const child = await createTask(ctx, world.ownerActor, {
      project: p.key,
      title: 'Child',
      parent: parent.key,
    });
    expect(child.assignee?.id).toBe(world.member.id);
    expect(kindsOf(await notificationsOf(ctx.db, world.workspaceId, world.member.id, parent.id))).toEqual([
      'assigned',
    ]);
    expect(kindsOf(await notificationsOf(ctx.db, world.workspaceId, world.member.id, child.id))).toEqual([
      'assigned',
    ]);
  });

  it('notify the person an agent acts for when it finishes, never with review as well', async () => {
    const p = await newProject();
    // Created by the owner and unassigned: a move to In review by a person would wait on the owner.
    const review = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Agent review' });
    await updateTask(ctx, world.agentActor, {
      key: review.key,
      status: 'in_review',
      finalSummary: '\n**Retries** back off from 1 to 32 seconds.\nThen they stop.',
    });
    expect(await notificationsOfTask(ctx.db, review.id)).toEqual([
      expect.objectContaining({
        recipientId: world.member.id,
        kind: 'agent_finished',
        statusTo: 'in_review',
        actorId: world.agent.id,
        onBehalfOfId: world.member.id,
      }),
    ]);
    const done = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Agent done' });
    await updateTask(ctx, world.agentActor, { key: done.key, status: 'done' });
    expect(await notificationsOfTask(ctx.db, done.id)).toEqual([
      expect.objectContaining({ recipientId: world.member.id, kind: 'agent_finished', statusTo: 'done' }),
    ]);
    const page = await listInbox(ctx, world.memberActor, { tab: 'all' });
    expect(page.items.find((item) => item.task.key === review.key)).toMatchObject({
      kind: 'agent_finished',
      summaryFirstLine: 'Retries back off from 1 to 32 seconds.',
      excerpt: null,
    });
    expect(page.items.find((item) => item.task.key === done.key)?.summaryFirstLine).toBeNull();
  });

  it('notify the person a task waits on when someone else moves it to In review', async () => {
    const p = await newProject();
    // Agent assignee: waits on its responsible person (the member).
    const agentTask = await createTask(ctx, world.ownerActor, {
      project: p.key,
      title: 'Agent assignee',
      assignee: world.agent.id,
    });
    await updateTask(ctx, world.ownerActor, { key: agentTask.key, status: 'in_review' });
    expect((await notificationsOfTask(ctx.db, agentTask.id)).filter((row) => row.kind === 'review')).toEqual([
      expect.objectContaining({
        recipientId: world.member.id,
        statusTo: 'in_review',
        actorId: world.owner.id,
      }),
    ]);
    // Unassigned: waits on its creator; the creator moving it is not notified.
    const own = await createTask(ctx, world.memberActor, { project: p.key, title: 'Own' });
    await updateTask(ctx, world.memberActor, { key: own.key, status: 'in_review' });
    expect(await notificationsOfTask(ctx.db, own.id)).toEqual([]);
    const ownerTask = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Owner made' });
    await updateTask(ctx, world.memberActor, { key: ownerTask.key, status: 'in_review' });
    expect(await notificationsOfTask(ctx.db, ownerTask.id)).toEqual([
      expect.objectContaining({ recipientId: world.owner.id, kind: 'review' }),
    ]);
    // Moving to Done as a person notifies nobody.
    const closing = await createTask(ctx, world.ownerActor, { project: p.key, title: 'Closing' });
    await updateTask(ctx, world.memberActor, { key: closing.key, status: 'done' });
    expect(await notificationsOfTask(ctx.db, closing.id)).toEqual([]);
  });

  it('notify on a task created In review by someone the task does not wait on', async () => {
    const p = await newProject();
    const t = await createTask(ctx, world.ownerActor, {
      project: p.key,
      title: 'Created in review',
      status: 'in_review',
      assignee: world.agent.id,
    });
    const rows = await notificationsOfTask(ctx.db, t.id);
    expect(rows.map((row) => [row.recipientId, row.kind])).toEqual(
      expect.arrayContaining([
        [world.agent.id, 'assigned'],
        [world.member.id, 'review'],
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  it('write nothing for switched-off kinds', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    await withSettings(w.memberActor, { assigned: false, review: false, agentFinished: false });
    const a = await createTask(ctx, w.ownerActor, { project: p.key, title: 'A', assignee: w.member.id });
    const b = await createTask(ctx, w.ownerActor, { project: p.key, title: 'B', assignee: w.agent.id });
    await updateTask(ctx, w.ownerActor, { key: b.key, status: 'in_review' });
    const c = await createTask(ctx, w.ownerActor, { project: p.key, title: 'C' });
    await updateTask(ctx, w.agentActor, { key: c.key, status: 'in_review' });
    expect(await notificationsOf(ctx.db, w.workspaceId, w.member.id)).toEqual([]);
    expect(kindsOf(await notificationsOf(ctx.db, w.workspaceId, w.agent.id, b.id))).toEqual(['assigned']);
    expect(a.assignee?.id).toBe(w.member.id);
  });

  it('write one row per task for a bulk change', async () => {
    const p = await newProject();
    const tasks = await Promise.all(
      [1, 2, 3].map((n) => createTask(ctx, world.ownerActor, { project: p.key, title: `Bulk ${n}` })),
    );
    await bulkUpdateTasks(ctx, world.ownerActor, {
      keys: tasks.map((t) => t.key),
      assignee: world.member.id,
    });
    for (const t of tasks) {
      expect(kindsOf(await notificationsOfTask(ctx.db, t.id))).toEqual(['assigned']);
    }
    // A bulk move by the agent: one agent_finished per task.
    await bulkUpdateTasks(ctx, world.agentActor, { keys: tasks.map((t) => t.key), status: 'in_review' });
    for (const t of tasks) {
      expect(kindsOf(await notificationsOfTask(ctx.db, t.id))).toEqual(['assigned', 'agent_finished']);
    }
  });

  it('notify the person a task waits on when a request moves it to In review, naming the request', async () => {
    const p = await newProject();
    const t = await createTask(ctx, world.ownerActor, {
      project: p.key,
      title: 'Via git',
      assignee: world.agent.id,
      status: 'in_progress',
    });
    const cause = (event: 'opened' | 'merged'): ActivityCause => ({
      kind: 'pull_request',
      provider: 'github',
      number: 482,
      title: 'Retry webhooks',
      url: 'https://github.com/northwind/payments/pull/482',
      event,
      by: 'claude-dev',
    });
    await ctx.db.transaction((tx) =>
      setStatusFromSource(tx, ctx, {
        workspaceId: world.workspaceId,
        taskId: t.id,
        status: 'in_review',
        cause: cause('opened'),
      }),
    );
    await ctx.db.transaction((tx) =>
      setStatusFromSource(tx, ctx, {
        workspaceId: world.workspaceId,
        taskId: t.id,
        status: 'done',
        cause: cause('merged'),
      }),
    );
    const rows = (await notificationsOfTask(ctx.db, t.id)).filter((row) => row.kind !== 'assigned');
    expect(rows).toEqual([
      expect.objectContaining({
        recipientId: world.member.id,
        kind: 'review',
        actorId: null,
        onBehalfOfId: null,
        statusTo: 'in_review',
        cause: 'https://github.com/northwind/payments/pull/482',
      }),
    ]);
    const page = await listInbox(ctx, world.memberActor, { tab: 'all' });
    expect(page.items.find((item) => item.kind === 'review' && item.task.key === t.key)).toMatchObject({
      actor: null,
      cause: 'https://github.com/northwind/payments/pull/482',
      task: { status: 'done' },
    });
  });

  it('write nothing for archived tasks', async () => {
    const p = await newProject();
    const t = await createTaskRow(ctx.db, p.id, {
      createdById: world.owner.id,
      status: 'done',
      archivedAt: new Date('2030-01-01T00:00:00Z'),
    });
    const written = await ctx.db.transaction((tx) =>
      notifyTaskChange(tx, ctx, {
        workspaceId: world.workspaceId,
        task: t,
        actor: world.ownerActor,
        changes: { assignee: world.member.id },
      }),
    );
    expect(written).toBe(0);
    // And for a task of another workspace.
    const other = await createWorld(ctx.db);
    const foreign = await createTaskRow(ctx.db, p.id, { createdById: world.owner.id });
    const written2 = await ctx.db.transaction((tx) =>
      notifyTaskChange(tx, ctx, {
        workspaceId: other.workspaceId,
        task: foreign,
        actor: other.ownerActor,
        changes: { assignee: other.member.id },
      }),
    );
    expect(written2).toBe(0);
  });

  it('write nothing for Backlog.md refreshes', async () => {
    const provider = new FakeProvider([]);
    const mctx = mirrorContext(ctx, provider);
    const folder = 'backlog';
    const repo = new FakeRepository(`northwind/notify-${crypto.randomUUID().slice(0, 8)}`, {
      [`${folder}/config.yml`]: configFile({ statuses: ['To Do', 'In Review', 'Done'] }),
      [taskPath(folder, 'back-1', 'First')]: taskFile({
        id: 'BACK-1',
        title: 'First',
        status: 'In Review',
        assignee: ['@tomas'],
      }),
    });
    provider.add(repo);
    const { project, sourceId } = await createMirror(mctx, world, repo, {
      mappings: {
        status: [
          { from: 'To Do', to: 'todo', how: 'name' },
          { from: 'In Review', to: 'in_review', how: 'name' },
          { from: 'Done', to: 'done', how: 'name' },
        ],
        priority: [],
        assignee: [
          { from: '@tomas', userId: world.member.id, how: 'manual' },
          { from: '@ana', userId: world.owner.id, how: 'manual' },
        ],
      },
    });
    repo.set(
      taskPath(folder, 'back-2', 'Second'),
      taskFile({ id: 'BACK-2', title: 'Second', status: 'In Review', assignee: ['@ana'] }),
    );
    repo.set(
      taskPath(folder, 'back-1', 'First'),
      taskFile({ id: 'BACK-1', title: 'First', status: 'Done', assignee: ['@ana'] }),
    );
    repo.commit();
    await refreshBacklogSource(mctx, sourceId, 'manual');
    const tasks = await ctx.db.select().from(schema.task).where(eq(schema.task.projectId, project.id));
    expect(tasks.length).toBe(2);
    expect(tasks.every((row) => row.assigneeId === world.owner.id)).toBe(true);
    for (const row of tasks) expect(await notificationsOfTask(ctx.db, row.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The date job
// ---------------------------------------------------------------------------

describe('sendDateNotifications', () => {
  // A day no other test file uses, so the job (which reads every workspace) finds only these tasks.
  const DAY = '2039-05-14';

  it('notifies once per task and day, in APP_TIME_ZONE, skipping closed and archived tasks', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const createdBy = { createdById: w.owner.id };
    const personTask = await createTaskRow(ctx.db, p.id, {
      ...createdBy,
      assigneeId: w.member.id,
      checkAgainOn: DAY,
      checkAgainReason: 'Ask finance about the limits',
      dueDate: DAY,
    });
    const agentTask = await createTaskRow(ctx.db, p.id, {
      ...createdBy,
      assigneeId: w.agent.id,
      dueDate: DAY,
    });
    const unassigned = await createTaskRow(ctx.db, p.id, {
      ...createdBy,
      checkAgainOn: DAY,
      checkAgainReason: 'Follow up',
    });
    const byAgent = await createTaskRow(ctx.db, p.id, {
      createdById: w.agent.id,
      createdOnBehalfOfId: w.member.id,
      dueDate: DAY,
    });
    const done = await createTaskRow(ctx.db, p.id, { ...createdBy, status: 'done', dueDate: DAY });
    const canceled = await createTaskRow(ctx.db, p.id, { ...createdBy, status: 'canceled', dueDate: DAY });
    const archived = await createTaskRow(ctx.db, p.id, {
      ...createdBy,
      dueDate: DAY,
      archivedAt: new Date('2039-05-01T00:00:00Z'),
    });
    const tomorrow = await createTaskRow(ctx.db, p.id, { ...createdBy, dueDate: '2039-05-15' });

    // 20:00 UTC on the 13th is 08:00 on the 14th in Auckland (UTC+12 in May).
    const now = new Date('2039-05-13T20:00:00Z');
    const auckland = { ...ctx, timeZone: 'Pacific/Auckland' };
    // In UTC it is still the 13th: nothing.
    await sendDateNotifications({ ...ctx, timeZone: 'UTC' }, { now });
    expect(await notificationsOf(ctx.db, w.workspaceId, w.member.id)).toEqual([]);

    const first = await sendDateNotifications(auckland, { now });
    expect(first.checkAgain).toBeGreaterThanOrEqual(2);
    expect(first.due).toBeGreaterThanOrEqual(3);

    const rowsOf = async (taskId: string) =>
      (await notificationsOfTask(ctx.db, taskId)).map((row) => [row.recipientId, row.kind, row.onDate]);
    expect(await rowsOf(personTask.id)).toEqual(
      expect.arrayContaining([
        [w.member.id, 'check_again', DAY],
        [w.member.id, 'due', DAY],
      ]),
    );
    expect(await rowsOf(personTask.id)).toHaveLength(2);
    expect(await rowsOf(agentTask.id)).toEqual([[w.member.id, 'due', DAY]]);
    expect(await rowsOf(unassigned.id)).toEqual([[w.owner.id, 'check_again', DAY]]);
    expect(await rowsOf(byAgent.id)).toEqual([[w.member.id, 'due', DAY]]);
    for (const t of [done, canceled, archived, tomorrow]) expect(await rowsOf(t.id)).toEqual([]);
    const [row] = await notificationsOfTask(ctx.db, agentTask.id);
    expect(row).toMatchObject({ actorId: null, createdAt: now });

    // A re-run the same day (through the job) writes nothing twice.
    await runJob(auckland, NOTIFICATIONS_DATES, { now: '2039-05-14T03:00:00Z' });
    expect(await notificationsOf(ctx.db, w.workspaceId, w.member.id)).toHaveLength(4);
    expect(await notificationsOf(ctx.db, w.workspaceId, w.owner.id)).toHaveLength(1);

    const page = await listInbox(ctx, w.memberActor);
    expect(page.items.find((item) => item.kind === 'check_again')).toMatchObject({
      onDate: DAY,
      actor: null,
      checkAgainReason: 'Ask finance about the limits',
    });
    expect(page.items.find((item) => item.kind === 'due')?.checkAgainReason).toBeNull();
  });

  it('skips people who switched dates off', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    await withSettings(w.memberActor, { dates: false });
    const t = await createTaskRow(ctx.db, p.id, {
      createdById: w.owner.id,
      assigneeId: w.member.id,
      dueDate: DAY,
    });
    await sendDateNotifications({ ...ctx, timeZone: 'UTC' }, { now: new Date(`${DAY}T07:00:00Z`) });
    expect(await notificationsOfTask(ctx.db, t.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Pruning
// ---------------------------------------------------------------------------

describe('pruneNotifications', () => {
  it('deletes notifications older than 90 days, read or not', async () => {
    const p = await newProject();
    const t = await createTaskRow(ctx.db, p.id, { createdById: world.owner.id });
    const base = { workspaceId: world.workspaceId, recipientId: world.member.id, taskId: t.id };
    // Far in the past, so other test files' rows are never older than the cutoff.
    const old = await createNotificationRow(ctx.db, { ...base, createdAt: new Date('2001-01-14T23:59:59Z') });
    const oldRead = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2001-01-10T00:00:00Z'),
      readAt: new Date('2001-01-11T00:00:00Z'),
    });
    const kept = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2001-01-15T00:00:01Z'),
    });
    // 2001-04-15 minus 90 days is 2001-01-15.
    const result = await pruneNotifications(ctx, { now: new Date('2001-04-15T00:00:00Z') });
    expect(result.deleted).toBeGreaterThanOrEqual(2);
    const ids = (await notificationsOfTask(ctx.db, t.id)).map((row) => row.id);
    expect(ids).toEqual([kept.id]);
    expect(ids).not.toContain(old.id);
    expect(ids).not.toContain(oldRead.id);
    await runJob(ctx, NOTIFICATIONS_PRUNE, { now: '2001-04-16T00:00:02Z' });
    expect(await notificationsOfTask(ctx.db, t.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Reading and marking
// ---------------------------------------------------------------------------

describe('listInbox', () => {
  it('groups rows of the same task, actor and kind within 30 minutes of the group first', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id });
    const other = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id });
    const base = { workspaceId: w.workspaceId, recipientId: w.member.id, taskId: t.id, actorId: w.owner.id };
    const at = (minutes: number, ms = 0) => new Date(Date.UTC(2031, 2, 3, 9, minutes, 0, ms));
    const a = await createNotificationRow(ctx.db, { ...base, createdAt: at(0) });
    const b = await createNotificationRow(ctx.db, { ...base, createdAt: at(10) });
    const c = await createNotificationRow(ctx.db, { ...base, createdAt: at(30) }); // exactly 30 minutes
    const d = await createNotificationRow(ctx.db, { ...base, createdAt: at(30, 1) }); // just past
    const e = await createNotificationRow(ctx.db, { ...base, createdAt: at(45) }); // within d's group
    const byAgent = await createNotificationRow(ctx.db, { ...base, actorId: w.agent.id, createdAt: at(5) });
    const assigned = await createNotificationRow(ctx.db, { ...base, kind: 'assigned', createdAt: at(6) });
    const otherTask = await createNotificationRow(ctx.db, { ...base, taskId: other.id, createdAt: at(7) });

    const page = await listInbox(ctx, w.memberActor, { tab: 'all' });
    const group = new Map(page.items.map((item) => [item.id, item.groupId]));
    expect(page.items.map((item) => item.id)).toEqual([
      e.id,
      d.id,
      c.id,
      b.id,
      otherTask.id,
      assigned.id,
      byAgent.id,
      a.id,
    ]);
    expect([group.get(a.id), group.get(b.id), group.get(c.id)]).toEqual([a.id, a.id, a.id]);
    expect([group.get(d.id), group.get(e.id)]).toEqual([d.id, d.id]);
    expect(group.get(byAgent.id)).toBe(byAgent.id);
    expect(group.get(assigned.id)).toBe(assigned.id);
    expect(group.get(otherTask.id)).toBe(otherTask.id);

    // Groups hold across pages and tabs: page 2 still knows c joined a's group.
    const first = await listInbox(ctx, w.memberActor, { tab: 'all', limit: 2 });
    const second = await listInbox(ctx, w.memberActor, {
      tab: 'all',
      limit: 2,
      cursor: first.nextCursor ?? '',
    });
    expect(second.items.map((item) => [item.id, item.groupId])).toEqual([
      [c.id, a.id],
      [b.id, a.id],
    ]);
    await markRead(ctx, w.memberActor, { ids: [a.id] });
    const unread = await listInbox(ctx, w.memberActor);
    expect(unread.items.find((item) => item.id === b.id)?.groupId).toBe(a.id);
  });

  it('pages newest first with a cursor tied to its tab, and counts every unread row', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id, title: 'Paging' });
    const base = { workspaceId: w.workspaceId, recipientId: w.member.id, taskId: t.id, actorId: w.owner.id };
    const same = new Date('2032-06-01T10:00:00.123456Z');
    const rows = [];
    // Three rows share a timestamp: the id breaks the tie.
    for (let i = 0; i < 3; i++) rows.push(await createNotificationRow(ctx.db, { ...base, createdAt: same }));
    rows.push(await createNotificationRow(ctx.db, { ...base, createdAt: new Date('2032-06-01T11:00:00Z') }));
    rows.push(
      await createNotificationRow(ctx.db, {
        ...base,
        createdAt: new Date('2032-06-01T12:00:00Z'),
        readAt: new Date('2032-06-01T12:30:00Z'),
      }),
    );
    const seen: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await listInbox(ctx, w.memberActor, {
        tab: 'all',
        limit: 2,
        ...(cursor ? { cursor } : {}),
      });
      expect(page.unread).toBe(4);
      seen.push(...page.items.map((item) => item.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    const tied = rows
      .slice(0, 3)
      .map((row) => row.id)
      .sort()
      .reverse();
    expect(seen).toEqual([rows[4]?.id, rows[3]?.id, ...tied]);

    const unread = await listInbox(ctx, w.memberActor, { limit: 1 });
    expect(unread.items.map((item) => item.id)).toEqual([rows[3]?.id]);
    expect(unread.items[0]).toMatchObject({
      kind: 'mention',
      readAt: null,
      task: { title: 'Paging', archived: false, projectKey: p.key },
      actor: { id: w.owner.id, kind: 'person' },
    });
    await expect(
      listInbox(ctx, w.memberActor, { tab: 'all', cursor: unread.nextCursor ?? '' }),
    ).rejects.toThrow(Invalid);
    await expect(listInbox(ctx, w.memberActor, { cursor: 'nope' })).rejects.toThrow(Invalid);
    await expect(inboxCount(ctx, w.memberActor)).resolves.toEqual({ unread: 4 });
  });

  it('shows the comment as plain text with mentions kept, cut at the excerpt length', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const task = await createTask(ctx, w.ownerActor, { project: p.key, title: 'Excerpts' });
    await createComment(ctx, w.ownerActor, {
      key: task.key,
      body: `**Hey** ${mention(w.member)}, can you check [the retries](https://example.com/r)?`,
    });
    await createComment(ctx, w.ownerActor, {
      key: task.key,
      body: `${mention(w.member)} ${'word '.repeat(200)}`,
    });
    const page = await listInbox(ctx, w.memberActor);
    const [long, short] = page.items;
    expect(short?.excerpt).toBe(`Hey @${w.member.name}, can you check the retries?`);
    expect(long?.excerpt?.endsWith('…')).toBe(true);
    expect(long?.excerpt?.length).toBeLessThanOrEqual(MAX_NOTIFICATION_EXCERPT_LENGTH + 1);
    expect(long?.commentDeleted).toBe(false);
  });

  it('keeps notifications about archived tasks readable', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, {
      createdById: w.owner.id,
      status: 'done',
      archivedAt: new Date('2033-01-01T00:00:00Z'),
    });
    await createNotificationRow(ctx.db, {
      workspaceId: w.workspaceId,
      recipientId: w.member.id,
      taskId: t.id,
    });
    const page = await listInbox(ctx, w.memberActor);
    expect(page.items[0]?.task).toMatchObject({ archived: true, status: 'done' });
  });

  it('shows a key scoped to some projects only their notifications', async () => {
    const w = await createWorld(ctx.db);
    const a = await newProject(w);
    const b = await newProject(w);
    const ta = await createTaskRow(ctx.db, a.id, { createdById: w.owner.id });
    const tb = await createTaskRow(ctx.db, b.id, { createdById: w.owner.id });
    const base = { workspaceId: w.workspaceId, recipientId: w.agent.id, kind: 'assigned' as const };
    const inA = await createNotificationRow(ctx.db, { ...base, taskId: ta.id });
    const inB = await createNotificationRow(ctx.db, { ...base, taskId: tb.id });
    const scoped = keyActor(w, { projects: [a.id], access: 'write' });
    expect((await listInbox(ctx, scoped)).items.map((item) => item.id)).toEqual([inA.id]);
    await expect(inboxCount(ctx, scoped)).resolves.toEqual({ unread: 1 });
    expect(await markRead(ctx, scoped, { ids: [inA.id, inB.id] })).toEqual({ marked: 1, ids: [inA.id] });
    expect((await listInbox(ctx, w.agentActor)).items.map((item) => item.id)).toEqual([inB.id]);
    const none = keyActor(w, { projects: [], access: 'read' });
    await expect(inboxCount(ctx, none)).resolves.toEqual({ unread: 0 });
  });
});

describe('marking', () => {
  it('marks read and unread, skipping rows already in that state and other recipients', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id });
    const base = { workspaceId: w.workspaceId, recipientId: w.member.id, taskId: t.id };
    const one = await createNotificationRow(ctx.db, base);
    const two = await createNotificationRow(ctx.db, base);
    const owners = await createNotificationRow(ctx.db, { ...base, recipientId: w.owner.id });
    const clocked = { ...ctx, now: () => new Date('2034-02-02T08:00:00Z') };

    expect(await markRead(clocked, w.memberActor, { ids: [two.id, owners.id, one.id] })).toEqual({
      marked: 2,
      ids: [two.id, one.id],
    });
    expect(await markRead(clocked, w.memberActor, { ids: [one.id] })).toEqual({ marked: 0, ids: [] });
    const [row] = await notificationsOf(ctx.db, w.workspaceId, w.member.id).then((rows) =>
      rows.filter((r) => r.id === one.id),
    );
    expect(row?.readAt).toEqual(new Date('2034-02-02T08:00:00Z'));
    await expect(inboxCount(ctx, w.ownerActor)).resolves.toEqual({ unread: 1 });

    expect(await markUnread(ctx, w.memberActor, { ids: [one.id, owners.id] })).toEqual({
      marked: 1,
      ids: [one.id],
    });
    expect(await markUnread(ctx, w.memberActor, { ids: [one.id] })).toEqual({ marked: 0, ids: [] });
    await expect(inboxCount(ctx, w.memberActor)).resolves.toEqual({ unread: 1 });
    await expect(markRead(ctx, w.memberActor, { ids: [] })).rejects.toThrow(Invalid);
  });

  it('marks all read before a moment and lets Undo mark exactly those unread', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id });
    const base = { workspaceId: w.workspaceId, recipientId: w.member.id, taskId: t.id };
    const older = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2035-01-01T09:00:00Z'),
    });
    const newer = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2035-01-01T09:05:00Z'),
    });
    const alreadyRead = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2035-01-01T08:00:00Z'),
      readAt: new Date('2035-01-01T08:01:00Z'),
    });
    const later = await createNotificationRow(ctx.db, {
      ...base,
      createdAt: new Date('2035-01-01T10:00:00Z'),
    });
    const all = await markAllRead(ctx, w.memberActor, { before: '2035-01-01T10:00:00+00:00' });
    expect(all).toEqual({ marked: 2, ids: [newer.id, older.id] });
    expect(all.ids).not.toContain(alreadyRead.id);
    await expect(inboxCount(ctx, w.memberActor)).resolves.toEqual({ unread: 1 });
    expect((await listInbox(ctx, w.memberActor)).items.map((item) => item.id)).toEqual([later.id]);
    expect(await markUnread(ctx, w.memberActor, { ids: all.ids })).toEqual(all);
    await expect(inboxCount(ctx, w.memberActor)).resolves.toEqual({ unread: 3 });
  });

  it('refuses read-only keys and keeps workspaces apart', async () => {
    const w = await createWorld(ctx.db);
    const p = await newProject(w);
    const t = await createTaskRow(ctx.db, p.id, { createdById: w.owner.id });
    const row = await createNotificationRow(ctx.db, {
      workspaceId: w.workspaceId,
      recipientId: w.agent.id,
      taskId: t.id,
    });
    const readOnly = keyActor(w, { projects: 'all', access: 'read' });
    await expect(markRead(ctx, readOnly, { ids: [row.id] })).rejects.toThrow(Forbidden);
    await expect(markAllRead(ctx, readOnly, { before: '2099-01-01T00:00:00Z' })).rejects.toThrow(Forbidden);
    await expect(inboxCount(ctx, readOnly)).resolves.toEqual({ unread: 1 });

    // The same person in a second workspace sees only that workspace's rows there.
    const second = await createWorld(ctx.db, 'Northwind');
    const ownerThere = await addMember(ctx.db, second.workspaceId, w.owner, 'member');
    const p2 = await newProject(second);
    const t2 = await createTaskRow(ctx.db, p2.id, { createdById: second.owner.id });
    const here = await createNotificationRow(ctx.db, {
      workspaceId: w.workspaceId,
      recipientId: w.owner.id,
      taskId: t.id,
    });
    const there = await createNotificationRow(ctx.db, {
      workspaceId: second.workspaceId,
      recipientId: w.owner.id,
      taskId: t2.id,
    });
    expect((await listInbox(ctx, w.ownerActor)).items.map((item) => item.id)).toEqual([here.id]);
    expect((await listInbox(ctx, ownerThere)).items.map((item) => item.id)).toEqual([there.id]);
    expect(await markRead(ctx, w.ownerActor, { ids: [there.id] })).toEqual({ marked: 0, ids: [] });
    expect(await markAllRead(ctx, w.ownerActor, { before: '2099-01-01T00:00:00Z' })).toEqual({
      marked: 1,
      ids: [here.id],
    });
    await expect(inboxCount(ctx, ownerThere)).resolves.toEqual({ unread: 1 });
  });

  it('treats a person outside the workspace as no recipient', async () => {
    const stranger = await createUser(ctx.db, { name: `Stranger ${crypto.randomUUID().slice(0, 6)}` });
    const p = await newProject();
    const t = await createTaskRow(ctx.db, p.id, { createdById: world.owner.id });
    const written = await ctx.db.transaction((tx) =>
      notifyTaskChange(tx, ctx, {
        workspaceId: world.workspaceId,
        task: t,
        actor: world.ownerActor,
        changes: { assignee: stranger.id },
      }),
    );
    expect(written).toBe(0);
  });
});
