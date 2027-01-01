// zamu projects list | show | create | update | delete.
import { ORPCError } from '@orpc/client';
import {
  CreateProjectInput,
  DeleteProjectInput,
  GIT_ACTOR_NAMES,
  GIT_CONNECTION_STATUS_LABELS,
  OPEN_TASK_STATUSES,
  PROJECT_PRIORITIES,
  PROJECT_PRIORITY_LABELS,
  Project,
  ProjectKeyInput,
  ProjectList,
  ProjectPriority,
  type ProjectWithCounts,
  parseRepositoryUrl,
  projectPriorityToValue,
  type RepositorySettings,
  sameRepository,
  UpdateProjectInput,
} from '@zamu/contracts';
import type { ApiClient } from '../client';
import { type CommandContext, emit } from '../context';
import {
  CliError,
  EXIT,
  mayHaveHappened,
  notFoundError,
  toCliError,
  usageError,
  withReason,
} from '../errors';
import { fields, formatDate, formatTime, statusLabel, table } from '../format';
import { findProjectFile, gitRemote, requireProject, withoutCredentials } from '../project';
import { agentsBlock, agentsText, backlogRelation, type WrittenAgents, writeAgents } from './agents';
import { cloneRepository } from './link';
import { normalizeChoice, parseInput, readText } from './shared';

/**
 * M12: High first, then the position inside the level (projects without one come last), then the name.
 * GET /projects answers the most recently active first.
 */
function byPriority(a: ProjectWithCounts, b: ProjectWithCounts): number {
  const position = (project: ProjectWithCounts) => project.priorityPosition ?? Number.MAX_SAFE_INTEGER;
  return (
    projectPriorityToValue(b.priority) - projectPriorityToValue(a.priority) ||
    position(a) - position(b) ||
    a.name.localeCompare(b.name)
  );
}

/** zamu projects list: the table and --json have the same order. */
export async function listProjects(context: CommandContext): Promise<void> {
  const client = await context.client();
  const projects = ProjectList.parse(await client.projects.list());
  const sorted = { ...projects, items: projects.items.toSorted(byPriority) };
  emit(context, 'projects.list', sorted, (data) => {
    if (data.items.length === 0) return 'No projects yet.\n';
    const { style } = context;
    return table(
      data.items,
      [
        { header: 'KEY', value: (p) => p.key, style: (_p, cell) => style.bold(cell) },
        { header: 'PRIORITY', value: (p) => PROJECT_PRIORITY_LABELS[p.priority] },
        { header: 'OPEN', value: (p) => String(p.openCount) },
        { header: 'BACKLOG', value: (p) => String(p.openCounts.backlog) },
        { header: 'TODO', value: (p) => String(p.openCounts.todo) },
        { header: 'IN PROGRESS', value: (p) => String(p.openCounts.in_progress) },
        { header: 'IN REVIEW', value: (p) => String(p.openCounts.in_review) },
        { header: 'ACTIVE', value: (p) => formatDate(p.lastActivityAt) },
        { header: 'NAME', value: (p) => p.name },
        ...(data.items.some((p) => p.repository)
          ? [
              {
                header: 'REPOSITORY',
                value: (p: (typeof data.items)[number]) =>
                  p.repository ? (parseRepositoryUrl(p.repository)?.short ?? p.repository) : '',
              },
            ]
          : []),
      ],
      style,
      context.io.columns,
    );
  });
}

/**
 * zamu projects delete <KEY> --confirm <KEY>. Without --confirm, or with another key, nothing is
 * sent: deleting takes every task, comment and the Backlog.md mirror with it.
 */
export async function deleteProject(
  context: CommandContext,
  key: string,
  options: { confirm?: string },
): Promise<void> {
  const project = parseInput(ProjectKeyInput, key);
  const input = DeleteProjectInput.safeParse({ project, confirmKey: options.confirm ?? '' });
  if (!input.success) {
    throw usageError(`Pass --confirm ${project} to delete project ${project}.`, [
      { path: 'confirmKey', message: 'Type the project key to confirm' },
    ]);
  }
  const client = await context.client();
  await client.projects.delete(input.data);
  emit(context, 'projects.delete', { deleted: project }, (data) => {
    return `Deleted project ${context.style.bold(data.deleted)}\n`;
  });
}

// ---------------------------------------------------------------------------
// zamu projects show (M7)
// ---------------------------------------------------------------------------

