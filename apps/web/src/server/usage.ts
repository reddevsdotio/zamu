// Recording API calls and server functions as usage events (M11). The middleware in api/base.ts and
// the server functions' adapter (features/settings/adapter.ts) hand each finished call to recordCall,
// which works out the client, the page and the keys, and gives the event to core's recorder. The
// recorder writes in the background; nothing here waits, throws or reads the database.
// Of a call's input and headers, only keys, versions, route patterns and the CLI's machine and branch
// are kept, each checked for its shape. Everything else in them can be something a person wrote.
import type { Actor } from '@zamu/auth';
import {
  MAX_BULK_TASKS,
  ProjectKeyInput,
  parseUsageClientHeader,
  splitTaskKey,
  TaskKeyInput,
  USAGE_CLIENT_HEADER,
  USAGE_ROUTE_HEADER,
  UsageApiProps,
  type UsageClient,
  type UsageTransport,
} from '@zamu/contracts';
import { type CoreContext, isSession } from '@zamu/core';
import { requestSource } from './context';
import { PAGE_ROUTES } from './usage-routes';

export interface FinishedCall {
  /** The procedure (tasks.update), or fn.<name> for a server function. */
  name: string;
  transport: UsageTransport;
  /** The HTTP method of a rest or rpc call; null for ssr and fn. */
  method: string | null;
  /** Who called. Undefined when nobody was found: the call is not recorded. */
  actor: Actor | undefined;
  headers: Headers;
  /** The call's input as it was sent, checked or not. */
  input: unknown;
  status: number;
  /** The problem code of a refusal. */
  code: string | null;
  /** performance.now() when the call started. */
  startedAt: number;
}

/** Records a finished call. Does nothing while usage is off, and never throws. */
export function recordCall({ usage }: Pick<CoreContext, 'usage'>, call: FinishedCall): void {
  const { actor, headers, transport } = call;
  if (!usage?.enabled || !actor) return;
  try {
    const durationMs = performance.now() - call.startedAt;
    const source = requestSource(headers);
    usage.record({
      kind: 'api',
      name: call.name,
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      onBehalfOfId: actor.onBehalfOfId,
      ...clientOf(actor, headers),
      // While a page renders, the headers are those of the request for the page, not of a page.
      route: transport === 'ssr' ? null : pageRouteOf(headers),
      ...keysOf(call.input),
      status: call.status,
      code: call.code,
      durationMs,
      machine: source?.machine,
      branch: source?.branch,
      props: { transport, method: UsageApiProps.shape.method.safeParse(call.method).data ?? null },
    });
  } catch (error) {
    console.error('server: a call could not be recorded as usage:', error);
  }
}

/** The CLI and other users of an API key by their user agent; people by what the web app says it is. */
function clientOf(actor: Actor, headers: Headers): { client: UsageClient; clientVersion: string | null } {
  if (isSession(actor)) {
    return (
      parseUsageClientHeader(headers.get(USAGE_CLIENT_HEADER)) ?? { client: 'browser', clientVersion: null }
    );
  }
  const version = /^zamu\/(\S+)/.exec(headers.get('user-agent') ?? '')?.[1];
  return version ? { client: 'cli', clientVersion: version } : { client: 'other', clientVersion: null };
}

/** The page x-zamu-route names, when it is one of the app's route patterns. */
function pageRouteOf(headers: Headers): string | null {
  const route = headers.get(USAGE_ROUTE_HEADER);
  return route !== null && PAGE_ROUTES.has(route) ? route : null;
}

function listOf(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value.slice(0, MAX_BULK_TASKS) : [value];
}

/** The one value all of `values` share, else null. */
function shared(values: (string | null)[]): string | null {
  const [first = null, ...rest] = new Set(values);
  return rest.length === 0 ? first : null;
}

/**
 * The project and the task a call names. In the contract's inputs `project` is a project key (or
 * several, in a filter), `key` a task or, for a project itself, its own key, and `keys` the tasks of a
 * bulk change. A task key names its project too. A call about several of them names none.
 */
export function keysOf(input: unknown): { projectKey: string | null; taskKey: string | null } {
  if (typeof input !== 'object' || input === null) return { projectKey: null, taskKey: null };
  const { project, key, keys } = input as Record<string, unknown>;
  const asProject = (value: unknown) => ProjectKeyInput.safeParse(value).data ?? null;
  const asTask = (value: unknown) => TaskKeyInput.safeParse(value).data ?? null;
  const prefix = (taskKey: string | null) => (taskKey && splitTaskKey(taskKey)?.projectKey) || null;

  const tasks = listOf(keys ?? key).map(asTask);
  const taskKey = shared(tasks);
  const projectKey =
    project === undefined || project === null
      ? (shared(tasks.map(prefix)) ?? asProject(key))
      : shared(listOf(project).map(asProject));
  // With another project named next to it, BACK-12 is an id from that project's Backlog.md files and
  // not the key of a task here.
  const isBacklogId = projectKey !== null && prefix(taskKey) !== projectKey;
  return { projectKey, taskKey: isBacklogId ? null : taskKey };
}
