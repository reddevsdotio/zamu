// The New project dialog wired to the API: who gets the Priority field (M12), and what is sent.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceRole } from '@zamu/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewProjectProvider, useNewProject } from '~/features/shell/new-project';
import { testWorkspace } from '~/lib/testing';
import { WorkspaceProvider } from '~/lib/workspace';
import { NewProjectDialogHost } from './NewProjectDialogHost';
import { meQuery } from './queries';

const { create, navigate } = vi.hoisted(() => ({ create: vi.fn(), navigate: vi.fn() }));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate }),
}));

function OpenButton() {
  const { open } = useNewProject();
  return (
    <button type="button" onClick={open}>
      Open
    </button>
  );
}

async function openAs(role: WorkspaceRole) {
  const workspace = testWorkspace({ projects: { create }, me: { get: () => new Promise(() => {}) } });
  const queryClient = new QueryClient();
  queryClient.setQueryData(meQuery(workspace.api).queryKey, { role } as never);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace}>
        <NewProjectProvider>
          <OpenButton />
          <NewProjectDialogHost />
        </NewProjectProvider>
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Open' }));
  await user.type(screen.getByLabelText('Name'), 'Payments');
  return user;
}

beforeEach(() => {
  create.mockReset().mockResolvedValue({ key: 'PAY' });
  navigate.mockReset();
});

describe('NewProjectDialogHost', () => {
  it.each(['owner', 'admin'] as const)('lets an %s create a project with a priority', async (role) => {
    const user = await openAs(role);
    await user.click(screen.getByRole('button', { name: /Priority/ }));
    await user.click(screen.getByRole('option', { name: 'Low' }));
    await user.click(screen.getByRole('button', { name: /Create project/ }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toEqual({ name: 'Payments', key: 'PAY', priority: 'low' });
  });

  it('leaves the priority out for a member, on screen and in the request', async () => {
    const user = await openAs('member');
    expect(screen.queryByText('Priority')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Create project/ }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toEqual({ name: 'Payments', key: 'PAY' });
  });
});