/** The repository settings, or null when the caller may not read them (or the server has none). */
async function repositorySettings(client: ApiClient, project: string): Promise<RepositorySettings | null> {
  try {
    return await client.repository.get({ project });
  } catch (error) {
    if (error instanceof ORPCError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

/** A project mirrors Backlog.md while its source is a mirror that has not been detached. */
function mirrors(project: Pick<Project, 'backlog'>): boolean {
  return project.backlog?.mode === 'mirror' && project.backlog.detachedAt === null;
}

/** "github.com/northwind/payments (GitHub)". */
function repositoryText(repository: string, settings: RepositorySettings | null): string {
  const short = parseRepositoryUrl(repository)?.short ?? repository;
  return settings?.provider ? `${short} (${GIT_ACTOR_NAMES[settings.provider]})` : short;
}

/** The lines about how Zamu reads the repository's requests and what a merge does. */
function repositoryEntries(settings: RepositorySettings): [string, string][] {
  const entries: [string, string][] = [];
  const connection = settings.connection;
  entries.push([
    'Reads with',
    connection
      ? `${connection.name} (${GIT_CONNECTION_STATUS_LABELS[connection.status]})`
      : 'no connection: read as a public repository',
  ]);
  if (settings.defaultBranch) entries.push(['Default branch', settings.defaultBranch]);
  const branch = settings.defaultBranch ?? 'the default branch';
  entries.push([
    'Close on merge',
    settings.mirrored
      ? 'off: the Backlog.md files own the status'
      : settings.closeOnMerge
        ? `on: a merge into ${branch} moves its tasks to Done`
        : 'off: a merge leaves its tasks In review',
  ]);
  const webhook = settings.webhook;
  if (webhook) {
    let text: string;
    if (webhook.coveredByBacklog) text = 'the Backlog.md webhook carries request events too';
    else if (!webhook.lastAt) text = webhook.secretSet ? 'set up, no event yet' : 'not set up';
    else if (webhook.lastStatus === 'bad_signature') {
      text = `last event ${formatTime(webhook.lastAt)} failed its signature check`;
    } else if (webhook.lastStatus === 'bad_payload') {
      text = `last event ${formatTime(webhook.lastAt)} could not be read`;
    } else text = `last event ${formatTime(webhook.lastAt)}`;
    entries.push(['Webhook', text]);
    // Without a secret the address accepts nothing, and only an owner or admin can issue one.
    if (webhook.secretSet || settings.canEdit) entries.push(['', webhook.url]);
  }
  const sync = settings.sync;
  const parts = [
    sync.lastAt ? `last ${formatTime(sync.lastAt)}` : 'not run yet',
    ...(sync.nextAt ? [`next ${formatTime(sync.nextAt)}`] : []),
  ];
  entries.push(['Hourly check', sync.error ? `failed: ${sync.error}` : parts.join(' · ')]);
  return entries;
}

/** "after 14 days", "off", or the Backlog.md folder for a mirror. */
function archiveText(project: Pick<Project, 'archiveAfterDays' | 'backlog'>): string {
  if (mirrors(project)) return "follows Backlog.md's archive/tasks/ folder";
  const days = project.archiveAfterDays ?? null;
  if (days === null) return 'off';
  return `Done and Canceled tasks, ${days} ${days === 1 ? 'day' : 'days'} after they close`;
}

/** The counts of a project that has no task, or that the list left out. */
const NO_OPEN_TASKS: Pick<ProjectWithCounts, 'openCount' | 'openCounts'> = {
  openCount: 0,
  openCounts: { backlog: 0, todo: 0, in_progress: 0, in_review: 0 },
};

/** The project as zamu projects show, create and update print it. */
function projectText(
  context: CommandContext,
  p: Project,
  counts: Pick<ProjectWithCounts, 'openCount' | 'openCounts'>,
  settings: RepositorySettings | null,
): string {
  const { style } = context;
  const open = OPEN_TASK_STATUSES.map((status) => `${statusLabel(status)} ${counts.openCounts[status]}`);
  const entries: [string, string][] = [
    ['Priority', PROJECT_PRIORITY_LABELS[p.priority]],
    ['Open tasks', `${counts.openCount} · ${open.join(' · ')}`],
    [
      'Repository',
      p.repository ? repositoryText(p.repository, settings) : 'none (zamu link sets one from a clone)',
    ],
    ...(p.repository && settings ? repositoryEntries(settings) : []),
    ['Archive', archiveText(p)],
  ];
  return `${style.bold(p.key)}  ${style.bold(p.name)}\n${fields(entries, style)}`;
}

/**
 * zamu projects show [KEY]: the project with its open tasks, its repository settings (how Zamu
 * reads requests, close on merge, the webhook and the hourly check) and its archive setting.
 */
export async function showProject(context: CommandContext, key: string | undefined): Promise<void> {
  const wanted = parseInput(ProjectKeyInput, await requireProject(context, key));
  context.target = { ...context.target, project: wanted };
  const client = await context.client();
  const { items } = await client.projects.list();
  const project = items.find((item) => item.key === wanted);
  if (!project) {
    throw notFoundError(`No project ${wanted} you can read.`, ['zamu projects list lists the projects.']);
  }
  const repository = await repositorySettings(client, wanted);
  emit(context, 'projects.show', { project, repository }, (data) =>
    projectText(context, data.project, project, data.repository),
  );
}

// ---------------------------------------------------------------------------
// zamu projects update (M12)
// ---------------------------------------------------------------------------

/** "high, normal or low", as the errors list the levels. */
const PRIORITY_NAMES = PROJECT_PRIORITIES.toReversed()
  .join(', ')
  .replace(/, (\w+)$/, ' or $1');

/**
 * zamu projects update <KEY> --priority <level>, for an owner's or admin's key: the server refuses every
 * other key, and its message says so. What the output needs besides the project is read before the change,
 * so that no later failure makes a saved change look refused.
 */
export async function updateProject(
  context: CommandContext,
  key: string,
  options: { priority: string },
): Promise<void> {
  const priority = ProjectPriority.safeParse(normalizeChoice(options.priority));
  if (!priority.success) {
    const message = `--priority takes ${PRIORITY_NAMES}, not "${options.priority}".`;
    throw usageError(message, [{ path: 'priority', message }]);
  }
  const input = parseInput(UpdateProjectInput, { project: key, priority: priority.data });
  context.target = { ...context.target, project: input.project };
  const client = await context.client();
  const save = async () => {
    const { items } = ProjectList.parse(await client.projects.list());
    const settings = await repositorySettings(client, input.project);
    const project = Project.parse(await client.projects.update(input));
    // The settings name the project with the level it had when they were read.
    const repository = settings && {
      ...settings,
      project: { ...settings.project, priority: project.priority },
    };
    const counts = items.find((item) => item.key === project.key) ?? NO_OPEN_TASKS;
    return { project, repository, counts };
  };
  const { project, repository, counts } = await save().catch((cause: unknown) => {
    const error = toCliError(cause, context.url);
    if (error.exitCode !== EXIT.server) throw error;
    throw withReason(
      error,
      "Nothing was queued: a project's priority never waits in the offline queue. Run this again once the " +
        'server answers.',
    );
  });
  emit(context, 'projects.update', { project, repository }, (data) =>
    projectText(context, data.project, counts, data.repository),
  );
}

// ---------------------------------------------------------------------------
// zamu projects create (M10)
// ---------------------------------------------------------------------------

export interface CreateProjectOptions {
  description?: string;
  repository?: string;
  /** The repository is this clone's git remote, as zamu link reads it. */
  link?: boolean;
  /** Write the zamu block into AGENTS.md or CLAUDE.md, as zamu agents does. */
  agents?: boolean;
}

const NOTHING_CREATED = 'Nothing was created.';

/**
 * The failure of POST /projects, with what it means for the project. A refusal created nothing. A request
 * without an answer may have: the create is never queued, so the reader has to look.
 */
function createFailure(context: CommandContext, cause: unknown, key: string): CliError {
  const error = toCliError(cause, context.url);
  const { code, issues } = error.problem;
  if (error.exitCode === EXIT.server) {
    return withReason(
      error,
      mayHaveHappened(cause, context.offline)
        ? `Nothing was queued, but the server may have created ${key} all the same. Look before you run this ` +
            `again: zamu projects show ${key}`
        : `${NOTHING_CREATED} A new project never waits in the offline queue: run this again once the server answers.`,
    );
  }
  if (code === 'CONFLICT') {
    return withReason(
      error,
      issues?.some((issue) => issue.path === 'repository')
        ? `${NOTHING_CREATED} Leave --link or --repository out to create ${key} without a repository.`
        : `${NOTHING_CREATED} Pick another key. zamu projects list lists the projects.`,
    );
  }
  if (code === 'FORBIDDEN') {
    return withReason(
      error,
      `${NOTHING_CREATED} Creating a project takes a key with the whole workspace and read and write ` +
        'permission. An owner or admin can create such a key, or the project itself, in the web app.',
    );
  }
  return error;
}

/** Whether zamu finds the new project in this folder by itself: through .zamu.json or the git remote. */
async function pickedHere(context: CommandContext, project: Project): Promise<boolean> {
  const file = await findProjectFile(context.io).catch(() => null);
  if (file) return file.project === project.key;
  const remote = project.repository ? await gitRemote(context.io) : null;
  return remote !== null && sameRepository(remote.url, project.repository as string);
}

/** The Repository page in the project's settings, where an owner or admin sets the webhook up. */
async function repositoryPage(
  context: CommandContext,
  client: ApiClient,
  key: string,
): Promise<string | null> {
  const slug =
    context.login?.workspace?.slug ??
    (await client.me.get().then(
      (me) => me.workspace.slug,
      () => null,
    ));
  return slug && context.url ? `${context.url}/w/${slug}/p/${key}/settings/repository` : null;
}

/**
 * The last lines of zamu projects create: the webhook address and where it goes, for the person who can
 * issue its secret. Everyone else (every agent) gets who sets it up and where: the address alone is of no
 * use to them.
 */
function webhookText(settings: RepositorySettings | null, page: string | null): string {
  const where = page ?? "the project's Settings > Repository in the web app";
  const webhook = settings?.webhook;
  if (!webhook || !settings.canEdit) {
    return (
      'The hourly check reads the repository without a webhook. For updates within seconds, an owner or admin ' +
      `sets one up here: ${where}\n`
    );
  }
  const host = settings.provider ? `on ${GIT_ACTOR_NAMES[settings.provider]}` : 'on the git host';
  return (
    `Webhook address: ${webhook.url}\n` +
    `Add it ${host} in the repository's Settings > Webhooks, with the secret you issue here: ${where}. ` +
    'Until then the hourly check reads the repository.\n'
  );
}

/**
 * zamu projects create <KEY> <name>: creates the project, with its repository (--repository, or --link for
 * this clone's remote) and the block in AGENTS.md (--agents). What can be checked without the server is
 * checked first. Once the project exists, a step that fails says so and names the command that finishes it.
 */
export async function createProject(
  context: CommandContext,
  key: string,
  nameWords: string[],
  options: CreateProjectOptions,
): Promise<void> {
  if (options.link && options.repository !== undefined) {
    throw usageError("Use either --link (this clone's remote) or --repository, not both.");
  }
  const repository = options.link
    ? (
        await cloneRepository(
          context.io,
          `${NOTHING_CREATED} Run this in a clone with an origin remote, or pass --repository URL.`,
        )
      ).remote.url
    : options.repository;
  const input = parseInput(CreateProjectInput, {
    key,
    name: nameWords.join(' '),
    ...(options.description !== undefined
      ? { description: await readText(context, options.description) }
      : {}),
    ...(repository !== undefined ? { repository: withoutCredentials(repository) } : {}),
  });

  context.target = { ...context.target, project: input.key };
  const client = await context.client();
  const project = await client.projects
    .create(input)
    .then((answer) => Project.parse(answer))
    .catch((error: unknown) => {
      throw createFailure(context, error, input.key);
    });

  let written: WrittenAgents | null = null;
  if (options.agents) {
    const relation = backlogRelation(project);
    const block = agentsBlock(project.key, relation, await pickedHere(context, project));
    written = await writeAgents(context, block, relation).catch((cause: unknown) => {
      const error = toCliError(cause);
      const detail = `Created project ${project.key}, but could not write its zamu block. ${error.message}`;
      throw withReason(
        new CliError({ ...error.problem, detail }, error.exitCode),
        `The project exists, so don't create it again. To finish: zamu agents --project ${project.key}`,
      );
    });
  }

  // The project is there: a failure to read more about it is a note, not an error.
  const settings = project.repository
    ? await repositorySettings(client, project.key).catch((cause: unknown) => {
        context.io.stderr(
          `zamu: could not read the repository settings (${toCliError(cause, context.url).message}). ` +
            `zamu projects show ${project.key} prints them.\n`,
        );
        return null;
      })
    : null;
  const settingsUrl = project.repository ? await repositoryPage(context, client, project.key) : null;
  // A folder no login matches uses the default one, so the workspace is worth naming.
  const workspace = context.login?.workspace?.name;
  const agents = written && { file: written.path, action: written.action };
  emit(context, 'projects.create', { project, repository: settings, settingsUrl, agents }, (data) =>
    [
      `Created project ${context.style.bold(data.project.key)}${workspace ? ` in ${workspace}` : ''}.\n\n`,
      projectText(context, data.project, NO_OPEN_TASKS, data.repository),
      '\n',
      ...(written ? [agentsText(written, data.project.key)] : []),
      data.project.repository
        ? webhookText(data.repository, data.settingsUrl)
        : `No repository is linked, so Zamu reads no pull requests. To link one, run this in a clone: zamu link --project ${data.project.key}\n`,
    ].join(''),
  );
}
