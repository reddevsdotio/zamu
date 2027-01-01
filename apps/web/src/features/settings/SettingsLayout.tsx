// Settings area: the 220px settings nav and the current settings page beside it. Sits in the content
// area right of the app rail: General (name, address, leave, delete), Members, Projects (their order, M12),
// API keys (admins) and Git connections for the workspace; Your API keys, Appearance and Notifications (M9) for you. M11: a line
// at the foot of every page tells members when the server records usage, and links to what it records.
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Link } from 'react-aria-components';
import { GENERAL_SETTINGS_PATH } from '~/features/workspaces/paths';
import { useApi, useWorkspaceSlug } from '~/lib/workspace';
import { pathInWorkspace, type WorkspaceUrlSlug, workspacePath } from '~/lib/workspace-paths';
import { SettingsNav, type SettingsNavSection } from '~/ui';
import { isAdminRole } from './format';
import { meQuery } from './queries';

/** Settings pages, inside the workspace: workspacePath(slug, SETTINGS_PATHS.members). */
export const SETTINGS_PATHS = {
  general: GENERAL_SETTINGS_PATH,
  members: '/settings/members',
  projects: '/settings/projects',
  apiKeys: '/settings/api-keys',
  connections: '/settings/connections',
  myKeys: '/settings/my-keys',
  appearance: '/settings/appearance',
  notifications: '/settings/notifications',
} as const;

export const USAGE_DOCS_URL = 'https://github.com/reddevsdotio/zamu/blob/main/docs/usage.md';

export function settingsSections(
  workspace: WorkspaceUrlSlug,
  pathname: string,
  isAdmin: boolean,
): SettingsNavSection[] {
  const inner = pathInWorkspace(pathname);
  const item = (id: string, label: string, path: string) => ({
    id,
    label,
    href: workspacePath(workspace, path),
    isCurrent: inner === path || inner.startsWith(`${path}/`),
  });
  return [
    {
      label: 'Workspace',
      items: [
        item('general', 'General', SETTINGS_PATHS.general),
        item('members', 'Members', SETTINGS_PATHS.members),
        item('projects', 'Projects', SETTINGS_PATHS.projects),
        ...(isAdmin ? [item('api-keys', 'API keys', SETTINGS_PATHS.apiKeys)] : []),
        item('connections', 'Git connections', SETTINGS_PATHS.connections),
      ],
    },
    {
      label: 'You',
      items: [
        item('my-keys', 'Your API keys', SETTINGS_PATHS.myKeys),
        item('appearance', 'Appearance', SETTINGS_PATHS.appearance),
        item('notifications', 'Notifications', SETTINGS_PATHS.notifications),
      ],
    },
  ];
}

export function SettingsLayout({ children }: { children: ReactNode }) {
  const workspace = useWorkspaceSlug();
  const api = useApi();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { data: me } = useQuery(meQuery(api));
  return (
    // h-dvh keeps the layout full height on its own; inside the app shell, flex-1 sizes it instead.
    <div className="flex h-dvh min-h-0 min-w-0 flex-1 bg-bg text-fg">
      <SettingsNav sections={settingsSections(workspace, pathname, isAdminRole(me?.role))} />
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
        {me?.usageAnalytics === true ? <UsageLine /> : null}
      </section>
    </div>
  );
}

function UsageLine() {
  return (
    <p className="m-0 mt-auto shrink-0 border-t border-line-soft px-6 py-2.5 text-xs leading-normal text-fg-3">
      This server records which screens, shortcuts and commands are used. It never records what you write.{' '}
      <Link
        href={USAGE_DOCS_URL}
        target="_blank"
        rel="noreferrer"
        className="cursor-pointer whitespace-nowrap text-accent outline-none hover:underline focus-visible:focus-ring"
      >
        What is recorded
      </Link>
    </p>
  );
}
