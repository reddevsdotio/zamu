// Usage analytics (M11): the headers, the event shapes, what the browser and the CLI may send, and
// the answers of the five /usage routes. An event says which screen, part, procedure or command was
// used, by whom and how it went. It never holds content: every text field here is a name from a
// fixed list, a key, a version or a code, checked by a pattern that text a person wrote, a URL or a
// flag's value does not pass. Adding a field that could hold such text breaks that promise.
import { z } from 'zod';
import { HOME_GROUP_KEYS, HOME_TABS, parseSourceHeader, UserRef } from './entities';
import { MilestoneName, TASK_SORTS } from './inputs';
import {
  AuthId,
  INBOX_TABS,
  ProjectKey,
  ProjectKeyInput,
  RowId,
  TaskKey,
  TaskKeyInput,
  TaskStatus,
  THEMES,
  Timestamp,
  UserKind,
} from './primitives';

// ---------------------------------------------------------------------------
// Headers and limits
// ---------------------------------------------------------------------------

/** Response header of /api/v1: `on` while the server records usage, missing otherwise. */
export const USAGE_HEADER = 'x-zamu-usage';
/** The value USAGE_HEADER carries. */
export const USAGE_HEADER_ON = 'on';
/** Request header of the web app: the route pattern of the page that makes the call. */
export const USAGE_ROUTE_HEADER = 'x-zamu-route';
/** Request header of the web app: `browser`, or `desktop/<version>` inside Zamu for desktop. */
export const USAGE_CLIENT_HEADER = 'x-zamu-client';

/** The nightly job deletes events older than this many days. */
export const USAGE_RETENTION_DAYS = 180;
/** A client's own time is kept when it lies within this many days before now, else replaced by now. */
export const USAGE_CLIENT_TIME_DAYS = 7;

/** Most events per POST /usage/events and reports per POST /usage/cli. */
export const MAX_BROWSER_USAGE_EVENTS = 50;
export const MAX_CLI_COMMAND_REPORTS = 100;

/** Events per page of GET /usage/events, and the most a caller may ask for. */
export const DEFAULT_USAGE_EVENT_LIMIT = 100;
export const MAX_USAGE_EVENT_LIMIT = 1_000;
/** Tasks per page of GET /usage/lifecycle, and the most a caller may ask for. */
export const DEFAULT_LIFECYCLE_LIMIT = 50;
export const MAX_LIFECYCLE_LIMIT = 200;
/** Windows used when `since` is omitted. */
export const DEFAULT_USAGE_SUMMARY_DAYS = 30;
export const DEFAULT_LIFECYCLE_DAYS = 90;

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** view: a page. ui: a part of a page. api: an API call or server function. cli: a zamu command. */
export const USAGE_KINDS = ['view', 'ui', 'api', 'cli'] as const;
export const UsageKind = z.enum(USAGE_KINDS);
export type UsageKind = z.infer<typeof UsageKind>;

/** other: an API key used by something that is not the zamu CLI. */
export const USAGE_CLIENTS = ['browser', 'desktop', 'cli', 'other'] as const;
export const UsageClient = z.enum(USAGE_CLIENTS);
export type UsageClient = z.infer<typeof UsageClient>;

/**
 * How an api event reached the server. rest: a REST route. rpc: the browser's oRPC client. ssr: the
 * server's own call while it renders a page (it carries no route). fn: a server function.
 */
export const USAGE_TRANSPORTS = ['rest', 'rpc', 'ssr', 'fn'] as const;
export const UsageTransport = z.enum(USAGE_TRANSPORTS);
export type UsageTransport = z.infer<typeof UsageTransport>;

/**
 * A route pattern of the web app: /w/$workspace/p/$projectKey/$taskKey. This checks the shape only
 * (no query, no dots, no spaces); the server also checks it against the generated route tree, which
 * is what tells a pattern from the address of a real page.
 */
export const UsageRoute = z
  .string()
  .max(200)
  .regex(/^\/(?:[\w$-]+(?:\/[\w$-]+)*\/?)?$/, 'Use a route pattern like /w/$workspace/inbox');
