import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normaliseServerUrl, parseServersFile, partitionFor, ServerStore } from './servers';

describe('normaliseServerUrl', () => {
  it.each([
    ['projects.northwind.test', 'https://projects.northwind.test'],
    ['  projects.northwind.test/  ', 'https://projects.northwind.test'],
    ['https://projects.northwind.test/w/acme/p/PAY?x=1#y', 'https://projects.northwind.test'],
    ['http://projects.northwind.test', 'https://projects.northwind.test'],
    ['PROJECTS.Northwind.TEST', 'https://projects.northwind.test'],
    ['projects.northwind.test:8443', 'https://projects.northwind.test:8443'],
    ['https://projects.northwind.test:443', 'https://projects.northwind.test'],
    ['http://projects.northwind.test:80', 'https://projects.northwind.test'],
    ['localhost:3000', 'http://localhost:3000'],
    ['https://localhost:3000', 'http://localhost:3000'],
    ['LOCALHOST', 'http://localhost'],
    ['127.0.0.1:3000', 'http://127.0.0.1:3000'],
    ['[::1]:3000', 'http://[::1]:3000'],
    ['http://[::1]', 'http://[::1]'],
    ['192.168.1.20:3000', 'https://192.168.1.20:3000'],
  ])('%s → %s', (input, expected) => {
    expect(normaliseServerUrl(input)).toBe(expected);
  });

  it.each([
    [''],
    ['   '],
    ['ftp://projects.northwind.test'],
    ['file:///etc/passwd'],
    ['javascript:alert(1)'],
    ['https://ana:secret@projects.northwind.test'],
    ['projects northwind'],
    ['https://'],
    ['http://projects.northwind.test:99999'],
  ])('refuses %j', (input) => {
    expect(normaliseServerUrl(input)).toBeNull();
  });
});

describe('parseServersFile', () => {
  it('reads nothing from a missing or odd file', () => {
    expect(parseServersFile(null)).toEqual({ servers: [], activeId: null, extra: {} });
    expect(parseServersFile('text')).toEqual({ servers: [], activeId: null, extra: {} });
    expect(parseServersFile({ servers: 'no' })).toEqual({ servers: [], activeId: null, extra: {} });
  });

  it('drops bad entries and keeps the good ones', () => {
    const state = parseServersFile({
      version: 1,
      activeId: 'b',
      servers: [
        {
          id: 'a',
          name: 'Northwind',
          url: 'https://projects.northwind.test',
          addedAt: '2026-11-01T00:00:00.000Z',
        },
        { id: 'bad id!', name: 'x', url: 'https://x.test' },
        { id: 'c', name: 'Broken', url: 'ftp://nope' },
        { id: 'd', name: 'Duplicate origin', url: 'projects.northwind.test' },
        { id: 'a', name: 'Duplicate id', url: 'https://other.test' },
        { id: 'b', name: '', url: 'localhost:3000', workspace: 'acme' },
        { id: 'e', name: 'Bad workspace', url: 'https://e.test', workspace: 'Not A Slug' },
        42,
      ],
    });
    expect(state.servers.map((server) => [server.id, server.name, server.url, server.workspace])).toEqual([
      ['a', 'Northwind', 'https://projects.northwind.test', null],
      ['b', 'localhost:3000', 'http://localhost:3000', 'acme'],
      ['e', 'Bad workspace', 'https://e.test', null],
    ]);
    expect(state.activeId).toBe('b');
  });

  it('falls back to the first server when the active one is gone', () => {
    const state = parseServersFile({
      activeId: 'gone',
      servers: [{ id: 'a', name: 'A', url: 'https://a.test' }],
    });
    expect(state.activeId).toBe('a');
  });

  it('reads a bare list as the servers', () => {
    const state = parseServersFile([{ id: 'a', name: 'A', url: 'https://a.test' }]);
    expect(state.servers).toHaveLength(1);
    expect(state.activeId).toBe('a');
  });
});

