// zamu and M10, in-process against the real /api/v1 handler on a throwaway database with the dev seed:
// the command and flag names agents guess (aliases and the "Did you mean" answers), the grouped help of
// tasks create and update, tasks show --section, --brief and --newest-first, the checklist and the hint
// printed after an update that changes items, search, --drift, and tasks create --from with the file
// format the guides show.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliData, type CliResultName, parseCliOutput } from '@zamu/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import { seedDevData } from '../../web/src/server/seed';
import { SHOW_SECTIONS } from '../src/commands/tasks';
import { COMMAND_GUESSES, FLAG_GUESSES } from '../src/guesses';
import { INSTRUCTIONS } from '../src/instructions';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';

const URL = 'http://zamu.test';
const SECRET = 'test-secret-test-secret-test-secret-0123';

let database: TestDatabase;
let server: ServerContext;
let handle: FetchLike;
let home: string;
let key: string;

interface RunOptions {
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
      ZAMU_KEY: key,
      ZAMU_MACHINE: 'build-box',
    },
    homeDir: home,
    cwd: home,
    isTTY: false,
    fetch: options.fetch ?? handle,
  };
  const code = await main(args, io);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

/** The stdout of a command that has to succeed. */
async function ok(args: string[], options: RunOptions = {}): Promise<string> {
  const result = await zamu(args, options);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

async function json<N extends CliResultName>(
  name: N,
  args: string[],
  options: RunOptions = {},
): Promise<CliData<N>> {
  const stdout = await ok([...args, '--json'], options);
  expect(stdout.trim().split('\n'), 'one JSON line when piped').toHaveLength(1);
  return (parseCliOutput(JSON.parse(stdout), name) as { data: CliData<N> }).data;
}

/** A fetch that records "METHOD /path" of each request. */
function recording() {
  const requests: string[] = [];
  const fetch: FetchLike = (request) => {
    requests.push(`${request.method} ${new globalThis.URL(request.url).pathname}`);
    return handle(request);
  };
  return { requests, fetch };
}

const newTask = (...args: string[]) => json('tasks.create', ['tasks', 'create', '--project', 'PAY', ...args]);

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_m10' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
  });
  handle = createApiFetchHandler(server);
  key = (await seedDevData(server, { planning: true })).agentKey;
}, 60_000);

afterAll(async () => {
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-cli-m10-'));
  return () => rm(home, { recursive: true, force: true });
});

describe('command aliases', () => {
  it.each([
    [
      ['task', 'list', '--project', 'PAY'],
      ['tasks', 'list', '--project', 'PAY'],
    ],
    [
      ['task', 'show', 'PAY-1'],
      ['tasks', 'show', 'PAY-1'],
    ],
    [
      ['tasks', 'view', 'PAY-1'],
      ['tasks', 'show', 'PAY-1'],
    ],
    [
      ['tasks', 'get', 'PAY-1'],
      ['tasks', 'show', 'PAY-1'],
    ],
    [
      ['show', 'PAY-1'],
      ['tasks', 'show', 'PAY-1'],
    ],
    [
      ['show', 'PAY-1', '--brief', '--project', 'PAY'],
      ['tasks', 'show', 'PAY-1', '--brief'],
    ],
    [
      ['show', '--section', 'comments', 'PAY-1', '--newest-first'],
      ['tasks', 'show', 'PAY-1', '--section', 'comments', '--newest-first'],
    ],
    [
      ['show', 'PAY-1', '--json'],
      ['tasks', 'show', 'PAY-1', '--json'],
    ],
    [
      ['projects', 'view', 'PAY'],
      ['projects', 'show', 'PAY'],
    ],
    [
      ['projects', 'get', 'PAY'],
      ['projects', 'show', 'PAY'],
    ],
    [
      ['milestones', 'view', 'Webhooks v2', '--project', 'PAY'],
      ['milestones', 'show', 'Webhooks v2', '--project', 'PAY'],
    ],
    [
      ['milestones', 'get', 'Webhooks v2', '--project', 'PAY'],
      ['milestones', 'show', 'Webhooks v2', '--project', 'PAY'],
    ],
  ])('zamu %j runs as zamu %j', async (alias, command) => {
    expect(await ok(alias)).toBe(await ok(command));
  });

  it('shows the first alias in the help', async () => {
    expect(await ok(['--help'])).toMatch(/\n {2}tasks\|task /);
    expect(await ok(['--help'])).toMatch(/\n {2}show \[options\] <TASK-KEY> /);
    expect(await ok(['tasks', '--help'])).toMatch(/\n {2}show\|view /);
  });
});

