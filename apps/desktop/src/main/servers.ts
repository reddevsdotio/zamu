// The saved servers (userData/servers.json): their names and origins, which one is active, and the
// workspace each last showed. Each server gets its own Electron session (persist:server-<id>), so
// switching keeps everyone signed in and removing a server clears its cookies and storage. Reads accept
// older and partly broken files: a bad entry is dropped, not the whole list, and fields this version
// doesn't know are kept on write.

import { randomUUID } from 'node:crypto';
import type { DesktopServer } from '@zamu/contracts/desktop';
import { WORKSPACE_SLUG_PATTERN } from '@zamu/contracts/primitives';
import { z } from 'zod';
import { readJsonFile, writeJsonFile } from './json-file';

/** Hosts that map to http; every other host is https. Same set as the zamu:// link helpers. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const MAX_SERVER_NAME_LENGTH = 80;

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.toLowerCase());
}

/**
 * The origin a typed address stands for, or null when it can't be one. localhost, 127.0.0.1 and [::1]
 * use http and every other host https, whatever the address says, so that saved servers and zamu://
 * links agree. The port is kept; the path, query and credentials are not accepted or dropped.
 */
export function normaliseServerUrl(input: string): string | null {
  const text = input.trim();
  if (text === '' || /\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '' || url.hostname === '') return null;
  const protocol = isLocalHost(url.hostname) ? 'http:' : 'https:';
  // Re-parse so a default port of the old scheme (http://host:80) isn't carried over as explicit.
  const port = url.port === '' ? '' : `:${url.port}`;
  try {
    return new URL(`${protocol}//${url.hostname}${port}`).origin;
  } catch {
    return null;
  }
}

/** The host and port of a saved origin, the default name of a server. */
export function hostOf(origin: string): string {
  return new URL(origin).host;
}

/** The Electron session partition of a server. */
export function partitionFor(id: string): string {
  return `persist:server-${id}`;
}

export const ServerId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const ServerName = z.string().trim().min(1).max(MAX_SERVER_NAME_LENGTH);
export const WorkspaceSlugText = z.string().min(2).max(40).regex(WORKSPACE_SLUG_PATTERN);

const SavedServerEntry = z.looseObject({
  id: ServerId,
  name: z.string(),
  url: z.string(),
  addedAt: z.string().optional(),
  workspace: z.string().nullable().optional(),
});

export interface SavedServer {
  id: string;
  name: string;
  /** The normalised origin. */
  url: string;
  addedAt: string;
  /** The workspace the server's pages last reported; polled for notifications. */
  workspace: string | null;
  /** Fields a newer version of the app wrote, kept as they were. */
  extra: Record<string, unknown>;
}

export interface ServersState {
  servers: SavedServer[];
  activeId: string | null;
  /** Top-level fields a newer version wrote. */
  extra: Record<string, unknown>;
}

const FILE_VERSION = 1;

/** Reads whatever servers.json holds into a valid state, dropping what can't be used. */
export function parseServersFile(raw: unknown): ServersState {
  let entries: unknown[] = [];
  let activeId: unknown = null;
  let extra: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    entries = raw;
  } else if (raw !== null && typeof raw === 'object') {
    const { servers, activeId: active, version: _version, ...rest } = raw as Record<string, unknown>;
    entries = Array.isArray(servers) ? servers : [];
    activeId = active;
    extra = rest;
  }
  const servers: SavedServer[] = [];
  const seenIds = new Set<string>();
  const seenOrigins = new Set<string>();
  for (const entry of entries) {
    const parsed = SavedServerEntry.safeParse(entry);
    if (!parsed.success) continue;
    const { id, name, url, addedAt, workspace, ...rest } = parsed.data;
    const origin = normaliseServerUrl(url);
    if (!origin || seenIds.has(id) || seenOrigins.has(origin)) continue;
    seenIds.add(id);
    seenOrigins.add(origin);
    const cleanName = ServerName.safeParse(name);
    servers.push({
      id,
      name: cleanName.success ? cleanName.data : hostOf(origin),
      url: origin,
      addedAt: typeof addedAt === 'string' ? addedAt : new Date(0).toISOString(),
      workspace:
        typeof workspace === 'string' && WorkspaceSlugText.safeParse(workspace).success ? workspace : null,
      extra: rest,
    });
  }
  const active =
    typeof activeId === 'string' && servers.some((server) => server.id === activeId)
      ? activeId
      : (servers[0]?.id ?? null);
  return { servers, activeId: active, extra };
}