describe('ServerStore', () => {
  let dir: string;
  let path: string;
  let ids: number;
  const now = () => new Date('2026-11-28T09:00:00.000Z');
  const store = () => new ServerStore({ path, now, newId: () => `id-${++ids}` });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zamu-servers-'));
    path = join(dir, 'servers.json');
    ids = 0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('starts empty without a file', () => {
    expect(store().list()).toEqual([]);
    expect(store().active()).toBeUndefined();
  });

  it('adds servers with the host as the default name and keeps them on disk', () => {
    const a = store();
    const first = a.add('projects.northwind.test');
    const second = a.add('localhost:3000', '  Local  ');
    expect(first).toMatchObject({
      id: 'id-1',
      name: 'projects.northwind.test',
      url: 'https://projects.northwind.test',
    });
    expect(second).toMatchObject({ name: 'Local', url: 'http://localhost:3000' });
    expect(a.active()?.id).toBe('id-1');

    const b = store();
    expect(b.list().map((server) => server.url)).toEqual([
      'https://projects.northwind.test',
      'http://localhost:3000',
    ]);
    expect(b.active()?.id).toBe('id-1');
  });

  it('returns the saved server for an origin it has already', () => {
    const a = store();
    const first = a.add('https://projects.northwind.test');
    expect(a.add('projects.northwind.test/w/acme')).toBe(first);
    expect(a.list()).toHaveLength(1);
    expect(a.findByOrigin('http://projects.northwind.test')).toBe(first);
  });

  it('refuses addresses and names it cannot use', () => {
    const a = store();
    expect(() => a.add('ftp://x')).toThrow();
    const server = a.add('a.test');
    expect(() => a.rename(server.id, '   ')).toThrow();
    expect(() => a.rename(server.id, 'x'.repeat(81))).toThrow();
    expect(() => a.rename('missing', 'Name')).toThrow(/No saved server/);
  });

  it('renames, switches and remembers the workspace', () => {
    const a = store();
    const one = a.add('a.test');
    const two = a.add('b.test');
    a.rename(two.id, 'Bravo');
    a.setActive(two.id);
    expect(a.setWorkspace(two.id, 'acme')).toBe(true);
    expect(a.setWorkspace(two.id, 'Not valid')).toBe(false);
    const b = store();
    expect(b.active()).toMatchObject({ id: two.id, name: 'Bravo', workspace: 'acme' });
    expect(b.toDesktopServers()).toEqual([
      { id: one.id, name: 'a.test', url: 'https://a.test', active: false, shortcut: 1 },
      { id: two.id, name: 'Bravo', url: 'https://b.test', active: true, shortcut: 2 },
    ]);
  });

  it('gives shortcuts to the first nine only', () => {
    const a = store();
    for (let i = 0; i < 10; i++) a.add(`s${i}.test`);
    expect(a.toDesktopServers().map((server) => server.shortcut)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, null]);
  });

  it('makes the next server active when the active one is removed', () => {
    const a = store();
    const one = a.add('a.test');
    const two = a.add('b.test');
    const three = a.add('c.test');
    a.setActive(two.id);
    a.remove(two.id);
    expect(a.active()?.id).toBe(three.id);
    a.remove(three.id);
    expect(a.active()?.id).toBe(one.id);
    a.remove(one.id);
    expect(a.active()).toBeUndefined();
  });

  it('keeps fields a newer version wrote', () => {
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        future: { a: 1 },
        activeId: 'x',
        servers: [{ id: 'x', name: 'X', url: 'https://x.test', pinned: true }],
      }),
    );
    const a = store();
    a.rename('x', 'Xray');
    const written = JSON.parse(readFileSync(path, 'utf8'));
    expect(written).toMatchObject({ version: 1, future: { a: 1 }, activeId: 'x' });
    expect(written.servers[0]).toMatchObject({ id: 'x', name: 'Xray', pinned: true });
  });

  it('moves a file that is not JSON aside instead of losing it', () => {
    writeFileSync(path, '{ not json');
    const a = store();
    expect(a.list()).toEqual([]);
    expect(readdirSync(dir).some((name) => name.startsWith('servers.json.unreadable-'))).toBe(true);
    a.add('a.test');
    expect(JSON.parse(readFileSync(path, 'utf8')).servers).toHaveLength(1);
  });

  it('names each server its own persistent session', () => {
    expect(partitionFor('id-1')).toBe('persist:server-id-1');
  });
});
