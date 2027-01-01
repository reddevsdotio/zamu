// Development data: a workspace with projects PAY and WEB, a few tasks, the agent claude-dev acting
// for the admin, fresh API keys, and with `backlog` the mirrored Backlog.md project BACK. With
// `secondWorkspace`, the admin also owns a second workspace (Globex) whose project has the same key,
// PAY, and its own claude-dev agent, so links, keys and lists can be checked for isolation. Each workspace
// has one High and one Low project, so Home and the task list show the order by project priority. With
// `ranking`, the first workspace gets two more projects and a ranking, two of its projects in High. With
// `pullRequests`, PAY links a repository and gets requests in every state, archived tasks and
// check-again days. With `waves`, PAY gets milestones planned in waves with gates in every state. With
// `drift`, PAY gets a task for each way a status falls behind the work. With `usage`, the finished wave tasks
// get a history of status moves, and the workspace a month of usage events.
// Everything goes through @zamu/auth and @zamu/core, like real use, except a few direct writes noted
// where they happen (backdated tasks, the repository link's check state, one archive by the nightly
// job, the times of gate results, the usage history and its events). Re-running is safe: existing workspaces, projects and agents are kept,
// and new keys are issued each time.
import {
  AcceptInvitationError,
  acceptInvitationWithSignUp,
  bootstrapAdmin,
  getActorFromRequest,
  isFirstRun,
} from '@zamu/auth';
import {
  type CreateTaskInput,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  type Priority,
  type ProjectPriority,
  type TaskStatus,
  type UsageUiEventName,
} from '@zamu/contracts';
import {
  type Actor,
  addCalendarDays,
  applyRequest,
  archiveTasks,
  Conflict,
  type CoreContext,
  createAgent,
  createApiKey,
  createComment,
  createCycle,
  createInvitation,
  createMilestone,
  createProject,
  createTask,
  createWave,
  createWorkspace,
  ensureRepositoryLink,
  formatMention,
  isEncryptionReady,
  listMembers,
  listMyWorkspaces,
  markAllRead,
  newRepositoryWebhookSecret,
  putTasksInWave,
  recordActivities,
  recordGateResult,
  SlugTaken,
  sendDateNotifications,
  setProjectRanking,
  todayIn,
  touchLastWorkspace,
  toWorkspaceRole,
  updateMilestone,
  updateProject,
  updateTask,
} from '@zamu/core';
import { schema } from '@zamu/db';
import type { z } from 'zod';
import { seedBacklogProject } from './seed-backlog';

export interface SeedOptions {
  /** Also add M2 demo data to a newly created PAY: milestones, a current and a next cycle, comments. */
  planning?: boolean;
  /**
   * M3: also add the mirrored Backlog.md demo project BACK ("Payments API") with its git connection.
   * Needs APP_ENCRYPTION_KEY in the context. Default false.
   */
  backlog?: boolean;
  /**
   * With planning, when PAY and WEB are both new: fill every dashboard queue group for the admin.
   * Adds the member Tomás Berg, a WEB cycle that ends tomorrow, two unanswered mentions of the
   * admin (by the agent and by Tomás) and an agent task in progress without an update for 26 hours.
   */
  dashboard?: boolean;
  /**
   * 0.10: also give the admin a second workspace (secondWorkspaceName, slug from the name) with its own
   * PAY project, the project BEN and its own agent named agentName, and keys for both. Default false.
   */
  secondWorkspace?: boolean;
  secondWorkspaceName?: string;
  /**
   * M7, when PAY is new: link PAY to github.com/northwind/payments with requests in every state
   * (open, draft, merged, closed) and tasks linked by branch, by a `Closes:` line and by hand; one
   * task Done through a merge with open criteria; tasks archived by hand and by the nightly job;
   * tasks waiting and ready to check again. PAY keeps the 14 days new projects get; WEB, when new,
   * has archiving off, like a project from before archiving existed. Default false.
   */
  pullRequests?: boolean;
  /**
   * M8, when PAY is new: four PAY milestones planned in waves with gates. "Payouts v2" (plan link
   * plans/payouts-v2.html) has five waves: W1 and W2 passed, W3 current with its gate open and 4 of
   * 6 tasks done, W4 and W5 locked, and tasks in no wave. "Statements export" has a failed gate,
   * "Card vault migration" every gate passed, and "Refunds rework" (a wiki plan link) 12 waves:
   * W1 to W7 passed, W8 current with 30 tasks and a failed result with a long note. Gate results
   * are recorded by the agent for the admin and by the admin. Default false.
   */
  waves?: boolean;
  /**
   * M9, with dashboard, when PAY and WEB are both new: the admin's Inbox as in the design's sample.
   * The notifications the rest of the seed wrote on PAY and WEB are deleted first. Unread, from
   * today: Tomás mentions the admin on "Retry failed payouts", the agent moves it to In review with
   * a summary, the agent review-bot (acting for Tomás) mentions the admin three times on it within
   * ten minutes (one grouped row), Tomás assigns "Payout report in CSV" to the admin, and the date
   * job sends a check-again day and a due date. Read: 30 notifications over the last two weeks.
   * Default false.
   */
  inbox?: boolean;
  /**
   * M10, when PAY is new: one PAY task for each kind of status drift, in the admin's "Status out of
   * date" on Home: every item settled but still In progress, an item checked but still Todo, and In
   * progress without a change for 12 days. They are the last tasks of PAY, so the keys of the others
   * stay. Default: the value of `inbox`, so the dev seed has them.
   */
  drift?: boolean;
  /**
   * M11, with waves, when PAY is new: something to read in `zamu usage summary` and `zamu usage lifecycle`.
   * The Done tasks of the wave milestones get a history (some sat In progress for days, some were sent back
   * from In review), and usage_event a month of page views, interface events, API calls and `zamu` commands
   * by the admin, Tomás and the agents. The rows are there with USAGE_ANALYTICS off too; reading them needs
   * it on. Default: the value of `inbox`, so the dev seed has them.
   */
  usage?: boolean;
  /**
   * M12, when PAY and WEB are both new: the projects MOB ("Mobile app", High) and HLP ("Help center",
   * Normal), and a ranking for Settings > Projects: MOB and then PAY in High, WEB in Low, HLP unranked.
   * The admin has Medium tasks in both High projects, so the one of MOB comes before those of PAY on Home,
   * and after them once the two are swapped. Default: the value of `inbox`, so the dev seed has them.
   */
  ranking?: boolean;
  adminName?: string;
  adminEmail?: string;
  adminPassword?: string;
  workspaceName?: string;
  agentName?: string;
  memberName?: string;
  memberEmail?: string;
  memberPassword?: string;
}

export interface SeedWorkspace {
  id: string;
  name: string;
  slug: string;
}

/** The second workspace: what the seed made there and the keys it issued for it. */
export interface SecondWorkspaceSeed {
  workspace: SeedWorkspace;
  /** True when this run created the workspace. */
  created: boolean;
  agent: { id: string; name: string };
  createdProjects: { key: string; tasks: number }[];
  /** The second workspace's agent's new key: all its projects, read and write. */
  agentKey: string;
  /** The admin's new key for the second workspace: all its projects, read and write. */
  adminKey: string;
}

export interface SeedResult {
  workspaceId: string;
  /** The first workspace, where the admin lands. */
  workspace: SeedWorkspace;
  /** True when this run created the admin and workspace (first run). */
  bootstrapped: boolean;
  admin: { id: string; name: string; email: string; password: string | null };
  agent: { id: string; name: string };
  /** The second person, when the dashboard data was added. Their password is memberPassword. */
  member: { id: string; name: string; email: string } | null;
  /** Projects this run created, with how many tasks each got. Existing projects are left alone. */
  createdProjects: { key: string; tasks: number }[];
  /** claude-dev's new key: all projects, read and write. */
  agentKey: string;
  /** The admin's new key: all projects, read and write. */
  adminKey: string;
  /** Present with the secondWorkspace option. */
  second: SecondWorkspaceSeed | null;
}

export const SEED_DEFAULTS = {
  adminName: 'Ana Ruiz',
  adminEmail: 'ana@example.com',
  adminPassword: 'dev-password-1234',
  workspaceName: 'Reddevs',
  secondWorkspaceName: 'Globex',
  agentName: 'claude-dev',
  memberName: 'Tomás Berg',
  memberEmail: 'tomas@example.com',
  memberPassword: 'dev-password-1234',
  planning: false,
  backlog: false,
  dashboard: false,
  secondWorkspace: false,
  pullRequests: false,
  waves: false,
  inbox: false,
  drift: false,
  usage: false,
  ranking: false,
} satisfies Required<SeedOptions>;

/** How long ago the seed's stalled agent task was last updated: past the 24-hour agent threshold. */
const STALLED_SEED_HOURS = 26;

/** How long ago the seed's quiet task was last touched: past DRIFT_QUIET_DAYS. */
const QUIET_SEED_DAYS = 12;

type Who = 'admin' | 'agent' | null;
interface SeedProject {
  key: string;
  name: string;
  description: string;
  priority: ProjectPriority;
  tasks: SeedTask[];
}
interface SeedTask {
  title: string;
  status: TaskStatus;
  priority: Priority;
  assignee: Who;
  description?: string;
  /** Changed afterwards by the agent through its API key, so the task has agent activity. */
  agentMovesTo?: TaskStatus;
}

const PROJECTS: SeedProject[] = [
  {
    key: 'PAY',
    name: 'Payments',
    description: 'Checkout, refunds, webhooks and payouts',
    priority: 'high',
    tasks: [
      { title: 'Remove legacy v0 checkout routes', status: 'todo', priority: 'medium', assignee: null },
      {
        title: 'Add idempotency keys to the refund endpoint',
        status: 'in_progress',
        priority: 'urgent',
        assignee: 'admin',
      },
      {
        title: 'Paginate the transactions CSV export',
        status: 'in_review',
        priority: 'medium',
        assignee: 'admin',
      },
      {
        title: 'Document the nightly payout reconciliation job',
        status: 'todo',
        priority: 'none',
        assignee: 'agent',
      },
      {
        title: 'Webhook signature check accepts expired timestamps',
        status: 'in_progress',
        priority: 'urgent',
        assignee: 'agent',
        agentMovesTo: 'in_review',
        description:
          'The verifier compares the signature but never checks the `t=` timestamp, so a captured ' +
          'payload can be replayed.\n\n- Reject timestamps older than 5 minutes\n- Add a test with a ' +
          'replayed payload',
      },
      {
        title: 'Stream invoice PDFs instead of buffering them in memory',
        status: 'in_progress',
        priority: 'medium',
        assignee: 'admin',
      },
      {
        title:
          'Partial refunds across more than three line items round to the wrong cent when the invoice ' +
          'currency differs from the account currency',
        status: 'todo',
        priority: 'high',
        assignee: null,
      },
      {
        title: 'Retry failed webhook deliveries with exponential backoff',
        status: 'todo',
        priority: 'high',
        assignee: 'agent',
        agentMovesTo: 'in_progress',
      },
      {
        title: 'Show a test-mode banner on the billing settings page',
        status: 'todo',
        priority: 'low',
        assignee: null,
      },
      { title: 'Support Apple Pay in checkout', status: 'backlog', priority: 'low', assignee: null },
      { title: 'Upgrade the payment provider SDK', status: 'done', priority: 'medium', assignee: 'agent' },
    ],
  },
  {
    key: 'WEB',
    name: 'Web app',
    description: 'The customer-facing dashboard',
    priority: 'low',
    tasks: [
      {
        title: 'Dark mode flickers on first load',
        status: 'in_progress',
        priority: 'high',
        assignee: 'agent',
      },
      {
        title: 'Add keyboard shortcuts to the invoice list',
        status: 'todo',
        priority: 'medium',
        assignee: null,
      },
      {
        title: 'Move settings into a sidebar layout',
        status: 'in_review',
        priority: 'medium',
        assignee: 'admin',
      },
      { title: 'Empty state for the reports page', status: 'backlog', priority: 'none', assignee: null },
    ],
  },
];

