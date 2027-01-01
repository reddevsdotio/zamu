// Turns the code blocks of a rendered docs page into the command card of the design: the language, a Copy button and
// the code. In a shell block every command gets a prompt, which the styles draw, so neither a selection nor the Copy
// button picks it up. copy-code.ts handles the click.

/**
 * c: a command · k: the line after one that ends in a backslash · o: a comment, an empty line or the rest of a
 * quoted text · out: a line that a command printed, which Copy leaves out.
 */
type LineKind = 'c' | 'k' | 'o' | 'out';

const BLOCK = /<pre[^>]*><code(?: class="language-([^"\s]+)[^"]*")?[^>]*>([\s\S]*?)<\/code><\/pre>/g;

export function codeCards(html: string): string {
  return html.replace(BLOCK, (_, language: string | undefined, code: string) => card(code, language));
}

function card(code: string, language = 'text'): string {
  const lines = code.replace(/\n$/, '').split('\n');
  const kinds = lineKinds(lines.map(decode), language);
  const body = kinds
    ? lines.map((line, index) => shellLine(line, kinds[index] ?? 'o')).join('\n')
    : lines.join('\n');
  return [
    '<figure class="z-term d-code">',
    `<figcaption class="z-term-h" data-pagefind-ignore><span>${language}</span><span class="sp"></span>`,
    '<button type="button" class="z-copy" data-copy-code aria-live="polite">Copy</button></figcaption>',
    `<pre class="z-term-b" tabindex="0"><code>${body}</code></pre></figure>`,
  ].join('');
}

function shellLine(line: string, kind: LineKind): string {
  return `<span class="${kind}">${kind === 'c' ? line.replace(/^\$ /, '') : line}</span>`;
}

/** The kind of each line, or undefined for a block that gets no prompts: other languages, scripts and .env lines. */
export function lineKinds(lines: string[], language: string): LineKind[] | undefined {
  // A session shows its own prompts. Every other line in it is what a command printed.
  if (lines[0]?.startsWith('$ ')) {
    return lines.map((line, index) => {
      if (line.startsWith('$ ')) return 'c';
      return lines[index - 1]?.endsWith('\\') ? 'k' : 'out';
    });
  }
  if (language !== 'sh' || lines[0]?.startsWith('#!')) return undefined;
  if (lines.every((line) => /^(#.*|[A-Z][A-Z\d_]*=\S*.*|\s*)$/.test(line))) return undefined;

  let openQuote: string | undefined;
  return lines.map((line, index) => {
    if (openQuote === undefined && lines[index - 1]?.endsWith('\\')) {
      openQuote = quoteAfter(line, openQuote);
      return 'k';
    }
    const kind = openQuote !== undefined || /^\s*(#|$)/.test(line) ? 'o' : 'c';
    openQuote = quoteAfter(line, openQuote);
    return kind;
  });
}

/** The quote that is still open at the end of the line. A command goes on until it closes. */
function quoteAfter(line: string, open: string | undefined): string | undefined {
  let quote = open;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '\\' && quote !== "'") index++;
    else if (quote) quote = char === quote ? undefined : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '#' && /^$|\s/.test(line[index - 1] ?? '')) return undefined;
  }
  return quote;
}

/** The text of a code block, which the renderer escaped. */
export function decode(html: string): string {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/g, "'")
    .replace(/&amp;/g, '&');
}