export type UsageRoute = z.infer<typeof UsageRoute>;

/** An app version: 0.17.0, 0.17.0-rc.1, 0.0.0-dev. */
export const UsageVersion = z.string().regex(/^[0-9][0-9A-Za-z.+-]{0,63}$/, 'Use a version like 0.17.0');

/** A problem code or a CLI error code: OPEN_ITEMS, UNKNOWN_COMMAND. */
export const UsageCode = z.string().regex(/^[A-Za-z][\w.-]{0,63}$/, 'Use a code like OPEN_ITEMS');

/** A procedure: tasks.update, usage.listEvents, fn.listKeys. */
export const UsageProcedure = z
  .string()
  .max(100)
  .regex(/^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/, 'Use a procedure like tasks.update');

/** A plain word: what the CLI may keep of a command or flag it doesn't know. */
export const USAGE_WORD_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The command path of a cli event: `tasks update`. `zamu` alone for a call without a command. */
export const UsageCommand = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}(?: [a-z][a-z0-9-]{0,31}){0,3}$/, 'Use a command path like tasks update');

/** The long name of a flag, never its value: --status, --no-plan. */
export const UsageFlag = z.string().regex(/^--[a-z][a-z0-9-]{0,31}$/, 'Use a flag name like --status');

/** Reads USAGE_CLIENT_HEADER; null when it is missing or says anything else. */
export function parseUsageClientHeader(
  value: string | null | undefined,
): { client: 'browser' | 'desktop'; clientVersion: string | null } | null {
  const [client, version, ...rest] = (value ?? '').trim().split('/');
  if ((client !== 'browser' && client !== 'desktop') || rest.length > 0) return null;
  const parsed = UsageVersion.safeParse(version);
  return { client, clientVersion: parsed.success ? parsed.data : null };
}

const count = z.number().int().nonnegative();
/** Milliseconds, capped at a Postgres integer (24 days). */
const duration = z.number().int().nonnegative().max(2_147_483_647);

/**
 * A key as a client sends it. Anything that doesn't have the shape of a key reads as null rather
 * than failing the batch: a wrong address in the browser puts any text where the key belongs.
 */
function looseKey(key: typeof ProjectKeyInput) {
  return z
    .string()
    .nullish()
    .transform((value) => key.safeParse(value).data ?? null);
}
const LooseProjectKey = looseKey(ProjectKeyInput);
const LooseTaskKey = looseKey(TaskKeyInput);

const EventTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Interface events
// ---------------------------------------------------------------------------

/**
 * Every shortcut the web app registers, as the shortcut list writes its keys: `⇧D`, `⌘K` (also for Ctrl),
 * two-key sequences joined by a space. A web test compares this list with the shortcuts in the code.
 */
const SHORTCUT_VALUES = [
  // Anywhere
  ...['⌘K', 'C', '/', '[', '?', 'G H', 'G I', 'G P', 'G L', 'G B', 'G M', 'G Y'],
  // Moving and selecting in a list or a board
  ...['J', 'K', '↑', '↓', '←', '→', '⇧J', '⇧K', '⇧↑', '⇧↓', '⇧←', '⇧→', '⌥↑', '⌥↓', '↵', 'Space', 'Esc'],
  ...['X', '⌘A', 'V'],
  // Fields and actions of a task or a selection
  ...['S', 'P', 'A', 'I', 'L', '⇧D', '⇧M', '⇧C', '⇧B', '⇧S', '⇧W', '⇧P', '⇧E', '⇧O', '⌘C', '⌘⇧C', '⌘Z'],
  // The open task and the Inbox
  ...['M', 'N', 'E', 'D', 'U', '⇧A', '⇧X', '⇧N', '⇧U', '⇧R'],
  // The main action of a dialog or a form
  '⌘↵',
] as const;

/**
 * Palette command ids, cut to their first two parts: `navigate.project.PAY` is `navigate.project`, so no
 * project, workspace, task or picked value is in here. A web test compares this list with the commands in
 * the code.
 */
