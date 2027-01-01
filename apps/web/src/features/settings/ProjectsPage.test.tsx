import { ORPCError } from '@orpc/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectRanking, SetProjectRankingInput } from '@zamu/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderInWorkspace, testWorkspace } from '~/lib/testing';
import { ProjectsPage } from './ProjectsPage';
import { frameProjects, frameTasks, projectsOf } from './ranking.testing';

// Settings › Projects (M12) against a fake /projects/ranking: what an owner and a member see, moves with the
// keyboard and the request each one sends, a refused save, and the preview before, during and after a move.

// The settings queries module imports the server functions (and the database); this page uses none.
vi.mock('./server', () => ({}));

let ranking: ProjectRanking;
let requests: SetProjectRankingInput[];
/** Settles each save. By default the server takes it. */
let answer: (input: SetProjectRankingInput) => Promise<ProjectRanking>;

const client = {
  projects: {
    getRanking: async () => ranking,
    setRanking: (input: SetProjectRankingInput) => {
      requests.push(input);
      return answer(input);
    },
  },
  // Only their query keys are used: a save refetches them.
  home: {},
  tasks: {},
};

/** What the server does with a ranking (project-ranking.ts in core): positions as listed, the rest unranked. */
async function save(input: SetProjectRankingInput): Promise<ProjectRanking> {
  const levels = ['high', 'normal', 'low'] as const;
  const placed = ranking.projects.map((project) => {
    const level = levels.find((each) => input[each].includes(project.key));
    return level
      ? { ...project, priority: level, priorityPosition: input[level].indexOf(project.key) }
      : { ...project, priorityPosition: null };
  });
  ranking = {
    ...ranking,
    projects: placed.toSorted(
      (a, b) =>
        levels.indexOf(a.priority) - levels.indexOf(b.priority) ||
        (a.priorityPosition ?? 99) - (b.priorityPosition ?? 99) ||
        a.name.localeCompare(b.name),
    ),
  };
  return ranking;
}

beforeEach(() => {
  ranking = { projects: frameProjects, canEdit: true, preview: frameTasks };
  requests = [];
  answer = save;
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  renderInWorkspace(
    <QueryClientProvider client={queryClient}>
      <ProjectsPage />
    </QueryClientProvider>,
    { workspace: testWorkspace(client) },
  );
  return { queryClient, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

/** The list's rows by name. Everything but the drop places is hidden while a row is lifted. */
const rowNames = () =>
  within(screen.getByRole('grid', { name: 'Projects by priority', hidden: true }))
    .getAllByRole('row', { hidden: true })
    .flatMap((row) => row.getAttribute('aria-label')?.split(',')[0] ?? []);

/** By its heading: a region that is hidden while a row is lifted has no name to find it by. */
const preview = () => {
  const panel = screen.getByText('On Home', { selector: 'h2, h2 *' }).closest('section');
  if (!panel) throw new Error('The preview is missing');
  return panel;
};
const previewKeys = () =>
  within(preview())
    .getAllByRole('listitem', { hidden: true })
    .map((row) => row.firstElementChild?.textContent);
const marked = () =>
  within(preview())
    .getAllByRole('listitem', { hidden: true })
    .filter((row) => row.hasAttribute('data-changed'))
    .map((row) => row.firstElementChild?.textContent);

/** Tab into the list, go to a handle with the arrows and lift with Enter. */
async function lift(user: User, handle: string) {
  await screen.findByRole('grid', { name: 'Projects by priority' });
  await user.tab();
  const button = screen.getByRole('button', { name: handle });
  for (let i = 0; i < 12 && document.activeElement !== button; i++) await user.keyboard('{ArrowDown}');
  expect(button).toHaveFocus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByText(/^Moving /)).toBeInTheDocument());
  // React Aria starts to listen for the arrows a frame after the lift, with the row in its own place.
  await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Insert /));
}

