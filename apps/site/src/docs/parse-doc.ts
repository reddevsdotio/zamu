// Reads what Starlight wants from a Markdown file that has no front matter. The title is the first heading, which
// leaves the body because Starlight prints the title itself. The description is the first paragraph.

export interface ParsedDoc {
  title: string;
  description: string;
  /** The Markdown after the title. */
  body: string;
}

export function parseDoc(source: string, file: string): ParsedDoc {
  const match = /^\s*# +(.+?) *#* *(?:\r?\n|$)/.exec(source);
  if (!match?.[1]) {
    throw new Error(`${file} has to start with a "# " heading. The site uses it as the title of the page.`);
  }
  const body = source.slice(match[0].length).trimStart();
  return { title: plainText(match[1]), description: describe(body), body };
}

/** The first paragraph that says what the page is about, so not the date above the privacy policy. */
function describe(body: string): string {
  const paragraph = body
    .split(/\r?\n\s*\n/)
    .find((block) => /^[\p{L}\d[`*]/u.test(block) && !block.startsWith('Last updated:'));
  return plainText(paragraph ?? '');
}

/** Markdown on one line, without the marks of links, bold text and code. */
function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
