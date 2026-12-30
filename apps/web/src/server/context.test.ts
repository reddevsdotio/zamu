// What the server's context does with USAGE_ANALYTICS (M11): the recorder it builds, and the log line
// of a write that failed.
import type { UsageEventRecord } from '@zamu/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServerContext } from './context';

/** Nothing listens on port 1, so every write fails. */
const ENV = {
  DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/zamu',
  BETTER_AUTH_SECRET: '0123456789abcdef0123456789ABCDEF',
  BETTER_AUTH_URL: 'http://localhost:3000',
};

const EVENT: UsageEventRecord = {
  kind: 'api',
  workspaceId: '0192f0c1-0000-7000-8000-000000000001',
  name: 'tasks.get',
  actorId: '0192f0c1-0000-7000-8000-000000000002',
  onBehalfOfId: null,
  client: 'cli',
  machine: 'kaggia',
  props: { transport: 'rest', method: 'GET' },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createServerContext and USAGE_ANALYTICS', () => {
  it('records nothing unless the setting is on', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const value of [undefined, '', 'off']) {
      const { usage, pool } = createServerContext({ ...ENV, USAGE_ANALYTICS: value });
      expect(usage.enabled).toBe(false);
      usage.record(EVENT);
      await usage.stop();
      await pool.end();
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('logs why events could not be written, without the events', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { usage, pool } = createServerContext({ ...ENV, USAGE_ANALYTICS: 'on' });
    expect(usage.enabled).toBe(true);
    usage.record(EVENT);
    await usage.stop();
    await pool.end();
    expect(logged).toHaveBeenCalledTimes(1);
    const line = logged.mock.calls[0]?.join(' ') ?? '';
    expect(line).toContain('server: usage events could not be written:');
    expect(line).toContain('ECONNREFUSED');
    expect(line).not.toContain('kaggia');
  });
});
