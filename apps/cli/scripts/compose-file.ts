// Writes the compose file a release carries (compose.yaml on the GitHub release) from docker-compose.yml, so
// a server starts from the published image with no clone and no build. The two files cannot drift: this one is
// docker-compose.yml with the image set to one pinned reference, and without the `build` section and
// `pull_policy: never`, which only make sense in a checkout.
//
//   node apps/cli/scripts/compose-file.ts --image ghcr.io/reddevsdotio/zamu:0.19.0 [--out compose.yaml]
//
// Without --out the file goes to stdout. --source reads another file than the repository's docker-compose.yml.
// The release workflow passes the image it pushed for the tag; CI passes the image it just built and starts a
// server from the result.
//
// Edits are line by line, so the comments next to each variable stay. Each edit must match docker-compose.yml
// exactly once. When it does not, the script fails: change it together with docker-compose.yml.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docker-compose.yml');
const DOCS = 'https://github.com/reddevsdotio/zamu/blob/main/docs/self-hosting.md';
const LATEST = 'https://github.com/reddevsdotio/zamu/releases/latest/download/compose.yaml';

/** `image: ${ZAMU_IMAGE:-zamu:local}`: the tag a checkout builds and runs. */
const IMAGE_LINE = /^(\s+image:\s*)\$\{ZAMU_IMAGE\b[^}]*\}\s*$/;
const PULL_POLICY_LINE = /^\s+pull_policy:\s*never\s*$/;
const BUILD_LINE = /^(\s+)build:/;
/** [registry[:port]/]path/name with a tag or a digest, in characters YAML and compose read as they are. */
const IMAGE =
  /^(?:[a-z0-9][a-z0-9.-]*(?::\d+)?\/)?(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*(?::(\w[\w.-]*)|@sha256:[0-9a-f]{64})$/;

function fail(message: string): never {
  console.error(`compose-file: ${message}`);
  process.exit(1);
}

const isComment = (line: string) => line.trimStart().startsWith('#');
const indent = (line: string) => line.length - line.trimStart().length;

/** The indexes of the lines that match; fails unless there is exactly one. */
function only(fileLines: string[], pattern: RegExp, what: string): number {
  const found = fileLines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
  if (found.length !== 1) fail(`the source needs exactly one ${what}, found ${found.length}`);
  return found[0] as number;
}

function header(image: string): string[] {
  return [
    `# Zamu, from the image ${image}.`,
    '# Starts Postgres 18, a one-shot migration, the web app and the worker.',
    '#',
    '#   echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env',
    '#   docker compose up -d',
    '#   curl http://localhost:3000/api/healthz',
    '#',
    '# Variables come from .env next to this file (or the shell). BETTER_AUTH_SECRET is the only one you must',
    '# set. Postgres is not published on the host, and its data lives in the pgdata volume.',
    '#',
    '# To upgrade, back up the database, download the newest file over this one and run docker compose up -d:',
    `#   curl -fsSLO ${LATEST}`,
    '# Keep your own changes in .env and in a compose.override.yaml next to this file, which compose reads too.',
    '#',
    `# Configuration, backups and upgrades: ${DOCS}`,
    '# Generated from docker-compose.yml by apps/cli/scripts/compose-file.ts.',
  ];
}

const { values } = parseArgs({
  options: {
    image: { type: 'string' },
    source: { type: 'string' },
    out: { type: 'string' },
  },
});
const { image = '', source = SOURCE, out } = values;

const reference = IMAGE.exec(image);
if (!reference)
  fail(
    `--image needs an image with a tag or a digest, such as ghcr.io/reddevsdotio/zamu:0.19.0; got "${image}"`,
  );
if (reference[1] === 'latest') fail('--image must name one release; "latest" moves with every release');

let text: string;
try {
  text = readFileSync(source, 'utf8');
} catch (error) {
  fail(`cannot read the source: ${(error as Error).message}`);
}
const eol = text.includes('\r\n') ? '\r\n' : '\n';
const fileLines = text.split(eol);

// The comment at the top tells a contributor how to build from the checkout. The release file gets its own.
const bodyStart = fileLines.findIndex((line) => !isComment(line));
if (bodyStart <= 0) fail('the source must start with a comment block');

const imageIndex = only(fileLines, IMAGE_LINE, 'image line that reads ZAMU_IMAGE');
const pullPolicyIndex = only(fileLines, PULL_POLICY_LINE, '"pull_policy: never" line');
const buildIndex = only(fileLines, BUILD_LINE, '"build:" section');

const dropped = new Set<number>([pullPolicyIndex, buildIndex]);
// The build section ends at the next line that is not indented deeper than `build:`.
for (let index = buildIndex + 1; index < fileLines.length; index += 1) {
  const line = fileLines[index] as string;
  if (line.trim() && indent(line) <= indent(fileLines[buildIndex] as string)) break;
  dropped.add(index);
}
// The comment above the anchor that holds the image line says which service builds the image.
const anchorIndex = fileLines.findLastIndex(
  (line, index) => index < imageIndex && !!line && indent(line) === 0 && !isComment(line),
);
for (let index = anchorIndex - 1; index >= bodyStart && isComment(fileLines[index] as string); index -= 1) {
  dropped.add(index);
}

const body = fileLines.slice(bodyStart).flatMap((line, offset) => {
  const index = bodyStart + offset;
  if (dropped.has(index)) return [];
  if (index === anchorIndex) return ['# migrate, web and worker are three roles of this one image.', line];
  if (index === imageIndex) return [line.replace(IMAGE_LINE, `$1${image}`)];
  return [line];
});

const leftover = body.find((line) => !isComment(line) && /\bbuild:|pull_policy:|ZAMU_IMAGE/.test(line));
if (leftover) fail(`the result still builds or names a local image: "${leftover.trim()}"`);

const result = [...header(image), ...body].join(eol);
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, result);
  console.log(`wrote ${out} for ${image}`);
} else {
  process.stdout.write(result);
}
