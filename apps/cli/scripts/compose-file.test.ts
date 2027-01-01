// Runs compose-file.ts the way the release workflow and CI do, with node, against the repository's
// docker-compose.yml: the release file must keep every line of it but the ones that build the image, so the
// two cannot drift. Small sources in a temporary directory cover what the script refuses.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, 'compose-file.ts');
const COMPOSE = resolve(HERE, '../../../docker-compose.yml');
const IMAGE = 'ghcr.io/reddevsdotio/zamu:0.19.0';

/** The lines of docker-compose.yml that only make sense in a checkout, which builds the image. */
const BUILD_ONLY = ['  pull_policy: never', '    build:', '      context: .'];
const LOCAL_IMAGE = `  image: \${ZAMU_IMAGE:-zamu:local}`;

const SMALL = `# How to run it from a checkout.
name: zamu

# migrate builds the image.
x-app: &app
  image: \${ZAMU_IMAGE:-zamu:local}
  pull_policy: never
  init: true

services:
  migrate:
    <<: *app
    build:
      context: .
      args:
        ZAMU_VERSION: dev
    command: ["migrate"]
  web:
    <<: *app
    # The web app.
    command: ["web"]
`;

let dir: string;

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function source(text: string): string {
  const path = join(dir, 'docker-compose.yml');
  writeFileSync(path, text);
  return path;
}

const isComment = (line: string) => line.trimStart().startsWith('#');
/** Everything compose reads: the lines that are neither blank nor a comment. */
const settings = (text: string) => text.split('\n').filter((line) => line.trim() && !isComment(line));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zamu-compose-file-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the release file for docker-compose.yml', () => {
  const compose = readFileSync(COMPOSE, 'utf8');
  const release = () => {
    const result = run('--image', IMAGE);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    return result.stdout;
  };

  it('keeps every setting but the build ones, in the same order, and adds none', () => {
    const expected = settings(compose)
      .filter((line) => !BUILD_ONLY.includes(line))
      .map((line) => (line === LOCAL_IMAGE ? `  image: ${IMAGE}` : line));

    // The three build lines and the image line are in docker-compose.yml, or the lists above are out of date.
    expect(settings(compose)).toEqual(expect.arrayContaining([...BUILD_ONLY, LOCAL_IMAGE]));
    expect(settings(release())).toEqual(expected);
  });

  it('runs one pinned image and builds nothing', () => {
    const text = release();
    const images = settings(text).filter((line) => /^\s+image:/.test(line));

    expect(images).toEqual([`  image: ${IMAGE}`, '    image: postgres:18']);
    expect(settings(text).join('\n')).not.toMatch(/build:|pull_policy|ZAMU_IMAGE|latest/);
  });

  it('keeps the comments next to the variables and services', () => {
    const start = compose.split('\n').findIndex((line) => line.startsWith('x-app:'));
    const comments = compose
      .split('\n')
      .slice(start + 1)
      .filter(isComment);

    expect(comments.length).toBeGreaterThan(5);
    expect(release().split('\n')).toEqual(expect.arrayContaining(comments));
  });

  it('starts with how to run it and drops the instructions for a checkout', () => {
    const text = release();

    expect(text.startsWith(`# Zamu, from the image ${IMAGE}.\n`)).toBe(true);
    expect(text).toContain('#   echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env\n');
    expect(text).toContain('#   docker compose up -d\n');
    expect(text).toContain('releases/latest/download/compose.yaml');
    expect(text).not.toMatch(/--build|\.env\.example|migrate service builds/);
    expect(text.endsWith('volumes:\n  pgdata:\n')).toBe(true);
  });
});

describe('compose-file.ts', () => {
  it('drops the whole build section and the comment about the build', () => {
    const result = run('--image', 'zamu:ci-abc123', '--source', source(SMALL));

    expect(result.status).toBe(0);
    expect(result.stdout.split('\n').slice(-16).join('\n')).toBe(`name: zamu

# migrate, web and worker are three roles of this one image.
x-app: &app
  image: zamu:ci-abc123
  init: true

services:
  migrate:
    <<: *app
    command: ["migrate"]
  web:
    <<: *app
    # The web app.
    command: ["web"]
`);
    expect(result.stdout).not.toContain('How to run it from a checkout');
  });

  it('writes the file with --out, in a directory it creates', () => {
    const out = join(dir, 'release', 'compose.yaml');
    const result = run('--image', IMAGE, '--source', source(SMALL), '--out', out);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`wrote ${out} for ${IMAGE}\n`);
    expect(readFileSync(out, 'utf8')).toBe(run('--image', IMAGE, '--source', source(SMALL)).stdout);
  });

  it('keeps Windows line endings', () => {
    const result = run('--image', IMAGE, '--source', source(SMALL.replaceAll('\n', '\r\n')));

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`  image: ${IMAGE}\r\n  init: true\r\n`);
    expect(result.stdout.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it.each(['localhost:5000/zamu:0.19.0', 'zamu:local', `ghcr.io/reddevsdotio/zamu@sha256:${'a'.repeat(64)}`])(
    'accepts %s',
    (image) => {
      const result = run('--image', image, '--source', source(SMALL));

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`  image: ${image}\n`);
    },
  );

  it.each([
    ['', 'needs an image with a tag or a digest'],
    ['ghcr.io/reddevsdotio/zamu', 'needs an image with a tag or a digest'],
    ['localhost:5000/zamu', 'needs an image with a tag or a digest'],
    [`zamu:\${TAG}`, 'needs an image with a tag or a digest'],
    ['zamu:0.19.0 # x', 'needs an image with a tag or a digest'],
    ['ghcr.io/reddevsdotio/zamu:latest', 'must name one release; "latest" moves with every release'],
  ])('refuses the image "%s"', (image, message) => {
    const result = run('--image', image, '--source', source(SMALL));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`compose-file: --image ${message}`);
    expect(result.stdout).toBe('');
  });

  it.each([
    [
      'no image line',
      SMALL.replace(`${LOCAL_IMAGE}\n`, ''),
      'the source needs exactly one image line that reads ZAMU_IMAGE, found 0',
    ],
    [
      'a fixed image',
      SMALL.replace(LOCAL_IMAGE, '  image: zamu:local'),
      'the source needs exactly one image line that reads ZAMU_IMAGE, found 0',
    ],
    [
      'no pull policy',
      SMALL.replace('  pull_policy: never\n', ''),
      'the source needs exactly one "pull_policy: never" line, found 0',
    ],
    [
      'two build sections',
      `${SMALL}  worker:\n    build:\n      context: .\n`,
      'the source needs exactly one "build:" section, found 2',
    ],
    [
      'no build section',
      SMALL.replace(/ {4}build:\n(?: {6}.*\n)+/, ''),
      'the source needs exactly one "build:" section, found 0',
    ],
    ['no comment at the top', SMALL.replace(/^#.*\n/, ''), 'the source must start with a comment block'],
  ])('fails on a source with %s', (_name, text, message) => {
    const result = run('--image', IMAGE, '--source', source(text));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`compose-file: ${message}`);
    expect(result.stdout).toBe('');
  });

  it('fails when the source cannot be read', () => {
    const result = run('--image', IMAGE, '--source', join(dir, 'missing.yml'));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('compose-file: cannot read the source');
  });
});
