import { describe, expect, it } from 'vitest';
import { type TerminalLine, terminalRows, terminalText } from './terminal';

const quickStart: TerminalLine[] = [
  'curl -fsSLO \\\n  https://example.com/compose.yaml',
  'echo "SECRET=$(openssl rand -base64 32)" > .env',
  'docker compose up -d',
];

describe('terminalText', () => {
  it('joins a continued command and keeps one command per line', () => {
    expect(terminalText(quickStart)).toBe(
      [
        'curl -fsSLO https://example.com/compose.yaml',
        'echo "SECRET=$(openssl rand -base64 32)" > .env',
        'docker compose up -d',
      ].join('\n'),
    );
  });

  it('joins a command that runs over more than two lines', () => {
    expect(terminalText(['helm install zamu \\\n  --set a=1 \\\n  --set b=2'])).toBe(
      'helm install zamu --set a=1 --set b=2',
    );
  });

  it('leaves out what the commands print', () => {
    expect(terminalText(['zamu inbox', { out: 'Nothing new' }, { error: 'zamu: no key' }])).toBe(
      'zamu inbox',
    );
  });

  it('leaves a backslash inside a line alone', () => {
    expect(terminalText(['printf "a\\nb"'])).toBe('printf "a\\nb"');
  });
});

describe('terminalRows', () => {
  it('shows the continued line as its own row, without its indent', () => {
    expect(terminalRows(quickStart).slice(0, 3)).toEqual([
      { kind: 'command', text: 'curl -fsSLO \\' },
      { kind: 'continued', text: 'https://example.com/compose.yaml' },
      { kind: 'command', text: 'echo "SECRET=$(openssl rand -base64 32)" > .env' },
    ]);
  });

  it('tells output from errors', () => {
    expect(terminalRows([{ out: 'Done' }, { error: 'zamu: no key' }])).toEqual([
      { kind: 'out', text: 'Done' },
      { kind: 'error', text: 'zamu: no key' },
    ]);
  });
});
