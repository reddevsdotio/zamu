// The page an address belongs to, as usage analytics names it (M11): the route pattern of the deepest
// match (/w/$workspace/p/$projectKey/$taskKey) with the project and task key from its parameters, never
// the address itself. The pattern is the route's own full path, so an index page keeps its last slash;
// that is the form the server knows it by (server/usage-routes.ts), and it drops any other.
import type { AnyRouter } from '@tanstack/react-router';
import { ProjectKeyInput, splitTaskKey, TaskKeyInput } from '@zamu/contracts';

export interface UsagePage {
  /** The slug in the address: events are sent to the workspace they happened in. */
  workspace: string;
  route: string;
  project: string | null;
  task: string | null;
}

/** The page at `pathname`; null for an address no route answers and for pages outside a workspace. */
export function usagePageOf(router: Pick<AnyRouter, 'getMatchedRoutes'>, pathname: string): UsagePage | null {
  try {
    const [, params, route] = router.getMatchedRoutes(pathname);
    const { workspace, projectKey, taskKey } = params;
    // An address nothing answers matches the layout above it, and a layout is not a page.
    if (!route || route.children || !workspace) return null;
    const project = ProjectKeyInput.safeParse(projectKey).data ?? null;
    const task = TaskKeyInput.safeParse(taskKey).data ?? null;
    // /p/PAY/BACK-12 names an id of PAY's Backlog.md files, not a task of a project BACK.
    const isOwnTask = task !== null && splitTaskKey(task)?.projectKey === project;
    return { workspace, route: route.fullPath, project, task: isOwnTask ? task : null };
  } catch {
    // The router reports a malformed address itself; measuring must not get in its way.
    return null;
  }
}
