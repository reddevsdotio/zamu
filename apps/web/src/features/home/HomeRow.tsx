import type { HomeGroupKey, HomeItem, HomeTab } from '@zamu/contracts';
import type { MouseEvent, Ref } from 'react';
import { useWorkspaceSlug } from '~/lib/workspace';
import { workspacePath } from '~/lib/workspace-paths';
import { CheckAgainChip, cn, DueChip, localToday, Pill, PriorityGlyph, StatusGlyph } from '~/ui';
import { ageText, rowPill, showsStatus } from './format';

// A Home row (.agent/design/home-calm, "Calls made in the design"):
//
//   HBR-110  [◔]  [!]  Point the mobile client at the new bank-connection routes   3 of 5 criteria   21 h
//
// The key, the status glyph (left out in groups whose rows share one status), the priority mark on
// Urgent and High tasks (M12; the other rows keep its slot empty, so titles line up), the title, one pill
// (format.ts rowPill) and the age (format.ts ageText).
// The key's prefix names the project; its name shows on hover. The row is a link to the task: a click
// opens it, Shift and ⌘/Ctrl clicks select.

export interface HomeRowProps {
  item: HomeItem;
  tab: HomeTab;
  /** The row's group: picks the pill and whether the status glyph shows. */
  group: HomeGroupKey;
  now: number | null;
  /** The keyboard focus (J / K): the accent background. */
  focused: boolean;
  /** In the selection (X, Shift, ⌘A). */
  selected: boolean;
  rowRef?: Ref<HTMLAnchorElement>;
  onFocus: () => void;
  /** A click: opens the task, or selects with Shift or ⌘/Ctrl (the screen decides). */
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
}

const ROW =
  'relative flex h-(--row-h) items-center gap-2.5 pr-4.5 pl-8.5 whitespace-nowrap text-fg no-underline outline-none';

export function HomeRow({
  item,
  tab,
  group,
  now,
  focused,
  selected,
  rowRef,
  onFocus,
  onClick,
  className,
}: HomeRowProps) {
  const workspace = useWorkspaceSlug();
  const { task } = item;
  const pill = rowPill(item, group, now);
  const age = ageText(item, tab, now);
  const today = now == null ? null : localToday(new Date(now));
  return (
    <a
      ref={rowRef}
      href={workspacePath(workspace, `/p/${task.project.key}/${task.key}`)}
      title={task.project.name}
      data-task-key={task.key}
      data-focused={focused || undefined}
      aria-current={focused ? 'true' : undefined}
      data-selected={selected || undefined}
      onFocus={onFocus}
      onClick={onClick}
      className={cn(
        ROW,
        focused || selected ? 'bg-accent-soft' : 'hover:bg-surface-hover',
        // A selected row also gets an accent edge, so the selection reads apart from the J / K focus.
        selected && 'shadow-[inset_2px_0_0_var(--accent)]',
        className,
      )}
    >
      <span className="w-17.5 shrink-0 text-xs font-medium text-fg-3 tabular-nums">{task.key}</span>
      {showsStatus(group) ? <StatusGlyph status={task.status} /> : null}
      <PriorityGlyph priority={task.priority} context="compact" />
      {/* 450: the design's row title weight, between font-normal and font-medium (margin.css .row-t). */}
      <span className="min-w-0 flex-1 truncate font-[450]">{task.title}</span>
      <span className="flex shrink-0 items-center gap-3">
        {pill?.kind === 'pill' ? (
          <Pill tone={pill.tone} className="h-4.75" data-row-pill="">
            {pill.text}
          </Pill>
        ) : pill?.kind === 'due' ? (
          <DueChip dueDate={pill.dueDate} status={task.status} />
        ) : pill?.kind === 'checkAgain' ? (
          <span title={pill.reason} className="inline-flex">
            <CheckAgainChip on={pill.on} today={today} />
          </span>
        ) : null}
        <span className="min-w-10 text-right text-xs text-fg-3 tabular-nums" data-age="">
          {age}
        </span>
      </span>
    </a>
  );
}

export interface GroupHeaderProps {
  title: string;
  count: number;
  hint?: string;
  expanded: boolean;
  onToggle: () => void;
  id: string;
}

/**
 * A group's header (margin.css .grp): ▾, title, count, hint. Opens or collapses the group; a collapsed
 * group is this one quiet line.
 */
export function GroupHeader({ title, count, hint, expanded, onToggle, id }: GroupHeaderProps) {
  return (
    <h2 className="m-0 mt-1.5 text-md font-medium">
      <button
        type="button"
        id={id}
        aria-expanded={expanded}
        onClick={onToggle}
        className={cn(
          'flex h-10 w-full cursor-pointer items-center gap-2.25 border-0 border-b border-solid bg-transparent pr-4.5 pl-4 text-left text-md font-medium text-fg outline-none focus-visible:shadow-[var(--focus-ring)]',
          expanded ? 'border-line' : 'border-line-soft',
        )}
      >
        <Triangle open={expanded} />
        <span>{title}</span>
        <span className={cn('font-normal tabular-nums', expanded ? 'text-fg-3' : 'text-fg-2')}>{count}</span>
        {hint ? <span className="truncate text-sm font-normal text-fg-3">{hint}</span> : null}
      </button>
    </h2>
  );
}

function Triangle({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 7 7"
      width="7"
      height="7"
      className={cn('mr-0.5 shrink-0 text-fg-3 transition-transform', open ? 'rotate-0' : '-rotate-90')}
    >
      <path d="M0 1.5h7L3.5 6z" fill="currentColor" />
    </svg>
  );
}

export interface MoreLineProps {
  /** Rows the line opens; the line reads "Show fewer" once they show. */
  hidden: number;
  expanded: boolean;
  onToggle: () => void;
}

/** "Show 3 more" under a group's fifth row, then "Show fewer". A button: Tab reaches it, J / K skip it. */
export function MoreLine({ hidden, expanded, onToggle }: MoreLineProps) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      data-more-line=""
      className="flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-sm border-0 bg-transparent pr-4.5 pl-8.5 text-left text-sm font-medium text-fg-3 outline-none hover:bg-surface-hover hover:text-fg focus-visible:text-fg focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]"
    >
      {expanded ? 'Show fewer' : `Show ${hidden} more`}
      <Chevron up={expanded} />
    </button>
  );
}

export interface OlderLineProps {
  id: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
}

/** "Older than a week · 19" at the end of Needs review: opens the reviews that wait longer, oldest first. */
export function OlderLine({ id, count, expanded, onToggle }: OlderLineProps) {
  return (
    <h3 className="m-0 ml-8.5 border-0 border-t border-dashed border-line text-sm font-medium">
      <button
        type="button"
        id={id}
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex h-9 w-full cursor-pointer items-center gap-2.25 border-0 bg-transparent pr-4.5 text-left text-sm font-medium text-fg-2 outline-none hover:text-fg focus-visible:shadow-[var(--focus-ring)]"
      >
        <Triangle open={expanded} />
        <span>Older than a week</span>
        <span className="font-normal text-fg-3 tabular-nums">{count}</span>
        {expanded ? <span className="font-normal text-fg-3">Oldest first</span> : null}
      </button>
    </h3>
  );
}

function Chevron({ up }: { up: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 8 8" width="8" height="8" className={cn('shrink-0', up && 'rotate-180')}>
      <path d="M1 2.5 4 5.5 7 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