export function serializeServers(state: ServersState): unknown {
  return {
    ...state.extra,
    version: FILE_VERSION,
    activeId: state.activeId,
    servers: state.servers.map((server) => ({
      ...server.extra,
      id: server.id,
      name: server.name,
      url: server.url,
      addedAt: server.addedAt,
      workspace: server.workspace,
    })),
  };
}

export class ServerNotFoundError extends Error {
  constructor(id: string) {
    super(`No saved server has the id ${id}.`);
    this.name = 'ServerNotFoundError';
  }
}

export interface ServerStoreOptions {
  /** Path of servers.json. */
  path: string;
  now?: () => Date;
  newId?: () => string;
}

/** The saved servers, written back to disk on every change. */
export class ServerStore {
  private state: ServersState;
  private readonly path: string;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor({ path, now = () => new Date(), newId = randomUUID }: ServerStoreOptions) {
    this.path = path;
    this.now = now;
    this.newId = newId;
    this.state = parseServersFile(readJsonFile(path, now));
  }

  list(): SavedServer[] {
    return [...this.state.servers];
  }

  get(id: string): SavedServer | undefined {
    return this.state.servers.find((server) => server.id === id);
  }

  require(id: string): SavedServer {
    const server = this.get(id);
    if (!server) throw new ServerNotFoundError(id);
    return server;
  }

  active(): SavedServer | undefined {
    return this.state.activeId ? this.get(this.state.activeId) : undefined;
  }

  /** The saved server with this origin (any address form), if there is one. */
  findByOrigin(address: string): SavedServer | undefined {
    const origin = normaliseServerUrl(address);
    return origin ? this.state.servers.find((server) => server.url === origin) : undefined;
  }

  /** Saves a server; an origin already saved returns the saved one unchanged. */
  add(address: string, name?: string): SavedServer {
    const origin = normaliseServerUrl(address);
    if (!origin) throw new Error(`${address} is not a server address.`);
    const existing = this.state.servers.find((server) => server.url === origin);
    if (existing) return existing;
    const trimmed = name === undefined ? '' : name.trim();
    const server: SavedServer = {
      id: this.newId(),
      name: trimmed === '' ? hostOf(origin) : ServerName.parse(trimmed),
      url: origin,
      addedAt: this.now().toISOString(),
      workspace: null,
      extra: {},
    };
    this.state.servers.push(server);
    if (!this.state.activeId) this.state.activeId = server.id;
    this.save();
    return server;
  }

  rename(id: string, name: string): SavedServer {
    const server = this.require(id);
    server.name = ServerName.parse(name);
    this.save();
    return server;
  }

  /** Forgets a server. The next one in the list becomes active when it was the active one. */
  remove(id: string): SavedServer {
    const server = this.require(id);
    const index = this.state.servers.indexOf(server);
    this.state.servers.splice(index, 1);
    if (this.state.activeId === id) {
      const next = this.state.servers[Math.min(index, this.state.servers.length - 1)];
      this.state.activeId = next?.id ?? null;
    }
    this.save();
    return server;
  }

  setActive(id: string): SavedServer {
    const server = this.require(id);
    if (this.state.activeId !== id) {
      this.state.activeId = id;
      this.save();
    }
    return server;
  }

  /** Remembers the workspace a server's pages show; false when the slug isn't one. */
  setWorkspace(id: string, slug: string): boolean {
    const server = this.get(id);
    if (!server || !WorkspaceSlugText.safeParse(slug).success) return false;
    if (server.workspace !== slug) {
      server.workspace = slug;
      this.save();
    }
    return true;
  }

  /** The list as the bridge and the app's pages see it: shortcuts 1 to 9 in list order. */
  toDesktopServers(): DesktopServer[] {
    return this.state.servers.map((server, index) => toDesktopServer(server, index, this.state.activeId));
  }

  toDesktopServer(id: string): DesktopServer {
    const index = this.state.servers.findIndex((server) => server.id === id);
    const server = this.state.servers[index];
    if (!server) throw new ServerNotFoundError(id);
    return toDesktopServer(server, index, this.state.activeId);
  }

  private save(): void {
    writeJsonFile(this.path, serializeServers(this.state));
  }
}

function toDesktopServer(server: SavedServer, index: number, activeId: string | null): DesktopServer {
  return {
    id: server.id,
    name: server.name,
    url: server.url,
    active: server.id === activeId,
    shortcut: index < 9 ? index + 1 : null,
  };
}