/** Two more projects of the first workspace, with the `ranking` option. */
const RANKING_PROJECTS: SeedProject[] = [
  {
    key: 'MOB',
    name: 'Mobile app',
    description: 'Payments on iOS and Android',
    priority: 'high',
    tasks: [
      {
        title: 'Scan a card to fill in the payment form',
        status: 'todo',
        priority: 'medium',
        assignee: 'admin',
      },
      { title: 'Open a receipt without a connection', status: 'todo', priority: 'low', assignee: 'admin' },
      { title: 'Ask for Face ID before a refund', status: 'backlog', priority: 'none', assignee: null },
    ],
  },
  {
    key: 'HLP',
    name: 'Help center',
    description: 'Articles for merchants',
    priority: 'normal',
    tasks: [
      { title: 'Explain partial refunds', status: 'todo', priority: 'medium', assignee: 'admin' },
      { title: 'Retake the invoice screenshots', status: 'backlog', priority: 'none', assignee: null },
    ],
  },
];

/** The ranking of the first workspace with the `ranking` option. HLP is in no list, so it is unranked. */
const RANKING = { high: ['MOB', 'PAY'], normal: [], low: ['WEB'] };

/** The second workspace's projects. PAY has the same key as the first workspace's PAY and other tasks. */
const SECOND_PROJECTS: SeedProject[] = [
  {
    key: 'PAY',
    name: 'Payroll',
    description: 'Payslips, timesheets and year-end tax forms',
    priority: 'high',
    tasks: [
      {
        title: 'Holiday pay rounds down for part-time staff',
        status: 'todo',
        priority: 'high',
        assignee: null,
      },
      {
        title: 'Import timesheets from the CSV export',
        status: 'in_progress',
        priority: 'medium',
        assignee: 'agent',
        agentMovesTo: 'in_review',
      },
      {
        title: 'Year-end tax forms for contractors',
        status: 'in_progress',
        priority: 'urgent',
        assignee: 'admin',
      },
      { title: 'Email payslips as PDF attachments', status: 'backlog', priority: 'low', assignee: null },
      { title: 'Move the payroll run to the 25th', status: 'done', priority: 'medium', assignee: 'admin' },
    ],
  },
  {
    key: 'BEN',
    name: 'Benefits',
    description: 'Pension, insurance and the bike plan',
    priority: 'low',
    tasks: [
      {
        title: 'Salary details show in the benefits export',
        status: 'todo',
        priority: 'high',
        assignee: 'admin',
      },
      { title: 'Compare pension providers', status: 'todo', priority: 'medium', assignee: 'admin' },
      { title: 'Add the bike plan to the handbook', status: 'backlog', priority: 'none', assignee: null },
    ],
  },
];

const WORKSPACE_SCOPE = { projects: 'all' as const, access: 'write' as const };

async function findAdmin(ctx: CoreContext, email: string) {
  const byEmail = await ctx.db.query.user.findFirst({
    columns: { id: true, name: true, email: true },
    where: { email },
  });
  const membership = await ctx.db.query.member.findFirst({
    columns: { userId: true, organizationId: true, role: true },
    where: byEmail ? { userId: byEmail.id } : { role: 'owner' },
    orderBy: { createdAt: 'asc' },
  });
  if (!membership) throw new Error('The instance is set up but has no workspace owner to seed as');
  const user =
    byEmail ??
    (await ctx.db.query.user.findFirst({
      columns: { id: true, name: true, email: true },
      where: { id: membership.userId },
    }));
  if (!user) throw new Error('Workspace owner not found');
  return { user, membership };
}

async function agentActor(ctx: CoreContext, key: string): Promise<Actor> {
  const actor = await getActorFromRequest(ctx, { headers: new Headers({ authorization: `Bearer ${key}` }) });
  if (!actor) throw new Error('The new agent key does not authenticate');
  return actor;
}

export async function seedDevData(ctx: CoreContext, options: SeedOptions = {}): Promise<SeedResult> {
  const opts = {
    ...SEED_DEFAULTS,
    ...options,
    drift: options.drift ?? options.inbox ?? SEED_DEFAULTS.drift,
    usage: options.usage ?? options.inbox ?? SEED_DEFAULTS.usage,
    ranking: options.ranking ?? options.inbox ?? SEED_DEFAULTS.ranking,
  };
  const bootstrapped = await isFirstRun(ctx.db);
  if (bootstrapped) {
    await bootstrapAdmin(ctx, {
      name: opts.adminName,
      email: opts.adminEmail,
      password: opts.adminPassword,
      workspaceName: opts.workspaceName,
    });
  }
  const { user, membership } = await findAdmin(ctx, opts.adminEmail.toLowerCase());
  const admin: Actor = {
    userId: user.id,
    kind: 'person',
    workspaceId: membership.organizationId,
    role: toWorkspaceRole(membership.role),
    onBehalfOfId: null,
  };

  const { agentId, agentKey, agent } = await ensureAgent(ctx, admin, opts.agentName);

  // Projects and tasks. A project that already exists keeps its tasks.
  const createdProjects = await seedProjects(ctx, PROJECTS, { admin, agent, agentId }, async (key) => {
    if (opts.planning && key === 'PAY') await seedPlanning(ctx, admin, agent);
  });
  const created = new Set(createdProjects.map((p) => p.key));
  const member =
    opts.planning && opts.dashboard && created.has('PAY') && created.has('WEB')
      ? await seedDashboard(ctx, admin, agent, { name: user.name, opts })
      : null;

  if (opts.pullRequests && created.has('PAY')) {
    const added = await seedRequests(ctx, admin, agent, { webIsNew: created.has('WEB') });
    const pay = createdProjects.find((p) => p.key === 'PAY');
    if (pay) pay.tasks += added;
  }

  if (opts.waves && created.has('PAY')) {
    const added = await seedWaves(ctx, admin, agent);
    const pay = createdProjects.find((p) => p.key === 'PAY');
    if (pay) pay.tasks += added;
  }

  if (opts.inbox && member && created.has('PAY') && created.has('WEB')) {
    const added = await seedInbox(ctx, admin, agent, { name: user.name, member });
    const pay = createdProjects.find((p) => p.key === 'PAY');
    if (pay) pay.tasks += added;
  }

  if (opts.drift && created.has('PAY')) {
    const added = await seedDrift(ctx, admin, agent);
    const pay = createdProjects.find((p) => p.key === 'PAY');
    if (pay) pay.tasks += added;
  }

  // After every other write to PAY, whose tasks it reads.
  if (opts.usage && opts.waves && created.has('PAY')) await seedUsage(ctx, admin, agent, member);

  if (opts.ranking && created.has('PAY') && created.has('WEB')) {
    createdProjects.push(...(await seedProjects(ctx, RANKING_PROJECTS, { admin, agent, agentId })));
    await setProjectRanking(ctx, admin, RANKING);
  }

  if (opts.backlog) {
    const backlog = await seedBacklogProject(ctx, admin);
    if (backlog) createdProjects.push(backlog);
  }

  const adminKey = await createApiKey(ctx, admin, { name: `${user.name} dev seed`, scope: WORKSPACE_SCOPE });
  const second = opts.secondWorkspace ? await seedSecondWorkspace(ctx, admin, user.name, opts) : null;

  const workspace = (await listMyWorkspaces(ctx, admin.userId)).items.find(
    (item) => item.id === admin.workspaceId,
  );
  if (!workspace) throw new Error('The seed workspace is missing from the admin workspaces');

  return {
    workspaceId: admin.workspaceId,
    workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    bootstrapped,
    admin: {
      id: user.id,
      name: user.name,
      email: user.email,
      password: bootstrapped ? opts.adminPassword : null,
    },
    agent: { id: agentId, name: opts.agentName },
    member,
    createdProjects,
    agentKey,
    adminKey: adminKey.key,
    second,
  };
}

/**
 * The agent named `name` in the actor's workspace, created when missing (acting for
 * `responsibleUserId`, the admin by default), with a new key.
 */
async function ensureAgent(
  ctx: CoreContext,
  admin: Actor,
  name: string,
  responsibleUserId: string = admin.userId,
): Promise<{ agentId: string; agentKey: string; agent: Actor }> {
  let agentId: string;
  let agentKey: string;
  try {
    const created = await createAgent(ctx, admin, {
      name,
      responsibleUserId,
      scope: WORKSPACE_SCOPE,
      keyName: `${name} dev seed`,
    });
    agentId = created.agent.id;
    agentKey = created.key.key;
  } catch (error) {
    if (!(error instanceof Conflict)) throw error;
    const existing = (await listMembers(ctx, admin)).items.find((m) => m.kind === 'agent' && m.name === name);
    if (!existing) throw error;
    agentId = existing.id;
    const key = await createApiKey(ctx, admin, {
      name: `${name} dev seed`,
      ownerId: agentId,
      scope: WORKSPACE_SCOPE,
    });
    agentKey = key.key;
  }
  return { agentId, agentKey, agent: await agentActor(ctx, agentKey) };
}

/**
 * Creates each project that does not exist yet in the admin's workspace, with its tasks, and calls
 * `afterCreate` for it. A project that already exists keeps its tasks. Returns the projects created.
 */
async function seedProjects(
  ctx: CoreContext,
  specs: SeedProject[],
  { admin, agent, agentId }: { admin: Actor; agent: Actor; agentId: string },
  afterCreate: (key: string) => Promise<void> = async () => {},
): Promise<SeedResult['createdProjects']> {
  const createdProjects: SeedResult['createdProjects'] = [];
  for (const spec of specs) {
    try {
      await createProject(ctx, admin, {
        key: spec.key,
        name: spec.name,
        description: spec.description,
        priority: spec.priority,
      });
    } catch (error) {
      if (error instanceof Conflict) continue;
      throw error;
    }
    for (const task of spec.tasks) {
      const input: z.input<typeof CreateTaskInput> = {
        project: spec.key,
        title: task.title,
        status: task.status,
        priority: task.priority,
        assignee: task.assignee === 'admin' ? admin.userId : task.assignee === 'agent' ? agentId : null,
        ...(task.description ? { description: task.description } : {}),
      };
      const created = await createTask(ctx, task.assignee === 'agent' ? agent : admin, input);
      if (task.agentMovesTo) {
        await updateTask(ctx, agent, { key: created.key, status: task.agentMovesTo });
      }
    }
    createdProjects.push({ key: spec.key, tasks: spec.tasks.length });
    await afterCreate(spec.key);
  }
  return createdProjects;
}