describe('flag aliases', () => {
  it('tasks create takes --title, --add-label, --labels, --body and --notes', async () => {
    const task = await json(
      'tasks.create',
      [
        ...['tasks', 'create', '--project', 'PAY', '--title', 'Guessed names', '--label', 'one'],
        ...['--add-label', 'two,three', '--labels', 'four', '--body', '-', '--notes', 'Found in the archive'],
      ],
      { stdin: 'From stdin' },
    );
    expect(task).toMatchObject({ title: 'Guessed names', description: 'From stdin' });
    expect(task.labels?.map((label) => label.name).sort()).toEqual(['four', 'one', 'three', 'two']);
    const shown = await json('tasks.show', ['tasks', 'show', task.key]);
    expect(shown.timeline?.filter((item) => item.kind === 'note')).toMatchObject([
      { body: 'Found in the archive' },
    ]);
  });

  it('tasks update takes --add-label, --labels, --body and --notes', async () => {
    const task = await newTask('Guess on update', '--label', 'one');
    const updated = await json('tasks.update', [
      ...['tasks', 'update', task.key, '--add-label', 'two', '--labels', 'three,four'],
      ...['--body', 'New text', '--notes', 'First', '--append-notes', 'Second'],
    ]);
    expect(updated.description).toBe('New text');
    expect(updated.labels?.map((label) => label.name).sort()).toEqual(['four', 'one', 'three', 'two']);
    // Both spellings fill one list, in the order they were typed.
    const note = await json('notes.add', [
      'tasks',
      'update',
      task.key,
      '--notes',
      'a',
      '--append-notes',
      'b',
    ]);
    expect(note.body).toBe('a\n\nb');
    expect(await ok(['tasks', 'show', task.key, '--section', 'notes'])).toContain(
      '    First\n\n    Second\n',
    );
  });

  it('refuses two titles, or none, before any request', async () => {
    const { requests, fetch } = recording();
    const create = ['tasks', 'create', '--project', 'PAY'];
    const both = await zamu([...create, 'One', '--title', 'Two'], { fetch });
    expect(both.code).toBe(1);
    expect(both.stderr).toBe('zamu: Give the title once: as the argument or with --title, not both.\n');
    for (const args of [create, [...create, ' '], [...create, '--title', '']]) {
      const none = await zamu(args, { fetch });
      expect(none.code).toBe(1);
      expect(none.stderr).toContain('The task needs a title');
    }
    expect(requests).toEqual([]);
  });

  it('names the new task when its note is refused or queued', async () => {
    const create = ['tasks', 'create', '--project', 'PAY', 'With a note', '--append-notes', 'Text'];
    const human = await ok(create);
    expect(human).toMatch(/^Created PAY-\d+ {2}With a note\n[\s\S]*\nAdded note [0-9a-f-]{36}\n$/);

    const isNote = (request: Request) => request.method === 'POST' && request.url.endsWith('/comments');
    const refused = await zamu([...create, '--json'], {
      fetch: (request) =>
        isNote(request)
          ? Promise.resolve(
              Response.json(
                { type: 'about:blank', title: 'Forbidden', status: 403, code: 'FORBIDDEN', detail: 'No.' },
                { status: 403 },
              ),
            )
          : handle(request),
    });
    expect(refused.code).toBe(4);
    expect(parseCliOutput(JSON.parse(refused.stdout), 'error').data.detail).toMatch(
      /^PAY-\d+ was created, but its note was not saved: /,
    );

    const queued = await zamu(create, {
      fetch: (request) => (isNote(request) ? Promise.reject(new TypeError('fetch failed')) : handle(request)),
    });
    expect(queued.code).toBe(7);
    expect(queued.stderr).toMatch(/^PAY-\d+ was created\. Only its note waits in the offline queue\.\n/);

    // A note the server would refuse stops the command before the task exists.
    const { requests, fetch } = recording();
    expect((await zamu([...create, '--notes', 'x'.repeat(200_000)], { fetch })).code).toBe(1);
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([]);
  });
});

describe('suggestions', () => {
  it.each([
    [['taks'], "unknown command 'taks'\n(Did you mean one of task, tasks?)"],
    [['tasks', 'shwo', 'PAY-1'], "unknown command 'shwo'\n(Did you mean show?)"],
    [['task', 'updat', 'PAY-1'], "unknown command 'updat'\n(Did you mean update?)"],
    [['inbox', 'raed'], "unknown command 'raed'\n(Did you mean read?)"],
    [['tasks', 'list', '--milestones', 'x'], "unknown option '--milestones'\n(Did you mean --milestone?)"],
    [['tasks', 'update', 'PAY-1', '--titel=x'], "unknown option '--titel'\n(Did you mean --title?)"],
    [['tasks', 'create', 'x', '--prority', 'low'], "unknown option '--prority'\n(Did you mean --priority?)"],
  ])('zamu %j names the closest one', async (args, message) => {
    const result = await zamu(args);
    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toBe(`error: ${message}\n(add --help for usage)\n`);
    const envelope = parseCliOutput(JSON.parse((await zamu([...args, '--json'])).stdout), 'error');
    expect(envelope.data).toMatchObject({ code: 'BAD_REQUEST', detail: message });
  });

  it('answers the issue examples', async () => {
    expect((await zamu(['tasks', 'comment', 'PAY-1', 'Hi'])).stderr).toContain('zamu comments add KEY');
    expect((await zamu(['task', 'note', 'PAY-1', 'Hi'])).stderr).toContain('zamu notes add KEY');
    expect((await zamu(['tasks', 'update', 'PAY-1', '--comment', 'Hi'])).stderr).toContain(
      'zamu comments add KEY',
    );
    expect((await zamu(['tasks', 'update', 'PAY-1', '--summary', 'Hi'])).stderr).toContain(
      '(Did you mean --final-summary?)',
    );
  });

  it('still refuses extra arguments where there are no subcommands', async () => {
    expect((await zamu(['tasks', 'show', 'PAY-1', 'PAY-2'])).stderr).toContain('too many arguments');
  });

  it.each(Object.entries(COMMAND_GUESSES))('zamu %s: did you mean %s', async (path, guess) => {
    const result = await zamu(path.split(' '));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`(Did you mean ${guess}?)`);
  });

  it.each(
    Object.entries(FLAG_GUESSES).flatMap(([path, guesses]) =>
      Object.entries(guesses).map(([flag, guess]) => [path, flag, guess] as const),
    ),
  )('zamu %s %s: did you mean %s', async (path, flag, guess) => {
    const result = await zamu([...path.split(' '), 'PAY-1', flag, 'x']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`unknown option '${flag}'\n(Did you mean ${guess}?)`);
    // A flag it names is a flag of that command. create takes --title too, outside its help.
    if (guess.startsWith('--') && !(path === 'tasks create' && guess === '--title')) {
      const help = await ok([...path.split(' '), '--help']);
      for (const named of guess.split(' or ')) expect(help).toContain(`\n  ${named} <`);
    }
  });
});

