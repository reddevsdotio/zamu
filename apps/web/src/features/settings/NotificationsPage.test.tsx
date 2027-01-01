import { ORPCError } from '@orpc/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, NotificationSettings } from '@zamu/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDesktop, uninstallFakeDesktop } from '~/features/desktop/fake-bridge';
import { renderInWorkspace, testWorkspace } from '~/lib/testing';
import { DESKTOP_DOWNLOAD_URL } from '../shell/desktop-app';
import { TASK_LINKS_KEY } from '../shell/task-links';
import { NotificationsPage } from './NotificationsPage';

// Settings › You › Notifications (frames 031–034) against a fake /me: each switch saves on change with
// PATCH /me { notifications }, a refusal puts the switch back and says why, and the desktop and agents
// sections read as designed.

// The settings queries module imports the server functions (and the database); this page uses none.
vi.mock('./server', () => ({}));

const ANA = '00000000-0000-4000-8000-000000000001';

let settings: NotificationSettings;
let updates: Partial<NotificationSettings>[];
let refuse: boolean;

function me(): Me {
  return {
    user: {
      id: ANA,
      name: 'Ana Ruiz',
      email: 'ana@example.com',
      kind: 'person',
      responsible: null,
      theme: 'system',
    },
    workspace: { id: 'w1', name: 'Northwind Labs', slug: 'acme' },
    role: 'owner',
    auth: { method: 'session', scope: null },
    notifications: { ...settings },
  } as Me;
}

const client = {
  me: {
    get: async () => me(),
    update: async ({ notifications }: { notifications: Partial<NotificationSettings> }) => {
      updates.push(notifications);
      if (refuse) throw new ORPCError('FORBIDDEN', { status: 403, message: 'Sessions only' });
      settings = { ...settings, ...notifications };
      return me();
    },
  },
  members: {
    list: async () => ({
      items: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          name: 'claude-dev',
          email: null,
          kind: 'agent',
          role: 'member',
          responsible: { id: ANA, name: 'Ana Ruiz', kind: 'person' },
          lastActiveAt: null,
          apiKeyCount: 1,
          joinedAt: '2026-10-01T09:00:00.000Z',
        },
      ],
    }),
  },
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  renderInWorkspace(
    <QueryClientProvider client={queryClient}>
      <NotificationsPage />
    </QueryClientProvider>,
    { workspace: testWorkspace(client) },
  );
}

beforeEach(() => {
  settings = { mention: true, assigned: true, review: true, agentFinished: true, dates: false };
  updates = [];
  refuse = false;
});

afterEach(() => {
  uninstallFakeDesktop();
  localStorage.clear();
});

describe('notification settings', () => {
  it('lists the five switches with their state and words', async () => {
    renderPage();
    const group = await screen.findByRole('group', { name: 'Notifications' });
    await waitFor(() => expect(within(group).getByRole('switch', { name: 'Mentions' })).toBeEnabled());
    expect(within(group).getAllByRole('switch')).toHaveLength(5);
    expect(within(group).getByRole('switch', { name: 'Mentions' })).toBeChecked();
    expect(within(group).getByRole('switch', { name: 'Check-again and due dates' })).not.toBeChecked();
    expect(screen.getByText(/Sent at 7:00, server time\./)).toBeInTheDocument();
    expect(screen.getByText(/Work notes notify only the people they mention\./)).toBeInTheDocument();
  });

  it('saves a switch as soon as it changes', async () => {
    renderPage();
    const review = await screen.findByRole('switch', { name: 'Needs your review' });
    await waitFor(() => expect(review).toBeEnabled());
    const user = userEvent.setup();
    await user.click(review);
    await waitFor(() => expect(updates).toEqual([{ review: false }]));
    expect(review).not.toBeChecked();
    await user.click(screen.getByRole('switch', { name: 'Check-again and due dates' }));
    await waitFor(() => expect(updates).toEqual([{ review: false }, { dates: true }]));
    expect(settings).toMatchObject({ review: false, dates: true });
  });

  it('puts the switch back and says why when the save fails', async () => {
    refuse = true;
    renderPage();
    const mentions = await screen.findByRole('switch', { name: 'Mentions' });
    await waitFor(() => expect(mentions).toBeEnabled());
    await userEvent.setup().click(mentions);
    expect(await screen.findByText(/Couldn't save that switch, so it was switched back\./)).toHaveTextContent(
      'Only people signed in here can change them.',
    );
    expect(mentions).toBeChecked();
  });

  it('switches task links to the desktop app in this browser, off by default', async () => {
    renderPage();
    const row = screen.getByRole('switch', { name: 'Open task links in the desktop app' });
    expect(row).not.toBeChecked();
    const user = userEvent.setup();
    await user.click(row);
    expect(row).toBeChecked();
    expect(localStorage.getItem(TASK_LINKS_KEY)).toBe('1');
    await user.click(row);
    expect(row).not.toBeChecked();
    expect(localStorage.getItem(TASK_LINKS_KEY)).toBeNull();
    expect(updates).toEqual([]);
  });

  it('leaves the task links switch out inside the desktop app', async () => {
    installFakeDesktop();
    renderPage();
    expect(await screen.findByText(/You're in Zamu for desktop\./)).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Open task links in the desktop app' })).toBeNull();
  });

  it('links the desktop downloads and names the viewer’s agent', async () => {
    renderPage();
    for (const platform of ['macOS', 'Windows', 'Linux']) {
      expect(screen.getByRole('link', { name: `Download for ${platform}` })).toHaveAttribute(
        'href',
        DESKTOP_DOWNLOAD_URL,
      );
    }
    expect(
      await screen.findByText(/A mention of claude-dev reaches it the next time it runs\./),
    ).toBeInTheDocument();
    expect(screen.getByText('zamu inbox')).toBeInTheDocument();
  });
});
