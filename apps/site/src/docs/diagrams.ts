// Draws the Mermaid blocks of a rendered docs page while the site builds, so the page shows a drawing and loads no
// script for it. GitHub draws the same block from the Markdown. beautiful-mermaid lays a diagram out without a
// browser. The style block it writes is taken out, because it loads a font from Google and applies to every svg of
// the page. docs.css gives the drawing the site's font and the colours of the theme in its place.
import { parseMermaid, renderMermaidSVG } from 'beautiful-mermaid';
import { decode } from './code-cards';

const BLOCK = /<pre[^>]*><code class="language-mermaid[^"]*"[^>]*>([\s\S]*?)<\/code><\/pre>/g;

/**
 * The variables a drawing reads for its colours. docs.css sets each one on `.d-diagram svg`, apart from `--bg`,
 * which is the site's own token. A test fails when the library starts to read another.
 */
export const DIAGRAM_VARIABLES = [
  '--_text',
  '--_text-sec',
  '--_text-muted',
  '--_text-faint',
  '--_line',
  '--_arrow',
  '--_node-fill',
  '--_node-stroke',
  '--_group-fill',
  '--_group-hdr',
  '--_inner-stroke',
  '--_key-badge',
];

/** Replaces every Mermaid block with its drawing. A diagram that cannot be drawn fails the build. */
export function diagrams(html: string, file: string): string {
  let count = 0;
  return html.replace(BLOCK, (_, code: string) => {
    count++;
    try {
      return figure(decode(code), count);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`The site cannot draw Mermaid diagram ${count} of ${file}. ${reason}`, {
        cause: error,
      });
    }
  });
}

function figure(source: string, index: number): string {
  const drawn = renderMermaidSVG(source, { transparent: true, padding: 2, nodeSpacing: 16 })
    .replace(/<style>[\s\S]*?<\/style>\s*/, '')
    .replace(/^<svg([^>]*?) style="[^"]*"/, '<svg$1')
    .replace(' xmlns="http://www.w3.org/2000/svg"', '');
  // A chart comes with a second style block, and its colours are not in docs.css.
  if (/<style|@import|https?:/.test(drawn)) {
    throw new Error('This kind of diagram needs styles that docs.css does not have.');
  }

  const width = Math.ceil(Number(/ width="([\d.]+)"/.exec(drawn)?.[1]));
  if (!width) throw new Error('The drawing has no width.');
  const label = describe(source);
  const svg = drawn
    .replace(
      '<svg',
      `<svg${label ? ` role="img" aria-label="${attribute(label)}"` : ''} style="--d-width:${width}px"`,
    )
    // Two drawings on one page would share the ids of their arrowheads.
    .replaceAll(' id="', ` id="d${index}-`)
    .replaceAll('url(#', `url(#d${index}-`)
    // Boxes get the corners of the site's cards.
    .replaceAll('rx="0" ry="0"', 'rx="6" ry="6"');

  // A wide drawing scrolls inside its figure, which takes focus so the arrow keys can scroll it. The search index
  // leaves the labels out: they repeat what the text around the diagram says.
  return `<figure class="d-diagram" tabindex="0" data-pagefind-ignore>${svg}</figure>`;
}

/** What a flowchart says, for a screen reader: one sentence per arrow. Other kinds keep their text as it is. */
function describe(source: string): string | undefined {
  if (!/^\s*(?:flowchart|graph)\b/.test(source)) return undefined;
  const { nodes, edges } = parseMermaid(source);
  if (edges.length === 0) return undefined;
  const name = (id: string) => nodes.get(id)?.label ?? id;
  const sentences = edges.map(
    (edge) => `${name(edge.source)} leads to ${name(edge.target)}${edge.label ? ` (${edge.label})` : ''}.`,
  );
  return `Flowchart. ${sentences.join(' ')}`;
}

function attribute(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\s+/g, ' ');
}
