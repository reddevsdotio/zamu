// The line in Settings that tells members the server records usage (M11): there while it does, with a
// link to what is recorded, and gone otherwise.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import { meFixture } from '@zamu/contracts/testing/fixtures';
import { describe, expect, it, vi } from 'vitest';
import { renderInWorkspace, testWorkspace } from '~/lib/testing';
import { meQuery } from './queries';
import { SettingsLayout, USAGE_DOCS_URL } from './SettingsLayout';

vi.mock('./server', () => ({}));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouterState: () => '/w/acme/settings/general',
}));

function renderSettings(usage: { usageAnalytics?: boolean }) {
  const workspace = testWorkspace({ me: { get: async () => ({ ...meFixture, ...usage }) } });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.setQueryData(meQuery(workspace.api).queryKey, { ...meFixture, ...usage });
  renderInWorkspace(
    <QueryClientProvider client={queryClient}>
      <SettingsLayout>
        <h1>General</h1>
      </SettingsLayout>
    </QueryClientProvider>,
    { workspace },
  );
}

const LINE = /This server records which screens, shortcuts and commands are used/;

describe('SettingsLayout', () => {
  it('says that usage is recorded and links to what is', () => {
    renderSettings({ usageAnalytics: true });
    expect(screen.getByText(LINE)).toHaveTextContent('It never records what you write.');
    expect(screen.getByRole('link', { name: 'What is recorded' })).toHaveAttribute('href', USAGE_DOCS_URL);
  });

  it.each([{ usageAnalytics: false }, {}])('says nothing while usage is off (%o)', (usage) => {
    renderSettings(usage);
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument();
    expect(screen.queryByText(LINE)).not.toBeInTheDocument();
  });
});
