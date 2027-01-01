import { expect, it } from 'vitest';
import { tableLabels } from './table-labels';

const table = (head: string[], ...rows: string[][]) => {
  const cells = (tag: string, row: string[]) =>
    `<tr>${row.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${cells('th', head)}</thead><tbody>${rows.map((row) => cells('td', row)).join('')}</tbody></table>`;
};

it('names the column in every cell after the first', () => {
  const html = tableLabels(
    table(['Variable', '<code>Required</code>', 'Meaning'], ['PORT', 'no', ''], ['URL', 'yes', 'x']),
  );
  expect(html).toContain('<td>PORT</td><td data-label="Required">no</td>');
  expect(html).toContain('<td>URL</td><td data-label="Required">yes</td><td data-label="Meaning">x</td>');
});

it('leaves a table of two columns as it is', () => {
  const html = table(['Key', 'What it does'], ['N', 'New task']);
  expect(tableLabels(html)).toBe(html);
});
