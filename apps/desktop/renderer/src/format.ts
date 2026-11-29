// Words the app's pages build from data: how an address is shown, what a failed check means, relative
// times and the platform's shortcut symbols. Plain functions, so the pages and their tests share them.

import type { DesktopPlatform } from '@zamu/contracts/desktop';
import { type CheckServerFailure, MIN_SERVER_VERSION } from '../../src/shared/app-api';

/** The host a person typed, for messages: "https://Projects.Example.com/x" reads "projects.example.com". */
export function typedHost(address: string): string {
  return address
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase();
}

/** A saved server's address as the list shows it: the host for https, the whole origin for http. */
export function displayAddress(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.host : parsed.origin;
  } catch {
    return url;
  }
}

/** The host of a normalised origin. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Why an address can't be added, in a sentence that names it. */
export function checkFailureText(reason: CheckServerFailure, host: string, version?: string): string {
  switch (reason) {
    case 'not-zamu':
      return `${host} answers, but it isn’t a Zamu server. Check the address: it’s the one you sign in at.`;
    case 'unreachable':
      return `Can’t reach ${host}. Check the spelling and your connection, or ask whoever runs the server.`;
    case 'too-old':
      return `${host} runs ${version ? `Zamu ${version}` : 'an older Zamu'}. This app needs ${MIN_SERVER_VERSION} or later. Ask whoever runs the server to update it; the browser keeps working meanwhile.`;
  }
}

/** "⌘2" on macOS, "Ctrl+2" elsewhere. */
export function modKey(platform: DesktopPlatform, key: string): string {
  return platform === 'mac' ? `⌘${key}` : `Ctrl+${key}`;
}

/** "12 minutes ago", "2 hours ago", "just now". */
export function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** Whole seconds until a time, never below zero. */
export function secondsUntil(iso: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
}
