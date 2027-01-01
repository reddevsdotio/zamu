import { expect, it } from 'vitest';
import { codeCards, lineKinds } from './code-cards';

it('puts a block in a card with its language and a Copy button', () => {
  const html = codeCards('<p>x</p><pre><code class="language-json">{ "a": 1 }\n</code></pre><p>y</p>');
  expect(html).toMatch(/^<p>x<\/p><figure class="z-term d-code">.*<span>json<\/span>/);
  expect(html).toContain('data-copy-code');
  expect(html).toContain('<code>{ "a": 1 }</code></pre></figure><p>y</p>');
});

it('gives each command a prompt and none to comments, empty lines and the rest of a command', () => {
  const lines = [
    '# Start it',
    'curl -fsSLO \\',
    '  https://example.com/compose.yaml',
    '',
    'docker compose up -d',
  ];
  expect(lineKinds(lines, 'sh')).toEqual(['o', 'c', 'k', 'o', 'c']);
});

it('follows a quoted text over several lines', () => {
  const lines = ["psql -c '", '  select 1', "'  # it's done", 'zamu tasks list'];
  expect(lineKinds(lines, 'sh')).toEqual(['c', 'o', 'o', 'c']);
});

it('takes the prompts of a session out of the text and marks what the commands printed', () => {
  expect(lineKinds(['$ zamu whoami', 'claude-dev (agent)'], 'text')).toEqual(['c', 'out']);
  const html = codeCards('<pre><code class="language-text">$ zamu whoami\nclaude-dev\n</code></pre>');
  expect(html).toContain('<span class="c">zamu whoami</span>\n<span class="out">claude-dev</span>');
});

it('gives no prompts to scripts, .env lines and other languages', () => {
  expect(lineKinds(['#!/bin/sh', 'set -eu'], 'sh')).toBeUndefined();
  expect(
    lineKinds(['OIDC_ISSUER=https://auth.example.com/', '# Optional:', 'OIDC_SIGNUP=auto'], 'sh'),
  ).toBeUndefined();
  expect(lineKinds(['services:'], 'yaml')).toBeUndefined();
});