const PALETTE_COMMANDS = [
  ...['create.task', 'create.project', 'create.project-from-backlog', 'create.workspace'],
  ...['navigate.home', 'navigate.inbox', 'navigate.projects', 'navigate.project', 'navigate.page'],
  ...['navigate.archived', 'navigate.workspace', 'navigate.task', 'navigate.settings'],
  ...['navigate.notification-settings', 'navigate.my-keys'],
  ...['app.theme', 'app.theme-toggle', 'app.sidebar', 'app.shortcuts', 'app.desktop-download'],
  ...['view.display', 'view.filter', 'view.clear-filters', 'view.toggle-layout'],
  ...['view.hidden-tasks', 'view.hide-archived'],
  ...['task.status', 'task.priority', 'task.assignee', 'task.labels', 'task.dueDate', 'task.milestone'],
  ...['task.cycle', 'task.blockedBy', 'task.subtasks', 'task.parent', 'task.checkAgain'],
  ...['task.assign-me', 'task.archive', 'task.copy-keys', 'task.copy-links', 'task.open-desktop'],
] as const;

/** The fields of the Filter menu; `project` is Home's. */
const FILTER_FIELD_VALUES = [
  ...['status', 'priority', 'assignee', 'label', 'due', 'blocked', 'milestone', 'cycle', 'checkAgain'],
  ...['archived', 'project'],
] as const;

/**
 * Every interface event with its allowed values; an empty list means the event carries no value. An
 * event exists only where the API does not say it already. A value is never text a person typed: a
 * filter's field is recorded, what they filtered for is not.
 *
 * Menu events have the value `open` and one per item. A menu whose items are data (projects, waves,
 * files) has only `open`.
 */
