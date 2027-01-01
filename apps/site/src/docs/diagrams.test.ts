import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DIAGRAM_VARIABLES, diagrams } from './diagrams';

const block = (source: string) =>
  `<pre><code class="language-mermaid">${source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n</code></pre>`;

const flowchart = [
  'flowchart TD',
  '  hook["Repository webhook"] --> apply["applyRequest"]',
  '  subgraph jobs [Jobs]',
  '    poll["repository.poll"] -->|hourly| sync("repository.sync")',
  '  end',
  '  sync -.-> apply',
  '  apply ==> move{"Move?"}',
].join('\n');

it('draws a Mermaid block and leaves the other blocks alone', () => {
  const html = diagrams(
    `<p>x</p>${block(flowchart)}<pre><code class="language-sh">ls\n</code></pre>`,
    'a.md',
  );
  expect(html).toMatch(/^<p>x<\/p><figure class="d-diagram" tabindex="0" data-pagefind-ignore><svg /);
  expect(html).toContain('>Repository webhook</text>');
  expect(html).not.toContain('language-mermaid');
  expect(html).toContain('</svg></figure><pre><code class="language-sh">ls\n</code></pre>');
});

it('asks no other host for anything and brings no styles of its own', () => {
  const html = diagrams(block(flowchart), 'a.md');
  expect(html).not.toMatch(/https?:|@import|<style|<script/);
  expect(html.match(/ style="[^"]*"/g)).toEqual([expect.stringMatching(/^ style="--d-width:\d+px"$/)]);
});

it('reads only the colours that docs.css sets', () => {
  const kinds = [
    flowchart,
    'sequenceDiagram\n  A->>B: hi\n  Note over A,B: a note\n  B-->>A: yo',
    'stateDiagram-v2\n  [*] --> Open\n  Open --> Closed: close\n  Closed --> [*]',
    'classDiagram\n  class Animal {\n    +String name\n    +eat() void\n  }\n  Animal <|-- Dog',
    'erDiagram\n  TASK ||--o{ COMMENT : has\n  TASK {\n    string key PK\n  }',
  ];
  const read = new Set(
    kinds.flatMap((source) =>
      [...diagrams(block(source), 'a.md').matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]),
    ),
  );
  expect([...read].filter((name) => name !== '--bg' && !DIAGRAM_VARIABLES.includes(name ?? ''))).toEqual([]);

  const css = readFileSync(new URL('../styles/docs.css', import.meta.url), 'utf8');
  const rule = /\.d-diagram svg \{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(DIAGRAM_VARIABLES.filter((name) => !rule.includes(`${name}: var(--`))).toEqual([]);
});

it('says what a flowchart shows, for a screen reader', () => {
  const html = diagrams(block('flowchart LR\n  a["A & B"] -->|"yes"| b["<C>"]'), 'a.md');
  expect(html).toContain('role="img" aria-label="Flowchart. A &amp; B leads to &lt;C&gt; (yes)."');
});

it('breaks a label where the Markdown says so', () => {
  const html = diagrams(block('flowchart TD\n  a["One line<br/>and another"] --> b["B"]'), 'a.md');
  expect(html).toMatch(/<tspan[^>]*>One line<\/tspan><tspan[^>]*>and another<\/tspan>/);
  expect(html).toContain('aria-label="Flowchart. One line and another leads to B."');
});

it('keeps the ids of two drawings apart', () => {
  const html = diagrams(block(flowchart) + block(flowchart), 'a.md');
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
  for (const [, id] of html.matchAll(/url\(#([^)]+)\)/g)) expect(ids).toContain(id);
});

it('fails on a diagram it cannot draw and names the file', () => {
  expect(() => diagrams(block('gantt\n  title Plan'), 'docs/a.md')).toThrow(
    /cannot draw Mermaid diagram 1 of docs\/a\.md/,
  );
  expect(() => diagrams(block('xychart-beta\n  x-axis [a, b]\n  bar [1, 5]'), 'docs/a.md')).toThrow(
    /styles that docs\.css does not have/,
  );
});
