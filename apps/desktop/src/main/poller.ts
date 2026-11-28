// Polls the Inbox of the workspace on screen (the page reports it through the bridge) on the active
// server, with that server's session cookie: every 30 seconds while the window is visible and every
// 60 from the tray. Each poll reads the count; when it changes, the newest unread items, and those newer
// than the last one seen become notifications. One or two show one each; three or more show one
// "N new notifications" that opens the Inbox. Paused or switched off, nothing is shown but the count
// and the tray stay current. A failed poll waits 5 minutes and never notifies.

import { z } from 'zod';

export const VISIBLE_INTERVAL_MS = 30_000;
export const HIDDEN_INTERVAL_MS = 60_000;
export const BACKOFF_MS = 5 * 60_000;
export const PAUSE_MS = 60 * 60_000;
/** How many unread items a poll reads when the count changes. */
export const FETCH_LIMIT = 25;
/** Three or more new items collapse into one notification. */
export const BATCH_AT = 3;
/** Ids remembered to tell new items from seen ones. */
const SEEN_LIMIT = 500;
/** At the first poll without unread items, items stamped up to this long before it count as seen. */
const CLOCK_SKEW_MS = 60_000;

/** The fields of an Inbox item the app uses; servers send more. */
export const InboxItem = z.looseObject({
  id: z.string().min(1),
  kind: z.string(),
  createdAt: z.string(),
  task: z.looseObject({ key: z.string(), projectKey: z.string(), title: z.string() }),
  actor: z.looseObject({ name: z.string() }).nullable().optional(),
  onBehalfOf: z.looseObject({ name: z.string() }).nullable().optional(),
  statusTo: z.string().nullable().optional(),
  cause: z.string().nullable().optional(),
  excerpt: z.string().nullable().optional(),
  commentId: z.string().nullable().optional(),
  commentDeleted: z.boolean().optional(),
  summaryFirstLine: z.string().nullable().optional(),
  checkAgainReason: z.string().nullable().optional(),
});
export type InboxItem = z.output<typeof InboxItem>;

const CountBody = z.looseObject({ unread: z.number().int().nonnegative() });
const PageBody = z.looseObject({ items: z.array(z.unknown()) });

/** A request that got an answer other than 2xx. */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`The server answered ${status}.`);
    this.name = 'HttpError';
  }
}

export interface PollTarget {
  serverId: string;
  serverName: string;
  /** The server's origin. */
  url: string;
  workspace: string | null;
}

/** The two requests a poll makes, bound to a server's session and a workspace. */
export interface InboxClient {
  count(target: PollTarget & { workspace: string }): Promise<number>;
  unread(target: PollTarget & { workspace: string }, limit: number): Promise<InboxItem[]>;
}

export type PollStatus = 'idle' | 'ok' | 'no-workspace' | 'signed-out' | 'failing';

export interface PollerState {
  target: PollTarget | null;
  status: PollStatus;
  /** Null until the first good poll for this target. */
  unread: number | null;
  /** The newest unread items, newest first (at most three). */
  latest: InboxItem[];
  pausedUntil: number | null;
  /** Last time the server answered a poll (epoch ms). */
  lastOkAt: number | null;
}

/** What to show for a poll's new items: one notification each, or one for all of them. */
export type NotificationPlan =
  | { kind: 'single'; item: InboxItem }
  | { kind: 'batch'; count: number; items: InboxItem[] };

export function planNotifications(newItems: readonly InboxItem[], countRise = 0): NotificationPlan[] {
  if (newItems.length === 0) return [];
  const sorted = [...newItems].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (sorted.length >= BATCH_AT) {
    return [{ kind: 'batch', count: Math.max(sorted.length, countRise), items: sorted }];
  }
  return sorted.map((item) => ({ kind: 'single', item }));
}

/** Items not seen before and not older than the newest seen one. */
export function newItemsSince(
  items: readonly InboxItem[],
  seen: ReadonlySet<string>,
  threshold: number | null,
): InboxItem[] {
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    const at = Date.parse(item.createdAt);
    return threshold === null || Number.isNaN(at) || at >= threshold;
  });
}

