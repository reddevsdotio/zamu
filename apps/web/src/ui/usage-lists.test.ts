import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { USAGE_UI_EVENTS } from '@zamu/contracts';
import { describe, expect, it } from 'vitest';
import { FIELD_COMMANDS } from '~/features/task-fields/palette';
import { shortcutLabel } from './useHotkeys';

// The usage events are a closed list in packages/contracts/src/usage.ts, and an unlisted value is dropped
// without a word. These tests read the source, so a new shortcut, palette command, tab or segmented
// control fails here until the list knows it.

const SRC = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Index after the string that starts at `at`, or `at` when it is an apostrophe in JSX text. */
function skipString(code: string, at: number): number {
  const quote = code[at];
  for (let i = at + 1; i < code.length; i++) {
    if (code[i] === '\\') i++;
    else if (code[i] === quote) return i + 1;
    else if (code[i] === '\n' && quote !== '`') return at;
  }
  return at;
}

const isQuote = (char: string | undefined) => char === "'" || char === '"' || char === '`';

/** The code with its comments blanked, line numbers kept. */
function withoutComments(code: string): string {
  let out = '';
  for (let i = 0; i < code.length; ) {
    if (isQuote(code[i])) {
      const end = Math.max(skipString(code, i), i + 1);
      out += code.slice(i, end);
      i = end;
    } else if (code.startsWith('//', i) && code[i - 1] !== ':') {
      while (i < code.length && code[i] !== '\n') i++;
    } else if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2);
      const stop = end < 0 ? code.length : end + 2;
      out += code.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
    } else out += code[i++];
  }
  return out;
}

const files = sourceFiles(SRC).map((path) => ({
  name: relative(SRC, path),
  code: withoutComments(readFileSync(path, 'utf8')),
}));

const lineOf = (code: string, index: number) => code.slice(0, index).split('\n').length;

/** The keys of the object literal that opens at `at`: `{ c: …, 'Shift+d': … }` gives c and Shift+d. */
function objectKeys(code: string, at: number): string[] {
  const keys: string[] = [];
  let depth = 0;
  let expectsKey = false;
  for (let i = at; i < code.length; ) {
    const char = code[i] as string;
    if (expectsKey && depth === 1 && /\S/.test(char) && char !== '}') {
      const key = /^(?:'([^']+)'|"([^"]+)"|([\w$]+))\s*[:(,}]/.exec(code.slice(i, i + 80));
      if (!key) throw new Error(`Can't read a key at: ${code.slice(i, i + 40)}`);
      keys.push(key[1] ?? key[2] ?? key[3] ?? '');
      i += (key[1] ?? key[2]) != null ? (key[1] ?? key[2] ?? '').length + 2 : (key[3] ?? '').length;
      expectsKey = false;
      continue;
    }
    if (isQuote(char)) {
      i = Math.max(skipString(code, i), i + 1);
      continue;
    }
    if ('{[('.includes(char)) {
      depth++;
      if (depth === 1) expectsKey = true;
    } else if ('}])'.includes(char)) {
      depth--;
      if (depth === 0) return keys;
    } else if (char === ',' && depth === 1) expectsKey = true;
    i++;
  }
  throw new Error('The object literal never closes');
}

