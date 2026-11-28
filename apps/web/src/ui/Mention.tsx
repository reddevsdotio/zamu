import type { ReactNode } from 'react';
import { cn } from './cn';
import { Pill } from './Pill';

/*
 * Mentions in text (m9.css .mn, .cmt.hit): a mentioned name reads in the accent text colour at 500, with no
 * chip, in comments, notes and Inbox excerpts alike. Landing on a mention from the Inbox (frames 029–030)
 * rings the comment in the accent and tints it, with "You were mentioned" in its header; the screen drops
 * the mark after 3 seconds and it fades out.
 */

/** Classes of a mentioned name: --accent-text, weight 500. Comment Markdown uses the same pair. */
export const mentionClass = 'font-medium text-accent-text';

export interface MentionProps {
  /** The name with its @: "@Ana Ruiz". */
  children: ReactNode;
  className?: string;
}

/** A mentioned name inside text. Carries data-mention, as the comment renderer's mentions do. */
export function Mention({ children, className }: MentionProps) {
  return (
    <span data-mention="" className={cn(mentionClass, className)}>
      {children}
    </span>
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Plain text with every "@Name" of `names` drawn as a Mention. Longer names win ("@Ana Ruiz" before "@Ana"),
 * and a name followed by a letter or digit is not a match. Text without a match comes back as it is.
 */
export function highlightMentions(text: string, names: readonly string[] | undefined): ReactNode {
  const list = [...new Set((names ?? []).filter((name) => name.trim() !== ''))].sort(
    (a, b) => b.length - a.length,
  );
  if (list.length === 0 || !text.includes('@')) return text;
  const pattern = new RegExp(`@(?:${list.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    parts.push(<Mention key={at}>{match[0]}</Mention>);
    last = at + match[0].length;
  }
  if (parts.length === 0) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Classes for a comment card landed on from the Inbox: the accent ring over the card shadow and an
 * --accent-soft tint. Pass `false` once the 3 seconds are over; the transition fades the mark out.
 */
export function commentHitClass(active: boolean): string {
  return cn(
    'transition-[background-color,box-shadow] duration-700',
    active &&
      'bg-[color-mix(in_oklch,var(--accent-soft)_55%,var(--surface))] shadow-[0_0_0_2px_var(--accent),var(--shadow-card)]',
  );
}

/** "You were mentioned": the accent pill in the header of the comment landed on. */
export function MentionedPill({ className }: { className?: string }) {
  return (
    <Pill tone="accent" data-part="mentioned" className={cn('h-4.5', className)}>
      You were mentioned
    </Pill>
  );
}
