// Command tree and the run loop. main() never exits the process: it returns the exit code, so tests
// can run any command in-process with a fake CliIo and the API handler as fetch.
import { CLI_EXIT_QUEUED, USAGE_UNKNOWN_COMMAND, USAGE_UNKNOWN_FLAG } from '@zamu/contracts';
import { type Command, CommanderError, Option } from 'commander';
import { agents } from './commands/agents';
import { login, logout, whoami, workspaces } from './commands/auth';
import { backlogRefresh, backlogStatus } from './commands/backlog';
import { backlogExport } from './commands/backlog-export';
import { addComment, deleteComment, editComment, listComments } from './commands/comments';
import { createCycle, currentCycle, endCycle, listCycles } from './commands/cycles';
import { showDashboard } from './commands/dashboard';
import { readInbox, showInbox } from './commands/inbox';
import { instructions } from './commands/instructions';
import { createLabel, deleteLabel, listLabels, updateLabel } from './commands/labels';
import { link } from './commands/link';
import { createMilestone, listMilestones, showMilestone, updateMilestone } from './commands/milestones';
import { addNote } from './commands/notes';
import { openTask } from './commands/open';
import { linkPullRequest, unlinkPullRequest } from './commands/pr';
import { createProject, deleteProject, listProjects, showProject, updateProject } from './commands/projects';
import { dropQueueEntry, showQueue } from './commands/queue';
import { collectKeys, collectList, collectOptionalList } from './commands/shared';
import {
  archiveTasks,
  createTask,
  listTasks,
  restoreTasks,
  SHOW_SECTIONS,
  showTask,
  updateTask,
} from './commands/tasks';
import { usageEvents, usageLifecycle, usageSummary } from './commands/usage';
import { addWave, putTasksInWave, recordGate, removeWave, updateWave } from './commands/waves';
import { collectNumbers, collectTexts, waiveCollector } from './commands/work';
import { type CommandContext, createContext, keyFingerprint, reportError } from './context';
import { EXIT, toCliError, usageError } from './errors';
import { aliasFlags, ZamuCommand } from './guesses';
import type { CliIo } from './io';
import { describeFailure } from './mirrored';
import { QueuedWrite, reportQueued, withOfflineQueue } from './queue';
import type { ReportLogin } from './usage-reports';
import { loginFromFiles } from './workspace';

// The build replaces __ZAMU_CLI_VERSION__ with the release version (tsdown.config.ts); from source it is unset.
declare const __ZAMU_CLI_VERSION__: string | undefined;
const VERSION = typeof __ZAMU_CLI_VERSION__ === 'string' ? __ZAMU_CLI_VERSION__ : '0.0.0-dev';

const STATUS_HELP = 'backlog, todo, in_progress, in_review, done, canceled';
const PRIORITY_HELP = 'none, low, medium, high, urgent';
const MILESTONE_STATUS_HELP = 'planned, active, completed';
const DUE_FILTER_HELP = 'overdue, soon (open, due today to 2 days out), none, set';
const SORT_HELP =
  "priority (follows the project's priority across projects), due (soonest first), updated, created " +
  '(newest first) or manual (board order)';
const LABEL_HELP = 'label name; repeatable or comma-separated, missing labels are created';
const BLOCKER_HELP = 'task key of the same project it waits on; repeatable or comma-separated';
const COLOR_HELP = 'palette colour, 1 to 9';
const PROJECT_HELP =
  "project key, e.g. PAY (default: ZAMU_PROJECT, .zamu.json or this clone's linked project)";
const TASK_KEY_HELP = 'e.g. PAY-142, a subtask key like PAY-786.1, or a Backlog.md id like BACK-786.1';
const ITEM_NUMBER_HELP = 'number from zamu tasks show; repeatable or comma-separated';
const TASK_PROJECT_HELP =
  "project to look a Backlog.md id up in (default: ZAMU_PROJECT, .zamu.json or this clone's linked project)";
const MILESTONE_ARG_HELP = 'milestone id, or its name (case-insensitive) with --project';
const MILESTONE_PROJECT_HELP = "project to find the milestone name in (default: this clone's)";
const SINCE_HELP =
  'a day count such as 30d, a date (its start in UTC) or a time such as 2026-12-01T09:00:00Z';
const UNTIL_HELP = 'end of the window, not included: a date (its start in UTC) or a time';
const WAVE_ARG_HELP = 'wave number (3 or W3) or name (case-insensitive)';

/** True when --json appears before a `--` separator. */
function wantsJson(argv: readonly string[]): boolean {
  const end = argv.indexOf('--');
  return (end === -1 ? argv : argv.slice(0, end)).includes('--json');
}