export const USAGE_UI_EVENTS = {
  /** A keyboard shortcut fired: its keys as the shortcut list writes them. */
  shortcut: SHORTCUT_VALUES,
  /** The palette opened: from ⌘K, from the sidebar's search, at its projects, or straight at a step. */
  'palette.open': ['shortcut', 'button', 'projects', 'step'],
  /** A palette command ran. */
  'palette.run': PALETTE_COMMANDS,
  'home.tab': HOME_TABS,
  /** A Home group was opened or closed. */
  'home.group.toggle': HOME_GROUP_KEYS,
  /** The rest of a Home group was shown, or hidden again. */
  'home.group.more': HOME_GROUP_KEYS,
  /** The tasks of a project were switched to a list or a board. */
  'tasks.view': ['list', 'board'],
  /** A grouping was picked in Display (the columns of a board). `wave` is on a milestone page. */
  'tasks.group': ['status', 'priority', 'assignee', 'milestone', 'cycle', 'label', 'wave', 'none'],
  /** An order was picked in Display. */
  'tasks.sort': TASK_SORTS,
  /** Display was opened, or another option in it was changed. */
  'tasks.display': [
    ...['open', 'swimlanes', 'subtasks', 'empty-groups', 'hide-done', 'properties', 'waiting', 'archived'],
    'reset',
  ],
  /** A filter's values were changed: the field, never its value. */
  'tasks.filter': FILTER_FIELD_VALUES,
  /** A filter was removed: the field, or `all` for Clear. */
  'tasks.filter.clear': [...FILTER_FIELD_VALUES, 'all'],
  /** The search field of a list, a board or Home was used, never for what. */
  'tasks.search': [],
  /** A group of a list, or a column or lane of a board, was opened or closed. */
  'tasks.group.toggle': ['open', 'closed'],
  /** The field or action applied to a selection of more than one task. */
  'tasks.bulk': [
    ...['status', 'priority', 'assignee', 'labels', 'dueDate', 'milestone', 'cycle', 'parent', 'blockedBy'],
    ...['checkAgain', 'archive', 'restore', 'copy-keys', 'copy-links'],
  ],
  /** The ··· menu of the selection bar. */
  'tasks.bulk.menu': ['open', 'milestone', 'cycle', 'copy-keys', 'copy-links'],
  /** The files of a mirrored project's selected tasks. */
  'tasks.files.menu': ['open'],
  'task.open': ['peek', 'page'],
  /** A part of the open task that starts closed was opened. */
  'task.section': ['description', 'plan', 'pull-requests', 'file', 'timeline'],
  /** The filter above the timeline. */
  'task.timeline': ['all', 'comments', 'notes', 'history'],
  /** A button in the header of the open task. */
  'task.header': ['copy-link', 'previous', 'next'],
  /** The ··· menu of the open task. */
  'task.menu': ['open', 'copy-key', 'open-in-app', 'archive', 'file', 'download-app'],
  /** The wave of the open task. */
  'task.wave.menu': ['open'],
  /** How a status was picked: a card dragged, a menu, a key (S, or ⇧← and ⇧→ on a board), the palette. */
  'task.status.way': ['drag', 'menu', 'shortcut', 'palette'],
  /** The warning about open items came up when a task was finished. */
  'task.finish.open': [],
  /** The warning about a locked wave came up when a task was started. */
  'task.start.open': [],
  /** A wave of a milestone was opened or closed. */
  'milestone.wave.toggle': ['open', 'closed'],
  /** The New milestone or Edit milestone dialog. */
  'milestone.form.open': [],
  /** The dialog that links a plan to a milestone. */
  'milestone.plan.open': [],
  /** The New cycle or Edit cycle dialog. */
  'cycle.form.open': [],
  /** The End cycle dialog. */
  'cycle.end.open': [],
  'inbox.filter': INBOX_TABS,
  /** What was done with a notification: marked read or unread, or its task opened. */
  'inbox.action': ['read', 'unread', 'open'],
  /** An item of the sidebar: its kind, never the project's name. */
  'sidebar.link': [
    ...['home', 'inbox', 'project', 'list', 'board', 'milestones', 'cycles', 'project-settings', 'settings'],
  ],
  /** The sidebar was opened or collapsed. */
  'sidebar.toggle': ['open', 'closed'],
  /** The workspace menu; another workspace picked in it is not in here. */
  'sidebar.workspace-menu': [
    ...['open', 'new-workspace', 'settings', 'invite', 'new-project', 'new-from-backlog'],
  ],
  /** The + next to Projects. */
  'sidebar.new-project-menu': ['open', 'new-project', 'new-from-backlog'],
  /** The menu under the person's name. */
  'sidebar.person-menu': ['open', 'my-keys', 'shortcuts', 'app-settings', 'add-server', 'sign-out'],
  /** A theme was picked in the person menu or the settings. */
  'theme.choice': THEMES,
  /** The New task dialog. */
  'quickcreate.open': [],
  /** The project menu of the New task dialog. */
  'quickcreate.project-menu': ['open'],
  /** The list of shortcuts. */
  'shortcuts.open': [],
  /** The New project dialog. */
  'project.new.open': [],
  /** The New from Backlog.md dialog. */
  'project.from-backlog.open': [],
  /** The New workspace dialog. */
  'workspace.new.open': [],
  /** The filter of the members page. */
  'members.tab': ['all', 'people', 'agents'],
  /** The ⋯ menu of a member. */
  'members.menu': ['open', 'manage-keys', 'remove', 'copy-link', 'cancel-invitation'],
  /** The Invite person dialog. */
  'members.invite.open': [],
  /** The Add agent dialog. */
  'members.add-agent.open': [],
  /** The New key dialog. */
  'keys.new.open': [],
  /** The ⋯ menu of a git connection. */
  'connections.menu': ['open', 'test', 'delete'],
  /** The Add connection or Edit connection dialog. */
  'connections.form.open': [],
  /** The ⋯ menu of a label. */
  'labels.menu': ['open', 'rename', 'recolour', 'delete'],
  /** The dialog that links a repository to a project. */
  'repository.form.open': [],
  /** The webhook dialog, and the git host whose steps it shows. */
  'webhook.open': [],
  'webhook.tab': ['github', 'gitlab', 'gitea'],
  /** The dialog that gives a Backlog.md source another connection. */
  'backlog.connection.open': [],
  /** The Backlog.md mappings by kind. */
  'backlog.mappings.tab': ['status', 'priority', 'assignee'],
  /** The dialog that moves a mirrored project to Zamu. */
  'backlog.switch.open': [],
  /** A task was handed to Zamu for desktop. */
  'desktop.open': [],
  /**
   * A task address opened from outside was handed to Zamu for desktop: handed over, nothing opened, and the
   * buttons that follow.
   */
  'desktop.handover': ['sent', 'nothing-opened', 'open', 'close-tab'],
  /** "Open task links in the desktop app" was switched in the settings. */
  'settings.task-links': ['on', 'off'],
} as const satisfies Record<string, readonly string[]>;

