// A phone stacks the cells of a table and drops its header, so a cell such as "yes" would stand alone. In a table of
// three or more columns every cell after the first carries the name of its column, and the styles print it there.

export function tableLabels(html: string): string {
  return html.replace(/<table[\s\S]*?<\/table>/g, (table) => {
    const names = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((match) =>
      (match[1] ?? '')
        .replace(/<[^>]+>/g, '')
        .replaceAll('"', '&quot;')
        .trim(),
    );
    if (names.length < 3) return table;
    return table.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => {
      let column = -1;
      return row.replace(/<td\b/g, (cell) => {
        column++;
        return column > 0 && names[column] ? `${cell} data-label="${names[column]}"` : cell;
      });
    });
  });
}
