// zamu projects create, zamu backlog export --check and the check-again sweep (M10), in-process against the
// real /api/v1 handler on a throwaway database with the dev seed, in scratch git repositories: what each
// kind of key gets to see, every refusal with its exit code, what --check compares, and the "How to check"
// note that zamu instructions checking is about.
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CLI_EXIT_BACKLOG_BEHIND,
  CLI_INSTRUCTION_TOPICS,
  type CliData,
  type CliResultName,
  parseCliOutput,
} from '@zamu/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, createApiKey } from '../../../packages/core/src/index';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import { seedDevData } from '../../web/src/server/seed';
import { agentsBlock } from '../src/commands/agents';
import { INSTRUCTIONS } from '../src/instructions';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';
import { withoutCredentials } from '../src/project';

const URL = 'http://zamu.test';
const SECRET = 'test-secret-test-secret-test-secret-0123';

let database: TestDatabase;
let server: ServerContext;
let handle: FetchLike;
let admin: Actor;
let home: string;
let slug: string;
const keys = { agent: '', admin: '', readOnly: '', payOnly: '' };

interface RunOptions {
  key?: string;
  cwd?: string;
  stdin?: string;
  fetch?: FetchLike;
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function zamu(args: string[], options: RunOptions = {}): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => options.stdin ?? '',
    env: {
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      ZAMU_URL: URL,
      ZAMU_KEY: options.key ?? keys.agent,
      ZAMU_MACHINE: 'build-box',
    },
    homeDir: home,
    cwd: options.cwd ?? home,
    isTTY: false,
    fetch: options.fetch ?? handle,
  };
  const code = await main(args, io);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

async function ok(args: string[], options: RunOptions = {}): Promise<string> {
  const result = await zamu(args, options);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

function data<N extends CliResultName>(result: RunResult, name: N): CliData<N> {
  return (parseCliOutput(JSON.parse(result.stdout), name) as { data: CliData<N> }).data;
}

/** A fetch that records "METHOD /path" of each request, and may answer some itself. */
function recording(answer: (request: Request) => Response | null | Promise<Response | null> = () => null) {
  const requests: string[] = [];
  const fetch: FetchLike = async (request) => {
    requests.push(`${request.method} ${new globalThis.URL(request.url).pathname}`);
    return (await answer(request)) ?? handle(request);
  };
  return { requests, fetch };
}

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]).toString();

async function repository(name: string, remote?: string): Promise<string> {
  const dir = join(home, name);
  await mkdir(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  if (remote) git(dir, 'remote', 'add', 'origin', remote);
  return dir;
}

async function projectKeys(): Promise<string[]> {
  return data(await zamu(['projects', 'list', '--json']), 'projects.list').items.map((item) => item.key);
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_setup' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
  });
  handle = createApiFetchHandler(server);
  const seeded = await seedDevData(server, { planning: true, pullRequests: true });
  keys.agent = seeded.agentKey;
  keys.admin = seeded.adminKey;
  slug = seeded.workspace.slug;
  admin = {
    userId: seeded.admin.id,
    kind: 'person',
    workspaceId: seeded.workspaceId,
    role: 'owner',
    onBehalfOfId: null,
  };
  const pay = await database.db.query.project.findFirst({ where: { key: 'PAY' } });
  if (!pay) throw new Error('PAY not found');
  keys.readOnly = (
    await createApiKey(server, admin, { name: 'read only', scope: { projects: 'all', access: 'read' } })
  ).key;
  keys.payOnly = (
    await createApiKey(server, admin, { name: 'PAY only', scope: { projects: [pay.id], access: 'write' } })
  ).key;
}, 60_000);

afterAll(async () => {
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-cli-setup-'));
  return () => rm(home, { recursive: true, force: true });
});

