// The desktop app polls the Inbox of the workspace on screen (M9 plan, call 14). Notifications belong to
// one workspace and the API needs its slug, so the page reports the slug on every route change inside
// /w/<slug>/; after the window closes the app keeps polling the last one it heard.

import type { ZamuDesktopBridge } from '@zamu/contracts';
import { useEffect } from 'react';
import { workspaceSlugFromPath } from '~/lib/workspace-paths';

/** Calls bridge.workspaceChanged(slug) whenever `pathname` changes to a page under /w/<slug>/. */
export function useReportWorkspace(bridge: ZamuDesktopBridge | null, pathname: string): void {
  useEffect(() => {
    if (!bridge) return;
    const slug = workspaceSlugFromPath(pathname);
    if (slug) bridge.workspaceChanged(slug);
  }, [bridge, pathname]);
}