const START = [
  'Harbor',
  'Payments',
  'Normal starts here',
  'Atlas',
  'CLI',
  'Docs site',
  'Lighthouse',
  'Marketing site',
  'Low starts here',
  'Platform ops',
  'Experiments',
];

describe('what the viewer sees', () => {
  it('gives an owner one list with both lines, a handle on every row and the numbers', async () => {
    renderPage();
    await screen.findByRole('grid', { name: 'Projects by priority' });
    expect(rowNames()).toEqual(START);
    expect(screen.getAllByRole('button', { name: /^Move / })).toHaveLength(START.length);
    expect(screen.getByRole('button', { name: 'Move the Normal line' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Atlas, Normal, number 3, 3 open' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Docs site, Normal, not ranked, 5 open' })).toBeInTheDocument();
    expect(screen.getByText(/^Not ranked\. These tie/)).toBeInTheDocument();
    expect(screen.getByText(/Changes save as you make them\./)).toBeInTheDocument();
    expect(screen.queryByText('Owners and admins set this order.')).not.toBeInTheDocument();
  });

  it('gives a member the same list and preview without handles', async () => {
    ranking = { ...ranking, canEdit: false };
    renderPage();
    const list = await screen.findByRole('list', { name: 'Projects by priority' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(START.length);
    expect(screen.getByText('Owners and admins set this order.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Drag/)).not.toBeInTheDocument();
    expect(previewKeys()).toHaveLength(8);
  });

  it('says how to fill High, and that Low is empty, while every project is Normal', async () => {
    ranking = { ...ranking, projects: projectsOf([['ATL', 'Atlas', 'normal', null]]) };
    renderPage();
    expect(
      await screen.findByText('No project is High yet. Drag one up here, or drag the Normal line down.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No project is Low yet.')).toBeInTheDocument();
  });

  it('says so and offers a retry when the list can’t load', async () => {
    const load = vi
      .spyOn(client.projects, 'getRanking')
      .mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }));
    const { user } = renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the order of the projects.");
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('grid', { name: 'Projects by priority' })).toBeInTheDocument();
    load.mockRestore();
  });
});

describe('moving with the keyboard', () => {
  it('moves a project across a line and saves the whole ranking', async () => {
    const { user, queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await lift(user, 'Move Atlas');
    await user.keyboard('{ArrowUp}');
    expect(screen.getByText('Moving Atlas below Payments')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(requests).toEqual([{ high: ['HBR', 'PAY', 'ATL'], normal: ['CLI'], low: ['OPS', 'LAB'] }]),
    );
    await waitFor(() => expect(rowNames().slice(0, 4)).toEqual(['Harbor', 'Payments', 'Atlas', START[2]]));
    expect(screen.queryByText(/^Moving /)).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /^Atlas, High, number 3,/ })).toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
    // The ranking and the list of projects, Home, and the task lists.
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey?.[0])).toEqual([
      ['w', 'acme', 'projects'],
      ['w', 'acme', 'home'],
      ['w', 'acme', 'tasks'],
    ]);
  });

  it('moves a line, and marks the projects it passes', async () => {
    const { user } = renderPage();
    await lift(user, 'Move the Normal line');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByText('Moving the Normal line above Docs site')).toBeInTheDocument();
    const crossed = document.querySelectorAll('[data-crossed]');
    expect([...crossed].map((row) => row.textContent)).toEqual([
      expect.stringContaining('Atlas'),
      expect.stringContaining('CLI'),
    ]);
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(requests).toEqual([{ high: ['HBR', 'PAY', 'ATL', 'CLI'], normal: [], low: ['OPS', 'LAB'] }]),
    );
    await waitFor(() => expect(rowNames()[4]).toBe('Normal starts here'));
  });

  it('never takes the Normal line below the Low line', async () => {
    const { user } = renderPage();
    await lift(user, 'Move the Normal line');
    // Five projects down it stands right above the Low line; the next place is back at the top.
    await user.keyboard('{ArrowDown>5/}');
    expect(screen.getByText('Moving the Normal line below Marketing site')).toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Moving the Normal line above Harbor')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText(/^Moving /)).not.toBeInTheDocument());
  });

  it('cancels with Escape, and sends nothing for a drop in the same place', async () => {
    const { user } = renderPage();
    await lift(user, 'Move Atlas');
    await user.keyboard('{ArrowUp}{Escape}');
    await waitFor(() => expect(screen.queryByText(/^Moving /)).not.toBeInTheDocument());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Insert /));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByText(/^Moving /)).not.toBeInTheDocument());
    expect(rowNames()).toEqual(START);
    expect(requests).toEqual([]);
  });
});

