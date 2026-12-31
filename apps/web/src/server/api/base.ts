// The oRPC implementer of the /api/v1 contract and the middleware every procedure runs:
// error mapping first, then the actor. Both run before input validation, so a request without
// credentials gets 401 even when its input is also wrong. M6: the actor carries the machine and
// branch the CLI sent (requestSource), which core writes on activity rows and comments.
// 0.10: the workspace comes from the key, or for a session from the x-zamu-workspace header (else the
// workspace used last). Not signed in is 401; signed in but outside the named workspace is 403
// NOT_A_MEMBER; a key sent with another workspace's slug is 403 WORKSPACE_MISMATCH.
// M11: around both, every call whose caller is known is recorded as a usage event (../usage.ts), refused
// ones with their problem code. The two ingest routes are not: they would double every event.
import { implement, ORPCError } from '@orpc/server';
import { resolveActor } from '@zamu/auth';
import { contract } from '@zamu/contracts';
import type { Actor, CoreContext } from '@zamu/core';
import { requestSource } from '../context';
import { recordCall } from '../usage';
import { toApiError } from './errors';

/** What each call starts with. HTTP handlers and the server-side client build it per request. */
export interface ApiContext {
  /** Database, Better Auth and links, shared by the process. */
  core: CoreContext;
  /**
   * Request headers: the session cookie or `Authorization: Bearer zamu_live_...`, and the optional
   * x-zamu-workspace header naming the workspace by slug.
   */
  headers: Headers;
  /** Echoed in error bodies and the x-request-id header. */
  requestId?: string;
  /** How the call came in over HTTP. Missing for the server's own calls while it renders a page. */
  via?: { transport: 'rest' | 'rpc'; method: string };
  /** Set by the recording middleware; the auth middleware puts the caller in it. */
  caller?: { actor?: Actor };
}

/** Context after the auth middleware. */
export interface AuthedContext extends ApiContext {
  actor: Actor;
}

const os = implement(contract).$context<ApiContext>();

const NOT_RECORDED: ReadonlySet<string> = new Set(['usage.recordEvents', 'usage.recordCli']);

const recorded = os.middleware(async ({ context, next, path, procedure }, input) => {
  const name = path.join('.');
  if (!context.core.usage?.enabled || NOT_RECORDED.has(name)) return next();
  const caller: NonNullable<ApiContext['caller']> = {};
  const startedAt = performance.now();
  const record = (status: number, code: string | null) =>
    recordCall(context.core, {
      name,
      transport: context.via?.transport ?? 'ssr',
      method: context.via?.method ?? null,
      actor: caller.actor,
      headers: context.headers,
      input,
      status,
      code,
      startedAt,
    });
  try {
    const result = await next({ context: { caller } });
    record(procedure['~orpc'].route.successStatus ?? 200, null);
    return result;
  } catch (error) {
    // `problems` runs inside this middleware, so what arrives here has its final status and code.
    if (error instanceof ORPCError) record(error.status, error.code);
    else record(500, 'INTERNAL_SERVER_ERROR');
    throw error;
  }
});

const problems = os.middleware(async ({ context, next }) => {
  try {
    return await next();
  } catch (error) {
    throw toApiError(error, context.requestId);
  }
});

const authenticated = os.middleware(async ({ context, next, errors }) => {
  const result = await resolveActor(context.core, { headers: context.headers });
  if (!result.ok) {
    const { code, message } = result;
    // WORKSPACE_MISMATCH: the key is valid, so the refusal is recorded in the key's own workspace.
    if (context.caller && result.actor) context.caller.actor = result.actor;
    if (code === 'NOT_A_MEMBER') throw errors.NOT_A_MEMBER({ message, data: {} });
    if (code === 'WORKSPACE_MISMATCH') throw errors.WORKSPACE_MISMATCH({ message, data: {} });
    throw errors.UNAUTHORIZED({ message, data: {} });
  }
  const { actor } = result;
  if (context.caller) context.caller.actor = actor;
  const source = requestSource(context.headers);
  return next({ context: { actor: source ? { ...actor, source } : actor } });
});

/** Implementer for procedures that need a signed-in user or a valid API key (all of /api/v1). */
export const api = os.use(recorded).use(problems).use(authenticated);
