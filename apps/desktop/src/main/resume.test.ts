import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pathOn, RESUME_MAX_AGE_MS, saveResume, takeResume } from './resume';
import type { SavedServer } from './servers';

const server: SavedServer = {
  id: 'a',
  name: 'Northwind',
  url: 'https://projects.northwind.test',
  addedAt: '2026-11-01T00:00:00.000Z',
  workspace: 'acme',
  extra: {},
};
const page = `${server.url}/w/acme/p/PAY/PAY-142?tab=notes#note-1`;

describe('pathOn', () => {
  it('takes the path of a page of the server only', () => {
    expect(pathOn(server.url, page)).toBe('/w/acme/p/PAY/PAY-142?tab=notes#note-1');
    expect(pathOn(server.url, 'https://login.northwind.test/authorize')).toBeNull();
    expect(pathOn(server.url, '//elsewhere.test/w/acme')).toBeNull();
    expect(pathOn(server.url, 'about:blank')).toBeNull();
  });
});

describe('the place kept across an update', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zamu-resume-'));
    file = join(dir, 'resume.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('opens the page once', () => {
    saveResume(file, server, page, 1000);
    expect(takeResume(file, server, 2000)).toBe('/w/acme/p/PAY/PAY-142?tab=notes#note-1');
    expect(existsSync(file)).toBe(false);
    expect(takeResume(file, server, 3000)).toBeUndefined();
  });

  it('saves nothing for a page of another site', () => {
    saveResume(file, server, 'https://login.northwind.test/authorize', 1000);
    expect(existsSync(file)).toBe(false);
  });

  it('starts at home after an hour, on another server or with an odd file', () => {
    saveResume(file, server, page, 1000);
    expect(takeResume(file, server, 1001 + RESUME_MAX_AGE_MS)).toBeUndefined();
    saveResume(file, server, page, 1000);
    expect(takeResume(file, { ...server, id: 'b' }, 2000)).toBeUndefined();
    saveResume(file, server, page, 1000);
    expect(takeResume(file, undefined, 2000)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ serverId: 'a', path: '//elsewhere.test/', savedAt: 1000 }));
    expect(takeResume(file, server, 2000)).toBeUndefined();
    writeFileSync(file, 'not json');
    expect(takeResume(file, server, 2000)).toBeUndefined();
  });
});
