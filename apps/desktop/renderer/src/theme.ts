// The pages follow the app's theme setting with the web's classes: .light or .dark on <html> forces a
// theme, no class follows the system (tokens.css). The main process sets nativeTheme from the same
// setting, so "system" here and the window's own colours agree.

import type { AppTheme } from '../../src/shared/app-api';

export function applyTheme(theme: AppTheme, root: HTMLElement = document.documentElement): void {
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
}