/**
 * The second workspace: found among the admin's workspaces by name, or created with the admin as
 * owner. Creating a workspace makes it the one the admin used last, so the first workspace is set
 * back as the landing one afterwards.
 */
async function seedSecondWorkspace(
  ctx: CoreContext,
  first: Actor,
  adminName: string,
  opts: Required<SeedOptions>,
): Promise<SecondWorkspaceSeed> {
  const mine = await listMyWorkspaces(ctx, first.userId);
  let workspace = mine.items.find(
    (item) => item.name === opts.secondWorkspaceName && item.id !== first.workspaceId,
  );
  const created = !workspace;
  if (!workspace) {
    try {
      workspace = await createWorkspace(ctx, first.userId, { name: opts.secondWorkspaceName });
    } catch (error) {
      if (error instanceof SlugTaken) {
        throw new Error(`Another workspace already uses the slug for ${opts.secondWorkspaceName}`);
      }
      throw error;
    }
  }
  const admin: Actor = {
    userId: first.userId,
    kind: 'person',
    workspaceId: workspace.id,
    role: workspace.role,
    onBehalfOfId: null,
  };
  const { agentId, agentKey, agent } = await ensureAgent(ctx, admin, opts.agentName);
  const createdProjects = await seedProjects(ctx, SECOND_PROJECTS, { admin, agent, agentId });
  const adminKey = await createApiKey(ctx, admin, { name: `${adminName} dev seed`, scope: WORKSPACE_SCOPE });
  await touchLastWorkspace(ctx, first);
  return {
    workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    created,
    agent: { id: agentId, name: opts.agentName },
    createdProjects,
    agentKey,
    adminKey: adminKey.key,
  };
}

/**
 * M2 demo data for PAY: two milestones (one overdue), a current cycle that ends in three days and the
 * next one, tasks spread over them, and a short comment thread with a mention.
 */
async function seedPlanning(ctx: CoreContext, admin: Actor, agent: Actor): Promise<void> {
  const today = todayIn(ctx);
  const webhooks = await createMilestone(ctx, admin, {
    project: 'PAY',
    name: 'Webhooks v2',
    description: 'Reliable delivery: retries, signed payloads, a delivery log merchants can read.',
    targetDate: addCalendarDays(today, 22),
  });
  const audit = await createMilestone(ctx, admin, {
    project: 'PAY',
    name: 'PCI audit',
    targetDate: addCalendarDays(today, -3),
  });
  await createCycle(ctx, admin, {
    project: 'PAY',
    name: 'Checkout rewrite',
    startsOn: addCalendarDays(today, -11),
    endsOn: addCalendarDays(today, 2),
  });
  await createCycle(ctx, admin, { project: 'PAY' });
  for (let n = 1; n <= 8; n++) {
    const milestone = n <= 5 ? webhooks.id : n <= 7 ? audit.id : null;
    await updateTask(ctx, admin, {
      key: `PAY-${n}`,
      cycle: n <= 6 ? 'current' : 'next',
      ...(milestone ? { milestone } : {}),
    });
  }
  await createComment(ctx, admin, {
    key: 'PAY-1',
    body: 'Should 429 count toward the 6 attempts? Some providers send it for minutes during deploys.',
  });
  await createComment(ctx, agent, {
    key: 'PAY-1',
    body: 'Done. 429 now waits for Retry-After and does not use an attempt.\n\n- 4xx stops retrying, except 408 and 429\n- Tests: 14 new cases',
  });
  await createComment(ctx, admin, { key: 'PAY-1', body: 'Thanks @claude-dev, looks good.' });
}

/** The seed's second person: invited and signed up like a real member. Null when password login is off. */
async function seedMember(ctx: CoreContext, admin: Actor, opts: Required<SeedOptions>) {
  const email = opts.memberEmail.toLowerCase();
  try {
    const invitation = await createInvitation(ctx, admin, { email, role: 'member' });
    await acceptInvitationWithSignUp(ctx, {
      invitationId: invitation.id,
      name: opts.memberName,
      password: opts.memberPassword,
    });
  } catch (error) {
    if (error instanceof AcceptInvitationError && error.code === 'PASSWORD_LOGIN_DISABLED') return null;
    if (!(error instanceof Conflict)) throw error;
  }
  const row = await ctx.db.query.user.findFirst({
    columns: { id: true, name: true, email: true },
    where: { email },
  });
  if (!row) throw new Error(`The seed member ${email} was not created`);
  return row;
}

/**
 * M4 dashboard data, on top of seedPlanning: every queue group has an item for the admin in Mine.
 * - In review: PAY-3 and WEB-3 (admin) and PAY-5 (moved there by the agent), from the base seed.
 * - Mentions: the agent asks the admin on PAY-8, Tomás asks the admin on WEB-3.
 * - Stalled: WEB-1, the agent's task in progress, last updated 26 hours ago.
 * - Deadlines: PCI audit is overdue (PAY-6 is the admin's), the PAY cycle ends in two days and the
 *   new WEB cycle ends tomorrow.
 * Runs after every other write to these tasks, so nothing answers the mentions or touches WEB-1.
 */
async function seedDashboard(
  ctx: CoreContext,
  admin: Actor,
  agent: Actor,
  { name, opts }: { name: string; opts: Required<SeedOptions> },
): Promise<SeedResult['member']> {
  const today = todayIn(ctx);
  await createCycle(ctx, admin, {
    project: 'WEB',
    name: 'Settings polish',
    startsOn: addCalendarDays(today, -6),
    endsOn: addCalendarDays(today, 1),
  });
  for (const key of ['WEB-1', 'WEB-2', 'WEB-3']) await updateTask(ctx, admin, { key, cycle: 'current' });

  const you = formatMention(name, admin.userId);
  await createComment(ctx, agent, {
    key: 'PAY-8',
    body: `${you} should deliveries keep retrying past 24 hours, or stop and alert the merchant? The backoff caps at 6 attempts either way.`,
  });
  const member = await seedMember(ctx, admin, opts);
  if (member) {
    const memberActor: Actor = {
      userId: member.id,
      kind: 'person',
      workspaceId: admin.workspaceId,
      role: 'member',
      onBehalfOfId: null,
    };
    await createComment(ctx, memberActor, {
      key: 'WEB-3',
      body: `${you} the sidebar collapses below \`900px\`. Fine to ship, or do you want a drawer on mobile?`,
    });
  }

  // No service sets updated_at: backdate WEB-1 directly so it reads as stalled.
  const web = await ctx.db.query.project.findFirst({
    columns: { id: true },
    where: { workspaceId: admin.workspaceId, key: 'WEB' },
  });
  const stalled = web
    ? await ctx.db.query.task.findFirst({ columns: { id: true }, where: { projectId: web.id, number: 1 } })
    : undefined;
  if (!stalled) throw new Error('WEB-1 not found');
  const since = new Date(Date.now() - STALLED_SEED_HOURS * 3_600_000).toISOString();
  await ctx.db.execute(`update task set updated_at = '${since}' where id = '${stalled.id}'`);
  return member;
}

/** The made-up repository PAY links with `pullRequests`. */
export const REQUESTS_SEED = {
  repository: 'https://github.com/northwind/payments',
  defaultBranch: 'main',
};

type SeedRequest = Parameters<typeof applyRequest>[3];

/** Seed task specs for seedRequests, created in this order after the base PAY tasks. */
interface RequestSeedTask {
  title: string;
  status: TaskStatus;
  priority: Priority;
  assignee: Who;
  /** Created by the agent through the CLI on this branch: the task's work branch. */
  branch?: string;
  criteria?: string[];
  checkAgain?: { inDays: number; reason: string };
  /** A work note that says how to do the check, for whoever does it on the day. */
  howToCheck?: string;
}

const REQUEST_TASKS = {
  refundCap: {
    title: 'Reject refunds above the captured amount',
    status: 'in_progress',
    priority: 'high',
    assignee: 'agent',
    branch: 'claude/pay-refund-cap',
    criteria: [
      'A refund above the captured amount fails with 422',
      'Partial refunds never add up to more than the captured amount',
      'The refund form shows the amount left to refund',
    ],
  },
  payoutTimeout: {
    title: 'Add a request timeout to the payout client',
    status: 'in_progress',
    priority: 'medium',
    assignee: 'agent',
    branch: 'claude/pay-payout-timeout',
  },
  payoutsHang: {
    title: 'Payouts hang when the bank API stops answering',
    status: 'todo',
    priority: 'high',
    assignee: 'admin',
  },
  webhookWorker: {
    title: 'Split the webhook dispatcher into its own worker',
    status: 'in_progress',
    priority: 'medium',
    assignee: 'agent',
    branch: 'claude/pay-webhook-worker',
  },
  statementFees: {
    title: 'Show payout fees on the monthly statement',
    status: 'in_progress',
    priority: 'low',
    assignee: 'admin',
  },
  fxCache: {
    title: 'Cache exchange rates for an hour',
    status: 'todo',
    priority: 'medium',
    assignee: 'admin',
  },
  currencyColumn: {
    title: 'Drop the unused currency column from invoices',
    status: 'done',
    priority: 'low',
    assignee: 'admin',
  },
  secondProcessor: {
    title: 'Try a second card processor for EU payments',
    status: 'canceled',
    priority: 'none',
    assignee: null,
  },
  rotateSecret: {
    title: 'Rotate the webhook signing secret',
    status: 'done',
    priority: 'medium',
    assignee: 'agent',
  },
  sftpHost: {
    title: "Switch payouts to the bank's new SFTP host",
    status: 'todo',
    priority: 'medium',
    assignee: 'admin',
    checkAgain: { inDays: 6, reason: 'Waiting for the bank to send the new host and key' },
  },
  payoutTotals: {
    title: "Confirm last month's payout totals with finance",
    status: 'in_progress',
    priority: 'medium',
    assignee: 'admin',
    checkAgain: { inDays: -1, reason: 'Finance said they would answer by yesterday' },
    howToCheck: [
      '## How to check',
      '',
      "Compare our total with the one in finance's answer:",
      '',
      '```sh',
      'pnpm payouts:report --month last --totals',
      '```',
      '',
      '- Good: the two totals are the same to the cent. Move the task to In review.',
      '- Bad: they differ. Put both totals in a comment to finance.',
      '- Limits: read only. The report changes nothing, and nobody corrects a payout from here.',
      '- No answer yet: move the day by two days and say who you asked.',
    ].join('\n'),
  },
} satisfies Record<string, RequestSeedTask>;

/** How long ago the nightly job's archived task closed: past PAY's 14 days. */
const ARCHIVED_BY_JOB_DAYS = 20;