describe('zamu projects create', () => {
  it('creates the project and prints what zamu projects show prints', async () => {
    const out = await ok([
      'projects',
      'create',
      'cap',
      'Capture',
      'Intake',
      '--description',
      'Store screenshots.',
      '--repository',
      'https://github.com/northwind/capture',
    ]);
    const shown = await ok(['projects', 'show', 'CAP']);
    expect(shown).toContain('CAP  Capture Intake\n');
    expect(shown).toContain('Repository      github.com/northwind/capture (GitHub)\n');
    expect(out).toBe(
      `Created project CAP.\n\n${shown}\n` +
        'The hourly check reads the repository without a webhook. For updates within seconds, an owner or ' +
        `admin sets one up here: ${URL}/w/${slug}/p/CAP/settings/repository\n`,
    );
    const list = data(await zamu(['projects', 'list', '--json']), 'projects.list').items;
    expect(list.find((item) => item.key === 'CAP')?.description).toBe('Store screenshots.');
  });

  it('--json carries the project, its settings and the page for the webhook', async () => {
    const result = await zamu(['projects', 'create', 'JSN', 'Json', '--description', '-', '--json'], {
      stdin: 'From stdin.',
    });
    expect(data(result, 'projects.create')).toMatchObject({
      project: { key: 'JSN', name: 'Json', description: 'From stdin.', repository: null },
      repository: null,
      settingsUrl: null,
      agents: null,
    });
    const human = await ok(['projects', 'create', 'NOR', 'No repository']);
    expect(human).toMatch(
      /\nNo repository is linked, so Zamu reads no pull requests\. To link one, run this in a clone: zamu link --project NOR\n$/,
    );
  });

  it('gives the webhook address only to a key that can issue its secret', async () => {
    const create = (key: string, name: string, flags: string[] = []) =>
      zamu(['projects', 'create', name, name, '--repository', `https://gitlab.com/t/${name}`, ...flags], {
        key,
      });
    const owner = await create(keys.admin, 'OWN');
    expect(owner.code, owner.stderr).toBe(0);
    const address = /\nWebhook address: (\S+)\n(.+)\n$/.exec(owner.stdout);
    expect(address?.[1]).toMatch(new RegExp(`^${URL}/api/webhooks/repository/\\S+$`));
    expect(address?.[2]).toBe(
      "Add it on GitLab in the repository's Settings > Webhooks, with the secret you issue here: " +
        `${URL}/w/${slug}/p/OWN/settings/repository. Until then the hourly check reads the repository.`,
    );
    // What it points at is the address that projects show prints for the owner.
    expect(await ok(['projects', 'show', 'OWN'], { key: keys.admin })).toContain(String(address?.[1]));

    const agent = await create(keys.agent, 'AGT');
    expect(agent.code, agent.stderr).toBe(0);
    expect(agent.stdout).not.toContain('/api/webhooks/');
    expect(await ok(['projects', 'show', 'AGT'])).not.toContain('/api/webhooks/');
    const json = data(await create(keys.agent, 'AGJ', ['--json']), 'projects.create');
    expect(json.repository).toMatchObject({ canEdit: false, webhook: { secretSet: false } });
    expect(json.settingsUrl).toBe(`${URL}/w/${slug}/p/AGJ/settings/repository`);
  });

  it("--link takes the clone's remote without its password, and --agents writes the block", async () => {
    const dir = await repository('clone', 'https://ana:s3cret-token@git.example.com/northwind/linked.git');
    const { requests, fetch } = recording();
    const out = await ok(['projects', 'create', 'LNK', 'Linked', '--link', '--agents'], { cwd: dir, fetch });
    expect(out).toContain('Repository      git.example.com/northwind/linked\n');
    expect(out).toContain('\nCreated AGENTS.md with zamu instructions for LNK.\nThe hourly check reads');
    expect(requests).toContain('POST /api/v1/projects');
    expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(`${agentsBlock('LNK', 'native')}\n`);

    const shown = await zamu(['projects', 'show', 'LNK', '--json']);
    expect(out + shown.stdout).not.toContain('s3cret-token');
    expect(data(shown, 'projects.show').project.repository).toBe(
      'https://git.example.com/northwind/linked.git',
    );
    // The clone picks the project from now on, and zamu agents finds nothing to change.
    expect(await ok(['whoami'], { cwd: dir })).toMatch(/Project\s+LNK/);
    expect(await ok(['agents'], { cwd: dir })).toBe('AGENTS.md already has the current zamu instructions.\n');
  });

  it('--agents writes into CLAUDE.md when only that exists, and says when the folder needs --project', async () => {
    const dir = await repository('unlinked');
    await writeFile(join(dir, 'CLAUDE.md'), '# Rules\n');
    const result = data(
      await zamu(['projects', 'create', 'UNL', 'Unlinked', '--agents', '--json'], { cwd: dir }),
      'projects.create',
    );
    expect(result.agents).toEqual({ file: join(dir, 'CLAUDE.md'), action: 'updated' });
    const text = await readFile(join(dir, 'CLAUDE.md'), 'utf8');
    expect(text).toBe(`# Rules\n\n${agentsBlock('UNL', 'native', false)}\n`);
    expect(text).toContain('Pass --project UNL to commands');
    expect(text).not.toContain('zamu picks UNL here');
  });

  it('refuses --link with --repository, and --link without a remote, before any request', async () => {
    const { requests, fetch } = recording();
    const loose = await repository('loose');
    const path = await repository('path', '/srv/git/app.git');
    const cases: [string[], string, RegExp][] = [
      [['--link', '--repository', 'https://github.com/a/b'], loose, /Use either --link .* not both\./],
      [['--link'], home, /^zamu: This folder is not inside a git repository\.\n {2}Nothing was created\./],
      [['--link'], loose, /^zamu: This clone has no git remote to link\.\n {2}Nothing was created\./],
      [['--link'], path, /is not a URL zamu can link/],
      [['--repository', 'northwind/payments'], loose, /Not a clone URL/],
    ];
    for (const [flags, cwd, message] of cases) {
      const result = await zamu(['projects', 'create', 'BAD', 'Bad', '--agents', ...flags], { cwd, fetch });
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stderr).toMatch(message);
    }
    expect((await zamu(['projects', 'create', 'not a key', 'Bad'], { fetch })).code).toBe(1);
    expect((await zamu(['projects', 'create', 'BAD'], { fetch })).stderr).toContain(
      "missing required argument 'name'",
    );
    expect(requests).toEqual([]);
    await expect(readFile(join(loose, 'AGENTS.md'))).rejects.toThrow();
  });

  it('says which refusal it was, each with its exit code, and creates nothing', async () => {
    const before = await projectKeys();
    const refused = async (args: string[], options: RunOptions = {}) => {
      const { code, stderr } = await zamu(args, options);
      return [code, stderr.replace(/ {2}Request id: \S+\n/, '')];
    };
    const taken = await refused(['projects', 'create', 'PAY', 'Payments again']);
    expect(taken).toEqual([
      1,
      'zamu: Project key PAY is already used in this workspace\n' +
        '  Nothing was created. Pick another key. zamu projects list lists the projects.\n',
    ]);

    const dir = await repository('taken', 'git@github.com:northwind/payments.git');
    const linked = await refused(['projects', 'create', 'TWO', 'Two', '--link', '--agents'], { cwd: dir });
    expect(linked).toEqual([
      1,
      'zamu: Payments (PAY) already uses github.com/northwind/payments. A repository can belong to one project.\n' +
        '  Nothing was created. Leave --link or --repository out to create TWO without a repository.\n',
    ]);
    await expect(readFile(join(dir, 'AGENTS.md'))).rejects.toThrow();

    const why =
      '  Nothing was created. Creating a project takes a key with the whole workspace and read and write ' +
      'permission. An owner or admin can create such a key, or the project itself, in the web app.\n';
    const scoped = await refused(['projects', 'create', 'TWO', 'Two'], { key: keys.payOnly });
    expect(scoped).toEqual([
      4,
      `zamu: Creating projects needs a key with write access to all projects\n${why}`,
    ]);
    const readOnly = await refused(['projects', 'create', 'TWO', 'Two'], { key: keys.readOnly });
    expect(readOnly).toEqual([4, `zamu: This API key is read-only\n${why}`]);

    const json = await zamu(['projects', 'create', 'TWO', 'Two', '--json'], { key: keys.readOnly });
    expect(json.code).toBe(4);
    expect(data(json, 'error')).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(data(json, 'error').detail).toContain('Nothing was created.');
    expect(await projectKeys()).toEqual(before);
  });

  it('never waits in the offline queue, and says whether the project may exist', async () => {
    const failing =
      (cause: Error): FetchLike =>
      () =>
        Promise.reject(new TypeError('fetch failed', { cause }));
    const down = await zamu(['projects', 'create', 'OFF', 'Offline'], {
      fetch: failing(new Error('connect ECONNREFUSED 127.0.0.1:3000')),
    });
    expect(down.code).toBe(5);
    expect(down.stderr).toContain(
      'Nothing was created. A new project never waits in the offline queue: run this again once the server answers.',
    );

    // The server creates the project and the answer is lost.
    const lost = recording(async (request) => {
      if (request.method !== 'POST') return null;
      await handle(request);
      throw new TypeError('fetch failed', { cause: new Error('socket hang up') });
    });
    const broken = await zamu(['projects', 'create', 'LST', 'Lost', '--agents', '--json'], {
      fetch: lost.fetch,
    });
    expect(broken.code).toBe(5);
    expect(data(broken, 'error').detail).toContain(
      'the server may have created LST all the same. Look before you run this again: zamu projects show LST',
    );
    expect(await projectKeys()).toContain('LST');

    // A proxy's page instead of an answer leaves it open too. The server's own error does not.
    const page = await zamu(['projects', 'create', 'PRX', 'Proxy'], {
      fetch: async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(page.code).toBe(5);
    expect(page.stderr).toContain('the server may have created PRX all the same');
    const crashed = await zamu(['projects', 'create', 'ERR', 'Error'], {
      fetch: async () =>
        Response.json(
          { type: 'about:blank', title: 'Internal', status: 500, code: 'INTERNAL_SERVER_ERROR' },
          { status: 500 },
        ),
    });
    expect(crashed.code).toBe(5);
    expect(crashed.stderr).toContain('Nothing was created.');
    expect(await ok(['queue'])).toBe('Nothing queued.\n');
  });

  it('says that the project exists when its block cannot be written, and what finishes it', async () => {
    const dir = await repository('readonly', 'https://git.example.com/northwind/half.git');
    await mkdir(join(dir, 'AGENTS.md'));
    const result = await zamu(['projects', 'create', 'HLF', 'Half', '--link', '--agents'], { cwd: dir });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(
      /^zamu: Created project HLF, but could not write its zamu block\. Cannot read .*AGENTS\.md: EISDIR/,
    );
    expect(result.stderr).toContain(
      "  The project exists, so don't create it again. To finish: zamu agents --project HLF\n",
    );
    expect(await projectKeys()).toContain('HLF');
    await rm(join(dir, 'AGENTS.md'), { recursive: true });
    expect(await ok(['agents', '--project', 'HLF'], { cwd: dir })).toContain('Created AGENTS.md');
  });

  it('still reports the project when its repository settings cannot be read', async () => {
    const { fetch } = recording((request) =>
      new globalThis.URL(request.url).pathname.endsWith('/repository')
        ? Response.json(
            { type: 'about:blank', title: 'Internal', status: 500, code: 'INTERNAL_SERVER_ERROR' },
            { status: 500 },
          )
        : null,
    );
    const result = await zamu(['projects', 'create', 'SET', 'S', '--repository', 'https://x.io/a/set'], {
      fetch,
    });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain('Created project SET.');
    expect(result.stderr).toContain('zamu projects show SET prints them.');
  });

  it('is in the help and the overview, next to the aliases of show', async () => {
    expect(await ok(['--help'])).toMatch(/projects\s+list, show, create and delete projects/);
    expect(INSTRUCTIONS.overview).toContain('zamu projects create KEY "Name" --link --agents');
    for (const alias of ['view', 'get']) {
      expect(await ok(['projects', alias, 'PAY'])).toBe(await ok(['projects', 'show', 'PAY']));
    }
    const added = await zamu(['projects', 'add', 'X', 'Y']);
    expect(added.stderr).toContain('(Did you mean zamu projects create KEY "Name"?)');
  });

  it('strips the user and password of an http remote only', () => {
    expect(withoutCredentials('https://u:p@host.io/a/b.git')).toBe('https://host.io/a/b.git');
    expect(withoutCredentials('http://token@host.io:8080/a/b')).toBe('http://host.io:8080/a/b');
    expect(withoutCredentials('https://host.io/a/@b')).toBe('https://host.io/a/@b');
    expect(withoutCredentials('git@host.io:a/b.git')).toBe('git@host.io:a/b.git');
    expect(withoutCredentials('ssh://git@host.io/a/b')).toBe('ssh://git@host.io/a/b');
  });
});

describe('zamu backlog export --check', () => {
  const check = (dir: string, ...flags: string[]) =>
    zamu(['backlog', 'export', '--project', 'WEB', '--check', ...flags], { cwd: dir });

  /** A repository whose backlog folder holds a fresh export of WEB, committed. */
  async function exported(name: string): Promise<string> {
    const dir = await repository(name);
    await mkdir(join(dir, 'backlog'));
    await writeFile(join(dir, 'backlog', 'config.yml'), 'task_prefix: "web"\n');
    await ok(['backlog', 'export', '--project', 'WEB'], { cwd: dir });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'export');
    return dir;
  }

  const taskFile = async (dir: string, key: string) =>
    (await readdir(join(dir, 'backlog', 'tasks'))).find((name) =>
      name.startsWith(`${key.toLowerCase()} - `),
    ) as string;

  it('exits 0 when the folder matches and 8 when a task changed, and writes nothing', async () => {
    const dir = await exported('changed');
    const same = await check(dir);
    expect([same.code, same.stdout, same.stderr]).toEqual([0, 'backlog is up to date with WEB.\n', '']);

    const key = data(
      await zamu(['tasks', 'create', 'Exported later', '--project', 'WEB', '--json']),
      'tasks.create',
    ).key;
    const behind = await check(dir);
    expect([behind.code, behind.stdout, behind.stderr]).toEqual([
      CLI_EXIT_BACKLOG_BEHIND,
      'backlog is behind WEB: 1 file to write, 0 to remove.\n' +
        '  zamu backlog export --dry-run lists them, and zamu backlog export writes them.\n',
      '',
    ]);
    expect(git(dir, 'status', '--porcelain')).toBe('');

    // An export brings it back to 0.
    await ok(['backlog', 'export', '--project', 'WEB'], { cwd: dir });
    expect(await taskFile(dir, key)).toBeDefined();
    expect((await check(dir)).code).toBe(0);
  });

  it('counts deletions and a move to the archive as the export would make them', async () => {
    const dir = await exported('archived');
    const key = data(
      await zamu(['tasks', 'create', 'Soon archived', '--project', 'WEB', '--json']),
      'tasks.create',
    ).key;
    await ok(['backlog', 'export', '--project', 'WEB'], { cwd: dir });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'task');
    const name = await taskFile(dir, key);
    await ok(['tasks', 'archive', key]);
    await mkdir(join(dir, 'backlog', 'completed'), { recursive: true });
    await writeFile(join(dir, 'backlog', 'completed', 'web-900 - Old.md'), 'old\n');

    const result = await check(dir, '--json');
    expect(result.code).toBe(CLI_EXIT_BACKLOG_BEHIND);
    const found = data(result, 'backlog.export');
    expect(found).toMatchObject({
      project: 'WEB',
      dryRun: true,
      check: true,
      counts: { write: 1, remove: 2 },
    });
    const changes = found.files.filter((file) => file.action !== 'unchanged');
    expect(changes).toEqual([
      { path: `archive/tasks/${name}`, action: 'created' },
      { path: 'completed/web-900 - Old.md', action: 'removed' },
      { path: `tasks/${name}`, action: 'removed' },
    ]);
    // --dry-run and the export itself agree with it, file by file.
    const dry = data(
      await zamu(['backlog', 'export', '--project', 'WEB', '--dry-run', '--json'], { cwd: dir }),
      'backlog.export',
    );
    expect([dry.files, dry.counts, dry.check]).toEqual([found.files, found.counts, false]);
    const real = data(
      await zamu(['backlog', 'export', '--project', 'WEB', '--force', '--json'], { cwd: dir }),
      'backlog.export',
    );
    expect([real.files, real.counts]).toEqual([found.files, found.counts]);
    expect((await check(dir)).code).toBe(0);
  });

  it('compares the files as they are, committed or not', async () => {
    const dir = await exported('dirty');
    const file = join(dir, 'backlog', 'tasks', await taskFile(dir, 'WEB-1'));
    const text = await readFile(file, 'utf8');
    await writeFile(file, `${text}edited by hand\n`);
    expect((await check(dir)).code).toBe(CLI_EXIT_BACKLOG_BEHIND);
    // Back as it was, next to a file the export would refuse as uncommitted: it isn't the export's.
    await writeFile(file, text);
    await writeFile(join(dir, 'backlog', 'tasks', 'notes.txt'), 'not Markdown\n');
    expect((await check(dir)).code).toBe(0);
  });

  it('a failed check exits neither 0 nor 8', async () => {
    const dir = await exported('failing');
    for (const flag of ['--dry-run', '--force']) {
      const both = await check(dir, flag);
      expect(both.code).toBe(1);
      expect(both.stderr).toContain(`Use either --check or ${flag}, not both.`);
    }
    const missing = await check(await repository('empty'));
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('There is no folder backlog to check.');
    expect((await check(dir, '--dir', 'backlog/config.yml')).code).toBe(1);

    const offline = await zamu(['backlog', 'export', '--project', 'WEB', '--check'], {
      cwd: dir,
      fetch: () => Promise.reject(new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') })),
    });
    expect(offline.code).toBe(5);
    const unknown = await zamu(['backlog', 'export', '--project', 'NOPE', '--check'], { cwd: dir });
    expect(unknown.code).toBe(3);

    // A file nobody can read is not "to write".
    const file = join(dir, 'backlog', 'tasks', await taskFile(dir, 'WEB-1'));
    await rm(file);
    await mkdir(file);
    const unreadable = await check(dir);
    expect(unreadable.code).toBe(1);
    expect(unreadable.stderr).toContain(`Cannot read ${file}`);
  });

  it.skipIf(process.getuid?.() === 0)('fails on a folder it cannot list', async () => {
    const dir = await exported('locked');
    await chmod(join(dir, 'backlog', 'tasks'), 0o000);
    const result = await check(dir);
    await chmod(join(dir, 'backlog', 'tasks'), 0o755);
    expect([0, CLI_EXIT_BACKLOG_BEHIND]).not.toContain(result.code);
  });

  it('is in the help and in every list of exit codes', async () => {
    expect(await ok(['backlog', 'export', '--help'])).toMatch(/--check\s+write nothing/);
    const line = /8\s+the\s+Backlog\.md\s+copy\s+is\s+behind/;
    expect(await ok(['--help'])).toMatch(line);
    expect(INSTRUCTIONS.overview).toMatch(line);
  });

  it('the guides and the block tell agents not to export after each change', () => {
    expect(INSTRUCTIONS.overview).toContain("Don't run zamu backlog export after each change.");
    expect(INSTRUCTIONS.overview).toMatch(/a scheduled job\s+exports it/);
    expect(INSTRUCTIONS.finishing).toContain('a scheduled job does it where one is set up');
    for (const relation of ['native', 'switched'] as const) {
      const block = agentsBlock('PAY', relation);
      expect(block).toContain("don't run the export after each change");
      expect(block).toContain('where a scheduled job is set up, it writes the copy');
      expect(block).toContain('Export by hand only when a person asks.');
    }
    // A mirror's files are the source, and without the server nobody knows who owns them.
    for (const relation of ['mirrors', 'unknown'] as const) {
      expect(agentsBlock('PAY', relation)).not.toContain('zamu backlog export');
    }
  });
});