export type UsageUiEventName = keyof typeof USAGE_UI_EVENTS;
/** The values an event allows; never for an event without values. */
export type UsageUiEventValue<N extends UsageUiEventName = UsageUiEventName> =
  (typeof USAGE_UI_EVENTS)[N][number];
export const USAGE_UI_EVENT_NAMES = Object.keys(USAGE_UI_EVENTS) as UsageUiEventName[];
export const UsageUiEventName = z.enum(USAGE_UI_EVENT_NAMES);

/** Whether `value` is allowed for `name`: one of its values, or none when it has none. */
export function isUsageUiValue(name: UsageUiEventName, value: string | null | undefined): boolean {
  const allowed: readonly string[] = USAGE_UI_EVENTS[name];
  return allowed.length === 0 ? value == null : value != null && allowed.includes(value);
}

// ---------------------------------------------------------------------------
// What clients send
// ---------------------------------------------------------------------------

/** One visit of a page, sent when the visit ends. `name` is the route pattern, never the URL. */
export const BrowserViewEvent = z.object({
  kind: z.literal('view'),
  name: UsageRoute,
  /** When the navigation started. */
  at: EventTime,
  project: LooseProjectKey,
  task: LooseTaskKey,
  /** Load time: from the start of the navigation until the page painted. Null when not measured. */
  durationMs: duration.nullable().default(null),
  /** How long the page was visible. */
  visibleMs: duration,
});

/** A part of a page was used: a name of USAGE_UI_EVENTS with one of its values. */
export const BrowserUiEvent = z.object({
  kind: z.literal('ui'),
  name: UsageUiEventName,
  value: z.string().max(100).nullish(),
  at: EventTime,
  /** The route pattern of the page it happened on. */
  route: UsageRoute.nullable().default(null),
  project: LooseProjectKey,
  task: LooseTaskKey,
});

export const BrowserUsageEvent = z
  .discriminatedUnion('kind', [BrowserViewEvent, BrowserUiEvent])
  .superRefine((event, ctx) => {
    if (event.kind === 'ui' && !isUsageUiValue(event.name, event.value)) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `Not a value of ${event.name}` });
    }
  });
export type BrowserUsageEvent = z.output<typeof BrowserUsageEvent>;
/** As the browser builds it, before defaults. */
export type BrowserUsageEventInput = z.input<typeof BrowserUsageEvent>;

/** POST /usage/events: 1 to 50 browser events. */
export const RecordUsageEventsInput = z.object({
  events: z.array(BrowserUsageEvent).min(1).max(MAX_BROWSER_USAGE_EVENTS),
});
export type RecordUsageEventsInput = z.output<typeof RecordUsageEventsInput>;

/** `code` of a report about a command or a flag zamu doesn't have; `unknown` names it. */
export const USAGE_UNKNOWN_COMMAND = 'UNKNOWN_COMMAND';
export const USAGE_UNKNOWN_FLAG = 'UNKNOWN_FLAG';