describe('grouped help', () => {
  const headings = (help: string) => help.match(/^[A-Z][a-z ]+:$/gim);

  it('tasks create and update list their flags under headings, without the aliases', async () => {
    const create = await ok(['tasks', 'create', '--help']);
    const update = await ok(['tasks', 'update', '--help']);
    expect(headings(create)).toEqual([
      'Arguments:',
      'Options:',
      'Fields:',
      'Relations:',
      'Work record:',
      'Global Options:',
    ]);
    expect(headings(update)).toEqual([
      'Arguments:',
      'Options:',
      'Fields:',
      'Relations:',
      'Work record:',
      'Check again:',
      'Global Options:',
    ]);
    const group = (help: string, heading: string) =>
      (help.split(`\n${heading}:\n`)[1] ?? '').split('\n\n')[0]?.match(/^ {2}(--[a-z-]+|-h)/gm);
    expect(group(update, 'Options')).toEqual(['  --project', '  --json', '  -h']);
    expect(group(update, 'Fields')).toContain('  --label');
    expect(group(update, 'Relations')).toContain('  --wave');
    expect(group(update, 'Work record')).toContain('  --check-ac');
    expect(group(update, 'Check again')).toEqual(['  --check-again', '  --no-check-again', '  --reason']);
    for (const help of [create, update]) {
      expect(help).not.toMatch(/--(add-label|labels|body|notes) /);
    }
    expect(create).not.toContain('--title');
  });
});

describe('tasks show --section, --brief and --newest-first', () => {
  let task: string;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'zamu-cli-m10-'));
    const created = await newTask(
      ...['Read me once', '--description', '# Why\n\nThe description.', '--plan', '1. The plan'],
      ...['--ac', 'First criterion', '--ac', 'Second criterion', '--dod', 'Tests pass'],
    );
    task = created.key;
    await ok(['tasks', 'update', task, '--check-ac', '1', '--final-summary', 'The summary.']);
    await ok(['notes', 'add', task, 'Older note']);
    await ok(['notes', 'add', task, 'Newer note']);
    await ok(['comments', 'add', task, 'Older comment']);
    await ok(['comments', 'add', task, 'Newer comment']);
    await ok(['tasks', 'update', task, '--priority', 'high']);
    await rm(home, { recursive: true, force: true });
  });

  /** One thing each section prints, and no other section does. */
  const MARKS: Record<(typeof SHOW_SECTIONS)[number], string> = {
    criteria: '\nAcceptance criteria  1 of 2 settled\n  [x] 1  First criterion\n  [ ] 2  Second criterion\n',
    dod: '\nDefinition of done  0 of 1 settled\n  [ ] 1  Tests pass\n',
    description: '\nDescription\n    # Why\n\n    The description.\n',
    plan: '    1. The plan\n',
    summary: '    The summary.\n',
    notes: '\nNotes  2\n',
    comments: '\nComments  2\n',
    history: '\nHistory  3\n',
  };

  it.each(SHOW_SECTIONS)('--section %s prints the title and that section only', async (section) => {
    const { requests, fetch } = recording();
    const out = await ok(['tasks', 'show', task, '--section', section], { fetch });
    expect(out.startsWith(`${task}  Read me once\n\n`)).toBe(true);
    for (const [name, mark] of Object.entries(MARKS)) {
      if (name === section) expect(out).toContain(mark);
      else expect(out).not.toContain(mark);
    }
    expect(out).not.toMatch(/^(Status|Assignee|Created) /m);
    const timeline = requests.filter((request) => request.endsWith('/timeline'));
    expect(timeline).toHaveLength(['notes', 'comments', 'history'].includes(section) ? 1 : 0);
  });

  it('takes several names, repeated or comma-separated, in any case', async () => {
    const out = await ok(['tasks', 'show', task, '--section', 'notes,Criteria', '--section', 'dod']);
    expect(out).toBe(await ok(['tasks', 'show', task, '--section', 'criteria,dod,notes,notes']));
    for (const [name, mark] of Object.entries(MARKS)) {
      if (['criteria', 'dod', 'notes'].includes(name)) expect(out).toContain(mark);
      else expect(out).not.toContain(mark);
    }
  });

  it('says none for an empty section', async () => {
    const empty = await newTask('Nothing yet', '--no-dod-defaults');
    const out = await ok(['tasks', 'show', empty.key, '--section', SHOW_SECTIONS.slice(0, -1).join(',')]);
    const titles = ['Acceptance criteria', 'Definition of done', 'Description', 'Plan', 'Final summary'];
    const lines = [...titles, 'Notes', 'Comments'].map((title) => `\n${title}  none\n`);
    expect(out).toBe(`${empty.key}  Nothing yet\n${lines.join('')}`);
  });

  it('refuses an unknown or empty name, and --brief with --section, before any request', async () => {
    const { requests, fetch } = recording();
    const unknown = await zamu(['tasks', 'show', task, '--section', 'plan,goals'], { fetch });
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toBe(
      'zamu: Unknown section "goals". Sections: criteria, dod, description, plan, summary, notes, ' +
        'comments, history.\n',
    );
    expect((await zamu(['tasks', 'show', task, '--section', ''], { fetch })).stderr).toContain(
      '--section needs a name. Sections: criteria,',
    );
    const both = await zamu(['tasks', 'show', task, '--brief', '--section', 'plan'], { fetch });
    expect(both.code).toBe(1);
    expect(both.stderr).toContain('Use either --brief or --section, not both.');
    expect(requests).toEqual([]);
  });

  it('--brief prints the fields, the criteria and the done items, without the timeline request', async () => {
    const { requests, fetch } = recording();
    const out = await ok(['tasks', 'show', task, '--brief'], { fetch });
    const full = await ok(['tasks', 'show', task]);
    const fields = full.slice(0, full.indexOf('\n\n') + 1);
    expect(fields).toMatch(/\nStatus +Todo\nPriority +High\n[\s\S]*\nUpdated +\d{4}-/);
    expect(out).toBe(`${fields}${MARKS.criteria}${MARKS.dod}`);
    expect(requests.filter((request) => request.endsWith('/timeline'))).toEqual([]);
  });

  it('--newest-first reverses notes, comments and history', async () => {
    const order = async (args: string[], first: string, second: string) => {
      const out = await ok(['tasks', 'show', task, ...args]);
      expect(out).toContain(first);
      expect(out).toContain(second);
      return out.indexOf(first) < out.indexOf(second);
    };
    const pairs = [
      ['notes', 'Older note', 'Newer note'],
      ['comments', 'Older comment', 'Newer comment'],
      ['history', 'created the task', 'changed the priority'],
    ] as const;
    for (const [section, older, newer] of pairs) {
      expect(await order(['--section', section], older, newer)).toBe(true);
      expect(await order(['--section', section, '--newest-first'], newer, older)).toBe(true);
      expect(await order([], older, newer)).toBe(true);
      expect(await order(['--newest-first'], newer, older)).toBe(true);
    }
  });

  it('--json prints the whole task whatever the flags', async () => {
    const whole = await ok(['tasks', 'show', task, '--json']);
    expect(await ok(['tasks', 'show', task, '--brief', '--json'])).toBe(whole);
    expect(await ok(['tasks', 'show', task, '--section', 'plan', '--newest-first', '--json'])).toBe(whole);
  });
});

