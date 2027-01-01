// What the terminal card shows and what its Copy button copies. A command is written once, as the reader would
// type it, and may run over several lines with a backslash at the end of each. The card keeps those lines, and
// the clipboard gets each command on one line.

/** A plain string is a command. `out` is a line the command prints, and `error` is one it prints as a failure. */
export type TerminalLine = string | { out: string } | { error: string };

export interface TerminalRow {
  kind: 'command' | 'continued' | 'out' | 'error';
  text: string;
}

/** The rows of the card: one per line, with the indent of a continued line left to the styles. */
export function terminalRows(lines: TerminalLine[]): TerminalRow[] {
  return lines.flatMap((line): TerminalRow[] => {
    if (typeof line !== 'string') {
      return 'out' in line ? [{ kind: 'out', text: line.out }] : [{ kind: 'error', text: line.error }];
    }
    return line
      .split('\n')
      .map((text, index) =>
        index === 0 ? { kind: 'command', text } : { kind: 'continued', text: text.trimStart() },
      );
  });
}

/** The text for the clipboard: the commands without their output, each one on a single line. */
export function terminalText(lines: TerminalLine[]): string {
  return lines
    .filter((line) => typeof line === 'string')
    .map((command) => command.replace(/[ \t]*\\\n[ \t]*/g, ' '))
    .join('\n');
}
