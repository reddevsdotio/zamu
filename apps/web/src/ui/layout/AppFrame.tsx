import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface AppFrameProps {
  /** The side column: the Sidebar, at its own width (236px, 52px collapsed). */
  rail: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Full-height grid: the side column, then the content area (which scrolls inside its own panes).
 *
 * M9, Zamu for desktop: the content area starts with an empty strip as tall as a view header (52px), the
 * window's drag area. It takes no room and stays hidden in a browser; features/desktop's chrome shows it
 * under html[data-desktop]. It comes first and sits below the page, so the header's buttons, later in the
 * page, cut themselves out of the drag area.
 */
export function AppFrame({ rail, children, className }: AppFrameProps) {
  return (
    <div className={cn('grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-hidden bg-bg text-fg', className)}>
      {rail}
      <main className="flex min-h-0 min-w-0 flex-col">
        <div aria-hidden className="relative h-0 shrink-0">
          <div
            data-window-drag="view"
            className="pointer-events-none absolute inset-x-0 top-0 -z-1 hidden h-13"
          />
        </div>
        {children}
      </main>
    </div>
  );
}