describe('the checklist after tasks update', () => {
  it('is printed for every item change, numbered as it is now, and for nothing else', async () => {
    const { key: task } = await newTask(
      ...['Checklist', '--ac', 'One', '--ac', 'Two', '--dod', 'Tests pass', '--no-dod-defaults'],
    );
    const lists = async (...flags: string[]) => {
      const out = await ok(['tasks', 'update', task, ...flags]);
      const at = out.indexOf('\nAcceptance criteria');
      return at === -1 ? null : out.slice(at).match(/^ {2}\[.\] .*$/gm);
    };
    const reason = ['--reason', 'Not needed'];
    expect(await lists('--ac', 'Three')).toEqual([
      ...['  [ ] 1  One', '  [ ] 2  Two', '  [ ] 3  Three', '  [ ] 1  Tests pass'],
    ]);
    expect((await lists('--check-ac', '1'))?.[0]).toBe('  [x] 1  One');
    expect((await lists('--uncheck-ac', '1'))?.[0]).toBe('  [ ] 1  One');
    expect((await lists('--waive-ac', '2', ...reason))?.[1]).toBe('  [~] 2  Two');
    expect((await lists('--unwaive-ac', '2'))?.[1]).toBe('  [ ] 2  Two');
    expect(await lists('--remove-ac', '1')).toEqual([
      ...['  [ ] 1  Two', '  [ ] 2  Three', '  [ ] 1  Tests pass'],
    ]);
    expect((await lists('--dod', 'Docs'))?.slice(2)).toEqual(['  [ ] 1  Tests pass', '  [ ] 2  Docs']);
    expect((await lists('--check-dod', '2'))?.[3]).toBe('  [x] 2  Docs');
    expect((await lists('--uncheck-dod', '2'))?.[3]).toBe('  [ ] 2  Docs');
    expect((await lists('--waive-dod', '1', ...reason))?.[2]).toBe('  [~] 1  Tests pass');
    expect((await lists('--unwaive-dod', '1'))?.[2]).toBe('  [ ] 1  Tests pass');
    expect((await lists('--remove-dod', '1'))?.slice(2)).toEqual(['  [ ] 1  Docs']);

    expect(await lists('--priority', 'low')).toBeNull();
    expect(await lists('--notes', 'Only a note')).toBeNull();
    // --json is the task and nothing around it.
    expect((await json('tasks.update', ['tasks', 'update', task, '--check-ac', '1'])).key).toBe(task);
  });
});