/** Every shortcut the app registers, in useHotkeys' notation, with where. */
function registeredShortcuts(): Map<string, string> {
  const found = new Map<string, string>();
  for (const { name, code } of files) {
    const add = (combo: string, index: number) =>
      found.set(shortcutLabel(combo), `src/${name}:${lineOf(code, index)}`);
    // The gallery's sample shortcuts are not the app's.
    if (name.startsWith('ui/gallery/')) continue;
    for (const call of code.matchAll(/(?<!function )\b(useHotkeys|useGoToHotkeys)\(\s*/g)) {
      const at = call.index + call[0].length;
      if (code[at] !== '{') {
        throw new Error(
          `src/${name}:${lineOf(code, call.index)}: give ${call[1]} an object literal, so this test can read its keys`,
        );
      }
      for (const key of objectKeys(code, at))
        add(call[1] === 'useGoToHotkeys' ? `g ${key}` : key, call.index);
    }
    for (const call of code.matchAll(/(?<!function )\buseModEnter\(/g)) add('Mod+Enter', call.index);
    for (const call of code.matchAll(/\breportShortcut\('([^']+)'/g)) add(call[1] as string, call.index);
  }
  return found;
}

/** Every palette command id in the code, cut to its first two parts, with where. */
function paletteCommands(): Map<string, string> {
  const prefixes = new Map<string, string>();
  for (const { code } of files) {
    for (const match of code.matchAll(/const (\w+_COMMAND_PREFIX) = '([^']+)'/g)) {
      prefixes.set(match[1] as string, match[2] as string);
    }
  }
  const found = new Map<string, string>();
  for (const { name, code } of files) {
    for (const match of code.matchAll(/\b(?:id|runs): (['`])([^'`]+)\1/g)) {
      const id = (match[2] as string).replace(
        /^\$\{(\w+)\}/,
        (whole, constant) => prefixes.get(constant) ?? whole,
      );
      if (!/^(task|view|create|navigate|app)\./.test(id)) continue;
      const command = id.split('.').slice(0, 2).join('.');
      const ids =
        command === `task.\${field}`
          ? Object.keys(FIELD_COMMANDS).map((field) => `task.${field}`)
          : [command];
      for (const each of ids) found.set(each, `src/${name}:${lineOf(code, match.index)}`);
    }
  }
  return found;
}

/** The opening tags of a component, generics and expressions included. */
function openingTags(code: string, component: string): { tag: string; index: number }[] {
  return [...code.matchAll(new RegExp(`<${component}(?=[\\s<>/])`, 'g'))].map((match) => {
    let i = match.index + match[0].length;
    if (code[i] === '<') i = code.indexOf('>', i) + 1;
    const start = i;
    let props = '';
    for (let braces = 0; i < code.length; i++) {
      if (code[i] === '{') braces++;
      else if (code[i] === '}') braces--;
      else if (braces === 0 && code[i] === '>') break;
      else if (braces === 0) props += code[i];
    }
    return { tag: start < i ? props : '', index: match.index };
  });
}

const unlisted = (found: Map<string, string>, listed: readonly string[]) =>
  [...found].filter(([value]) => !listed.includes(value)).map(([value, where]) => `${value}  (${where})`);

describe('shortcuts', () => {
  const found = registeredShortcuts();

  it('lists every shortcut the app registers', () => {
    expect(found.size).toBeGreaterThan(40);
    const missing = unlisted(found, USAGE_UI_EVENTS.shortcut);
    expect(
      missing,
      `Add to SHORTCUT_VALUES in packages/contracts/src/usage.ts:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('lists no shortcut the app does not have', () => {
    const extra = USAGE_UI_EVENTS.shortcut.filter((value) => !found.has(value));
    expect(extra, `Nothing registers these any more:\n${extra.join('\n')}`).toEqual([]);
  });

  it('are recorded in useHotkeys.ts and nowhere else', () => {
    const writers = files.filter(({ code }) => /\b(track|trackKnown)\(\s*'shortcut'/.test(code));
    expect(writers.map(({ name }) => name)).toEqual(['ui/useHotkeys.ts']);
  });
});

describe('palette commands', () => {
  const found = paletteCommands();

  it('lists every command, without the part that names a project, workspace, task or value', () => {
    expect(found.size).toBeGreaterThan(30);
    const missing = unlisted(found, USAGE_UI_EVENTS['palette.run']);
    expect(
      missing,
      `Add to PALETTE_COMMANDS in packages/contracts/src/usage.ts:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('lists no command the palette does not have', () => {
    const extra = USAGE_UI_EVENTS['palette.run'].filter((value) => !found.has(value));
    expect(extra, `No command has these ids any more:\n${extra.join('\n')}`).toEqual([]);
  });
});

describe('kit components', () => {
  it('gives every Tabs and SegmentedControl in features/ a usage name', () => {
    const found: string[] = [];
    let seen = 0;
    for (const { name, code } of files) {
      if (!name.startsWith('features/')) continue;
      for (const component of ['Tabs', 'SegmentedControl']) {
        for (const { tag, index } of openingTags(code, component)) {
          seen++;
          if (!/\susage=/.test(tag)) found.push(`src/${name}:${lineOf(code, index)}: <${component}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(5);
    expect(found, `Give these a usage event (packages/contracts/src/usage.ts):\n${found.join('\n')}`).toEqual(
      [],
    );
  });
});

describe('event names', () => {
  it('are each written somewhere in the app', () => {
    const code = files.map((file) => file.code).join('\n');
    const unused = Object.keys(USAGE_UI_EVENTS).filter(
      (name) => !code.includes(`'${name}'`) && !code.includes(`"${name}"`),
    );
    expect(unused).toEqual([]);
  });
});