/**
 * M7 demo data for a new PAY (see SeedOptions.pullRequests). Returns how many tasks it added.
 *
 * - The repository link has checked the repository 20 minutes ago and moves tasks for events
 *   since a month ago, so the requests below act like webhook deliveries. A direct write: only a
 *   real check sets that state. With APP_ENCRYPTION_KEY the link also gets a webhook secret and
 *   a good delivery.
 * - #45 (by branch) opened, then merged into main: its task goes to In review, then Done with two
 *   open criteria (Home's "Merged with open criteria").
 * - #46 (a `Closes:` line) merged: its task goes to Done.
 * - #47 (by branch, and a `Closes:` line for a second task) open: both go to In review.
 * - #48 (by branch) a draft: linked, nothing moves.
 * - #44 closed without merging, linked by hand by the admin.
 * - Archived: a Done task by the admin, a Canceled one by the agent, and a Done task closed 20
 *   days ago by the nightly job (written directly, like the job does, so other projects are left
 *   alone).
 * - Check again: one task waiting (in six days), one ready (yesterday) in the admin's Home, with a
 *   "How to check" note for the sweep in `zamu instructions checking`.
 */
async function seedRequests(
  ctx: CoreContext,
  admin: Actor,
  agent: Actor,
  { webIsNew }: { webIsNew: boolean },
): Promise<number> {
  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const today = todayIn(ctx);

  await updateProject(ctx, admin, { project: 'PAY', repository: REQUESTS_SEED.repository });
  if (webIsNew) await updateProject(ctx, admin, { project: 'WEB', archiveAfterDays: null });

  // Tasks. The agent's tasks with a branch are created the way `zamu tasks create` does from a
  // clone on that branch, which records the work branch.
  const ids = {} as Record<keyof typeof REQUEST_TASKS, { id: string; key: string }>;
  for (const [name, spec] of Object.entries(REQUEST_TASKS) as [
    keyof typeof REQUEST_TASKS,
    RequestSeedTask,
  ][]) {
    const by =
      spec.assignee === 'agent'
        ? spec.branch
          ? { ...agent, source: { machine: 'claude-dev-laptop', branch: spec.branch } }
          : agent
        : admin;
    const created = await createTask(ctx, by, {
      project: 'PAY',
      title: spec.title,
      status: spec.status,
      priority: spec.priority,
      assignee: spec.assignee === 'admin' ? admin.userId : spec.assignee === 'agent' ? agent.userId : null,
      ...(spec.criteria ? { criteria: spec.criteria } : {}),
      ...(spec.checkAgain
        ? {
            checkAgain: {
              on: addCalendarDays(today, spec.checkAgain.inDays),
              reason: spec.checkAgain.reason,
            },
          }
        : {}),
    });
    ids[name] = { id: created.id, key: created.key };
    if (spec.howToCheck) {
      await createComment(ctx, admin, { key: created.key, kind: 'note', body: spec.howToCheck });
    }
  }
  await updateTask(ctx, agent, { key: ids.refundCap.key, checkCriteria: [1] });

  // The repository link, as after a good check.
  const link = await ctx.db.transaction(async (tx) => {
    const pay = await tx.query.project.findFirst({ where: { workspaceId: admin.workspaceId, key: 'PAY' } });
    if (!pay) throw new Error('PAY not found');
    return ensureRepositoryLink(tx, ctx, pay);
  });
  if (!link) throw new Error('PAY has no repository link');
  if (isEncryptionReady(ctx)) await newRepositoryWebhookSecret(ctx, admin, { project: 'PAY' });
  const movesFrom = at(30 * 24);
  await ctx.db.execute(
    `update repository_link set default_branch = '${REQUESTS_SEED.defaultBranch}', moves_from = '${movesFrom}', ` +
      `synced_at = '${at(1 / 3)}', sync_cursor = '${at(2)}'` +
      (isEncryptionReady(ctx) ? `, webhook_last_at = '${at(2)}', webhook_last_status = 'ok'` : '') +
      ` where id = '${link.id}'`,
  );
  const live = { ...link, defaultBranch: REQUESTS_SEED.defaultBranch, movesFrom: new Date(movesFrom) };

  const request = (
    number: number,
    fields: Omit<SeedRequest, 'number' | 'webUrl' | 'baseBranch' | 'mergedBy' | 'mergedAt' | 'closedAt'> &
      Partial<Pick<SeedRequest, 'mergedBy' | 'mergedAt' | 'closedAt'>>,
  ): SeedRequest => ({
    number,
    baseBranch: REQUESTS_SEED.defaultBranch,
    mergedBy: null,
    mergedAt: null,
    closedAt: null,
    webUrl: `${REQUESTS_SEED.repository}/pull/${number}`,
    ...fields,
  });
  const refundCap = request(45, {
    title: 'Cap refunds at the captured amount',
    body: 'Refunds above what was captured now fail with 422 before they reach the processor.',
    state: 'open',
    headBranch: 'claude/pay-refund-cap',
    author: 'claude-dev',
    openedAt: at(72),
    updatedAt: at(72),
  });
  const events: { request: SeedRequest; hand?: string }[] = [
    { request: refundCap },
    {
      request: {
        ...refundCap,
        state: 'merged',
        mergedBy: 'ana-ruiz',
        mergedAt: at(5),
        closedAt: at(5),
        updatedAt: at(5),
      },
    },
    {
      request: request(46, {
        title: 'Show payout fees on statements',
        body: `Adds a fees line under each payout.\n\nCloses: ${ids.statementFees.key}`,
        state: 'merged',
        headBranch: 'ana/statement-fees',
        author: 'ana-ruiz',
        mergedBy: 'ana-ruiz',
        openedAt: at(50),
        mergedAt: at(26),
        closedAt: at(26),
        updatedAt: at(26),
      }),
    },
    {
      request: request(47, {
        title: 'Time out payout client calls after 10 seconds',
        body:
          'Every call the payout client makes now gives up after 10 seconds and retries once.\n\n' +
          `Closes: ${ids.payoutsHang.key}`,
        state: 'open',
        headBranch: 'claude/pay-payout-timeout',
        author: 'claude-dev',
        openedAt: at(3),
        updatedAt: at(3),
      }),
    },
    {
      request: request(48, {
        title: 'Move webhook dispatch into its own worker',
        body: 'Work in progress: the dispatcher runs, retries are not wired yet.',
        state: 'draft',
        headBranch: 'claude/pay-webhook-worker',
        author: 'claude-dev',
        openedAt: at(2),
        updatedAt: at(2),
      }),
    },
    {
      request: request(44, {
        title: 'Cache exchange rates in memory',
        body: 'Closed: the rates must be shared between instances.',
        state: 'closed',
        headBranch: 'ana/fx-cache',
        author: 'ana-ruiz',
        openedAt: at(96),
        closedAt: at(48),
        updatedAt: at(48),
      }),
      hand: ids.fxCache.id,
    },
  ];
  for (const event of events) {
    await ctx.db.transaction((tx) =>
      applyRequest(tx, ctx, live, event.request, {
        live: true,
        ...(event.hand ? { hand: { taskId: event.hand, actor: admin } } : {}),
      }),
    );
  }

  // Archived by hand: by the admin, and by the agent (agents may archive too).
  await archiveTasks(ctx, admin, { keys: [ids.currencyColumn.key] });
  await archiveTasks(ctx, agent, { keys: [ids.secondProcessor.key] });

  // Archived by the nightly job: closed 20 days ago, archived with no actor and the archive cause.
  const job = ids.rotateSecret.id;
  await ctx.db.execute(
    `update task set closed_at = '${at(ARCHIVED_BY_JOB_DAYS * 24)}', archived_at = '${at(3)}', ` +
      `archived_by_id = null where id = '${job}'`,
  );
  await ctx.db.transaction((tx) =>
    recordActivities(tx, null, [
      {
        workspaceId: admin.workspaceId,
        projectId: link.projectId,
        taskId: job,
        type: 'task.archived',
        changes: [],
        origin: 'app',
        cause: { kind: 'archive', afterDays: DEFAULT_ARCHIVE_AFTER_DAYS },
      },
    ]),
  );
  return Object.keys(REQUEST_TASKS).length;
}

/** A task of a seed wave: title, status and who works on it. Priority medium unless set. */
interface WaveSeedTask {
  title: string;
  status: TaskStatus;
  assignee: Who;
  priority?: Priority;
}

/** A gate result the seed records, `hoursAgo` back from now. */
interface GateSeedResult {
  state: 'passed' | 'failed';
  by: 'admin' | 'agent';
  note: string;
  hoursAgo: number;
}

interface WaveSeed {
  name: string;
  gate: string;
  tasks: WaveSeedTask[];
  /** In the order they were recorded; the last one is the gate's state. */
  results?: GateSeedResult[];
}

interface MilestoneSeed {
  name: string;
  /** The git branch the agent's gate results come from, as the CLI sends it. */
  branch: string;
  description: string;
  targetInDays: number | null;
  planUrl: string | null;
  waves: WaveSeed[];
  notInWave: WaveSeedTask[];
}

const done = (title: string, assignee: Who = 'agent'): WaveSeedTask => ({ title, status: 'done', assignee });

/**
 * "Refunds rework" W8 has a task per currency (22 done, 2 in progress, 3 to do) and the three fixes
 * its failed gate logged: 30 tasks.
 */
const REFUND_CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'JPY',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'RON',
  'BGN',
  'AUD',
  'NZD',
  'CAD',
  'MXN',
  'BRL',
  'SGD',
  'HKD',
  'KRW',
  'INR',
  'ZAR',
  'AED',
  'TRY',
  'THB',
  'IDR',
];

const LONG_GATE_NOTE = `Failed on the currency suite. 27 of 30 currencies pass; three do not.

**What was checked**

- The partial refund suite against the staging processor, every currency in this wave.
- Rounding at the minor unit for refunds split across up to 12 line items.
- The refund webhook payloads against the v2 schema.

**What failed**

1. JPY and KRW have no minor unit. The refund total is divided by 100 a second time, so a
   ¥1,200 refund goes out as ¥12. The processor accepts it, which is why nothing alerted.
2. HUF rounds to whole forint for cash but not for cards. Our rounding treats both as cash and
   loses up to 0.49 Ft per line item.
3. Two IDR refunds timed out at the processor after 30 seconds. They went through on retry, but
   the webhook arrived before our row was written and was dropped.

**Next**

The three fixes are tasks in this wave. Record the gate again once they are done and the suite
passes in full. W9 stays locked until then.`;