export interface Timers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface PollerDeps {
  client: InboxClient;
  timers?: Timers;
  /** Shows OS notifications for a target. */
  notify: (target: PollTarget & { workspace: string }, plans: NotificationPlan[]) => void;
  /** Called after every change of state (tray, badges, offline page). */
  onState?: (state: PollerState) => void;
}

export class InboxPoller {
  private readonly timers: Timers;
  private target: PollTarget | null = null;
  private visible = false;
  private enabled = true;
  private pausedUntil: number | null = null;
  private running = false;
  private timer: unknown = null;
  private pauseTimer: unknown = null;
  private nextAt: number | null = null;
  private backingOff = false;
  private inFlight: Promise<void> | null = null;
  private again = false;
  /** Bumped on every target change, so an answer for the old target is dropped. */
  private generation = 0;

  // Per target.
  private status: PollStatus = 'idle';
  private unread: number | null = null;
  private latest: InboxItem[] = [];
  private seen = new Set<string>();
  private threshold: number | null = null;
  private baselined = false;
  private lastOkAt: number | null = null;

  constructor(private readonly deps: PollerDeps) {
    this.timers = deps.timers ?? realTimers;
  }

  state(): PollerState {
    return {
      target: this.target,
      status: this.status,
      unread: this.unread,
      latest: [...this.latest],
      pausedUntil: this.isPaused() ? this.pausedUntil : null,
      lastOkAt: this.lastOkAt,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    if (this.pauseTimer !== null) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = null;
  }

  /** Switches to another server or workspace; a new target starts from what is unread now. */
  setTarget(target: PollTarget | null): void {
    const same =
      target !== null &&
      this.target !== null &&
      target.serverId === this.target.serverId &&
      target.url === this.target.url &&
      target.workspace === this.target.workspace;
    if (same) {
      if (target.serverName !== this.target?.serverName) {
        this.target = target;
        this.emit();
      }
      return;
    }
    this.target = target;
    this.generation++;
    this.status = 'idle';
    this.unread = null;
    this.latest = [];
    this.seen = new Set();
    this.threshold = null;
    this.baselined = false;
    this.lastOkAt = null;
    this.backingOff = false;
    this.emit();
    if (this.running) this.schedule(0);
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (!this.running || this.backingOff) return;
    const due = this.timers.now() + this.interval();
    if (this.nextAt === null || this.nextAt > due) this.schedule(this.interval());
  }

  /** settings.notifications: off shows nothing, the count keeps going. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.emit();
  }

  pause(ms = PAUSE_MS): void {
    this.pausedUntil = this.timers.now() + ms;
    if (this.pauseTimer !== null) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = this.timers.setTimeout(() => {
      this.pauseTimer = null;
      this.pausedUntil = null;
      this.emit();
    }, ms);
    this.emit();
  }

  resume(): void {
    this.pausedUntil = null;
    if (this.pauseTimer !== null) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = null;
    this.emit();
  }

  isPaused(): boolean {
    return this.pausedUntil !== null && this.pausedUntil > this.timers.now();
  }

  /** Polls now (the page loaded, the workspace changed, Try again). */
  pollNow(): Promise<void> {
    this.clearTimer();
    return this.run();
  }

  private emit(): void {
    this.deps.onState?.(this.state());
  }

  private interval(): number {
    return this.visible ? VISIBLE_INTERVAL_MS : HIDDEN_INTERVAL_MS;
  }

  private clearTimer(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.nextAt = null;
  }

  private schedule(ms: number): void {
    this.clearTimer();
    if (!this.running) return;
    this.nextAt = this.timers.now() + ms;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.nextAt = null;
      void this.run();
    }, ms);
  }

  private run(): Promise<void> {
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.inFlight = this.poll().finally(() => {
      this.inFlight = null;
      if (this.again) {
        this.again = false;
        void this.run();
      }
    });
    return this.inFlight;
  }

  private async poll(): Promise<void> {
    const target = this.target;
    const generation = this.generation;
    if (!target?.workspace) {
      if (target && this.status !== 'no-workspace') {
        this.status = 'no-workspace';
        this.emit();
      }
      this.schedule(this.interval());
      return;
    }
    const bound = { ...target, workspace: target.workspace };
    try {
      const count = await this.deps.client.count(bound);
      if (generation !== this.generation) return;
      const previous = this.unread;
      let items: InboxItem[] | null = null;
      if (!this.baselined || count !== previous) {
        items = count === 0 ? [] : await this.deps.client.unread(bound, FETCH_LIMIT);
        if (generation !== this.generation) return;
      }
      const now = this.timers.now();
      if (items !== null) {
        if (!this.baselined) {
          this.threshold = items.length > 0 ? newestTime(items) : now - CLOCK_SKEW_MS;
          this.remember(items);
          this.baselined = true;
        } else {
          const fresh = newItemsSince(items, this.seen, this.threshold);
          this.remember(items);
          const newest = newestTime(items);
          if (newest !== null && (this.threshold === null || newest > this.threshold))
            this.threshold = newest;
          if (fresh.length > 0 && this.enabled && !this.isPaused()) {
            const rise = previous === null ? 0 : Math.max(0, count - previous);
            this.deps.notify(bound, planNotifications(fresh, rise));
          }
        }
        this.latest = items.slice(0, 3);
      }
      this.unread = count;
      this.status = 'ok';
      this.lastOkAt = now;
      this.backingOff = false;
      this.emit();
      this.schedule(this.interval());
    } catch (error) {
      if (generation !== this.generation) return;
      this.status =
        error instanceof HttpError && (error.status === 401 || error.status === 403)
          ? 'signed-out'
          : 'failing';
      if (this.status === 'signed-out') {
        this.unread = null;
        this.latest = [];
      }
      this.backingOff = true;
      this.emit();
      this.schedule(BACKOFF_MS);
    }
  }

  private remember(items: readonly InboxItem[]): void {
    for (const item of items) this.seen.add(item.id);
    if (this.seen.size > SEEN_LIMIT) this.seen = new Set([...this.seen].slice(-SEEN_LIMIT));
  }
}