export function buildProgram(context: CommandContext): ZamuCommand {
  const { io } = context;
  const program = new ZamuCommand('zamu');

  // Settings set here are copied to every subcommand created afterwards.
  program
    .description('Command-line client for Zamu. Every command takes --json.')
    .version(VERSION, '-v, --version')
    .option(
      '--workspace <slug>',
      "workspace of the stored login to use (slug or id; default: this clone's, else the default login)",
    )
    .exitOverride()
    // Every subcommand's help lists --workspace under "Global Options".
    .configureHelp({ showGlobalOptions: true })
    .showHelpAfterError(context.json ? false : '(add --help for usage)')
    .configureOutput({
      writeOut: (text) => io.stdout(text),
      writeErr: (text) => io.stderr(text),
      // With --json the error goes to stdout as zamu.v1.error instead.
      outputError: (text, write) => {
        if (!context.json) write(text);
      },
      getOutHelpWidth: () => io.columns ?? 100,
      getErrHelpWidth: () => io.columns ?? 100,
      getOutHasColors: () => false,
      getErrHasColors: () => false,
    })
    .hook('preAction', () => {
      const flag = program.opts<{ workspace?: string }>().workspace;
      if (flag !== undefined) context.workspaceFlag = flag;
    })
    .addHelpText(
      'after',
      `
Credentials: zamu login stores one login per server and workspace in
$XDG_CONFIG_HOME/zamu/config.json (~/.config/zamu/config.json); zamu workspaces lists them. A command
uses --workspace, then ZAMU_KEY (with ZAMU_URL), then the login for this clone's git remote (the one
whose workspace links it, or has the project of .zamu.json), then the default login.

Project: commands that need one take --project, then ZAMU_PROJECT, then the nearest .zamu.json, then
the project linked to this clone's git remote (zamu link). zamu whoami shows which one applies here.

Tasks: a task key is PAY-142, or PAY-786.1 for a subtask. In a project mirrored from Backlog.md, its
Backlog.md id (BACK-786.1) works too, and the fields Backlog.md owns change in the files, not here.
Subtasks, blockers and parents are tasks of the same project; subtasks go one level deep.

Labels: per project, by name (case-insensitive). zamu tasks create and update create missing ones.

Work record: acceptance criteria (--ac), done items (--dod), the plan and the final summary change
through zamu tasks create and update, with the flag names of the Backlog.md CLI. zamu notes add writes
a work note. zamu instructions explains how agents work on a task.

Pull requests: a request links to the tasks started on its branch, to the tasks on a "Closes: PAY-12"
line of its description, and to tasks linked with zamu pr link. Opening it moves them to In review; a
merge into the default branch moves them to Done when the project closes on merge.

Archive: archived tasks are left out of lists and refuse every write until zamu tasks restore. A task
can wait until a day: zamu tasks update KEY --check-again YYYY-MM-DD --reason "...".

Inbox: zamu inbox lists your unread notifications in the workspace (mentions, assignments, reviews
that wait on you, agents finishing work for you, check-again days and due dates); zamu inbox read
marks them read. zamu open KEY opens a task in the desktop app when it is installed, else the browser.

Waves: a milestone's tasks can run in waves, each with a gate. A wave stays locked until every gate
before it has passed: agents can't start its tasks, people get a warning. zamu milestones show lists
the waves, their gates and tasks, and what comes next; zamu waves records gate results.

Offline queue: when the server doesn't answer within 5 seconds, writes on an existing task are
queued in $XDG_STATE_HOME/zamu/queue.json (~/.local/state/zamu): checking, unchecking, waiving and
unwaiving items, a status change, a check-again day, a wave change, a note, a comment, archiving,
restoring, and linking or unlinking a request. The next command that reaches the server sends them.
zamu queue lists them; zamu queue drop ID removes one.

Exit codes: 0 ok, 1 usage or rejected input (OPEN_ITEMS: an agent moved a task with open items;
TASK_ARCHIVED: restore the task first; WAVE_LOCKED: an agent started a task in a locked wave;
GATE_TASKS_OPEN: a gate can't pass while its wave has open tasks), 2 auth, 3 not found, 4 forbidden,
5 server (unreachable, and nothing queued), 6 Backlog.md conflict, 7 queued (the server didn't answer;
the write waits in the offline queue), 8 the Backlog.md copy is behind (only zamu backlog export --check).`,
    );

  // Under "Options:", also in the help of a command that groups its other flags under headings.
  const leaf = (command: Command) =>
    command.optionsGroup('Options:').option('--json', 'print the versioned JSON result (zamu.v1.*)');

  leaf(
    program
      .command('login')
      .description('check an API key against the server and store it')
      .requiredOption('--key <key>', 'API key (zamu_live_...); "-" reads it from stdin')
      .option(
        '--url <server>',
        "server URL (default: ZAMU_URL, the default login's server, or http://localhost:3000)",
      )
      .option('--default', 'make it the default login (the first login always is)'),
  ).action((options: { key: string; url?: string; default?: boolean }) => login(context, options));

  leaf(
    program
      .command('logout')
      .description('remove the login used here, the one --workspace names, or every login with --all')
      .option('--all', 'remove every stored login'),
  ).action((options: { all?: boolean }) => logout(context, options));

  leaf(
    program
      .command('workspaces')
      .description('list the stored logins and which one applies here, or change the default')
      .option('--default <slug>', 'make the login for this workspace (slug or id) the default'),
  ).action((options: { default?: string }) => workspaces(context, options));

  leaf(
    program
      .command('whoami')
      .description('show the user, workspace, key scope, the login and the project used here'),
  ).action(() => whoami(context));

  leaf(
    program
      .command('link')
      .description("link a project to this clone's git remote, so zamu picks it in every clone")
      .option('--project <KEY>', 'project to link (default: ZAMU_PROJECT or .zamu.json)')
      .option('--force', 'replace a different repository already linked to the project')
      .option('--clear', "unlink the project's repository (default project: this clone's)")
      .option('--file', 'write .zamu.json at the repository root instead of linking on the server')
      .option('--here', 'with --file: write .zamu.json in this folder (monorepo subprojects)'),
  ).action((options) => link(context, options));

  leaf(
    program
      .command('agents')
      .description(
        'write a short zamu block into AGENTS.md (or CLAUDE.md) between two markers; on a project owned by ' +
          'Zamu it also replaces the Backlog.md guidelines block with one line',
      )
      .option('--file <path>', 'file to write (default: AGENTS.md, else CLAUDE.md, at the repository root)')
      .option('--project <KEY>', "project to name in the instructions (default: this clone's)")
      .option('--print', 'print the instructions instead of writing a file'),
  ).action((options) => agents(context, options));

  leaf(
    program
      .command('instructions')
      .description('print how to work on tasks with zamu: the overview, or a guide for one step')
      .argument('[topic]', 'overview (default), creating, working, finishing, planning or checking'),
  ).action((topic: string | undefined) => instructions(context, topic));

  leaf(
    program
      .command('dashboard')
      .description(
        'what needs you now across every project: in review, mentions, stalled work and deadlines; ' +
          'then projects and agents',
      )
      .option('--everyone', 'the whole workspace instead of your tasks, your agents and mentions of you'),
  ).action((options: { everyone?: boolean }) => showDashboard(context, options));

  const inbox = program
    .command('inbox')
    .description(
      'list your unread notifications in this workspace, newest first (--all: read ones too): mentions, ' +
        'assignments, reviews, agents finishing work for you, check-again days and due dates',
    )
    .option('--all', 'read notifications too (default: only unread)')
    .option('--limit <n>', 'notifications per page, 1 to 100 (default 50)')
    .option('--cursor <cursor>', 'next page, from the previous result');
  leaf(inbox).action((options: { all?: boolean; limit?: string; cursor?: string }) =>
    showInbox(context, options),
  );
  // In `zamu inbox read --all`, commander hands --all to inbox, which has one too: read takes it from there.
  leaf(
    inbox
      .command('read')
      .description('mark notifications read, by id or every unread one with --all')
      .argument('[ID...]', 'notification id from zamu inbox')
      .option('--all', 'every unread notification there is now'),
  ).action((ids: string[], options: { all?: boolean }) =>
    readInbox(context, ids, { all: options.all ?? inbox.opts<{ all?: boolean }>().all }),
  );

  leaf(
    program
      .command('open')
      .description("open a task's page: in the desktop app when it is installed, else in the browser")
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .option('--browser', 'open it in the browser even when the desktop app is installed')
      .option('--print', 'only print the web address; open nothing')
      .option('--project <KEY>', TASK_PROJECT_HELP),
  ).action((key: string, options: { browser?: boolean; print?: boolean; project?: string }) =>
    openTask(context, key, options),
  );

  const projects = program
    .command('projects')
    .description('list, show, create and delete projects, and set their priority');
  leaf(
    projects
      .command('list')
      .description('list projects with their priority and open task counts, high priority first'),
  ).action(() => listProjects(context));

  leaf(
    projects
      .command('show')
      .aliases(['view', 'get'])
      .description(
        'show a project: its priority, open tasks, the repository (how Zamu reads its requests, close on ' +
          'merge, the webhook and the hourly check) and the archive setting',
      )
      .argument(
        '[KEY]',
        "project key, e.g. PAY (default: ZAMU_PROJECT, .zamu.json or this clone's linked project)",
      ),
  ).action((key: string | undefined) => showProject(context, key));

  leaf(
    projects
      .command('create')
      .description(
        'create a project, and print what zamu projects show prints and where its webhook goes; needs a ' +
          'key with write access to all projects, and never waits in the offline queue',
      )
      .argument('<KEY>', 'project key, e.g. PAY: the first part of its task keys, unique in the workspace')
      .argument('<name...>', 'project name (quote it, or pass the words)')
      .option('--description <text>', 'what the project is for; "-" reads it from stdin')
      .option('--repository <url>', 'link this git repository, e.g. https://github.com/northwind/payments')
      .option('--link', "link this clone's git remote instead, as zamu link does")
      .option('--agents', 'write the zamu block into AGENTS.md (or CLAUDE.md), as zamu agents does'),
  ).action((key: string, name: string[], options) => createProject(context, key, name, options));

  leaf(
    projects
      .command('update')
      .description(
        "set a project's priority, and print what zamu projects show prints; only for the key of an owner " +
          'or admin (the server refuses agents and members), and never waits in the offline queue',
      )
      .argument('<KEY>', 'project key, e.g. PAY')
      .requiredOption(
        '--priority <level>',
        'high, normal or low: tasks of higher projects come first on Home and in lists of several projects',
      ),
  ).action((key: string, options: { priority: string }) => updateProject(context, key, options));

  leaf(
    projects
      .command('delete')
      .description(
        'delete a project with its tasks, comments, history, milestones, cycles and Backlog.md mirror; ' +
          'cannot be undone (owners and admins)',
      )
      .argument('<KEY>', 'project key, e.g. PAY')
      .option('--confirm <KEY>', 'the project key again; nothing is deleted without it'),
  ).action((key: string, options: { confirm?: string }) => deleteProject(context, key, options));

  const tasks = program
    .command('tasks')
    .alias('task')
    .description('list, show, create, update, archive and restore tasks');
  // --waive-ac, --waive-dod and --reason share one list, so a reason pairs with the waives before it.
  const waives = waiveCollector();
  leaf(
    tasks
      .command('list')
      .description('list tasks of one or more projects, or of every project you can read')
      .option(
        '--project <KEY>',
        'project key, e.g. PAY; repeatable or comma-separated (default: every project)',
        collectKeys,
      )
      .option('--mine', 'only tasks assigned to you (same as --assignee me)')
      .option(
        '--status <status>',
        `filter by status, repeatable or comma-separated: ${STATUS_HELP}`,
        collectList,
      )
      .option('--assignee <who>', 'me, agents, or a member name, email or id')
      .option(
        '--milestone <name>',
        "milestone name (in one --project, else this clone's project) or id; none for tasks without one",
      )
      .option('--cycle <cycle>', 'cycle number, current, next, or none for tasks without one')
      .option(
        '--label <name>',
        "tasks with any of these labels, by name (in --project, else this clone's project); " +
          'repeatable or comma-separated',
        collectKeys,
      )
      .option('--due <state>', `due date: ${DUE_FILTER_HELP}`)
      .option('--blocked', 'only tasks with an open blocker')
      .option('--no-blocked', 'only tasks without an open blocker')
      .option('--top-level', 'leave subtasks out')
      .option('--parent <TASK-KEY>', 'only the subtasks of this task')
      .option('--waiting', 'only tasks waiting for their check-again day (the day is after today)')
      .option('--ready-to-check', 'only tasks whose check-again day is today or has passed')
      .option(
        '--archived <which>',
        'include: archived tasks with the rest; only: just archived tasks (default: left out)',
      )
      .option(
        '--search <text>',
        'only tasks with this text in the title, the description or the key, ignoring case; matched as ' +
          'one phrase, in every project unless --project is given',
      )
      .option(
        '--drift [kind]',
        'only open tasks whose status is out of date, with the reason: settled (every item is settled, not ' +
          'In review yet), started (an item is checked, still Backlog or Todo), quiet (In progress, ' +
          'untouched for over 7 days) or any (the default); repeatable or comma-separated',
        collectOptionalList,
      )
      .option('--sort <order>', `one order for the whole list: ${SORT_HELP} (default: status, then priority)`)
      .option('--limit <n>', 'tasks per page, 1 to 200 (default 50)')
      .option('--cursor <cursor>', 'next page, from the previous result'),
  ).action((options) => listTasks(context, options));

  leaf(
    program
      .command('search')
      .description(
        'find tasks by text in the title, the description or the key, in every project you can read; ' +
          'same as zamu tasks list --search',
      )
      .argument('<text...>', 'text to find, matched as one phrase (quote it, or pass the words)')
      .option(
        '--project <KEY>',
        'only these projects, e.g. PAY; repeatable or comma-separated (default: every project)',
        collectKeys,
      )
      .option(
        '--status <status>',
        `filter by status, repeatable or comma-separated: ${STATUS_HELP}`,
        collectList,
      )
      .option(
        '--archived <which>',
        'include: archived tasks with the rest; only: just archived tasks (default: left out)',
      )
      .option('--limit <n>', 'tasks per page, 1 to 200 (default 50)')
      .option('--cursor <cursor>', 'next page, from the previous result'),
  ).action((words: string[], options) => listTasks(context, { ...options, search: words.join(' ') }));

  // zamu tasks show, and zamu show for agents that guess the short form.
  const showCommand = (command: Command) =>
    leaf(
      command
        .argument('<TASK-KEY>', TASK_KEY_HELP)
        .option('--project <KEY>', TASK_PROJECT_HELP)
        .option(
          '--section <name>',
          `print only these sections under the title: ${SHOW_SECTIONS.join(', ')} (history is the ` +
            'changes without notes and comments); repeatable or comma-separated; --json prints everything',
          collectKeys,
        )
        .option(
          '--brief',
          'leave out the description, plan, final summary and history; --json prints everything',
        )
        .option(
          '--newest-first',
          'newest notes, comments and history first (default: oldest); --json keeps its order',
        ),
    ).action((key: string, options) => showTask(context, key, options));
  showCommand(
    tasks
      .command('show')
      .aliases(['view', 'get'])
      .description(
        'show a task with its work record (criteria, done items, plan, final summary) and its history: ' +
          'activity, comments and notes, oldest first',
      ),
  );
  showCommand(program.command('show').description('show a task; same as zamu tasks show'));

  const create = tasks
    .command('create')
    .description('create a task, or several from a JSON file with --from')
    .argument('[title...]', 'task title (quote it, or pass the words)')
    .addOption(new Option('--title <title>', 'the title as a flag').hideHelp())
    .option('--project <KEY>', PROJECT_HELP)
    .option(
      '--from <file>',
      'create up to 100 tasks from a JSON file, all or none; "-" reads it from stdin. Goes with --project ' +
        'and --dry-run only; zamu instructions creating shows the format',
    )
    .option('--dry-run', 'with --from: check the file and create nothing')
    .optionsGroup('Fields:')
    .option('--description <text>', 'Markdown description; "-" reads it from stdin')
    .option('--status <status>', `${STATUS_HELP} (default todo)`)
    .option('--priority <priority>', PRIORITY_HELP)
    .option('--assignee <who>', 'me, or a member name, email or id')
    .option('--label <name>', LABEL_HELP, collectKeys)
    .option('--due <date>', 'due date, YYYY-MM-DD')
    .optionsGroup('Relations:')
    .option('--milestone <name>', 'milestone of the project, by name or id')
    .option('--cycle <cycle>', 'cycle number, current or next')
    .option(
      '--parent <TASK-KEY>',
      "make it a subtask of this task (same project, one level); it takes the parent's assignee unless --assignee is given",
    )
    .option('--blocked-by <TASK-KEY>', BLOCKER_HELP, collectKeys)
    .optionsGroup('Work record:')
    .option('--ac <text>', 'add an acceptance criterion (one line); repeatable', collectTexts)
    .option('--dod <text>', "add a done item after the project's default ones; repeatable", collectTexts)
    .option('--no-dod-defaults', "leave the project's default done items out")
    .option('--plan <text>', 'implementation plan, Markdown; "-" reads it from stdin')
    .option(
      '--append-notes <text>',
      'add a work note to the new task; "-" reads it from stdin; repeated ones join into one note',
      collectTexts,
    );
  const update = tasks
    .command('update')
    .description(
      'change a task; send only what changes (mirrored tasks: only --cycle, and --wave within the ' +
        'milestone; the rest changes in Backlog.md)',
    )
    .argument('<TASK-KEY>', TASK_KEY_HELP)
    .option('--project <KEY>', TASK_PROJECT_HELP)
    .optionsGroup('Fields:')
    .option('--title <title>', 'new title')
    .option('--description <text>', 'new Markdown description; "-" reads it from stdin')
    .option('--status <status>', STATUS_HELP)
    .option('--priority <priority>', PRIORITY_HELP)
    .option('--assignee <who>', 'me, or a member name, email or id')
    .option('--unassign', 'remove the assignee')
    .option('--label <name>', `add a label: ${LABEL_HELP}`, collectKeys)
    .option('--remove-label <name>', 'take a label off; repeatable or comma-separated', collectKeys)
    .option('--due <date>', 'due date, YYYY-MM-DD; none clears it')
    .optionsGroup('Relations:')
    .option(
      '--milestone <name>',
      "milestone of the task's project, by name or id; none clears it (and takes it out of its wave); " +
        'with --wave, the milestone to look the wave up in',
    )
    .option(
      '--wave <wave>',
      "put it in a wave of its milestone (or --milestone's): number (3 or W3), name or id; " +
        "the task's milestone becomes the wave's",
    )
    .option('--no-wave', 'take it out of its wave (it stays in the milestone)')
    .option('--cycle <cycle>', 'cycle number, current or next; none clears it')
    .option(
      '--parent <TASK-KEY>',
      'make it a subtask of this task (same project, one level); none makes it top level',
    )
    .option('--blocked-by <TASK-KEY>', `add a blocker: ${BLOCKER_HELP}`, collectKeys)
    .option('--unblock <TASK-KEY>', 'remove a blocker; repeatable or comma-separated', collectKeys)
    .optionsGroup('Work record:')
    .option('--ac <text>', 'add an acceptance criterion at the end (one line); repeatable', collectTexts)
    .option('--check-ac <n>', `check criterion n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--uncheck-ac <n>', `uncheck criterion n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--remove-ac <n>', `remove criterion n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--waive-ac <n>', 'waive criterion n; needs --reason; repeatable', waives.waive('criterion'))
    .option('--unwaive-ac <n>', `take the waiver off criterion n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--dod <text>', 'add a done item at the end (one line); repeatable', collectTexts)
    .option('--check-dod <n>', `check done item n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--uncheck-dod <n>', `uncheck done item n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--remove-dod <n>', `remove done item n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--waive-dod <n>', 'waive done item n; needs --reason; repeatable', waives.waive('done'))
    .option('--unwaive-dod <n>', `take the waiver off done item n: ${ITEM_NUMBER_HELP}`, collectNumbers)
    .option('--plan <text>', 'implementation plan, Markdown; "-" reads it from stdin, "" clears it')
    .option('--final-summary <text>', 'final summary, Markdown; "-" reads it from stdin, "" clears it')
    .option(
      '--append-notes <text>',
      'add a work note after the update; "-" reads it from stdin; repeated ones join into one note',
      collectTexts,
    )
    .optionsGroup('Check again:')
    .option(
      '--check-again <day>',
      'look at the task again on this day, YYYY-MM-DD; needs --reason (what it waits for)',
      waives.checkAgain,
    )
    .option('--no-check-again', 'clear the check-again day', waives.noCheckAgain)
    .option(
      '--reason <text>',
      'one line: why the waived items no longer apply, or what the task waits for with --check-again; ' +
        'applies to the --waive-ac, --waive-dod and --check-again before it',
      waives.reason,
    );
  for (const command of [create, update]) {
    aliasFlags(command, '--label', '--add-label', '--labels');
    aliasFlags(command, '--description', '--body');
    aliasFlags(command, '--append-notes', '--notes');
  }
  leaf(create).action((title: string[], options) => createTask(context, title, options));
  leaf(update).action((key: string, options) => updateTask(context, key, options));

  leaf(
    tasks
      .command('archive')
      .description(
        'archive tasks in any status, all or nothing: they leave lists, boards and Home and refuse every ' +
          'write until restored (mirrored tasks follow the Backlog.md archive/tasks/ folder instead)',
      )
      .argument('<TASK-KEY...>', 'task keys, e.g. PAY-12 PAY-13 or PAY-12,PAY-13 (up to 100)'),
  ).action((keys: string[]) => archiveTasks(context, keys));

  leaf(
    tasks
      .command('restore')
      .description('take archived tasks out of the archive, all or nothing')
      .argument('<TASK-KEY...>', 'task keys, e.g. PAY-12 PAY-13 or PAY-12,PAY-13 (up to 100)'),
  ).action((keys: string[]) => restoreTasks(context, keys));

  const pr = program
    .command('pr')
    .description(
      "link pull and merge requests of the project's repository to tasks by hand, or unlink them " +
        '(requests also link from the work branch and a Closes: line)',
    );
  leaf(
    pr
      .command('link')
      .description(
        "link a request of the project's repository to a task; Zamu reads it from the host and never writes there",
      )
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .argument(
        '<url>',
        'web address of the request, e.g. https://github.com/northwind/payments/pull/482 or ' +
          'https://gitlab.example.com/northwind/payments/-/merge_requests/12',
      )
      .option('--project <KEY>', TASK_PROJECT_HELP)
      .option('--dry-run', 'show the request as it would link, and write nothing'),
  ).action((key: string, url: string, options) => linkPullRequest(context, key, url, options));

  leaf(
    pr
      .command('unlink')
      .description(
        'remove a request from a task; neither its branch nor a Closes: line links it again, zamu pr link does',
      )
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .argument('<number>', 'the request number, e.g. 482 (#482 on GitHub and Forgejo, !482 on GitLab)')
      .option('--project <KEY>', TASK_PROJECT_HELP),
  ).action((key: string, number: string, options) => unlinkPullRequest(context, key, number, options));

  const notes = program.command('notes').description('work notes on a task (M6)');
  leaf(
    notes
      .command('add')
      .description('add a work note: what you did, found or tried; it notifies only the people it mentions')
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .argument('<text>', 'Markdown (quote it); "-" reads it from stdin')
      .option('--project <KEY>', TASK_PROJECT_HELP),
  ).action((key: string, text: string, options) => addNote(context, key, text, options));

  const queue = program
    .command('queue')
    .description('list the writes waiting for the server in the offline queue (no server needed)');
  leaf(queue).action(() => showQueue(context));
  leaf(
    queue
      .command('drop')
      .description('remove a queued write so it is never sent')
      .argument('<ID>', 'id from zamu queue'),
  ).action((id: string) => dropQueueEntry(context, id));

  const labels = program
    .command('labels')
    .description('list, create, rename, recolour and delete project labels');
  leaf(
    labels
      .command('list')
      .description('list the labels of a project with the number of tasks using each')
      .option('--project <KEY>', PROJECT_HELP),
  ).action((options) => listLabels(context, options));

  leaf(
    labels
      .command('create')
      .description('create a label (tasks create missing labels too: zamu tasks update KEY --label name)')
      .argument('<name...>', 'label name, up to 40 characters, unique in the project ignoring case')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--color <n>', `${COLOR_HELP} (default: the least used one)`),
  ).action((name: string[], options) => createLabel(context, name, options));

  leaf(
    labels
      .command('update')
      .description('rename or recolour a label; labels from Backlog.md keep their name')
      .argument('<name>', 'label name (ignoring case) or id')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--name <name>', 'new name')
      .option('--color <n>', COLOR_HELP),
  ).action((name: string, options) => updateLabel(context, name, options));

  leaf(
    labels
      .command('delete')
      .description('delete a label and take it off every task (task history keeps the name)')
      .argument('<name>', 'label name (ignoring case) or id')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--confirm <name>', 'the label name again; nothing is deleted without it'),
  ).action((name: string, options) => deleteLabel(context, name, options));

  const comments = program.command('comments').description('list, add, edit and delete task comments');
  leaf(
    comments
      .command('list')
      .description('list the comments of a task, oldest first')
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .option('--project <KEY>', TASK_PROJECT_HELP),
  ).action((key: string, options) => listComments(context, key, options));

  leaf(
    comments
      .command('add')
      .description('comment on a task; @agent-name and @email mention members')
      .argument('<TASK-KEY>', TASK_KEY_HELP)
      .argument('<body>', 'Markdown body (quote it); "-" reads it from stdin')
      .option('--project <KEY>', TASK_PROJECT_HELP),
  ).action((key: string, body: string, options) => addComment(context, key, body, options));

  leaf(
    comments
      .command('edit')
      .description('replace the body of your own comment')
      .argument('<comment-id>', 'id from zamu comments list or zamu tasks show')
      .argument('<body>', 'new Markdown body (quote it); "-" reads it from stdin'),
  ).action((id: string, body: string) => editComment(context, id, body));

  leaf(
    comments
      .command('delete')
      .description('delete your own comment (the timeline keeps a placeholder)')
      .argument('<comment-id>', 'id from zamu comments list or zamu tasks show'),
  ).action((id: string) => deleteComment(context, id));

  const milestones = program
    .command('milestones')
    .description('list, show, create and update milestones, and set their plan link');
  leaf(
    milestones
      .command('list')
      .description('list the milestones of a project with progress')
      .option('--project <KEY>', PROJECT_HELP),
  ).action((options) => listMilestones(context, options));

  leaf(
    milestones
      .command('show')
      .aliases(['view', 'get'])
      .description(
        'show the plan of a milestone: the plan link, each wave with its progress, gate (the latest ' +
          'result and who recorded it), lock and tasks, the tasks in no wave, and what comes next',
      )
      .argument('<id-or-name>', MILESTONE_ARG_HELP)
      .option('--project <KEY>', MILESTONE_PROJECT_HELP),
  ).action((idOrName: string, options) => showMilestone(context, idOrName, options));

  leaf(
    milestones
      .command('create')
      .description('create a milestone (starts Planned)')
      .argument('<name...>', 'milestone name (quote it, or pass the words)')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--target <date>', 'target date, YYYY-MM-DD')
      .option('--description <text>', 'Markdown description; "-" reads it from stdin'),
  ).action((name: string[], options) => createMilestone(context, name, options));

  leaf(
    milestones
      .command('update')
      .description('change a milestone; send only what changes')
      .argument('<id-or-name>', MILESTONE_ARG_HELP)
      .option('--project <KEY>', MILESTONE_PROJECT_HELP)
      .option('--name <name>', 'new name')
      .option('--target <date>', 'target date, YYYY-MM-DD; none clears it')
      .option('--status <status>', `${MILESTONE_STATUS_HELP}; leaving completed reopens it as active`)
      .option('--description <text>', 'Markdown description; "-" reads it from stdin, "" clears it')
      .option(
        '--plan <url-or-path>',
        'where the plan lives: a web address (https://...) or a file path, one line',
      )
      .option('--no-plan', 'remove the plan link'),
  ).action((idOrName: string, options) => updateMilestone(context, idOrName, options));

  const waves = program
    .command('waves')
    .description(
      "add, change, remove and fill a milestone's waves, and record their gates; zamu milestones show " +
        'lists them (none of these writes waits in the offline queue)',
    );
  leaf(
    waves
      .command('add')
      .description(
        'add a wave at the end of the milestone, or at --position (the waves from there move down)',
      )
      .argument('<milestone>', MILESTONE_ARG_HELP)
      .argument('<name...>', 'wave name, up to 100 characters, unique in the milestone ignoring case')
      .option('--project <KEY>', MILESTONE_PROJECT_HELP)
      .option('--gate <text>', 'what the gate checks, Markdown; "-" reads it from stdin')
      .option('--position <n>', 'wave number to take, from 1 (default: after the last)'),
  ).action((milestone: string, name: string[], options) => addWave(context, milestone, name, options));

  leaf(
    waves
      .command('update')
      .description('rename a wave, change what its gate checks, or move it; send only what changes')
      .argument('<milestone>', MILESTONE_ARG_HELP)
      .argument('<wave>', WAVE_ARG_HELP)
      .option('--project <KEY>', MILESTONE_PROJECT_HELP)
      .option('--name <name>', 'new name')
      .option('--gate <text>', 'what the gate checks, Markdown; "-" reads it from stdin, "" clears it')
      .option('--position <n>', 'wave number to move it to, from 1 (the others renumber)'),
  ).action((milestone: string, wave: string, options) => updateWave(context, milestone, wave, options));

  leaf(
    waves
      .command('remove')
      .description('remove a wave and its gate results; its tasks stay in the milestone, in no wave')
      .argument('<milestone>', MILESTONE_ARG_HELP)
      .argument('<wave>', WAVE_ARG_HELP)
      .option('--project <KEY>', MILESTONE_PROJECT_HELP),
  ).action((milestone: string, wave: string, options) => removeWave(context, milestone, wave, options));

  leaf(
    waves
      .command('put')
      .description(
        'put tasks in a wave, all or nothing (tasks of another milestone move to this one); none as the ' +
          'wave takes them out of their wave',
      )
      .argument('<milestone>', MILESTONE_ARG_HELP)
      .argument('<wave>', `${WAVE_ARG_HELP}, or none`)
      .argument('<TASK-KEY...>', 'task keys, e.g. PAY-12 PAY-13 or PAY-12,PAY-13 (up to 100)')
      .option('--project <KEY>', MILESTONE_PROJECT_HELP),
  ).action((milestone: string, wave: string, keys: string[], options) =>
    putTasksInWave(context, milestone, wave, keys, options),
  );

  for (const [name, state, description] of [
    [
      'pass',
      'passed',
      "record that a wave's gate passed, with a note that says what was checked; every task of the " +
        'wave must be done or canceled (GATE_TASKS_OPEN otherwise); the next wave unlocks',
    ],
    [
      'fail',
      'failed',
      "record that a wave's gate failed, with a note that says what failed; the waves after it stay locked",
    ],
  ] as const) {
    leaf(
      waves
        .command(name)
        .description(description)
        .argument('<milestone>', MILESTONE_ARG_HELP)
        .argument('<wave>', WAVE_ARG_HELP)
        .requiredOption('--note <text>', 'what was checked, Markdown; "-" reads it from stdin')
        .option('--project <KEY>', MILESTONE_PROJECT_HELP),
    ).action((milestone: string, wave: string, options: { note: string; project?: string }) =>
      recordGate(context, state, milestone, wave, options),
    );
  }

  const cycles = program.command('cycles').description('list, create, show and end cycles');
  leaf(
    cycles
      .command('list')
      .description('list the cycles of a project, oldest first')
      .option('--project <KEY>', PROJECT_HELP),
  ).action((options) => listCycles(context, options));

  leaf(
    cycles
      .command('create')
      .description('create a cycle; dates default to the day after the last cycle, same length')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--starts <date>', 'first day, YYYY-MM-DD')
      .option('--ends <date>', 'last day, YYYY-MM-DD (1 to 56 days in all)')
      .option('--name <name>', 'optional name'),
  ).action((options) => createCycle(context, options));

  leaf(
    cycles
      .command('current')
      .description("show the project's current cycle (null with --json when there is none)")
      .option('--project <KEY>', PROJECT_HELP),
  ).action((options) => currentCycle(context, options));

  leaf(
    cycles
      .command('end')
      .description('end a cycle now; unfinished tasks move to the next cycle')
      .argument('[number]', 'cycle number (default: the current cycle)')
      .option('--project <KEY>', PROJECT_HELP)
      .option(
        '--move-to <cycle>',
        'cycle number for unfinished tasks, or none (default: next upcoming cycle, else a new one)',
      ),
  ).action((number: string | undefined, options) => endCycle(context, number, options));

  const backlog = program
    .command('backlog')
    .description('status and refresh of a Backlog.md mirror; export of a project owned by Zamu');
  leaf(
    backlog
      .command('status')
      .description('show where the mirror reads from, the last read, counts and problems')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--problems', 'list every problem (files skipped or read with a warning, unmapped values)'),
  ).action((options) => backlogStatus(context, options));

  leaf(
    backlog
      .command('refresh')
      .description('queue a read of the default branch now (owners, admins and agents with write access)')
      .option('--project <KEY>', PROJECT_HELP)
      .option('--wait', 'wait until the read ends (up to 5 minutes) and report how it went'),
  ).action((options) => backlogRefresh(context, options));

  leaf(
    backlog
      .command('export')
      .description(
        'write the project as Backlog.md files under tasks/, archive/tasks/ (archived tasks) and milestones/, ' +
          'and remove task and milestone ' +
          'files it no longer has; documents, decisions, drafts and config.yml stay as they are',
      )
      .option('--project <KEY>', PROJECT_HELP)
      .option('--dir <path>', 'the Backlog.md folder (default: backlog at the repository root)')
      .option('--dry-run', 'list what would change and write nothing')
      .option(
        '--check',
        'write nothing and say whether the folder is behind: exit code 0 when it matches the project, 8 ' +
          'when an export would write or remove files, another one when the check failed',
      )
      .option('--force', 'write even when the exported folders have uncommitted changes'),
  ).action((options) => backlogExport(context, options));

  const usage = program
    .command('usage')
    .description(
      'how the workspace uses Zamu: recorded events, time per status and a summary; for owners, admins ' +
        'and agents that act for one, with an API key for all projects',
    );
  leaf(
    usage
      .command('events')
      .description(
        'count the recorded events per UTC day and kind, or export them with --ndjson. Both read every ' +
          'event of the window, 1,000 per request, so a long window can take a while',
      )
      .option('--since <when>', `start of the window: ${SINCE_HELP} (default: the oldest event)`)
      .option('--until <when>', `${UNTIL_HELP} (default: now)`)
      .option(
        '--month <YYYY-MM>',
        'exactly this calendar month in UTC, instead of --since and --until. zamu can report a command ' +
          'up to 7 days late, so a month is final from the 8th of the next one',
      )
      .option(
        '--kind <kind>',
        'view (pages), ui (parts of a page), api (API calls), cli (zamu commands); repeatable or ' +
          'comma-separated (default: all)',
        collectList,
      )
      .option(
        '--ndjson',
        'print each event as one line of JSON, oldest first; exit code 0 means every event was printed',
      ),
  ).action((options) => usageEvents(context, options));

  leaf(
    usage
      .command('lifecycle')
      .description(
        'show how long each task stayed in each status, how long its reviews waited, how often it was ' +
          'sent back and whether it is stuck; works with usage analytics off too',
      )
      .option('--project <KEY>', 'only this project, e.g. PAY (default: every project)')
      .option('--milestone <name>', 'only tasks of this milestone, by name or id')
      .option(
        '--since <when>',
        `tasks that are open or changed status since then: ${SINCE_HELP} (default: 90d)`,
      )
      .option('--until <when>', `${UNTIL_HELP} (default: now)`),
  ).action((options) => usageLifecycle(context, options));

  leaf(
    usage
      .command('summary')
      .description(
        'print one report: screens, interface events, API calls, refusals, zamu commands, repeated ' +
          'reads, and the time per status of each project. A table stops at 10 rows; --json does not',
      )
      .option('--since <when>', `start of the window: ${SINCE_HELP} (default: 30d)`)
      .option('--until <when>', `${UNTIL_HELP} (default: now)`),
  ).action((options) => usageSummary(context, options));

  return program;
}

/** How a command ended: its exit code, and what the usage report says about it. */
interface Ending {
  exitCode: number;
  /** The problem code; null when the command worked or its write was queued. */
  code: string | null;
  queued?: boolean;
}

/** Codes of Commander's errors that the usage report tells apart. The rest are BAD_REQUEST, as with --json. */
const UNKNOWN_NAME_CODES: Record<string, string> = {
  'commander.unknownCommand': USAGE_UNKNOWN_COMMAND,
  'commander.unknownOption': USAGE_UNKNOWN_FLAG,
};

async function run(program: ZamuCommand, context: CommandContext, argv: readonly string[]): Promise<Ending> {
  try {
    await program.parseAsync([...argv], { from: 'user' });
    return { exitCode: context.exitCode ?? EXIT.ok, code: null };
  } catch (error) {
    context.usage.failed();
    if (error instanceof CommanderError) {
      // Commander doesn't treat --help as one of the command's options.
      if (error.code === 'commander.helpDisplayed') program.invocation.flags.push('--help');
      // --help and --version end here with exit code 0.
      if (error.exitCode === 0) return { exitCode: EXIT.ok, code: null };
      // Commander already printed the message (unless --json); with --json print the envelope.
      const failure = usageError(error.message.replace(/^error: /, ''));
      if (context.json) reportError(context, failure);
      return { exitCode: EXIT.usage, code: UNKNOWN_NAME_CODES[error.code] ?? failure.problem.code };
    }
    if (error instanceof QueuedWrite) {
      reportQueued(context, error);
      return { exitCode: CLI_EXIT_QUEUED, code: null, queued: true };
    }
    const failure = toCliError(error, context.url);
    await describeFailure(context, failure);
    reportError(context, failure);
    return { exitCode: failure.exitCode, code: failure.problem.code };
  }
}

/** The login the usage report of this command belongs to. Asks no server. */
async function reportLogin(program: ZamuCommand, context: CommandContext): Promise<ReportLogin | null> {
  // zamu login works with the key it was given, which no pick would find when it wasn't stored.
  if (program.invocation.command?.path() === 'login') return context.usage.firstLogin();
  // --workspace is only on the context once a command's action runs.
  const flag = program.opts<{ workspace?: string }>().workspace;
  const login = context.login ?? (await loginFromFiles(context.io, flag));
  return login && { url: login.url, keyId: keyFingerprint(login.key) };
}

/** Runs one zamu invocation and returns its exit code. `argv` excludes node and the script path. */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  // Every server call of the command replays the offline queue first and may queue (M6).
  const context = withOfflineQueue(createContext(io, wantsJson(argv)));
  const program = buildProgram(context);
  const { exitCode, code, queued = false } = await run(program, context, argv);
  await context.usage.finish({
    invocation: program.invocation,
    exitCode,
    code,
    queued,
    source: context.source,
    login: () => reportLogin(program, context),
  });
  return exitCode;
}