describe('search', () => {
  let payKey: string;
  let webKey: string;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'zamu-cli-m10-'));
    payKey = (await newTask('Rotate backups', '--description', 'The kopia password expires.')).key;
    webKey = (await json('tasks.create', ['tasks', 'create', 'Kopia status page', '--project', 'WEB'])).key;
    await rm(home, { recursive: true, force: true });
  });

  const found = async (...args: string[]) =>
    (await json('tasks.list', args)).items.map((item) => item.key).sort();

  it('finds text in titles, descriptions and keys, everywhere or in one project', async () => {
    expect(await found('tasks', 'list', '--search', 'KOPIA')).toEqual([payKey, webKey].sort());
    expect(await found('tasks', 'list', '--search', 'kopia', '--project', 'PAY')).toEqual([payKey]);
    expect(await found('tasks', 'list', '--search', 'kopia password')).toEqual([payKey]);
    expect(await found('tasks', 'list', '--search', webKey.toLowerCase())).toContain(webKey);
    const out = await ok(['tasks', 'list', '--search', 'kopia']);
    expect(out).toContain('Rotate backups');
    expect(out).toContain('Kopia status page');
  });

  it('zamu search runs as zamu tasks list --search', async () => {
    const list = ['tasks', 'list', '--search'];
    expect(await ok(['search', 'kopia'])).toBe(await ok([...list, 'kopia']));
    expect(await ok(['search', 'kopia', 'password'])).toBe(await ok([...list, 'kopia password']));
    const flags = ['--project', 'WEB', '--status', 'todo', '--limit', '1', '--json'];
    expect(await ok(['search', 'kopia', ...flags])).toBe(await ok([...list, 'kopia', ...flags]));
    const page = await json('tasks.list', ['search', 'kopia', '--limit', '1']);
    expect(await ok(['search', 'kopia', '--limit', '1', '--cursor', page.nextCursor as string])).toContain(
      '1 shown',
    );
  });

  it('says where it looked when nothing matched', async () => {
    expect(await ok(['search', 'nowhere'])).toBe(
      'No tasks match "nowhere" in any project you can read in this workspace.\n' +
        '  Archived tasks are left out: add --archived include.\n',
    );
    expect(await ok(['tasks', 'list', '--search', 'not there', '--project', 'pay,WEB', '--mine'])).toBe(
      'No tasks match "not there" in PAY, WEB with the other filters you gave.\n' +
        '  Leave --project out to search every project you can read.\n' +
        '  Archived tasks are left out: add --archived include.\n' +
        '  The text is matched as one phrase: try a single word of it as well.\n',
    );
    expect(await ok(['search', 'nowhere', '--archived', 'include'])).toBe(
      'No tasks match "nowhere" in any project you can read in this workspace.\n',
    );
    // Without a search the line stays as it was.
    expect(await ok(['tasks', 'list', '--project', 'PAY', '--milestone', 'none', '--due', 'overdue'])).toBe(
      'No tasks in PAY match.\n',
    );
  });

  it('refuses one character before any request, and a server that ignores the filter', async () => {
    const { requests, fetch } = recording();
    const short = await zamu(['search', 'k'], { fetch });
    expect(short).toMatchObject({ code: 1, stdout: '' });
    expect(short.stderr).toContain('Search for 2 characters or more');
    expect(requests).toEqual([]);

    const old: FetchLike = async (request) => {
      const body = (await (await handle(request)).json()) as { items?: { drift?: unknown }[] };
      for (const item of body.items ?? []) delete item.drift;
      return Response.json(body);
    };
    const ignored = await zamu(['search', 'kopia'], { fetch: old });
    expect(ignored).toMatchObject({ code: 5, stdout: '' });
    expect(ignored.stderr).toBe('zamu: --search needs Zamu 0.16 or newer on the server.\n');
    expect((await zamu(['tasks', 'list', '--project', 'PAY'], { fetch: old })).code).toBe(0);
  });
});

