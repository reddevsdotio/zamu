// The names the browser gives pages must be the server's, letter for letter: it drops any other. Runs the
// app's real route tree through the router and compares it with the server's list.
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { routeTree } from '~/routeTree.gen';
import { PAGE_ROUTES } from '~/server/usage-routes';
import { usagePageOf } from './page';

const router = createRouter({
  routeTree,
  context: { queryClient: new QueryClient() },
  history: createMemoryHistory({ initialEntries: ['/'] }),
});

const PARAMS: Record<string, string> = {
  $workspace: 'acme',
  $projectKey: 'PAY',
  $taskKey: 'PAY-142',
  $milestoneId: '0198a3b2-7c11-7e53-9d1c-2f1f6f0f8b11',
  $cycleNumber: '4',
};

/** An address of the page a pattern stands for. */
const addressOf = (pattern: string) =>
  pattern.replace(/\$\w+/g, (name) => PARAMS[name] ?? 'missing').replace(/(.)\/$/, '$1');

describe('usagePageOf', () => {
  it('names every workspace page as the server knows it', () => {
    const patterns = [...PAGE_ROUTES].filter((pattern) => pattern.startsWith('/w/$workspace'));
    expect(patterns.length).toBeGreaterThan(20);
    expect(patterns).toContain('/w/$workspace/');
    expect(patterns).toContain('/w/$workspace/p/$projectKey/');
    for (const pattern of patterns) {
      expect(addressOf(pattern)).not.toContain('missing');
      expect(usagePageOf(router, addressOf(pattern))?.route, pattern).toBe(pattern);
    }
  });

  it('takes the workspace, the project and the task from the address', () => {
    expect(usagePageOf(router, '/w/acme/p/PAY/PAY-142')).toEqual({
      workspace: 'acme',
      route: '/w/$workspace/p/$projectKey/$taskKey',
      project: 'PAY',
      task: 'PAY-142',
    });
    expect(usagePageOf(router, '/w/acme/p/pay/pay-786.1')).toMatchObject({
      project: 'PAY',
      task: 'PAY-786.1',
    });
    expect(usagePageOf(router, '/w/acme/inbox')).toMatchObject({ project: null, task: null });
  });

  it('keeps only what has the shape of a key', () => {
    expect(usagePageOf(router, '/w/acme/p/my%20secret%20plan/notes')).toMatchObject({
      project: null,
      task: null,
    });
    // An id from the project's Backlog.md files is not a task of a project BACK.
    expect(usagePageOf(router, '/w/acme/p/PAY/BACK-12')).toMatchObject({ project: 'PAY', task: null });
  });

  it('is null without a page: no such address, or outside a workspace', () => {
    expect(usagePageOf(router, '/w/acme/nothing/here')).toBeNull();
    expect(usagePageOf(router, '/welcome')).toBeNull();
    expect(usagePageOf(router, '/signin')).toBeNull();
  });
});
