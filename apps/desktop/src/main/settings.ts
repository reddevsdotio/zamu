// The app's own settings (userData/settings.json): desktop notifications, keep running when the window
// closes, open at login and the theme. A missing or broken value falls back to its default on its own,
// so one bad field never resets the others.

import { z } from 'zod';
import type { AppSettings } from '../shared/app-api';
import { readJsonFile, writeJsonFile } from './json-file';

export const DEFAULT_SETTINGS: AppSettings = {
  notifications: true,
  keepRunning: true,
  openAtLogin: false,
  theme: 'system',
};

export const AppTheme = z.enum(['system', 'light', 'dark']);

/** A partial change from the settings page: known keys only, each with its own type. */
export const SettingsPatch = z.strictObject({
  notifications: z.boolean().optional(),
  keepRunning: z.boolean().optional(),
  openAtLogin: z.boolean().optional(),
  theme: AppTheme.optional(),
});
export type SettingsPatch = z.output<typeof SettingsPatch>;

export function parseSettingsFile(raw: unknown): AppSettings {
  const source = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = <K extends keyof AppSettings>(key: K, schema: z.ZodType<AppSettings[K]>): AppSettings[K] => {
    const parsed = schema.safeParse(source[key]);
    return parsed.success ? parsed.data : DEFAULT_SETTINGS[key];
  };
  return {
    notifications: pick('notifications', z.boolean()),
    keepRunning: pick('keepRunning', z.boolean()),
    openAtLogin: pick('openAtLogin', z.boolean()),
    theme: pick('theme', AppTheme),
  };
}

export class SettingsStore {
  private current: AppSettings;
  private readonly listeners = new Set<(settings: AppSettings, previous: AppSettings) => void>();

  constructor(private readonly path: string) {
    this.current = parseSettingsFile(readJsonFile(path));
  }

  get(): AppSettings {
    return { ...this.current };
  }

  set(patch: SettingsPatch): AppSettings {
    const previous = this.current;
    const next: AppSettings = { ...previous };
    for (const [key, value] of Object.entries(patch) as [keyof AppSettings, never][]) {
      if (value !== undefined) next[key] = value;
    }
    this.current = next;
    writeJsonFile(this.path, next);
    for (const listener of this.listeners) listener({ ...next }, { ...previous });
    return { ...next };
  }

  onChange(listener: (settings: AppSettings, previous: AppSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
