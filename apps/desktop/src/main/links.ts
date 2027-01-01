// zamu:// links. The OS hands them over through open-url on macOS and through the command line on
// Windows and Linux (the first launch's argv, or a second launch's argv passed to the running app by
// the single-instance lock). A link to a saved server switches to it and opens the path; a link to a
// server that isn't saved shows the app's link prompt (frames 087–088) before anything of it loads.

import { DESKTOP_URL_SCHEME, stayInBrowser, webUrlFromDesktopLink } from '@zamu/contracts/desktop-links';
import type { CheckServerResult, PendingLink } from '../shared/app-api';
import { normaliseServerUrl, type SavedServer } from './servers';

/** Longest link the app accepts; anything longer is not a task link. */
export const MAX_LINK_LENGTH = 2048;

/** The first zamu:// argument of a command line, if any. */
export function findLinkInArgv(argv: readonly string[]): string | null {
  const prefix = `${DESKTOP_URL_SCHEME}://`;
  for (const arg of argv) {
    if (arg.length <= MAX_LINK_LENGTH && arg.toLowerCase().startsWith(prefix)) return arg;
  }
  return null;
}

export type ResolvedLink =
  | { kind: 'saved'; server: SavedServer; path: string }
  | { kind: 'unsaved'; link: string; origin: string; host: string; path: string; webUrl: string };

/**
 * What a zamu:// link points at: a saved server and a path on it, or a server that isn't saved. Null
 * when it isn't a zamu:// link with a host.
 */
export function resolveLink(
  link: string,
  findByOrigin: (origin: string) => SavedServer | undefined,
): ResolvedLink | null {
  if (link.length > MAX_LINK_LENGTH) return null;
  const webUrl = webUrlFromDesktopLink(link);
  if (!webUrl) return null;
  let url: URL;
  try {
    url = new URL(webUrl);
  } catch {
    return null;
  }
  const origin = normaliseServerUrl(url.origin);
  if (!origin) return null;
  const path = `${url.pathname}${url.search}${url.hash}`;
  const server = findByOrigin(origin);
  if (server) return { kind: 'saved', server, path };
  return { kind: 'unsaved', link, origin, host: url.host, path, webUrl: `${origin}${path}` };
}

export interface LinkDeps {
  findByOrigin: (origin: string) => SavedServer | undefined;
  /** Switches to a saved server and opens the path. */
  openOnServer: (server: SavedServer, path: string) => void;
  /** Shows the link prompt page. */
  showPrompt: () => void;
  /** Goes back to what the window showed before the prompt. */
  back: () => void;
  checkServer: (origin: string) => Promise<CheckServerResult>;
  addServer: (origin: string) => SavedServer;
  openExternal: (url: string) => void;
}

type Unsaved = Extract<ResolvedLink, { kind: 'unsaved' }>;

/** Links arriving before the app is ready wait; the unsaved one waits for the prompt's answer. */
export class LinkRouter {
  private ready = false;
  private readonly queue: string[] = [];
  private pending: Unsaved | null = null;

  constructor(private readonly deps: LinkDeps) {}

  /** Handles the links that arrived before the window could show anything. */
  start(): void {
    this.ready = true;
    for (const link of this.queue.splice(0)) this.handle(link);
  }

  handle(link: string): void {
    if (!this.ready) {
      this.queue.push(link);
      return;
    }
    const resolved = resolveLink(link, this.deps.findByOrigin);
    if (!resolved) return;
    if (resolved.kind === 'saved') {
      this.deps.openOnServer(resolved.server, resolved.path);
      return;
    }
    this.pending = resolved;
    this.deps.showPrompt();
  }

  pendingLink(): PendingLink | null {
    return this.pending ? { url: this.pending.link, host: this.pending.host } : null;
  }

  /** Checks the link's server; when it passes, saves it, switches to it and opens the path. */
  async accept(): Promise<CheckServerResult> {
    const pending = this.pending;
    if (!pending) return { ok: false, reason: 'unreachable' };
    const result = await this.deps.checkServer(pending.origin);
    if (!result.ok) return result;
    if (this.pending !== pending) return result;
    this.pending = null;
    const server = this.deps.addServer(result.url);
    this.deps.openOnServer(server, pending.path);
    return result;
  }

  openInBrowser(): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    // Marked: the web app may be set to hand task addresses to this app, which would bring the prompt back.
    this.deps.openExternal(stayInBrowser(pending.webUrl));
    this.deps.back();
  }

  dismiss(): void {
    this.pending = null;
    this.deps.back();
  }
}