describe('tasks list --drift and the hint after tasks update', () => {
  const keys = {} as { settled: string; todo: string; backlog: string; quiet: string };

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'zamu-cli-m10-'));
    const two = ['--ac', 'One', '--ac', 'Two', '--no-dod-defaults'];
    keys.settled = (await newTask('Drift settled', ...two, '--status', 'in_progress')).key;
    keys.todo = (await newTask('Drift todo', ...two)).key;
    keys.backlog = (await newTask('Drift backlog', ...two, '--status', 'backlog')).key;
    keys.quiet = (await newTask('Drift quiet', ...two, '--status', 'in_progress')).key;
    await ok(['tasks', 'update', keys.settled, '--check-ac', '1,2']);
    await ok(['tasks', 'update', keys.todo, '--check-ac', '1']);
    await ok(['tasks', 'update', keys.backlog, '--check-ac', '1']);
    await database.pool.query(
      "update task set updated_at = now() - interval '12 days 3 hours' where title = 'Drift quiet'",
    );
    await rm(home, { recursive: true, force: true });
  });

  const reasons = async (...args: string[]) => {
    const out = await ok(['tasks', 'list', '--project', 'PAY', ...args]);
    const [header = '', ...rows] = out.split('\n');
    const at = header.indexOf('DRIFT');
    expect(at).toBeGreaterThan(0);
    return rows
      .filter((row) => row.startsWith('PAY-'))
      .map((row) => [row.split(' ')[0], row.slice(at).split('  ')[0]]);
  };

  it('lists the open tasks of every kind with the reason on each row', async () => {
    const rows = await reasons('--drift');
    expect(rows).toEqual(
      expect.arrayContaining([
        [keys.settled, 'all items settled'],
        [keys.todo, 'started, still Todo'],
        [keys.backlog, 'started, still Backlog'],
        [keys.quiet, 'quiet 12 d'],
      ]),
    );
    for (const [, reason] of rows) expect(reason).toMatch(/^(all items settled|started, still|quiet \d+ d)/);
    expect(await reasons('--drift', 'any')).toEqual(rows);
    expect(await ok(['tasks', 'list', '--project', 'PAY'])).not.toContain('DRIFT');
  });

  it('one kind or several narrow it, and --json carries the kind', async () => {
    const kinds = async (...args: string[]) => {
      const { items } = await json('tasks.list', ['tasks', 'list', '--project', 'PAY', ...args]);
      return new Map(items.map((item) => [item.key, item.drift?.kind]));
    };
    const started = await kinds('--drift', 'started');
    expect(started.get(keys.todo)).toBe('started');
    expect(new Set(started.values())).toEqual(new Set(['started']));
    const both = await kinds('--drift', 'settled,quiet');
    expect(both).toEqual(await kinds('--drift', 'settled', '--drift', 'quiet'));
    expect([both.get(keys.settled), both.get(keys.quiet)]).toEqual(['settled', 'quiet']);
    expect(both.has(keys.todo)).toBe(false);
    const wrong = await zamu(['tasks', 'list', '--drift', 'late']);
    expect(wrong.code).toBe(1);
    expect(wrong.stderr).toContain('drift: Use any, settled, started, quiet');
  });

  const hints = async (...args: string[]) =>
    (await ok(['tasks', 'update', ...args])).split('\n').filter((line) => line.startsWith('Hint:'));

  it('prints one hint when an update leaves every item settled, or checks one before the start', async () => {
    const { key: task } = await newTask(
      ...['Hints', '--ac', 'One', '--ac', 'Two', '--dod', 'Tests', '--no-dod-defaults'],
    );
    const settled = `Hint: every item of ${task} is settled. Move it to In review with --status in_review.`;
    const still = (status: string) =>
      `Hint: ${task} is still ${status}. Add --status in_progress when you start it.`;
    expect(await hints(task, '--ac', 'Three')).toEqual([]);
    expect(await hints(task, '--waive-ac', '3', '--reason', 'Not needed')).toEqual([]);
    expect(await hints(task, '--check-ac', '1')).toEqual([still('Todo')]);
    expect(await hints(task, '--uncheck-ac', '1', '--status', 'backlog')).toEqual([]);
    expect(await hints(task, '--check-dod', '1')).toEqual([still('Backlog')]);
    // Settled wins over still Backlog.
    expect(await hints(task, '--check-ac', '1,2')).toEqual([settled]);
    expect(await hints(task, '--uncheck-ac', '2', '--status', 'in_progress')).toEqual([]);
    expect(await hints(task, '--priority', 'low')).toEqual([]);
    expect(await hints(task, '--uncheck-ac', '1')).toEqual([]);
    expect(await hints(task, '--check-ac', '1')).toEqual([]);
    expect(await hints(task, '--waive-ac', '2', '--reason', 'Not needed')).toEqual([settled]);
    expect(await hints(task, '--priority', 'high')).toEqual([]);

    const out = await ok(['tasks', 'update', task, '--check-ac', '2', '--notes', 'Done']);
    expect(out).toMatch(/\nAdded note [0-9a-f-]{36}\n\nHint: every item of PAY-\d+ is settled\. [^\n]+\n$/);
    const data = await zamu(['tasks', 'update', task, '--uncheck-ac', '2', '--check-ac', '1', '--json']);
    expect(data.stdout).not.toContain('Hint:');

    expect(await hints(task, '--check-ac', '2', '--status', 'in_review')).toEqual([]);
  });

  it('prints none for a task of a mirrored project', async () => {
    // Backlog.md owns its items, so the update itself is refused; a server that allowed it gets no hint.
    const locked: FetchLike = async (request) => {
      const response = await handle(request);
      if (request.method !== 'PATCH') return response;
      return Response.json({ ...((await response.json()) as object), locked: ['status', 'criteria'] });
    };
    const out = await ok(['tasks', 'update', keys.todo, '--check-ac', '1'], { fetch: locked });
    expect(out).toContain('Updated ');
    expect(out).not.toContain('Hint:');
  });
});

