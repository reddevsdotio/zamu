// Pieces the app's pages share (m9.css .dsk-bar, .dsk-c, .dsk-card, .dsk-t, .dsk-d, .okline, .warnline,
// .infoline, .off-ill): the window's drag strip, the centred column, the serif title, the status lines and
// the page keys. Everything else comes from the web kit.

import type { ReactNode } from 'react';
import { cn } from '~/ui/cn';
import { CheckGlyph } from '~/ui/Glyphs';
import { ZamuMark } from '~/ui/Logo';
import { type HotkeyMap, useHotkeys } from '~/ui/useHotkeys';

/**
 * The strip at the top of the window that drags it (macOS and Windows, which have no title bar). Windows
 * shows the app's name in it, as its title bar would.
 */
export function WindowBar({ platform }: { platform: string }) {
  return (
    <div data-window-drag="" aria-hidden className="hidden h-9.5 shrink-0 items-center px-3.5">
      {platform === 'win' ? (
        <span className="flex items-center gap-2 text-sm font-medium text-fg-2">
          <ZamuMark size={14} />
          Zamu
        </span>
      ) : null}
    </div>
  );
}

/** A page with one centred column (first launch, the link prompt, offline). */
export function CenteredPage({
  platform,
  width = 420,
  footer,
  children,
}: {
  platform: string;
  width?: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-bg text-fg">
      <WindowBar platform={platform} />
      <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-10">
        <div className="flex max-w-full flex-col gap-4.5" style={{ width }}>
          {children}
        </div>
      </main>
      {footer ? <footer className="shrink-0 pb-5.5 text-center text-xs text-fg-3">{footer}</footer> : null}
    </div>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="m-0 font-serif text-2xl leading-tight font-medium text-fg">{children}</h1>;
}

/** A settings section's serif title. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="m-0 font-serif text-2xl leading-tight font-medium text-fg">{children}</h2>;
}

export function PageText({ children }: { children: ReactNode }) {
  return <p className="-mt-2 mb-0 leading-normal text-pretty text-fg-2">{children}</p>;
}

/** The 54px tile with a line glyph above a page's title (the link prompt, offline). */
export function IconTile({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="grid size-13.5 place-items-center rounded-lg bg-bg-lane text-fg-3">
      {children}
    </span>
  );
}

/** The mark and the word, at the top of the first-launch page. */
export function Brand() {
  return (
    <span className="flex items-center gap-2.5 font-semibold">
      <ZamuMark size={28} />
      Zamu
    </span>
  );
}

/** A small spinning ring in the text colour. */
export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-3 shrink-0 rounded-full border-[1.5px] border-current border-r-transparent motion-safe:animate-spin',
        className,
      )}
    />
  );
}

/** A tinted line under a field or a heading: a check result, a retry countdown. */
export function StatusLine({
  tone,
  id,
  children,
  action,
  className,
}: {
  tone: 'ok' | 'warn' | 'info' | 'busy';
  id?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      id={id}
      role={tone === 'warn' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.25 rounded-md px-3 py-2.5 text-sm leading-normal',
        tone === 'ok' && 'items-center bg-ok-soft font-medium text-ok',
        tone === 'warn' && 'bg-danger-soft font-medium text-danger',
        (tone === 'info' || tone === 'busy') && 'bg-bg-lane text-fg-2 [&_b]:font-semibold [&_b]:text-fg',
        className,
      )}
    >
      {tone === 'ok' ? <CheckGlyph className="mx-0.5" /> : null}
      {tone === 'warn' ? (
        <span
          aria-hidden
          className="mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border-[1.5px] border-current text-xs leading-none font-bold"
        >
          !
        </span>
      ) : null}
      {tone === 'busy' ? <Spinner className="mt-0.75" /> : null}
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

const PRESSABLE =
  'button, a[href], input, textarea, select, [role="button"], [role="link"], [role="switch"], [role="menuitem"], [role="radio"]';

/**
 * Enter and Esc for a whole page. Enter runs the page's main action unless focus is on something Enter
 * already presses or types in; Esc runs its way back, also from a text field. Neither fires inside an
 * open menu or dialog, which handle those keys themselves.
 */
export function usePageKeys({
  onEnter,
  onEscape,
  enabled = true,
}: {
  onEnter?: (() => void) | null;
  onEscape?: (() => void) | null;
  enabled?: boolean;
}) {
  const map: HotkeyMap = {
    Enter: onEnter
      ? {
          preventDefault: false,
          handler: (event) => {
            if (event.target instanceof Element && event.target.closest(PRESSABLE)) return;
            event.preventDefault();
            onEnter();
          },
        }
      : null,
    Escape: onEscape ? { allowInInputs: true, handler: () => onEscape() } : null,
  };
  useHotkeys(map, { enabled });
}