const WAVE_MILESTONES: MilestoneSeed[] = [
  {
    name: 'Payouts v2',
    branch: 'claude/payouts-v2',
    description:
      'Payouts on the new ledger: scheduled runs, per-merchant limits and a payout history merchants can read.',
    targetInDays: 30,
    planUrl: 'plans/payouts-v2.html',
    waves: [
      {
        name: 'Data and contracts',
        gate: "Migrations apply on a fresh database and on a copy of last week's data. Contract tests pass.",
        tasks: [
          done('Add the payout_run and payout_item tables'),
          done('Payout contracts and error codes', 'admin'),
          done('Backfill payout history from the old ledger'),
        ],
        results: [
          {
            state: 'passed',
            by: 'agent',
            note:
              "Ran the migrations on a fresh database and on the copy of last week's data (1.2 million payouts, " +
              '41 seconds). Contract tests: 212 passed.',
            hoursAgo: 96,
          },
        ],
      },
      {
        name: 'Core and API',
        gate: 'Core and API tests pass against Postgres. GET /payouts answers in under 200 ms for 1,000 payouts.',
        tasks: [
          done('Schedule payout runs per merchant'),
          done('Enforce per-merchant payout limits'),
          done('Payout routes in the API', 'admin'),
          done('Load payout items in one query'),
        ],
        results: [
          {
            state: 'failed',
            by: 'agent',
            note: 'GET /payouts takes 640 ms for 1,000 payouts: one query per payout for its items. Logged the fix in this wave.',
            hoursAgo: 60,
          },
          {
            state: 'passed',
            by: 'admin',
            note: 'Items load in one query now. GET /payouts answers in 120 ms for 1,000 payouts. Core and API tests pass.',
            hoursAgo: 30,
          },
        ],
      },
      {
        name: 'Screens',
        gate: 'Every payout screen works in light and dark at 1440, 1280 and 1024, with no hydration warnings.',
        tasks: [
          done('Payout list screen'),
          done('Payout detail with its items'),
          done('Limits in the merchant settings', 'admin'),
          done('Empty and error states for payouts'),
          { title: 'Payout history export as CSV', status: 'in_progress', assignee: 'agent' },
          { title: 'Keyboard shortcuts on the payout list', status: 'todo', assignee: null },
        ],
      },
      {
        name: 'End-to-end tests',
        gate: 'The payout specs pass against the Docker Compose stack, upgrade spec included.',
        tasks: [
          { title: 'End-to-end spec for a scheduled payout run', status: 'todo', assignee: 'agent' },
          { title: 'End-to-end spec for payout limits', status: 'todo', assignee: 'agent' },
          { title: 'Upgrade spec with payouts from the old ledger', status: 'backlog', assignee: null },
        ],
      },
      {
        name: 'Release',
        gate: 'Release notes are written, the migration ran on a backup of production, and the release is tagged.',
        tasks: [
          { title: 'Release notes for payouts v2', status: 'backlog', assignee: null },
          { title: 'Check the migration on a production backup', status: 'backlog', assignee: 'admin' },
        ],
      },
    ],
    notInWave: [
      { title: 'Decide how payout fees show for EU accounts', status: 'todo', assignee: null },
      { title: 'Announce payouts v2 to merchants', status: 'backlog', assignee: null },
    ],
  },
  {
    name: 'Statements export',
    branch: 'claude/statements-export',
    description: 'Monthly statements in the formats banks import.',
    targetInDays: 9,
    planUrl: 'plans/statements-export.md',
    waves: [
      {
        name: 'Exporter',
        gate: 'The exporter writes a statement for every merchant in the staging data.',
        tasks: [done('Statement exporter job'), done('Store statements for 13 months', 'admin')],
        results: [
          {
            state: 'passed',
            by: 'admin',
            note: 'Exported statements for all 1,840 staging merchants in 6 minutes.',
            hoursAgo: 50,
          },
        ],
      },
      {
        name: 'Bank formats',
        gate: 'CAMT.053 and MT940 files pass the validators of both partner banks.',
        tasks: [
          done('CAMT.053 statements'),
          done('MT940 statements'),
          { title: 'Fix the CAMT.053 booking date for weekend payouts', status: 'todo', assignee: 'agent' },
        ],
        results: [
          {
            state: 'failed',
            by: 'agent',
            note:
              'MT940 passes both validators. CAMT.053 fails at the second bank: payouts made on a Saturday carry ' +
              'the Saturday as booking date, and the bank expects the next business day. Logged the fix in this wave.',
            hoursAgo: 4,
          },
        ],
      },
      {
        name: 'Rollout',
        gate: 'Ten merchants imported a statement into their bank without help.',
        tasks: [
          { title: 'Turn statements on for the first ten merchants', status: 'todo', assignee: 'admin' },
        ],
      },
    ],
    notInWave: [],
  },
  {
    name: 'Card vault migration',
    branch: 'claude/card-vault',
    description: 'Move stored cards to the new vault without a failed charge.',
    targetInDays: null,
    planUrl: 'https://wiki.northwind.dev/plans/card-vault',
    waves: [
      {
        name: 'Dual writes',
        gate: 'Every new card lands in both vaults for a week.',
        tasks: [done('Write new cards to both vaults'), done('Compare the vaults every night')],
        results: [{ state: 'passed', by: 'agent', note: 'Seven nights, 0 differences.', hoursAgo: 400 }],
      },
      {
        name: 'Backfill',
        gate: 'Every stored card is in the new vault and the nightly comparison is clean.',
        tasks: [done('Backfill stored cards', 'admin'), done('Retry cards the backfill skipped')],
        results: [
          {
            state: 'passed',
            by: 'admin',
            note: '2.3 million cards copied; 112 retried and copied. The nightly comparison is clean.',
            hoursAgo: 300,
          },
        ],
      },
      {
        name: 'Read switch',
        gate: 'Charges read from the new vault for a week with no rise in declines.',
        tasks: [done('Read cards from the new vault'), done('Alert on declines by vault')],
        results: [
          { state: 'passed', by: 'agent', note: 'Declines stayed at 1.8% for seven days.', hoursAgo: 150 },
        ],
      },
      {
        name: 'Cleanup',
        gate: 'The old vault is read-only and nothing has read from it for a week.',
        tasks: [done('Make the old vault read-only', 'admin'), done('Remove the dual writes')],
        results: [
          {
            state: 'passed',
            by: 'admin',
            note: 'No reads on the old vault since the switch. Its keys are revoked.',
            hoursAgo: 20,
          },
        ],
      },
    ],
    notInWave: [{ title: 'Delete the old vault after the audit', status: 'todo', assignee: 'admin' }],
  },
  {
    name: 'Refunds rework',
    branch: 'claude/refunds-rework',
    description: 'Refunds on the new ledger, one wave per refund type.',
    targetInDays: 60,
    planUrl: 'https://wiki.northwind.dev/plans/refunds',
    waves: [
      ...[
        'Ledger entries',
        'Full refunds',
        'Refund reasons',
        'Refund limits',
        'Disputes',
        'Refund emails',
        'Refund webhooks',
      ].map(
        (name, index): WaveSeed => ({
          name,
          gate: `The ${name.toLowerCase()} suite passes against the staging processor.`,
          tasks: [done(`${name}: core`), done(`${name}: API`, index % 2 === 0 ? 'agent' : 'admin')],
          results: [
            {
              state: 'passed',
              by: index % 2 === 0 ? 'agent' : 'admin',
              note: `Ran the ${name.toLowerCase()} suite against the staging processor: all green.`,
              hoursAgo: 24 * (14 - index),
            },
          ],
        }),
      ),
      {
        name: 'Partial refunds',
        gate: 'Partial refunds in every supported currency round correctly at the minor unit.',
        tasks: [
          ...REFUND_CURRENCIES.map(
            (currency, index): WaveSeedTask => ({
              title: `Partial refunds in ${currency}`,
              status: index < 22 ? 'done' : index < 24 ? 'in_progress' : 'todo',
              assignee: index < 24 ? 'agent' : null,
            }),
          ),
          {
            title: 'Stop dividing JPY and KRW refunds by 100',
            status: 'todo',
            assignee: 'agent',
            priority: 'urgent',
          },
          {
            title: 'Round HUF card refunds to the fillér',
            status: 'todo',
            assignee: 'agent',
            priority: 'high',
          },
          {
            title: 'Write the refund row before calling the processor',
            status: 'todo',
            assignee: 'agent',
            priority: 'high',
          },
        ],
        results: [{ state: 'failed', by: 'agent', note: LONG_GATE_NOTE, hoursAgo: 6 }],
      },
      ...[
        ['Refund reports', 'Refunds in the monthly report'],
        ['Merchant settings', 'Refund settings for merchants'],
        ['Migration', 'Move open refunds to the new ledger'],
        ['Release', 'Release notes for the refunds rework'],
      ].map(
        ([name, title]): WaveSeed => ({
          name: name as string,
          gate: 'The checks for this wave in the plan pass.',
          tasks: [{ title: title as string, status: 'todo', assignee: null }],
        }),
      ),
    ],
    notInWave: [],
  },
];

/**
 * M8 demo data for a new PAY (see SeedOptions.waves): the milestones of WAVE_MILESTONES with their
 * waves, tasks and gate results. Tasks are created first, then put in their waves, then the gates
 * are recorded, as a planning agent would. Each result's time is moved back afterwards (a direct
 * write: only the clock sets it), so the page reads like a plan that ran for days. Returns how many
 * tasks it added.
 */
async function seedWaves(ctx: CoreContext, admin: Actor, agent: Actor): Promise<number> {
  const today = todayIn(ctx);
  const now = Date.now();
  let added = 0;
  for (const spec of WAVE_MILESTONES) {
    const created = await createMilestone(ctx, admin, {
      project: 'PAY',
      name: spec.name,
      description: spec.description,
      targetDate: spec.targetInDays === null ? null : addCalendarDays(today, spec.targetInDays),
    });
    // Work has started on every one of them; a milestone whose tasks were only created as Done would
    // otherwise stay Planned (only a task start activates it).
    await updateMilestone(ctx, admin, {
      id: created.id,
      status: 'active',
      ...(spec.planUrl ? { planUrl: spec.planUrl } : {}),
    });

    const newTask = async (task: WaveSeedTask) => {
      const row = await createTask(ctx, task.assignee === 'agent' ? agent : admin, {
        project: 'PAY',
        title: task.title,
        status: task.status,
        priority: task.priority ?? 'medium',
        milestone: created.id,
        assignee: task.assignee === 'admin' ? admin.userId : task.assignee === 'agent' ? agent.userId : null,
      });
      added++;
      return row.key;
    };

    const waves: { id: string; spec: WaveSeed }[] = [];
    for (const wave of spec.waves) {
      const row = await createWave(ctx, admin, {
        milestone: created.id,
        name: wave.name,
        gateDescription: wave.gate,
      });
      waves.push({ id: row.id, spec: wave });
    }
    for (const { id, spec: wave } of waves) {
      const keys: string[] = [];
      for (const task of wave.tasks) keys.push(await newTask(task));
      await putTasksInWave(ctx, admin, { milestone: created.id, wave: id, keys });
    }
    for (const task of spec.notInWave) await newTask(task);

    const fromCli: Actor = { ...agent, source: { machine: 'claude-dev-laptop', branch: spec.branch } };
    for (const { id, spec: wave } of waves) {
      for (const result of wave.results ?? []) {
        await recordGateResult(ctx, result.by === 'agent' ? fromCli : admin, {
          id,
          state: result.state,
          note: result.note,
        });
        const at = new Date(now - result.hoursAgo * 3_600_000).toISOString();
        await ctx.db.execute(
          `update gate_result set created_at = '${at}' where id = (select id from gate_result ` +
            `where wave_id = '${id}' order by created_at desc limit 1)`,
        );
      }
    }
  }
  return added;
}