function newestTime(items: readonly InboxItem[]): number | null {
  let newest: number | null = null;
  for (const item of items) {
    const at = Date.parse(item.createdAt);
    if (!Number.isNaN(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/** The workspace header the API reads. */
export const WORKSPACE_HEADER = 'x-zamu-workspace';

export type SessionFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The inbox requests over a server session's fetch (cookies included). */
export function createInboxClient(
  fetchFor: (serverId: string) => SessionFetch,
  timeoutMs = 15_000,
): InboxClient {
  const get = async (target: PollTarget & { workspace: string }, path: string): Promise<unknown> => {
    const response = await fetchFor(target.serverId)(`${target.url}/api/v1${path}`, {
      method: 'GET',
      credentials: 'include',
      headers: { accept: 'application/json', [WORKSPACE_HEADER]: target.workspace },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new HttpError(response.status);
    return response.json();
  };
  return {
    async count(target) {
      return CountBody.parse(await get(target, '/inbox/count')).unread;
    },
    async unread(target, limit) {
      const body = PageBody.parse(await get(target, `/inbox?tab=unread&limit=${limit}`));
      return body.items.flatMap((raw) => {
        const parsed = InboxItem.safeParse(raw);
        return parsed.success ? [parsed.data] : [];
      });
    },
  };
}

/**
 * Marks notifications read from the main process (a notification's Mark read action). A cookie
 * request that isn't a GET needs an Origin equal to the server's, or the API refuses it as
 * cross-site.
 */
export async function markRead(
  fetchFn: SessionFetch,
  target: PollTarget & { workspace: string },
  ids: readonly string[],
): Promise<number> {
  const response = await fetchFn(`${target.url}/api/v1/inbox/read`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      origin: target.url,
      [WORKSPACE_HEADER]: target.workspace,
    },
    body: JSON.stringify({ ids }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new HttpError(response.status);
  const body = z.looseObject({ marked: z.number() }).parse(await response.json());
  return body.marked;
}
