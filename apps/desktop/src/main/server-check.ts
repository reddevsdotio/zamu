// The address check on the add-server page and before opening a link to an unsaved server: the
// address is normalised, then its /api/healthz has to say { app: 'zamu', version } with a version of
// 0.14.0 or later (the first that reports them; 0.13.0 added the Inbox). A local build reports 0.0.0-dev
// and is accepted. A server from before the version field answers { status: 'ok' } only and reads as too
// old.

import { z } from 'zod';
import { type CheckServerResult, MIN_SERVER_VERSION } from '../shared/app-api';
import { normaliseServerUrl } from './servers';

export const DEV_SERVER_VERSION = '0.0.0-dev';
export const CHECK_TIMEOUT_MS = 10_000;

type Version = [number, number, number];

function parseVersion(text: string): Version | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(text.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Whether the app supports a server reporting this version. Prerelease tags count as their release. */
export function isSupportedServerVersion(version: string): boolean {
  if (version === DEV_SERVER_VERSION) return true;
  const have = parseVersion(version);
  const need = parseVersion(MIN_SERVER_VERSION);
  if (!have || !need) return false;
  for (let i = 0; i < 3; i++) {
    const a = have[i] as number;
    const b = need[i] as number;
    if (a !== b) return a > b;
  }
  return true;
}

const HealthBody = z.looseObject({
  status: z.string().optional(),
  app: z.string().optional(),
  version: z.string().optional(),
});

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function checkServer(
  address: string,
  fetchFn: FetchLike,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckServerResult> {
  const origin = normaliseServerUrl(address);
  if (!origin) return { ok: false, reason: 'unreachable' };
  let response: Response;
  try {
    response = await fetchFn(`${origin}/api/healthz`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: 'not-zamu' };
  }
  const parsed = HealthBody.safeParse(body);
  if (!parsed.success) return { ok: false, reason: 'not-zamu' };
  const { app, version, status } = parsed.data;
  if (app !== 'zamu') {
    // Zamu before the field said { status: 'ok' } and nothing else.
    const keys = Object.keys(parsed.data);
    return status === 'ok' && keys.length === 1
      ? { ok: false, reason: 'too-old' }
      : { ok: false, reason: 'not-zamu' };
  }
  const reported = version ?? DEV_SERVER_VERSION;
  if (!isSupportedServerVersion(reported)) return { ok: false, reason: 'too-old', version: reported };
  return { ok: true, url: origin, version: reported };
}