/** The agent that reviews for Tomás in the Inbox sample. */
const REVIEW_BOT = 'review-bot';

/** Agent tasks of the Inbox history: Tomás files them, the agent finishes them, Tomás asks the admin. */
const INBOX_FINISHED = [
  {
    title: 'Log the bank reference on every payout',
    daysAgo: 13,
    summary: "Every payout row now stores the bank's reference, and the payout page shows it.",
    ask: 'can you confirm finance wants the bank reference in the CSV too?',
    reply: 'Yes, as the last column.',
  },
  {
    title: 'Alert when the payout queue backs up',
    daysAgo: 11,
    summary: 'An alert fires when more than 200 payouts wait longer than 15 minutes.',
    ask: 'is 200 the right threshold for the end of the month?',
    reply: 'It is. The busiest day last quarter stayed under 150.',
  },
  {
    title: 'Mask card numbers in the refund log',
    daysAgo: 9,
    summary: 'Refund log lines show only the last four digits of a card.',
    ask: 'fine to drop the old unmasked lines, or do we keep them for the audit?',
    reply: 'Drop them. The auditors only read the masked log.',
  },
  {
    title: 'Handle bank holidays in payout dates',
    daysAgo: 7,
    summary: 'Payouts due on a bank holiday now go out the next working day.',
    ask: 'should the holiday rule apply to every country we pay out in?',
    reply: "Only to the countries in the bank's calendar file.",
  },
  {
    title: 'Speed up the payouts list for large merchants',
    daysAgo: 4,
    summary: 'The payouts list loads in under 300 ms for merchants with 50,000 payouts.',
    ask: 'can you try it with our largest merchant before I merge?',
    reply: 'Tried it: 280 ms on the first page.',
  },
  {
    title: 'Add the payout ID to webhook payloads',
    daysAgo: 2,
    summary: 'Every payout webhook now carries payout_id next to the transfer ID.',
    ask: 'do we tell merchants about the new field in the changelog?',
    reply: "Yes, I'll add it to Friday's notes.",
  },
];

/** Tasks Tomás assigned to the admin in the Inbox history; `due` ones were due the next day. */
const INBOX_ASSIGNED = [
  { title: "Answer the bank's questions about refund volumes", daysAgo: 13 },
  { title: 'Update the payout fee table', daysAgo: 12 },
  { title: 'Check the refund policy wording with legal', daysAgo: 10 },
  { title: 'Renew the sandbox credentials for the card processor', daysAgo: 8 },
  { title: 'Write the runbook for a failed payout batch', daysAgo: 6, due: true },
  { title: 'Sign off the new statement layout', daysAgo: 5 },
  { title: 'Share the payout error rates with support', daysAgo: 3, due: true },
  { title: 'Close the duplicate refund tickets', daysAgo: 1 },
];

/** Questions to the admin on base seed tasks in the Inbox history, each answered by the admin. */
const INBOX_ASKS: {
  key: string;
  by: 'member' | 'agent' | 'reviewBot';
  daysAgo: number;
  ask: string;
  reply: string;
}[] = [
  {
    key: 'PAY-2',
    by: 'member',
    daysAgo: 12,
    ask: "should the idempotency key expire after 24 hours like the provider's, or never?",
    reply: 'After 24 hours, the same as the provider.',
  },
  {
    key: 'PAY-3',
    by: 'reviewBot',
    daysAgo: 10,
    ask: 'the export holds a whole page in memory before it streams. Fine for now?',
    reply: 'Fine for now. The PDF streaming task covers the same problem.',
  },
  {
    key: 'PAY-4',
    by: 'agent',
    daysAgo: 9,
    ask: "the reconciliation job runs at 02:00 UTC. Should the doc use UTC or the bank's time?",
    reply: "UTC, with the bank's time in brackets.",
  },
  {
    key: 'PAY-6',
    by: 'member',
    daysAgo: 8,
    ask: 'the PDF library needs Node streams. OK to drop the browser preview for now?',
    reply: 'Yes, nobody uses it.',
  },
  {
    key: 'PAY-7',
    by: 'member',
    daysAgo: 5,
    ask: "do you have an invoice that shows the wrong cent? I can't reproduce it.",
    reply: 'Invoice 2291 in the sandbox: CHF on a EUR account.',
  },
  {
    key: 'PAY-9',
    by: 'reviewBot',
    daysAgo: 4,
    ask: 'the banner text is written in English in the component. Should it go through translations?',
    reply: 'Yes, please add it to the strings file.',
  },
  {
    key: 'WEB-2',
    by: 'agent',
    daysAgo: 3,
    ask: 'J and K are free in the invoice list. Use them for next and previous?',
    reply: 'Yes, the same as the task list.',
  },
  {
    key: 'WEB-4',
    by: 'member',
    daysAgo: 1,
    ask: 'I drafted the empty state copy in the description. Can you read it before the design review?',
    reply: 'Read it. It works for me.',
  },
];

/**
 * M9 Inbox sample for the admin (see SeedOptions.inbox). Returns how many tasks it added to PAY.
 *
 * Every notification is written by the core call that causes it, with the clock moved back
 * (`at`), so the rows carry the time of their change. Direct writes: the notifications the rest of
 * the seed wrote on PAY and WEB are deleted first (about 60 rows of agent moves and assignments,
 * all from the same minute), and each comment's time is moved back to its notification's.
 */
async function seedInbox(
  ctx: CoreContext,
  admin: Actor,
  agent: Actor,
  { name, member }: { name: string; member: NonNullable<SeedResult['member']> },
): Promise<number> {
  const now = Date.now();
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const at = (time: number): CoreContext => ({ ...ctx, now: () => new Date(time) });
  const you = formatMention(name, admin.userId);
  const tomas: Actor = {
    userId: member.id,
    kind: 'person',
    workspaceId: admin.workspaceId,
    role: 'member',
    onBehalfOfId: null,
  };
  const { agent: reviewBot } = await ensureAgent(ctx, admin, REVIEW_BOT, member.id);
  const actors = { member: tomas, agent, reviewBot };

  await ctx.db.execute(
    `delete from notification where workspace_id = '${admin.workspaceId}' and task_id in (` +
      `select t.id from task t join project p on p.id = t.project_id ` +
      `where p.workspace_id = '${admin.workspaceId}' and p.key in ('PAY', 'WEB'))`,
  );

  /** A comment written at `time`: its notification through the clock, its own time directly. */
  const comment = async (time: number, by: Actor, input: Parameters<typeof createComment>[2]) => {
    const row = await createComment(at(time), by, input);
    await ctx.db.execute(
      `update comment set created_at = '${new Date(time).toISOString()}' where id = '${row.id}'`,
    );
  };
  let added = 0;

  // Read history: 30 notifications over the last two weeks.
  for (const spec of INBOX_FINISHED) {
    const base = now - spec.daysAgo * DAY;
    const { key } = await createTask(at(base), tomas, {
      project: 'PAY',
      title: spec.title,
      status: 'todo',
      priority: 'medium',
      assignee: agent.userId,
    });
    added++;
    await updateTask(at(base + 2 * HOUR), agent, {
      key,
      status: 'in_review',
      finalSummary: `${spec.summary}\n\nTests cover the new behaviour.`,
    });
    await comment(base + 3 * HOUR, tomas, { key, body: `${you} ${spec.ask}` });
    await comment(base + 4 * HOUR, admin, { key, body: spec.reply });
    await updateTask(at(base + 4 * HOUR), admin, { key, status: 'done' });
  }
  for (const spec of INBOX_ASSIGNED) {
    const base = now - spec.daysAgo * DAY;
    const dueOn = todayIn(at(base + DAY));
    const { key } = await createTask(at(base), tomas, {
      project: 'PAY',
      title: spec.title,
      status: 'todo',
      priority: 'medium',
      assignee: admin.userId,
      ...(spec.due ? { dueDate: dueOn } : {}),
    });
    added++;
    let closeAt = base + 5 * HOUR;
    if (spec.due) {
      await sendDateNotifications(ctx, { now: new Date(base + DAY) });
      closeAt = base + DAY + 2 * HOUR;
    }
    await updateTask(at(closeAt), admin, { key, status: 'done' });
  }
  for (const spec of INBOX_ASKS) {
    const base = now - spec.daysAgo * DAY;
    await comment(base, actors[spec.by], { key: spec.key, body: `${you} ${spec.ask}` });
    await comment(base + HOUR, admin, { key: spec.key, body: spec.reply });
  }
  // The admin read all of it; so did the agent, whose Inbox holds the assignments from Tomás.
  await markAllRead(ctx, admin, { before: new Date(now).toISOString() });
  await markAllRead(ctx, agent, { before: new Date(now).toISOString() });

  // Unread, from today, oldest first. The date job runs four hours back, or a minute back when four
  // hours back is yesterday: a run on yesterday would also send the planning sample's check-again
  // from yesterday. The two dated tasks take the job's day.
  const jobDay = todayIn(at(now));
  const jobAt = todayIn(at(now - 4 * HOUR)) === jobDay ? now - 4 * HOUR : now - 60_000;
  const retry = await createTask(at(now - 5 * HOUR), admin, {
    project: 'PAY',
    title: 'Retry failed payouts',
    status: 'in_progress',
    priority: 'high',
    assignee: agent.userId,
    description:
      'A payout the bank rejects with a temporary error is marked failed and never sent again.\n\n' +
      '- Retry with backoff, capped at 6 hours\n- Stop on permanent errors such as a closed account',
  });
  await createTask(at(now - 5 * HOUR), admin, {
    project: 'PAY',
    title: 'Rotate the bank API certificate',
    status: 'todo',
    priority: 'high',
    assignee: admin.userId,
    checkAgain: { on: jobDay, reason: 'The bank issues the new certificate this week' },
  });
  await createTask(at(now - 5 * HOUR), admin, {
    project: 'PAY',
    title: 'Close the monthly ledger',
    status: 'todo',
    priority: 'medium',
    assignee: admin.userId,
    dueDate: jobDay,
  });
  await sendDateNotifications(ctx, { now: new Date(jobAt) });
  await createTask(at(now - 3 * HOUR), tomas, {
    project: 'PAY',
    title: 'Payout report in CSV',
    status: 'todo',
    priority: 'medium',
    assignee: admin.userId,
  });
  added += 4;
  // review-bot's two notes and a comment within ten minutes: one grouped row.
  await comment(now - 130 * 60_000, reviewBot, {
    key: retry.key,
    kind: 'note',
    body: `${you} the schedule doubles from 1 minute and stops at 6 hours, so the eighth attempt is the last. Is 8 the number you want?`,
  });
  await comment(now - 125 * 60_000, reviewBot, {
    key: retry.key,
    kind: 'note',
    body: `${you} the backoff test covers the first three attempts only. Worth one more for the 6-hour cap.`,
  });
  await comment(now - 120 * 60_000, reviewBot, {
    key: retry.key,
    body: `${you} checked against the bank's rate limit: 8 attempts stay under 20 calls an hour per payout.`,
  });
  await updateTask(at(now - 45 * 60_000), agent, {
    key: retry.key,
    status: 'in_review',
    finalSummary:
      'Failed payouts now retry up to 8 times, 1 minute to 6 hours apart.\n\n' +
      '- Permanent errors (closed account, invalid IBAN) stop the retries\n' +
      '- Each attempt is logged with the bank response',
  });
  await comment(now - 12 * 60_000, tomas, {
    key: retry.key,
    body: `${you} can you check the backoff numbers before I merge? The last retry lands six hours after the first.`,
  });
  return added;
}