/** One run of a zamu command, as the CLI stores and sends it. */
export const CliCommandReport = z.object({
  /** The command path by its real names. For an unknown command, the known part, or `zamu`. */
  command: UsageCommand,
  /** The long names of the flags given, without values. */
  flags: z.array(UsageFlag).max(50).default([]),
  /**
   * With code UNKNOWN_COMMAND or UNKNOWN_FLAG: the word that was typed (a flag without its dashes),
   * when it is a plain word (USAGE_WORD_PATTERN). Null otherwise.
   */
  unknown: z.string().regex(USAGE_WORD_PATTERN).nullable().default(null),
  /** The task named by a positional argument. */
  task: LooseTaskKey,
  exitCode: z.number().int().min(0).max(255),
  /** The problem code or CLI error code; null when the command worked. */
  code: UsageCode.nullable().default(null),
  durationMs: duration,
  /** Tries of the command's request, retries included; 0 when it sent none. */
  attempts: count.max(1_000),
  /** The write went to the offline queue. */
  queued: z.boolean(),
  timedOut: z.boolean(),
  at: EventTime,
  version: UsageVersion,
  machine: z.string().nullish().transform(parseSourceHeader),
  branch: z.string().nullish().transform(parseSourceHeader),
});
export type CliCommandReport = z.output<typeof CliCommandReport>;
export type CliCommandReportInput = z.input<typeof CliCommandReport>;

/** POST /usage/cli: 1 to 100 command reports. */
export const RecordCliReportsInput = z.object({
  reports: z.array(CliCommandReport).min(1).max(MAX_CLI_COMMAND_REPORTS),
});
export type RecordCliReportsInput = z.output<typeof RecordCliReportsInput>;

// ---------------------------------------------------------------------------
// Stored events
// ---------------------------------------------------------------------------

export const UsageViewProps = z.object({ visibleMs: count });
export const UsageUiProps = z.object({ value: z.string().max(100).nullable() });
export const UsageApiProps = z.object({
  transport: UsageTransport,
  /** The HTTP method; null for calls the server makes itself. */
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).nullable(),
});
export const UsageCliProps = CliCommandReport.pick({
  flags: true,
  unknown: true,
  attempts: true,
  queued: true,
  timedOut: true,
});
/** The fixed keys of `props`, per kind. */
export const usagePropsSchemas = {
  view: UsageViewProps,
  ui: UsageUiProps,
  api: UsageApiProps,
  cli: UsageCliProps,
} as const satisfies Record<UsageKind, z.ZodType>;
export type UsageProps<K extends UsageKind = UsageKind> = {
  [P in UsageKind]: z.output<(typeof usagePropsSchemas)[P]>;
}[K];

const usageEventFields = {
  id: RowId,
  /** view: the route pattern. ui: the event name. api: the procedure. cli: the command path. */
  name: z.string(),
  at: Timestamp,
  /** The member, by id. Null once the account is gone. */
  actorId: AuthId.nullable(),
  /** The person an agent acted for; null for people. */
  onBehalfOfId: AuthId.nullable(),
  client: UsageClient,
  clientVersion: z.string().nullable(),
  /** The page an API call or interface event came from. */
  route: z.string().nullable(),
  project: ProjectKey.nullable(),
  task: TaskKey.nullable(),
  /** The HTTP status (api) or the exit code (cli). */
  status: z.number().int().nullable(),
  /** The problem code or CLI error code of a refusal. */
  code: z.string().nullable(),
  /** Load time (view), handler time (api) or run time (cli). */
  durationMs: count.nullable(),
  machine: z.string().nullable(),
  branch: z.string().nullable(),
};

/** One stored event as GET /usage/events returns it. Members are ids, never names. */
export const UsageEvent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('view'), ...usageEventFields, props: UsageViewProps }),
  z.object({ kind: z.literal('ui'), ...usageEventFields, props: UsageUiProps }),
  z.object({ kind: z.literal('api'), ...usageEventFields, props: UsageApiProps }),
  z.object({ kind: z.literal('cli'), ...usageEventFields, props: UsageCliProps }),
]);
export type UsageEvent = z.output<typeof UsageEvent>;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** since is included, until is not, so windows that touch share no event and leave none out. */
const windowFields = {
  since: EventTime.transform((value) => new Date(value).toISOString()).optional(),
  until: EventTime.transform((value) => new Date(value).toISOString()).optional(),
};
function windowInOrder(value: { since?: string; until?: string }): boolean {
  return !value.since || !value.until || value.since < value.until;
}
const windowOrderError = { path: ['until'], message: 'until must be after since' };

