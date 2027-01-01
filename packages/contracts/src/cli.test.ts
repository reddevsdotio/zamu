import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CLI_BACKLOG_REFRESH_WAIT_MS,
  CLI_EXIT_BACKLOG_BEHIND,
  CLI_EXIT_QUEUED,
  CLI_RESULT_NAMES,
  CliUsageFile,
  cliOutput,
  cliOutputSchemas,
  cliSchemaId,
  ProjectFile,
  parseCliOutput,
} from './cli';
import type { BacklogSourceStatus } from './entities';
import { problem } from './problem';
import {
  activityFixture,
  commentFixture,
  completedCycleFixture,
  cycleFixture,
  deletedCommentFixture,
  meFixture,
  milestoneWithProgressFixture,
  projectWithCountsFixture,
  repositorySettingsFixture,
  taskFixture,
  taskListPageFixture,
  timelineFixture,
} from './testing/fixtures';
import { CliCommandReport } from './usage';

describe('CLI output', () => {
  it('names schemas zamu.v1.<name>', () => {
    expect(cliSchemaId('tasks.list')).toBe('zamu.v1.tasks.list');
    expect(CLI_RESULT_NAMES).toEqual([
      'login',
      'logout',
      'whoami',
      'workspaces',
      'projects.list',
      'projects.delete',
      'projects.show',
      'projects.create',
      'projects.update',
      'tasks.list',
      'tasks.show',
      'tasks.create',
      'tasks.batch',
      'tasks.update',
      'tasks.archive',
      'tasks.restore',
      'pr.link',
      'pr.unlink',
      'comments.list',
      'comments.add',
      'comments.edit',
      'comments.delete',
      'notes.add',
      'milestones.list',
      'milestones.create',
      'milestones.update',
      'milestone-plan',
      'wave',
      'wave-removed',
      'gate-result',
      'cycles.list',
      'cycles.create',
      'cycles.current',
      'cycles.end',
      'link',
      'agents',
      'backlog.status',
      'backlog.refresh',
      'backlog.export',
      'instructions',
      'queue.list',
      'queue.drop',
      'queued',
      'dashboard',
      'labels.list',
      'labels.create',
      'labels.update',
      'labels.delete',
      'inbox',
      'inbox.read',
      'open',
      'usage.events',
      'usage.lifecycle',
      'usage.summary',
      'error',
    ]);
  });

  it('describes the M2.1 results: whoami project, link and agents', () => {
    const me = cliOutputSchemas.whoami.shape.data;
    expect(
      me.safeParse({ ...meFixture, project: { key: 'PAY', source: 'remote', from: 'git@x.io:t/p.git' } })
        .success,
    ).toBe(true);
    expect(me.safeParse({ ...meFixture, project: null }).success).toBe(true);
    expect(me.safeParse(meFixture).success, 'older zamu without the field').toBe(true);
    expect(me.safeParse({ ...meFixture, project: { key: 'PAY', source: 'guess', from: null } }).success).toBe(
      false,
    );

    const link = cliOutput('link', {
      project: 'PAY',
      target: 'server',
      action: 'linked',
      repository: 'gitlab.com/t/p',
      file: null,
    });
    expect(link.schema).toBe('zamu.v1.link');
    const agents = cliOutput('agents', {
      file: '/repo/AGENTS.md',
      action: 'created',
      project: null,
      block: '...',
    });
    expect(agents.data.action).toBe('created');
    expect(ProjectFile.safeParse({ project: 'pay' }).data).toEqual({ project: 'PAY' });
    expect(ProjectFile.safeParse({ project: 'PAY', url: 'https://zamu.example.com' }).success).toBe(false);
  });

  it('wraps data in the versioned envelope and serialises dates', () => {
    const out = cliOutput('tasks.create', taskFixture);
    expect(out.schema).toBe('zamu.v1.tasks.create');
    expect(out.data.key).toBe('PAY-142');
    expect(out.data.createdAt).toBe('2026-10-20T09:00:00.000Z');
  });

  it('refuses to print data the contract does not describe', () => {
    expect(() => cliOutput('tasks.update', { ...taskFixture, status: 'started' } as never)).toThrow();
  });

  it.each([
    ['login', { url: 'https://zamu.example.com', me: meFixture }],
    ['logout', { url: null }],
    ['whoami', meFixture],
    ['projects.list', { items: [projectWithCountsFixture] }],
    ['tasks.list', taskListPageFixture],
    ['tasks.show', { task: taskFixture, activity: [activityFixture] }],
    ['tasks.show', { task: taskFixture, activity: [activityFixture], timeline: timelineFixture }],
    ['tasks.create', taskFixture],
    ['tasks.update', taskFixture],
    ['comments.list', { items: [commentFixture, deletedCommentFixture] }],
    ['comments.add', commentFixture],
    ['comments.edit', commentFixture],
    ['comments.delete', deletedCommentFixture],
    ['milestones.list', { items: [milestoneWithProgressFixture] }],
    ['milestones.create', milestoneWithProgressFixture],
    ['milestones.update', milestoneWithProgressFixture],
    ['cycles.list', { items: [cycleFixture, completedCycleFixture] }],
    ['cycles.create', cycleFixture],
    ['cycles.current', cycleFixture],
    ['cycles.current', null],
    ['cycles.end', completedCycleFixture],
    [
      'dashboard',
      {
        scope: 'mine',
        generatedAt: new Date('2026-10-23T09:00:00.000Z'),
        groups: {
          review: { total: 0, items: [] },
          mentions: { total: 0, items: [] },
          stalled: { total: 0, items: [] },
          deadlines: { total: 0, items: [] },
        },
        projects: [],
        agents: [],
      },
    ],
    ['error', problem('FORBIDDEN', 'This key is read-only')],
  ] as const)('%s round-trips through JSON', (name, data) => {
    const printed = JSON.stringify(cliOutput(name, data as never));
    const parsed = parseCliOutput(JSON.parse(printed), name);
    expect(parsed).toEqual(JSON.parse(printed));
    expect(parseCliOutput(JSON.parse(printed)).schema).toBe(`zamu.v1.${name}`);
  });

  it('describes zamu backlog status and refresh', () => {
    const status = {
      id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4ad3',
      project: { id: projectWithCountsFixture.id, key: 'PAY', name: 'Payments' },
      mode: 'mirror',
      state: 'healthy',
      repository: 'git@gitlab.com:reddevs/payments.git',
      defaultBranch: 'main',
      folder: 'backlog',
      folderOverride: null,
      prefix: 'BACK',
      connection: null,
      headCommit: 'a1b2c3d',
      lastRead: { at: new Date('2026-10-23T14:02:00Z'), trigger: 'cli', commit: 'a1b2c3d' },
      lastAttemptAt: new Date('2026-10-23T14:02:00Z'),
      lastTrigger: 'cli',
      lastError: null,
      nextPollAt: null,
      webhookLastAt: null,
      counts: { tasks: 3, open: 2, drafts: 0, archived: 1, subtasks: 1, milestones: 0, hidden: 0 },
      problems: { items: [], nextCursor: null, counts: { files: 0, values: 0 } },
      mappings: { status: [], priority: [], assignee: [] },
      config: null,
      createdBy: { id: meFixture.user.id, name: meFixture.user.name, kind: 'person' },
      createdAt: new Date('2026-10-23T14:00:00Z'),
      detachedAt: null,
      detachedBy: null,
      history: [],
    } satisfies z.input<typeof BacklogSourceStatus>;
    const shown = cliOutput('backlog.status', status);
    expect(shown.schema).toBe('zamu.v1.backlog.status');
    expect(shown.data.lastRead?.at).toBe('2026-10-23T14:02:00.000Z');
    expect(shown.data.lastRead?.commitUrl).toBeNull();

    const queued = cliOutput('backlog.refresh', {
      project: 'PAY',
      state: 'healthy',
      queued: true,
      lastAttemptAt: null,
      outcome: 'queued',
      status: null,
    });
    expect(parseCliOutput(JSON.parse(JSON.stringify(queued)), 'backlog.refresh').data.outcome).toBe('queued');
    const finished = cliOutput('backlog.refresh', {
      project: 'PAY',
      state: 'healthy',
      queued: false,
      lastAttemptAt: new Date('2026-10-23T14:02:00Z'),
      outcome: 'finished',
      status,
    });
    expect(finished.data.status?.counts.tasks).toBe(3);
    expect(() => cliOutput('backlog.refresh', { ...finished.data, outcome: 'running' } as never)).toThrow();
    expect(CLI_BACKLOG_REFRESH_WAIT_MS).toBe(300_000);
  });

  it('describes zamu projects delete with the deleted key', () => {
    expect(cliOutput('projects.delete', { deleted: 'PAY' })).toEqual({
      schema: 'zamu.v1.projects.delete',
      data: { deleted: 'PAY' },
    });
    expect(() => cliOutput('projects.delete', { deleted: 'pay' })).toThrow();
  });

  it('describes zamu projects create: the project, its settings, the page and the file', () => {
    const project = { ...projectWithCountsFixture, repository: repositorySettingsFixture.repository };
    const full = cliOutput('projects.create', {
      project,
      repository: repositorySettingsFixture,
      settingsUrl: 'https://zamu.example.com/w/acme/p/PAY/settings/repository',
      agents: { file: '/repo/AGENTS.md', action: 'created' },
    });
    expect(full.schema).toBe('zamu.v1.projects.create');
    expect(full.data.repository?.webhook?.secretSet).toBe(true);
    const bare = { project: projectWithCountsFixture, repository: null, settingsUrl: null, agents: null };
    expect(cliOutput('projects.create', bare).data.agents).toBeNull();
    expect(() =>
      cliOutput('projects.create', { ...bare, agents: { file: null, action: 'printed' } } as never),
    ).toThrow();
  });

  it('describes zamu backlog export with the counts of --check, and still without them', () => {
    const data = { project: 'PAY', dir: '/repo/backlog', dryRun: true, format: 'backlog.md 1.57', files: [] };
    expect(cliOutput('backlog.export', data).data).toEqual(data);
    const checked = { ...data, check: true, counts: { write: 3, remove: 1 } };
    expect(cliOutput('backlog.export', checked).data).toEqual(checked);
    expect(() => cliOutput('backlog.export', { ...checked, counts: { write: -1, remove: 0 } })).toThrow();
    expect([CLI_EXIT_QUEUED, CLI_EXIT_BACKLOG_BEHIND]).toEqual([7, 8]);
  });

  it('reads the file of command reports, each a report the server takes plus an id (M11)', () => {
    const report = {
      command: 'tasks update',
      flags: ['--status', '--json'],
      unknown: null,
      task: 'PAY-142',
      exitCode: 1,
      code: 'OPEN_ITEMS',
      durationMs: 412,
      attempts: 1,
      queued: false,
      timedOut: false,
      at: '2026-12-30T12:31:24.000Z',
      version: '0.17.0',
      machine: 'build-1',
      branch: 'feat/payouts',
    };
    const login = { url: 'https://projects.example.com', keyId: '0123456789abcdef', on: true };
    const file = { version: 1, logins: [{ ...login, reports: [{ ...report, id: '0a1b2c3d4e5f' }] }] };
    // Reading it changes nothing, so a file can be read and written back as often as needed.
    expect(CliUsageFile.parse(file)).toEqual(file);
    const { id, ...sent } = CliUsageFile.parse(file).logins[0]?.reports[0] ?? {};
    expect(id).toBe('0a1b2c3d4e5f');
    expect(CliCommandReport.parse(sent)).toEqual(report);
    const withFlag = (flag: string) => ({
      version: 1,
      logins: [{ ...login, reports: [{ ...report, id: '0a1b2c3d4e5f', flags: [flag] }] }],
    });
    expect(CliUsageFile.safeParse(withFlag('--title=Secret plan')).success).toBe(false);
    expect(CliUsageFile.safeParse({ ...file, version: 2 }).success).toBe(false);
  });

  it('prints a TASK_MIRRORED error with its extensions', () => {
    const error = cliOutput(
      'error',
      problem('TASK_MIRRORED', 'status comes from Backlog.md', {
        field: 'status',
        file: 'backlog/tasks/back-786 - Retry.md',
        backlogId: 'BACK-786',
        hint: 'backlog task edit 786 -s "In Progress"',
      }),
    );
    expect(error.data).toMatchObject({
      status: 409,
      code: 'TASK_MIRRORED',
      field: 'status',
      backlogId: 'BACK-786',
    });
  });

  it('rejects unknown versions and mismatched names', () => {
    const v2 = { schema: 'zamu.v2.whoami', data: cliOutput('whoami', meFixture).data };
    expect(() => parseCliOutput(v2)).toThrow();
    expect(() => parseCliOutput(cliOutput('whoami', meFixture), 'tasks.show')).toThrow();
  });
});