/** Tasks whose status fell behind, one per kind of drift. `check` lists the criteria checked so far. */
const DRIFT_TASKS: {
  title: string;
  status: TaskStatus;
  priority: Priority;
  assignee: Who;
  criteria: string[];
  check: number[];
  quietDays?: number;
}[] = [
  {
    // settled: nothing is open, and nobody moved it to In review.
    title: 'Resend a payout receipt from the support page',
    status: 'in_progress',
    priority: 'medium',
    assignee: 'agent',
    criteria: ['Support can resend the receipt of any payout', 'The payout history shows who resent it'],
    check: [1, 2],
  },
  {
    // started: an item is checked, and it is still Todo.
    title: 'Show the refund reason on the invoice',
    status: 'todo',
    priority: 'medium',
    assignee: 'admin',
    criteria: ['The invoice PDF prints the refund reason', 'Refunds without a reason print nothing extra'],
    check: [1],
  },
  {
    // quiet: in progress, and untouched for longer than a week.
    title: 'Compare card processor fees for Q1',
    status: 'in_progress',
    priority: 'low',
    assignee: 'admin',
    criteria: ['A table with the fees of three processors', 'A recommendation finance can act on'],
    check: [],
    quietDays: QUIET_SEED_DAYS,
  },
];

/**
 * M10 demo data for a new PAY (see SeedOptions.drift). Each task is created and checked by whoever holds
 * it, so nobody is notified. No service sets the times of a task or its history: the quiet one is moved
 * back directly. Returns how many tasks it added.
 */
