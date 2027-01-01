// The caller: user, workspace, role and how far their credentials reach; their preferences.
// The workspace is the one the request resolved to, named by its current slug.
// M9: the notification switches (notifications.ts stores them). Agents have none: theirs read as
// all on.
// M11: whether the server records usage, so the web app knows when to collect.
import { DEFAULT_NOTIFICATION_SETTINGS, Me, UpdateMeInput } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { type Actor, authorize, isSession } from './authz';
import type { UsageContext } from './context';
import { NotFound, parseInput } from './errors';
import { loadUsers, toProjectRef, userRef } from './internal';
import { loadNotificationSettings, saveNotificationSettings } from './notifications';

export async function getMe({ db, usage }: UsageContext, actor: Actor): Promise<Me> {
  authorize(actor, 'workspace.read');
  const [[me], [workspace], notifications] = await Promise.all([
    db.select().from(schema.user).where(eq(schema.user.id, actor.userId)).limit(1),
    db.select().from(schema.organization).where(eq(schema.organization.id, actor.workspaceId)).limit(1),
    actor.kind === 'agent'
      ? Promise.resolve({ ...DEFAULT_NOTIFICATION_SETTINGS })
      : loadNotificationSettings(db, actor.userId),
  ]);
  if (!me || !workspace) throw new NotFound('User or workspace not found');

  const responsible =
    me.kind === 'agent' && me.responsibleUserId
      ? (await loadUsers(db, [me.responsibleUserId])).get(me.responsibleUserId)
      : undefined;

  let scope = null;
  if (actor.scope) {
    const { projects, access } = actor.scope;
    if (projects === 'all') scope = { projects: 'all' as const, access };
    else {
      const rows = projects.length
        ? await db
            .select({
              id: schema.project.id,
              key: schema.project.key,
              name: schema.project.name,
              priority: schema.project.priority,
            })
            .from(schema.project)
            .where(
              and(eq(schema.project.workspaceId, actor.workspaceId), inArray(schema.project.id, projects)),
            )
        : [];
      scope = { projects: rows.filter((row) => projects.includes(row.id)).map(toProjectRef), access };
    }
  }

  return Me.parse({
    user: {
      id: me.id,
      name: me.name,
      email: me.kind === 'agent' ? null : me.email,
      kind: me.kind,
      responsible: responsible ? userRef(responsible) : null,
      theme: me.theme,
    },
    workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    role: actor.role,
    auth: { method: isSession(actor) ? 'session' : 'api_key', scope },
    notifications: me.kind === 'agent' ? { ...DEFAULT_NOTIFICATION_SETTINGS } : notifications,
    usageAnalytics: usage?.enabled ?? false,
  });
}

/**
 * Changes the caller's own preferences: the theme, the notification switches (M9), or both. People
 * signed in with a session only: API keys and agents get Forbidden. Only what was sent is written,
 * in one transaction. Returns the updated Me.
 */
export async function updateMe(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof UpdateMeInput>,
): Promise<Me> {
  authorize(actor, 'profile.update');
  const { theme, notifications } = parseInput(UpdateMeInput, input);
  await ctx.db.transaction(async (tx) => {
    if (theme !== undefined) {
      const [row] = await tx
        .update(schema.user)
        .set({ theme })
        .where(eq(schema.user.id, actor.userId))
        .returning({ id: schema.user.id });
      if (!row) throw new NotFound('User not found');
    }
    if (notifications) await saveNotificationSettings(tx, actor.userId, notifications);
  });
  return getMe(ctx, actor);
}