describe('the check-again sweep', () => {
  it('lists the day and the reason under each task, in every project', async () => {
    const web = data(
      await zamu(['tasks', 'create', 'Restore drill', '--project', 'WEB', '--json']),
      'tasks.create',
    ).key;
    await ok(['tasks', 'update', web, '--check-again', '2026-01-05', '--reason', 'A week of runs']);

    const ready = await ok(['tasks', 'list', '--ready-to-check']);
    const lines = ready.split('\n');
    expect(lines[0]).not.toContain('CHECK AGAIN');
    const under = (key: string) => lines[lines.findIndex((line) => line.startsWith(`${key} `)) + 1];
    expect(under(web)).toBe('  2026-01-05: A week of runs');
    const payout = lines.find((line) => line.includes("Confirm last month's payout totals")) ?? '';
    expect(under(payout.split(' ')[0] as string)).toMatch(
      /^ {2}\d{4}-\d\d-\d\d: Finance said they would answer by yesterday$/,
    );
    expect(await ok(['tasks', 'list', '--ready-to-check', '--project', 'WEB'])).not.toContain('Finance said');

    const waiting = await ok(['tasks', 'list', '--waiting']);
    expect(waiting).toMatch(/\n {2}\d{4}-\d\d-\d\d: Waiting for the bank to send the new host and key\n/);
    // Other lists keep the column.
    expect((await ok(['tasks', 'list', '--project', 'WEB'])).split('\n')[0]).toContain('CHECK AGAIN');
    expect(lines.at(-2)).toMatch(/^2 shown/);
  });

  it('reads the newest "How to check" note first, without the rest of the history', async () => {
    const key = data(
      await zamu([
        'tasks',
        'create',
        'Watch the backups',
        '--project',
        'WEB',
        '--ac',
        'A week of backups',
        '--json',
      ]),
      'tasks.create',
    ).key;
    await ok(['notes', 'add', key, 'Backup job installed']);
    await ok(['notes', 'add', key, '-'], {
      stdin: '## How to check\n\n    restic snapshots --latest 7\n\nGood: 7 snapshots. Limits: read only.\n',
    });
    await ok(['comments', 'add', key, 'Any news?']);
    const out = await ok(['tasks', 'show', key, '--section', 'notes', '--newest-first']);
    expect(out).toContain('Limits: read only.');
    expect(out.indexOf('## How to check')).toBeGreaterThan(0);
    expect(out.indexOf('## How to check')).toBeLessThan(out.indexOf('Backup job installed'));
    expect(out).not.toContain('Any news?');
    expect(out).not.toContain('A week of backups');
  });

  it('the guide explains the loop with commands that exist, and the overview lists it', async () => {
    const guide = await ok(['instructions', 'checking']);
    expect(guide).toBe(INSTRUCTIONS.checking);
    expect(CLI_INSTRUCTION_TOPICS).toContain('checking');
    expect(INSTRUCTIONS.overview).toContain('zamu instructions checking');
    expect(INSTRUCTIONS.working).toContain('zamu instructions checking');
    for (const part of [
      '--check-again 2026-12-03 --reason',
      'How to check',
      'Limits: read only.',
      'zamu tasks list --ready-to-check\n',
      'zamu tasks show KEY --section notes --newest-first',
      '--check-ac 3 --no-check-again --append-notes',
    ]) {
      expect(guide).toContain(part);
    }
    // Run what it shows, in its order, on a task of its own.
    const key = data(
      await zamu([
        'tasks',
        'create',
        'Backups',
        '--project',
        'WEB',
        '--ac',
        'a',
        '--ac',
        'b',
        '--ac',
        'c',
        '--json',
      ]),
      'tasks.create',
    ).key;
    const commands = guide
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('zamu ') && !line.startsWith('zamu instructions'));
    expect(commands.length).toBeGreaterThanOrEqual(6);
    for (const command of commands) {
      const line = command.replace(/\bKEY\b/, key).replace(' < how-to-check.md', '');
      const args = [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? (m[2] as string)).slice(1);
      await ok(args, { stdin: '## How to check\n' });
    }
  });
});