async function seedDrift(ctx: CoreContext, admin: Actor, agent: Actor): Promise<number> {
  for (const spec of DRIFT_TASKS) {
    const by = spec.assignee === 'agent' ? agent : admin;
    const created = await createTask(ctx, by, {
      project: 'PAY',
      title: spec.title,
      status: spec.status,
      priority: spec.priority,
      assignee: by.userId,
      criteria: spec.criteria,
    });
    if (spec.check.length) await updateTask(ctx, by, { key: created.key, checkCriteria: spec.check });
    if (spec.quietDays) {
      const at = new Date(Date.now() - spec.quietDays * 24 * 3_600_000).toISOString();
      await ctx.db.execute(
        `update task set created_at = '${at}', updated_at = '${at}' where id = '${created.id}'`,
      );
      await ctx.db.execute(`update activity set created_at = '${at}' where task_id = '${created.id}'`);
    }
  }
  return DRIFT_TASKS.length;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Days of usage the seed writes: what the summary covers by default. */
const USAGE_DAYS = 30;
/** The first `zamu` that reports its commands. */
const USAGE_VERSION = '0.17.0';
const AGENT_MACHINE = 'claude-dev-laptop';

/**
 * How the Done wave tasks lived, in hours: Todo, then each stretch In progress with the review after it. The
 * tasks take these in turn. More than one stretch means that the review sent the task back.
 */
const TASK_LIVES: { todo: number; rounds: [work: number, review: number][] }[] = [
  { todo: 30, rounds: [[5, 3]] },
  { todo: 96, rounds: [[9, 20]] },
  { todo: 8, rounds: [[2, 1]] },
  {
    todo: 52,
    rounds: [
      [7, 6],
      [3, 2],
    ],
  },
  { todo: 210, rounds: [[14, 5]] },
  { todo: 20, rounds: [[3, 2]] },
  // Sat In progress for almost three days, then waited a day and a half.
  { todo: 75, rounds: [[68, 36]] },
  { todo: 44, rounds: [[6, 4]] },
  { todo: 16, rounds: [[4, 9]] },
  {
    todo: 300,
    rounds: [
      [11, 8],
      [6, 3],
      [2, 1],
    ],
  },
  { todo: 60, rounds: [[8, 2]] },
];

/** A page a person opens, what loading it calls, and what they use on it. */
interface SeedVisit {
  route: string;
  /** The page is about the project, or about one of its tasks. */
  about?: 'project' | 'task';
  /** Visits a day, or one visit every so many days. */
  times?: number;
  everyDays?: number;
  loadMs: number;
  visibleSeconds: number;
  calls: string[];
  /** One of these per visit, in turn. */
  uses: [name: UsageUiEventName, value: string | null][];
}

const SEED_VISITS: SeedVisit[] = [
  {
    route: '/w/$workspace/',
    times: 3,
    loadMs: 380,
    visibleSeconds: 70,
    calls: ['home.get', 'home.counts', 'inbox.count'],
    uses: [
      ['shortcut', 'G H'],
      ['home.group.toggle', 'drift'],
      ['task.open', 'peek'],
      ['home.tab', 'everyone'],
      ['shortcut', 'Space'],
    ],
  },
  {
    route: '/w/$workspace/p/$projectKey/',
    about: 'project',
    times: 4,
    loadMs: 520,
    visibleSeconds: 160,
    calls: ['tasks.list', 'milestones.list', 'cycles.list', 'labels.list'],
    uses: [
      ['shortcut', 'J'],
      ['task.open', 'page'],
      ['tasks.filter', 'assignee'],
      ['tasks.view', 'board'],
      ['tasks.search', null],
      ['palette.open', 'shortcut'],
      ['palette.run', 'navigate.task'],
    ],
  },
  {
    route: '/w/$workspace/p/$projectKey/$taskKey',
    about: 'task',
    times: 6,
    loadMs: 340,
    visibleSeconds: 210,
    calls: ['tasks.get', 'tasks.timeline', 'tasks.update'],
    uses: [
      ['task.status.way', 'menu'],
      ['task.section', 'plan'],
      ['shortcut', 'S'],
      ['task.timeline', 'notes'],
      ['task.header', 'next'],
    ],
  },
  {
    route: '/w/$workspace/inbox',
    times: 2,
    loadMs: 290,
    visibleSeconds: 45,
    calls: ['inbox.list', 'inbox.read'],
    uses: [
      ['inbox.action', 'open'],
      ['shortcut', 'G I'],
      ['inbox.filter', 'all'],
    ],
  },
  {
    // The slow screen: every wave with its tasks.
    route: '/w/$workspace/p/$projectKey/milestones/$milestoneId',
    about: 'project',
    times: 1,
    loadMs: 2_600,
    visibleSeconds: 240,
    calls: ['milestones.get', 'milestones.plan', 'tasks.list'],
    uses: [['milestone.wave.toggle', 'open']],
  },
  {
    route: '/w/$workspace/p/$projectKey/cycles/',
    about: 'project',
    everyDays: 4,
    loadMs: 410,
    visibleSeconds: 35,
    calls: ['cycles.list'],
    uses: [['sidebar.link', 'cycles']],
  },
  {
    route: '/w/$workspace/settings/members',
    everyDays: 9,
    loadMs: 450,
    visibleSeconds: 50,
    calls: ['members.list', 'fn.listInvitations'],
    uses: [['members.tab', 'agents']],
  },
];

/** A `zamu` command of the seed and the API calls it makes. */
interface SeedCommand {
  command: string;
  flags?: string[];
  calls: [procedure: string, method: 'GET' | 'POST' | 'PATCH'][];
}

const SHOW: SeedCommand = {
  command: 'tasks show',
  flags: ['--json'],
  calls: [
    ['tasks.get', 'GET'],
    ['tasks.timeline', 'GET'],
  ],
};
const FINISH: SeedCommand = {
  command: 'tasks update',
  flags: ['--status', '--final-summary'],
  calls: [['tasks.update', 'PATCH']],
};
/** What the agent runs on a task between taking it and handing it over. */
const WORK_COMMANDS: SeedCommand[] = [
  SHOW,
  { command: 'tasks update', flags: ['--status', '--plan'], calls: [['tasks.update', 'PATCH']] },
  { command: 'notes add', calls: [['comments.create', 'POST']] },
  { command: 'tasks update', flags: ['--check-ac'], calls: [['tasks.update', 'PATCH']] },
];

/** Runs of `zamu` that say something on their own, `daysAgo` back. `on` is a key of the tasks seedUsage finds. */
interface SeedOddity {
  daysAgo: number[];
  by: 'agent' | 'reviewBot';
  run: SeedCommand;
  on?: 'locked' | 'open';
  /** Runs, a few minutes apart. Default 1. */
  times?: number;
  outcome?: SeedOutcome;
}
interface SeedOutcome {
  exitCode: number;
  code: string | null;
  /** HTTP status of the call it made. None when it never reached the server. */
  status?: number;
  unknown?: string;
  attempts?: number;
  queued?: boolean;
  timedOut?: boolean;
}

const SEED_ODDITIES: SeedOddity[] = [
  {
    daysAgo: [2, 6, 13],
    by: 'agent',
    on: 'locked',
    run: { command: 'tasks update', flags: ['--status'], calls: [['tasks.update', 'PATCH']] },
    outcome: { exitCode: 1, code: 'WAVE_LOCKED', status: 409 },
  },
  // The same task, read again and again within half an hour.
  { daysAgo: [3], by: 'reviewBot', on: 'open', run: SHOW, times: 7 },
  {
    daysAgo: [1, 4, 8, 15, 22],
    by: 'agent',
    run: { command: 'tasks', calls: [] },
    outcome: { exitCode: 1, code: 'UNKNOWN_COMMAND', unknown: 'comment', attempts: 0 },
  },
  {
    daysAgo: [5, 11],
    by: 'reviewBot',
    run: { command: 'tasks update', flags: ['--status'], calls: [] },
    outcome: { exitCode: 1, code: 'UNKNOWN_FLAG', unknown: 'assign', attempts: 0 },
  },
  {
    daysAgo: [10],
    by: 'agent',
    on: 'open',
    run: { command: 'notes add', calls: [] },
    outcome: { exitCode: 7, code: null, attempts: 4, queued: true, timedOut: true },
  },
];

type SeedUsageEvent = typeof schema.usageEvent.$inferInsert;
type SeedActivity = typeof schema.activity.$inferInsert;

/** A stretch of agent work on a task, for the commands the agent ran in it. */
interface SeedStint {
  key: string;
  branch: string;
  from: number;
  to: number;
}

/**
 * M11 demo data for a new PAY (see SeedOptions.usage). Direct writes: only core's recorder and this seed write
 * to usage_event, and the seed can't use the recorder, which is off without USAGE_ANALYTICS=on. Every name and
 * value comes from the app's own lists (seed.test.ts checks that), so the events hold no content. The numbers
 * vary with a generator that starts from a fixed seed: two runs write the same month, counted back from now.
 */
async function seedUsage(
  ctx: CoreContext,
  admin: Actor,
  agent: Actor,
  member: SeedResult['member'],
): Promise<void> {
  const now = Date.now();
  const { workspaceId } = admin;
  const rows = await ctx.db.execute<{
    id: string;
    projectId: string;
    key: string;
    status: TaskStatus;
    title: string;
    milestone: string;
    byAgent: boolean;
    passedAt: Date | string | null;
  }>(
    `select t.id, t.project_id as "projectId", p.key || '-' || t.number as key, t.status, t.title,
       m.name as milestone, coalesce(t.assignee_id = '${agent.userId}', false) as "byAgent",
       (select max(g.created_at) from gate_result g where g.wave_id = t.wave_id and g.state = 'passed') as "passedAt"
     from task t join project p on p.id = t.project_id join milestone m on m.id = t.milestone_id
     where p.workspace_id = '${workspaceId}' and p.key = 'PAY' and t.wave_id is not null order by t.number`,
    'objects',
  );
  const keyOf = (title: string) => {
    const row = rows.find((task) => task.title === title);
    if (!row) throw new Error(`The seed task "${title}" was not found`);
    return row.key;
  };
  const branchOf = (milestone: string) =>
    WAVE_MILESTONES.find((spec) => spec.name === milestone)?.branch ?? 'main';

  // History of the Done tasks: each closed shortly before its gate passed, at most 13 days ago, so the nightly
  // job (14 days) doesn't archive them. The current status stays, and so does the task's updated_at.
  const stints: SeedStint[] = [];
  const moves: SeedActivity[] = [];
  const times: string[] = [];
  for (const [index, task] of rows.filter((row) => row.status === 'done').entries()) {
    const life = TASK_LIVES[index % TASK_LIVES.length] as (typeof TASK_LIVES)[number];
    const gateAt = task.passedAt ? new Date(task.passedAt).getTime() : now - (index % 12) * DAY_MS;
    const closedAt = Math.max(gateAt - (1 + (index % 7)) * HOUR_MS, now - 13 * DAY_MS + index * 60_000);
    const worked = life.rounds.reduce((sum, [work, review]) => sum + work + review, 0);
    let at = closedAt - worked * HOUR_MS;
    const createdAt = Math.max(at - life.todo * HOUR_MS, now - (USAGE_DAYS - 1) * DAY_MS);
    let from: TaskStatus = 'todo';
    const move = (to: TaskStatus, by: Actor) => {
      const isAgent = by === agent;
      moves.push({
        workspaceId,
        projectId: task.projectId,
        taskId: task.id,
        actorId: by.userId,
        onBehalfOfId: by.onBehalfOfId,
        type: 'task.updated',
        changes: [{ field: 'status', from, to }],
        ...(isAgent ? { machine: AGENT_MACHINE, branch: branchOf(task.milestone) } : {}),
        createdAt: new Date(at),
      });
      from = to;
    };
    const worker = task.byAgent ? agent : admin;
    for (const [round, [work, review]] of life.rounds.entries()) {
      move('in_progress', round === 0 ? worker : admin);
      if (task.byAgent) {
        stints.push({ key: task.key, branch: branchOf(task.milestone), from: at, to: at + work * HOUR_MS });
      }
      at += work * HOUR_MS;
      move('in_review', worker);
      at += review * HOUR_MS;
    }
    move('done', admin);
    times.push(
      `('${task.id}'::uuid, '${new Date(createdAt).toISOString()}'::timestamptz, '${new Date(closedAt).toISOString()}'::timestamptz)`,
    );
  }
  const lives = `(values ${times.join(', ')}) as life(id, created_at, closed_at)`;
  await ctx.db.execute(
    `update task t set created_at = life.created_at, closed_at = life.closed_at from ${lives} where t.id = life.id`,
  );
  // The tasks were created as Done. Their first history line now leaves the status out, which reads as Todo.
  await ctx.db.execute(
    `update activity a set created_at = life.created_at, changes = coalesce((select jsonb_agg(c)
       from jsonb_array_elements(a.changes) c where c ->> 'field' <> 'status'), '[]'::jsonb)
     from ${lives} where a.task_id = life.id`,
  );
  await ctx.db.insert(schema.activity).values(moves);

  // Events.
  const events: SeedUsageEvent[] = [];
  let state = 20_261_230;
  /** 0.7 to 1.6 times `value`: the spread of a load time or a duration. */
  const vary = (value: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return Math.round(value * (0.7 + (0.9 * state) / 2_147_483_647));
  };
  const add = (time: number, event: Omit<SeedUsageEvent, 'workspaceId' | 'occurredAt'>) => {
    if (time > now || time < now - USAGE_DAYS * DAY_MS) return;
    events.push({ workspaceId, occurredAt: new Date(time), ...event });
  };

  // People: the admin in a browser, Tomás in Zamu for desktop and about half as often.
  const taskKeys = rows.map((row) => row.key);
  const people = [
    { id: admin.userId, client: { client: 'browser' as const, clientVersion: null }, share: 1 },
    ...(member
      ? [{ id: member.id, client: { client: 'desktop' as const, clientVersion: USAGE_VERSION }, share: 2 }]
      : []),
  ];
  let visits = 0;
  for (let day = 0; day < USAGE_DAYS; day++) {
    for (const [n, person] of people.entries()) {
      let at = now - day * DAY_MS - (9 - n) * HOUR_MS;
      if ([0, 6].includes(new Date(at).getUTCDay())) continue;
      const who = { actorId: person.id, onBehalfOfId: null, ...person.client };
      // Rendering the first page: the server's own calls carry no page, and no client but the browser.
      for (const name of ['me.get', 'projects.list']) {
        add(at, {
          ...who,
          client: 'browser',
          clientVersion: null,
          kind: 'api',
          name,
          status: 200,
          durationMs: vary(9),
          props: { transport: 'ssr', method: null },
        });
      }
      for (const visit of SEED_VISITS) {
        if (visit.everyDays && day % visit.everyDays !== 1) continue;
        for (let time = 0; time < Math.ceil((visit.times ?? 1) / person.share); time++) {
          visits++;
          const keys = {
            projectKey: visit.about ? 'PAY' : null,
            taskKey: visit.about === 'task' ? (taskKeys[(visits * 7) % taskKeys.length] ?? null) : null,
          };
          const loadMs = vary(visit.loadMs);
          const visibleMs = vary(visit.visibleSeconds * 1_000);
          add(at, {
            ...who,
            ...keys,
            kind: 'view',
            name: visit.route,
            durationMs: loadMs,
            props: { visibleMs },
          });
          for (const name of visit.calls) {
            const isFn = name.startsWith('fn.');
            add(at + loadMs / 2, {
              ...who,
              // A server function says neither its page nor the desktop app.
              ...(isFn
                ? { client: 'browser' as const, clientVersion: null }
                : { ...keys, route: visit.route }),
              kind: 'api',
              name,
              status: 200,
              durationMs: vary(name === 'milestones.plan' ? 900 : 14),
              props: isFn ? { transport: 'fn', method: null } : { transport: 'rpc', method: 'POST' },
            });
          }
          const [name, value] = visit.uses[visits % visit.uses.length] as SeedVisit['uses'][number];
          add(at + visibleMs / 2, {
            ...who,
            ...keys,
            kind: 'ui',
            name,
            route: visit.route,
            props: { value },
          });
          at += visibleMs + 4 * 60_000;
        }
      }
    }
  }

  // Agents: each command is a report from `zamu` and the API calls behind it.
  const { agent: reviewBot } = await ensureAgent(ctx, admin, REVIEW_BOT, member?.id);
  const run = (
    time: number,
    by: Actor,
    { command, flags = [], calls }: SeedCommand,
    { taskKey = null, branch = null }: { taskKey?: string | null; branch?: string | null } = {},
    outcome: SeedOutcome = { exitCode: 0, code: null, status: 200 },
  ) => {
    const who = {
      actorId: by.userId,
      onBehalfOfId: by.onBehalfOfId,
      client: 'cli' as const,
      clientVersion: USAGE_VERSION,
      machine: AGENT_MACHINE,
      branch,
      taskKey,
    };
    const { unknown = null, attempts = 1, queued = false, timedOut = false } = outcome;
    const durationMs = timedOut ? 30_000 : vary(attempts === 0 ? 60 : 320);
    for (const [name, method] of calls) {
      add(time - durationMs / 2, {
        ...who,
        kind: 'api',
        name,
        projectKey: taskKey ? 'PAY' : null,
        status: outcome.status,
        code: outcome.code,
        durationMs: vary(16),
        props: { transport: 'rest', method },
      });
    }
    add(time, {
      ...who,
      kind: 'cli',
      name: command,
      status: outcome.exitCode,
      code: outcome.code,
      durationMs,
      props: { flags, unknown, attempts, queued, timedOut },
    });
  };
  for (const [index, { key, branch, from, to }] of stints.entries()) {
    const on = { taskKey: key, branch };
    for (const [step, command] of WORK_COMMANDS.entries()) {
      run(from + ((to - from) * step) / WORK_COMMANDS.length + 60_000, agent, command, on);
    }
    // Every fifth handover is refused first: a criterion was still open.
    if (index % 5 === 0) {
      run(to - 3 * 60_000, agent, FINISH, on, { exitCode: 1, code: 'OPEN_ITEMS', status: 409 });
    }
    run(to - 60_000, agent, FINISH, on);
    run(to + 20 * 60_000, reviewBot, SHOW, { taskKey: key });
  }
  for (let day = 0; day < USAGE_DAYS; day++) {
    for (const hours of [1, 4, 7]) {
      const at = now - day * DAY_MS - hours * HOUR_MS;
      run(at, agent, { command: 'inbox', flags: ['--json'], calls: [['inbox.list', 'GET']] });
      run(at + 5_000, agent, {
        command: 'tasks list',
        flags: ['--mine', '--status', '--json'],
        calls: [['tasks.list', 'GET']],
      });
    }
  }
  const oddTasks = {
    locked: keyOf('End-to-end spec for a scheduled payout run'),
    open: keyOf('Payout history export as CSV'),
  };
  for (const { daysAgo, by, run: command, on, times: repeats = 1, outcome } of SEED_ODDITIES) {
    for (const day of daysAgo) {
      for (let time = 0; time < repeats; time++) {
        run(
          now - day * DAY_MS - 2 * HOUR_MS + time * 4 * 60_000,
          by === 'agent' ? agent : reviewBot,
          command,
          { taskKey: on ? oddTasks[on] : null },
          outcome,
        );
      }
    }
  }

  events.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  for (let from = 0; from < events.length; from += 500) {
    await ctx.db.insert(schema.usageEvent).values(events.slice(from, from + 500));
  }
}