/**
 * GET /usage/events?kind&since&until&cursor&limit: the workspace's events, oldest first. `kind`
 * takes one value or several. Without since and until: every event the server still has.
 */
export const ListUsageEventsInput = z
  .object({
    kind: z
      .union([z.array(UsageKind).min(1), UsageKind], { error: `Use ${USAGE_KINDS.join(', ')}` })
      .transform((value): UsageKind[] => [...new Set(Array.isArray(value) ? value : [value])])
      .optional(),
    ...windowFields,
    /** Only valid with the same kinds and window it came from. */
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce
      .number<number>()
      .int()
      .min(1)
      .max(MAX_USAGE_EVENT_LIMIT)
      .default(DEFAULT_USAGE_EVENT_LIMIT),
  })
  .refine(windowInOrder, windowOrderError)
  .prefault({});
export type ListUsageEventsInput = z.output<typeof ListUsageEventsInput>;

export const UsageEventPage = z.object({
  items: z.array(UsageEvent),
  /** Pass as `cursor` to fetch the next page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type UsageEventPage = z.output<typeof UsageEventPage>;

/**
 * GET /usage/lifecycle?project&milestone&since&until&cursor&limit. A task is in the window when it
 * started before `until` and is open, or had a status move, was created or was closed at or after
 * `since`. Without since: the last DEFAULT_LIFECYCLE_DAYS days.
 */
export const GetTaskLifecycleInput = z
  .object({
    project: ProjectKeyInput.optional(),
    /** A milestone by name (ignoring case) or id. */
    milestone: MilestoneName.optional(),
    ...windowFields,
    /** Only valid with the same filters it came from. */
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number<number>().int().min(1).max(MAX_LIFECYCLE_LIMIT).default(DEFAULT_LIFECYCLE_LIMIT),
  })
  .refine(windowInOrder, windowOrderError)
  .prefault({});
export type GetTaskLifecycleInput = z.output<typeof GetTaskLifecycleInput>;

/**
 * Who moved a task into a status. git: a merge or another request event. backlog: a Backlog.md
 * refresh. system: one of Zamu's own jobs.
 */
export const LIFECYCLE_MOVERS = ['person', 'agent', 'git', 'backlog', 'system'] as const;
export const LifecycleMover = z.enum(LIFECYCLE_MOVERS);
export type LifecycleMover = z.infer<typeof LifecycleMover>;

/** What agents and people did on a task during an In progress interval. */
export const LifecycleUsage = z.object({
  apiCalls: count,
  /** Calls refused, by problem code. */
  refusals: z.record(z.string(), count),
  machines: z.array(z.string()),
  branches: z.array(z.string()),
});
export type LifecycleUsage = z.output<typeof LifecycleUsage>;

/** One stretch of time in one status. */
export const LifecycleInterval = z.object({
  status: TaskStatus,
  from: Timestamp,
  /** Null for the status the task is in now. */
  to: Timestamp.nullable(),
  by: LifecycleMover,
  /** In progress intervals only, and only while the server records usage. */
  usage: LifecycleUsage.optional(),
});
export type LifecycleInterval = z.output<typeof LifecycleInterval>;

/** open until the task closes; canceled tasks are told apart from done ones. */
export const LIFECYCLE_OUTCOMES = ['open', 'done', 'canceled'] as const;
export const LifecycleOutcome = z.enum(LIFECYCLE_OUTCOMES);
export type LifecycleOutcome = z.infer<typeof LifecycleOutcome>;

/** The life of one task, computed from its history. */
export const TaskLifecycle = z.object({
  key: TaskKey,
  project: ProjectKey,
  /** The milestone's name. */
  milestone: z.string().nullable(),
  status: TaskStatus,
  outcome: LifecycleOutcome,
  assigneeKind: UserKind.nullable(),
  /** The history starts at an import, not when the task was first written. */
  imported: z.boolean(),
  /** In order; each starts where the one before it ends. */
  intervals: z.array(LifecycleInterval),
  /** Milliseconds per status over finished intervals; the current one is not counted. */
  msByStatus: z.partialRecord(TaskStatus, count),
  /**
   * From the first move to In review, by anyone, until the task next reaches Done, rework in between
   * included; summed over reviews. A cancellation discards the wait. Null when no review reached Done.
   */
  reviewWaitMs: count.nullable(),
  /** Moves from In review or Done back to an open status before it. */
  sentBack: count,
  /**
   * The current status of an open task has lasted longer than 90% of the finished intervals of that
   * status in its project. Needs at least 10 of those; never true for archived tasks.
   */
  stuck: z.boolean(),
});
export type TaskLifecycle = z.output<typeof TaskLifecycle>;

export const TaskLifecyclePage = z.object({
  since: Timestamp,
  until: Timestamp,
  items: z.array(TaskLifecycle),
  nextCursor: z.string().nullable(),
});
export type TaskLifecyclePage = z.output<typeof TaskLifecyclePage>;

/** GET /usage/summary?since&until. Without since: the last DEFAULT_USAGE_SUMMARY_DAYS days. */
export const GetUsageSummaryInput = z
  .object(windowFields)
  .refine(windowInOrder, windowOrderError)
  .prefault({});
export type GetUsageSummaryInput = z.output<typeof GetUsageSummaryInput>;

const NamedCount = z.object({ name: z.string(), count });

/** Calls of one procedure. */
export const UsageProcedureStats = z.object({
  name: z.string(),
  calls: count,
  medianMs: count,
  p95Ms: count,
});

/** The fixed report over a window. Lists are ordered most first; names of members appear only here. */
export const UsageSummary = z.object({
  since: Timestamp,
  until: Timestamp,
  screens: z.object({
    /** By views; visibleMs is the total over all of them. */
    byViews: z.array(z.object({ route: z.string(), views: count, visibleMs: count })),
    /** The same rows by visible time. */
    byVisibleTime: z.array(z.object({ route: z.string(), views: count, visibleMs: count })),
    /** Route patterns of the app nobody opened. */
    unused: z.array(z.string()),
    /** By 95th percentile load time. */
    slowest: z.array(z.object({ route: z.string(), views: count, medianMs: count, p95Ms: count })),
  }),
  interface: z.object({
    events: z.array(z.object({ name: z.string(), value: z.string().nullable(), count })),
    /** Names of USAGE_UI_EVENTS that never fired. */
    unused: z.array(z.string()),
  }),
  procedures: z.object({
    byCalls: z.array(UsageProcedureStats),
    /** By 95th percentile duration. */
    slowest: z.array(UsageProcedureStats),
    refusals: z.array(z.object({ code: z.string(), procedure: z.string(), count })),
  }),
  cli: z.object({
    commands: z.array(z.object({ command: z.string(), runs: count, failed: count })),
    unknownCommands: z.array(NamedCount),
    unknownFlags: z.array(z.object({ command: z.string(), name: z.string(), count })),
    queued: count,
    timedOut: count,
  }),
  /** Tasks one member read more than 3 times within an hour: `tasks.get` calls outside the web app only. */
  repeatedReads: z.array(z.object({ task: TaskKey, actor: UserRef.nullable(), reads: count })),
  projects: z.array(
    z.object({
      key: ProjectKey,
      name: z.string(),
      /** Finished intervals per status. */
      statuses: z.array(z.object({ status: TaskStatus, intervals: count, medianMs: count, p90Ms: count })),
      medianReviewWaitMs: count.nullable(),
      sentBack: z.array(z.object({ task: TaskKey, times: count })),
      /** The tasks stuck longest, at most 10. */
      stuck: z.array(z.object({ task: TaskKey, status: TaskStatus, since: Timestamp, ms: count })),
    }),
  ),
});
export type UsageSummary = z.output<typeof UsageSummary>;
