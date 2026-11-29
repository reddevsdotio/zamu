import { describe, expect, it } from 'vitest';
import { argValue, platformFrom, versionFrom } from './args';

describe('preload arguments', () => {
  const argv = ['/opt/Zamu/zamu', '--type=renderer', '--zamu-version=0.14.0', '--zamu-platform=mac'];

  it('reads the version and platform the main process passed', () => {
    expect(versionFrom(argv)).toBe('0.14.0');
    expect(platformFrom(argv)).toBe('mac');
    expect(argValue(argv, '--zamu-server-origin=')).toBeNull();
  });

  it('falls back when they are missing or odd', () => {
    expect(versionFrom([])).toBe('0.0.0');
    expect(platformFrom(['--zamu-platform=beos'])).toBe('linux');
  });
});