describe('tasks create --from', () => {
  const create = ['tasks', 'create', '--from'];
  const PLAN = {
    project: 'PAY',
    tasks: [
      {
        ...{ ref: 'ledger', title: 'Batch ledger', priority: 'High', status: 'In progress' },
        ...{ milestone: 'batch plan', wave: 1, labels: ['core'], assignee: 'CLAUDE-dev' },
        criteria: ['Entries balance'],
      },
      { ref: 'screens', title: 'Batch screens', milestone: 'Batch plan', wave: 'W2', blockedBy: ['ledger'] },
      { title: 'Batch empty state', parent: 'screens', assignee: 'me', doneItems: ['Screenshot'] },
    ],
  };
  const stdin = (value: unknown) => ({ stdin: JSON.stringify(value) });
  const titles = async () =>
    (await json('tasks.list', ['tasks', 'list', '--limit', '200'])).items.map((item) => item.title).sort();

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'zamu-cli-m10-'));
    await ok(['milestones', 'create', 'Batch plan', '--project', 'PAY']);
    await ok(['waves', 'add', 'Batch plan', 'Ledger', '--project', 'PAY']);
    await ok(['waves', 'add', 'Batch plan', 'Screens', '--project', 'PAY']);
    await rm(home, { recursive: true, force: true });
  });

  it('creates the tasks of a file and lists ref and key in file order', async () => {
    await writeFile(join(home, 'tasks.json'), JSON.stringify(PLAN));
    const out = await ok([...create, 'tasks.json']);
    const rows = out.match(/^(\S+) +(PAY-\d+) +(.+)$/gm)?.map((row) => row.split(/ {2,}/)) ?? [];
    expect(out.split('\n')[0]).toBe('Created 3 tasks in PAY.');
    expect(out.split('\n')[1]).toMatch(/^REF +KEY +TITLE$/);
    expect(rows.map(([ref, , title]) => [ref, title])).toEqual([
      ['ledger', 'Batch ledger'],
      ['screens', 'Batch screens'],
      ['-', 'Batch empty state'],
    ]);
    const [ledger, screens, empty] = rows.map(([, taskKey]) => taskKey as string);
    const show = async (task: string | undefined) =>
      (await json('tasks.show', ['tasks', 'show', task as string])).task;
    expect(await show(ledger)).toMatchObject({
      ...{ status: 'in_progress', priority: 'high', assignee: { name: 'claude-dev' } },
      ...{ wave: { number: 1 }, criteria: [{ text: 'Entries balance' }], labels: [{ name: 'core' }] },
    });
    expect(await show(screens)).toMatchObject({ wave: { number: 2 }, blockedBy: [{ key: ledger }] });
    expect(await show(empty)).toMatchObject({
      ...{ parent: { key: screens }, assignee: { name: 'claude-dev' } },
      doneItems: expect.arrayContaining([expect.objectContaining({ text: 'Screenshot' })]),
    });
  });

  it('reads stdin, takes the project like a single create, and prints JSON', async () => {
    const tasks = [{ title: 'From stdin' }];
    const flag = await json('tasks.batch', [...create, '-', '--project', 'web'], stdin({ tasks }));
    expect(flag).toEqual({
      ...{ project: 'WEB', dryRun: false },
      tasks: [{ ref: null, key: expect.stringMatching(/^WEB-\d+$/), title: 'From stdin' }],
    });
    // The same project twice, in any case, is no conflict.
    await ok([...create, '-', '--project', 'web', '--dry-run'], stdin({ project: 'WEB', tasks }));
    await writeFile(join(home, '.zamu.json'), JSON.stringify({ project: 'WEB' }));
    expect((await json('tasks.batch', [...create, '-'], stdin({ tasks }))).project).toBe('WEB');
    // The file wins over the folder's project.
    const own = await json('tasks.batch', [...create, '-'], stdin({ project: 'pay', tasks }));
    expect(own.tasks[0]?.key).toMatch(/^PAY-/);
  });

  it('--dry-run checks the file, creates nothing and needs no server', async () => {
    const { requests, fetch } = recording();
    const before = await titles();
    const out = await ok([...create, '-', '--dry-run'], { ...stdin(PLAN), fetch });
    expect(out).toContain('The file on stdin is valid: 3 tasks for PAY. Nothing was created.\n');
    expect(out).toMatch(/\nREF +TITLE\nledger +Batch ledger\n/);
    const data = await json('tasks.batch', [...create, '-', '--dry-run'], { ...stdin(PLAN), fetch });
    expect(data).toEqual({
      ...{ project: 'PAY', dryRun: true },
      tasks: [
        { ref: 'ledger', key: null, title: 'Batch ledger' },
        { ref: 'screens', key: null, title: 'Batch screens' },
        { ref: null, key: null, title: 'Batch empty state' },
      ],
    });
    expect(requests).toEqual([]);
    expect(await titles()).toEqual(before);
  });

  it('names the entry, its title and the field of everything wrong in the file, without a request', async () => {
    const { requests, fetch } = recording();
    const refused = async (tasks: unknown, ...flags: string[]) => {
      const result = await zamu([...create, '-', ...flags], { ...stdin({ project: 'PAY', tasks }), fetch });
      expect(result.code).toBe(1);
      return result;
    };
    const shape = [
      { title: 'One', criteria: ['Fine', ''] },
      { title: 'Two', asignee: 'me' },
      { title: '' },
      { title: 'Four', priority: 'huge' },
    ];
    const { stderr } = await refused(shape);
    expect(stderr.split('\n').slice(0, 4)).toEqual([
      'zamu: The file on stdin has 4 problems. Nothing was created.',
      '  Task 1 "One", criteria 2: Write the item first',
      '  Task 2 "Two": Unrecognized key: "asignee"',
      '  Task 3, title: Title is required',
    ]);
    expect(stderr).toContain('\n  Task 4 "Four", priority: ');

    const between = [
      { ref: 'a', title: 'One' },
      { ref: 'a', title: 'Two', parent: 'b' },
      { title: 'Three', wave: 2 },
    ];
    for (const flags of [[], ['--dry-run']]) {
      expect((await refused(between, ...flags)).stderr).toBe(
        'zamu: The file on stdin has 3 problems. Nothing was created.\n' +
          '  Task 2 "Two", ref: The ref a is used by task 1 too\n' +
          '  Task 2 "Two", parent: No task in the file has the ref b, and it is not a task key\n' +
          '  Task 3 "Three", wave: Name the milestone of the wave too, or use the wave id\n',
      );
    }
    const envelope = parseCliOutput(JSON.parse((await refused(between, '--json')).stdout), 'error');
    expect(envelope.data.issues?.map((issue) => issue.path)).toEqual([
      ...['tasks[1].ref', 'tasks[1].parent', 'tasks[2].wave'],
    ]);
    const many = Array.from({ length: 101 }, (_, i) => ({ title: `Task ${i}` }));
    expect((await refused(many)).stderr).toContain('tasks: Create 100 tasks or fewer at once');
    expect((await refused([])).stderr).toContain('tasks: Add at least one task');
    expect(requests).toEqual([]);
  });

  it('names the entry of a refusal by the server, and creates nothing', async () => {
    const before = await titles();
    const refused = async (tasks: unknown[], code = 1) => {
      const result = await zamu(
        [...create, '-'],
        stdin({ project: 'PAY', tasks: [{ title: 'Fine' }, ...tasks] }),
      );
      expect(result.code, result.stderr).toBe(code);
      expect(result.stderr.split('\n')[0]).toBe('zamu: The file on stdin was refused. Nothing was created.');
      expect(result.stderr).not.toContain('tasks[');
      return result.stderr.split('\n').slice(1);
    };
    expect((await refused([{ title: 'Bad parent', parent: 'PAY-9999' }]))[0]).toBe(
      '  Task 2 "Bad parent", parent: Task PAY-9999 not found',
    );
    expect((await refused([{ title: 'No such plan', milestone: 'Nope' }]))[0]).toMatch(
      /^ {2}Task 2 "No such plan", milestone: No milestone Nope in PAY, which has /,
    );
    const locked = await refused([
      { title: 'Too early', milestone: 'Batch plan', wave: 2, status: 'in_progress' },
    ]);
    expect(locked[0]).toMatch(/^ {2}Task 2 "Too early", status: .* is in W2 · Screens, which is locked/);
    expect(locked.slice(1, 3)).toEqual([
      '  The waves and their gates: zamu milestones show "Batch plan" --project PAY',
      '  Leave its status out: the task then waits in Todo for its wave.',
    ]);
    expect((await refused([{ title: 'Whose', assignee: 'nobody' }], 3)).slice(0, 2)).toEqual([
      '  Task 2 "Whose", assignee: No workspace member named "nobody".',
      expect.stringMatching(/^ {2}Members: .*claude-dev/),
    ]);
    expect(await titles()).toEqual(before);
  });

  it('refuses what cannot go together, and a file it cannot read, before any request', async () => {
    const { requests, fetch } = recording();
    const error = async (args: string[], options: RunOptions = {}) => {
      const result = await zamu(args, { ...options, fetch });
      expect(result.code).toBe(1);
      return result.stderr.split('\n')[0];
    };
    expect(await error([...create, 'x.json', 'Title', '--add-label', 'ui', '--no-dod-defaults'])).toBe(
      "zamu: --from reads every task from the file, so it can't go with a title, --no-dod-defaults, --label.",
    );
    expect(await error([...create, '-', '--project', 'WEB'], stdin(PLAN))).toBe(
      'zamu: The file on stdin is for project PAY, and --project says WEB. Use one of them.',
    );
    expect(await error(['tasks', 'create', 'Title', '--dry-run'])).toBe(
      'zamu: --dry-run goes with --from FILE.',
    );
    expect(await error([...create, 'missing.json'])).toBe('zamu: Cannot read missing.json: no such file.');
    expect(await error([...create, '-'], { stdin: '{ "tasks": [' })).toMatch(
      /^zamu: The file on stdin is not valid JSON: /,
    );
    expect(await error([...create, '-'], { stdin: '[]' })).toBe(
      'zamu: The file on stdin is not a JSON object.',
    );
    expect(requests).toEqual([]);
  });

  it('never waits in the offline queue', async () => {
    const input = stdin({ project: 'PAY', tasks: [{ title: 'Not now' }] });
    const failing = (cause: Error): FetchLike => {
      return () => Promise.reject(new TypeError('fetch failed', { cause }));
    };
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' });
    const down = await zamu([...create, '-'], { ...input, fetch: failing(refused) });
    expect(down.code).toBe(5);
    expect(down.stderr).toBe(
      `zamu: Could not reach ${URL}: connect ECONNREFUSED 10.0.0.1:443\n` +
        '  Nothing was created. A file of tasks never waits in the offline queue: run this again once the ' +
        'server answers.\n',
    );
    // The connection broke after the request left: the tasks may exist.
    const cut = await zamu([...create, '-'], { ...input, fetch: failing(new Error('socket hang up')) });
    expect(cut.code).toBe(5);
    expect(cut.stderr).toContain('the server may have created the tasks all the same');
    expect(cut.stderr).toContain('zamu tasks list --project PAY --sort created');
    // A name is looked up first, and that fails before anything is sent.
    const named = await zamu([...create, '-'], {
      ...stdin(PLAN),
      fetch: failing(new Error('socket hang up')),
    });
    expect(named.stderr).toContain('Nothing was created. A file of tasks never waits');
    expect(await ok(['queue'])).toBe('Nothing queued.\n');
  });
});

