// Reads the values the main process passes to a preload in additionalArguments (--zamu-version=…).
// Sandboxed preloads can't import Node modules, so this is all they get besides IPC.

import type { DesktopPlatform } from '@zamu/contracts/desktop';
import { PLATFORM_ARG, VERSION_ARG } from '../shared/channels';

export function argValue(argv: readonly string[], prefix: string): string | null {
  const arg = argv.find((value) => value.startsWith(prefix));
  return arg === undefined ? null : arg.slice(prefix.length);
}

export function versionFrom(argv: readonly string[]): string {
  return argValue(argv, VERSION_ARG) ?? '0.0.0';
}

export function platformFrom(argv: readonly string[]): DesktopPlatform {
  const value = argValue(argv, PLATFORM_ARG);
  return value === 'mac' || value === 'win' || value === 'linux' ? value : 'linux';
}