describe('a save that fails', () => {
  it('shows the move at once, then puts the list back and says why', async () => {
    let refuse = () => {};
    answer = () =>
      new Promise((_, reject) => {
        refuse = () =>
          reject(
            new ORPCError('FORBIDDEN', {
              status: 403,
              message: "Only owners and admins set a project's priority",
            }),
          );
      });
    const { user } = renderPage();
    await lift(user, 'Move Payments');
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(rowNames().slice(0, 2)).toEqual(['Payments', 'Harbor']));
    await waitFor(() => expect(requests).toHaveLength(1));
    refuse();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the order, so the list is back as it was. Only owners and admins set a project's priority.",
    );
    expect(rowNames()).toEqual(START);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps a later move while an earlier one fails', async () => {
    const settle: (() => void)[] = [];
    answer = (input) =>
      new Promise((resolve, reject) => {
        settle.push(
          requests.length === 1
            ? () => reject(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))
            : () => resolve(save(input)),
        );
      });
    const { user } = renderPage();
    await lift(user, 'Move Payments');
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(settle).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Payments' })).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Insert /));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => expect(rowNames().slice(0, 3)).toEqual(['Harbor', START[2], 'Payments']));
    // The second request waits for the first.
    expect(requests).toHaveLength(1);
    settle[0]?.();
    await waitFor(() => expect(settle).toHaveLength(2));
    expect(rowNames().slice(0, 3)).toEqual(['Harbor', START[2], 'Payments']);
    settle[1]?.();
    await waitFor(() => expect(ranking.projects[1]).toMatchObject({ key: 'PAY', priority: 'normal' }));
    expect(rowNames().slice(0, 3)).toEqual(['Harbor', START[2], 'Payments']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('the preview of Home', () => {
  const SAVED = ['HBR-65', 'OPS-41', 'HBR-30', 'PAY-142', 'HBR-4', 'ATL-12', 'CLI-8', 'OPS-77'];

  it('lists the first eight tasks in Home’s order', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'On Home' });
    expect(previewKeys()).toEqual(SAVED);
    expect(marked()).toEqual([]);
    expect(preview()).toHaveTextContent('Eight of your open tasks, in the order Home lists them.');
    expect(preview()).toHaveTextContent('OPS-41 is marked High, so it rises out of a Low project.');
  });

  it('follows a move before the drop, and goes back when it is canceled', async () => {
    const { user } = renderPage();
    await lift(user, 'Move the Normal line');
    expect(previewKeys()).toEqual(SAVED);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(previewKeys()).toEqual([
      'HBR-65',
      'OPS-41',
      'HBR-30',
      'PAY-142',
      'ATL-12',
      'CLI-8',
      'HBR-4',
      'OPS-77',
    ]);
    expect(marked()).toEqual(['ATL-12', 'CLI-8']);
    expect(preview()).toHaveTextContent('With Atlas and CLI in High, ATL-12 and CLI-8 move above HBR-4.');
    expect(requests).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(previewKeys()).toEqual(SAVED));
    expect(marked()).toEqual([]);
  });

  it('says so when no open task is assigned to the viewer', async () => {
    ranking = { ...ranking, preview: [] };
    renderPage();
    expect(
      await screen.findByText(/^No open task is assigned to you, so there is nothing to preview\./),
    ).toBeInTheDocument();
    expect(within(preview()).queryByRole('list')).not.toBeInTheDocument();
  });
});