describe('the guides of M10', () => {
  /** The JSON example in a guide: from the first line that opens an object, the lines that parse. */
  const example = (guide: string): string => {
    const lines = guide.split('\n');
    const start = lines.findIndex((line) => /^ +\{/.test(line));
    for (let end = start + 1; end <= lines.length; end++) {
      const text = lines.slice(start, end).join('\n');
      try {
        JSON.parse(text);
        return text;
      } catch {}
    }
    throw new Error('The guide shows no JSON example');
  };

  it.each(['creating', 'planning'] as const)('%s shows a batch file that --from accepts', async (topic) => {
    expect(INSTRUCTIONS[topic]).toContain('zamu tasks create --from tasks.json');
    const data = await json('tasks.batch', ['tasks', 'create', '--from', '-', '--dry-run'], {
      stdin: example(INSTRUCTIONS[topic]),
    });
    expect(data.project).toBe('PAY');
    expect(data.tasks.length).toBeGreaterThan(1);
  });

  it('name search, --brief, --drift and the hints where they help', () => {
    const { overview, creating, working, finishing, planning } = INSTRUCTIONS;
    expect(creating).toMatch(/1\. Search first\.[^\n]*\n {5}zamu tasks list --search "failed payout"\n/);
    expect(overview).toContain('zamu search "failed payout"');
    expect(working).toContain('zamu tasks show KEY --brief');
    expect(finishing).toContain('zamu tasks show KEY --brief');
    for (const guide of [working, finishing]) {
      expect(guide).toContain('zamu tasks list --mine --drift');
      expect(guide).toContain('KEY is still Todo');
      expect(guide).toContain(
        'Hint: every item of KEY is settled. Move it to In review with --status in_review.',
      );
    }
    expect(planning).toContain('"milestone": "Payouts v2", "wave": 1');
  });
});
