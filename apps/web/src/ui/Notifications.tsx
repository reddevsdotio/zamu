import { type MouseEvent, type ReactNode, type Ref, useId } from 'react';
import {
  Button as AriaButton,
  Link as AriaLink,
  ToggleButton,
  ToggleButtonGroup,
} from 'react-aria-components';
import { ArchivedTag } from './Archived';
import { Avatar, type MemberKind } from './Avatar';
import { cn } from './cn';
import { BranchGlyph, CalendarGlyph, ChevronLeftGlyph, ClockGlyph } from './Glyphs';
import { Kbd } from './Kbd';
import { highlightMentions } from './Mention';
import { STATUS_LABELS, type TaskStatus } from './meta';
import { Skeleton } from './Skeleton';
import { StatusGlyph } from './StatusGlyph';
import { Tag } from './Tag';

/*
 * The Inbox kit (M9 frames 009–030; m9.css .nt, .nt-l1, .nt-l2, .nt-q, .nt-sum, .nt-kids, .ibx-tabs,
 * .from-ibx). A notification row has two lines, who and what, then the task's key, status and title; a
 * mention adds two lines of its text, an agent finishing the first line of its summary, a check-again day
 * the reason. Unread rows carry an accent dot and bold names; read rows lose both, so unread is never colour
 * alone, and the row's accessible name starts with "Unread". Presentation only: the screen passes words,
 * times as display strings and handlers, and owns focus, grouping and marking read.
 */

export const NOTIFICATION_KINDS = [
  'mention',
  'assigned',
  'review',
  'agent_finished',
  'check_again',
  'due',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationActor {
  name: string;
  kind?: MemberKind;
  hue?: number;
}

/** One notification folded into a group (a mention among "mentioned you 3 times"). */
export interface NotificationGroupItem {
  id: string;
  /** The tag before its time: a comment or a work note. */
  commentKind?: 'comment' | 'note' | null;
  /** Display time ("8:44"). */
  time: string;
  /** Its text, plain; mentions of `mentionNames` are highlighted. */
  excerpt?: string | null;
  /** The comment was deleted: "Comment deleted" in place of the text. */
  commentDeleted?: boolean;
}

export interface NotificationGroup {
  /** How many notifications the row stands for (2 or more). */
  count: number;
  expanded: boolean;
  /** → and a click open the group, ← and a click close it. */
  onToggle: () => void;
  /** The notifications shown while open, newest first. */
  items: readonly NotificationGroupItem[];
}

export interface NotificationTask {
  key: string;
  title: string;
  status: TaskStatus;
  /** Archived tasks still open read-only: "Archived" follows the title. */
  archived?: boolean;
}

export interface NotificationWordsInput {
  kind: NotificationKind;
  /** Who made the change. Null for the daily jobs and for git. */
  actor?: NotificationActor | null;
  /** The person an agent acts for: "for you" when it is the viewer, else "acts for Tomás". */
  onBehalfOf?: { name: string; isYou?: boolean } | null;
  /** Names a change without an actor, such as a git move to In review: "#482 opened". */
  source?: string | null;
  /** Where an agent's or a person's move went: In review (default) or Done. */
  statusTo?: 'in_review' | 'done' | null;
  /** A mention's place: "in a comment" (default) or "in a note". */
  commentKind?: 'comment' | 'note' | null;
  /** Set on a grouped row. */
  group?: Pick<NotificationGroup, 'count'> | null;
}

export interface NotificationWords {
  /** The bold start: the actor, the source, or "Check again today" / "Due today". */
  lead: string;
  /** What happened, after the lead: "mentioned you in a comment". Empty for dates. */
  what: string;
  /** The muted end: "for you", "acts for Tomás". */
  forText: string | null;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

function times(count: number): string {
  return count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`;
}

/** The visible words of a row's first line. */
export function notificationWords(input: NotificationWordsInput): NotificationWords {
  const count = input.group && input.group.count > 1 ? input.group.count : null;
  const forText = input.onBehalfOf
    ? input.onBehalfOf.isYou
      ? 'for you'
      : `acts for ${firstName(input.onBehalfOf.name)}`
    : null;
  const lead = input.actor?.name ?? input.source ?? 'Zamu';
  const again = count ? ` · ${times(count)}` : '';
  switch (input.kind) {
    case 'mention':
      return {
        lead,
        what: count
          ? `mentioned you ${times(count)}`
          : `mentioned you in a ${input.commentKind === 'note' ? 'note' : 'comment'}`,
        forText,
      };
    case 'assigned':
      return { lead, what: `assigned you${again}`, forText };
    case 'review':
      return { lead, what: `moved it to In review · waits on you${again}`, forText };
    case 'agent_finished':
      return {
        lead,
        what: `finished and moved it to ${STATUS_LABELS[input.statusTo ?? 'in_review']}${again}`,
        forText,
      };
    case 'check_again':
      return { lead: 'Check again today', what: '', forText: null };
    case 'due':
      return { lead: 'Due today', what: '', forText: null };
  }
}

export interface NotificationSentenceInput extends NotificationWordsInput {
  unread: boolean;
  task: NotificationTask;
  /** Display time, read last: "9:41", "Nov 25". */
  time: string;
}

/**
 * The row as one sentence, its accessible name: "Unread. Tomás Ferrer mentioned you in a comment on PAY-142
 * Retry failed payouts, 9:41." The excerpt, summary or reason is the row's description, read after it.
 */
export function notificationSentence(input: NotificationSentenceInput): string {
  const { lead } = notificationWords(input);
  const count = input.group && input.group.count > 1 ? input.group.count : null;
  const task = `${input.task.key} ${input.task.title}${input.task.archived ? ' (archived)' : ''}`;
  const status = STATUS_LABELS[input.statusTo ?? 'in_review'];
  let body: string;
  switch (input.kind) {
    case 'mention':
      body = `${lead} mentioned you ${count ? times(count) : `in a ${input.commentKind === 'note' ? 'note' : 'comment'}`} on ${task}`;
      break;
    case 'assigned':
      body = `${lead} assigned you ${task}`;
      break;
    case 'review':
      body = `${lead} moved ${task} to In review, waiting on you`;
      break;
    case 'agent_finished':
      body = `${lead} finished ${task} and moved it to ${status}`;
      break;
    case 'check_again':
      body = `Check again today: ${task}`;
      break;
    case 'due':
      body = `Due today: ${task}`;
      break;
  }
  if (count && input.kind !== 'mention') body += `, ${times(count)}`;
  if (input.onBehalfOf && input.kind !== 'check_again' && input.kind !== 'due') {
    body += input.onBehalfOf.isYou ? ', for you' : `, acting for ${firstName(input.onBehalfOf.name)}`;
  }
  return `${input.unread ? 'Unread. ' : ''}${body}, ${input.time}.`;
}

export interface NotificationRowProps extends NotificationWordsInput {
  unread: boolean;
  task: NotificationTask;
  /** Display time: "9:41" today, "Nov 25" before. Pass it once useNow() has a value. */
  time: string;
  /** ISO timestamp for the <time> element. */
  dateTime?: string;
  /** A mention's text, plain. Mentions of `mentionNames` are highlighted. */
  excerpt?: string | null;
  /** The mentioning comment was deleted: "Comment deleted" in place of the text. */
  commentDeleted?: boolean;
  /** Names drawn as mentions in the excerpts ("Ana Ruiz" highlights "@Ana Ruiz"). */
  mentionNames?: readonly string[];
  /** An agent finishing: the first line of its summary, one line, under a rule. */
  summary?: string | null;
  /** A check-again day: the reason the person wrote. */
  reason?: string | null;
  /** Right end of the task line: a CheckAgainChip or DueChip from the kit, rendered by the screen. */
  chip?: ReactNode;
  /** Long text in full: the excerpt unclamped with its line breaks, the title wrapping (frames 027–028). */
  full?: boolean;
  /** Several notifications in one row; the row toggles them instead of opening the task. */
  group?: NotificationGroup | null;
  /** Keyboard focus (J / K): the accent background and ring, and the key hints. */
  focused?: boolean;
  /** Draws the hover look and its key hints without a pointer (the gallery's hovered frame). */
  hovered?: boolean;
  /** Opens the task (a single notification). Ignored on a grouped row. */
  href?: string;
  /** A click on a single row: the screen may open, select or peek. */
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onFocus?: () => void;
  /** The focusable element: the link, or the group's button. */
  rowRef?: Ref<HTMLElement>;
  id?: string;
  className?: string;
}

const DELETED = 'Comment deleted';

/** The unread dot (m9.css .udot): 7px accent, with "Unread" for screen readers. Read rows keep the space. */
export function UnreadDot({ unread, className }: { unread: boolean; className?: string }) {
  return (
    <span
      data-unread-dot={unread || undefined}
      className={cn(
        'block size-1.75 shrink-0 rounded-full',
        unread ? 'bg-accent' : 'bg-transparent',
        className,
      )}
    >
      {unread ? <span className="sr-only">Unread</span> : null}
    </span>
  );
}

/** 22px square in --bg-lane for rows without a person: the check-again clock, the due calendar, git. */
function SystemAvatar({ kind }: { kind: NotificationKind }) {
  return (
    <span
      aria-hidden
      data-system-avatar={kind}
      className="mt-px grid size-5.5 shrink-0 place-items-center rounded-sm bg-bg-lane text-fg-2"
    >
      {kind === 'check_again' ? <ClockGlyph /> : kind === 'due' ? <CalendarGlyph /> : <BranchGlyph />}
    </span>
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

function Excerpt({
  id,
  text,
  deleted,
  names,
  full,
  className,
}: {
  id?: string;
  text: string | null | undefined;
  deleted?: boolean;
  names?: readonly string[];
  full: boolean;
  className?: string;
}) {
  if (deleted) {
    return (
      <span id={id} data-deleted="" className={cn('block text-sm text-fg-3 italic', className)}>
        {DELETED}
      </span>
    );
  }
  if (!text) return null;
  return (
    <span
      id={id}
      data-excerpt={full ? 'full' : 'clamped'}
      className={cn(
        'block max-w-190 text-sm leading-normal text-pretty text-fg-2',
        full ? 'whitespace-pre-line' : 'line-clamp-2',
        className,
      )}
    >
      {highlightMentions(text, names)}
    </span>
  );
}

/**
 * One Inbox row (frames 009–028). A single notification is a link to its task; a grouped row is a button
 * that opens and closes its notifications, listed under it. The focusable element's name is
 * notificationSentence(); the excerpt, summary or reason is its description.
 */
export function NotificationRow(props: NotificationRowProps) {
  const {
    kind,
    unread,
    actor,
    task,
    time,
    dateTime,
    excerpt,
    commentDeleted = false,
    mentionNames,
    summary,
    reason,
    chip,
    full = false,
    group,
    focused = false,
    hovered = false,
    href,
    onClick,
    onFocus,
    rowRef,
    id,
    className,
  } = props;
  const descriptionId = useId();
  const words = notificationWords(props);
  const sentence = notificationSentence(props);
  const isGroup = group != null && group.count > 1;
  const open = isGroup && group.expanded;
  const hasExcerpt = !isGroup && (commentDeleted || !!excerpt);
  const hasSummary = !hasExcerpt && kind === 'agent_finished' && !!summary;
  const hasReason = !hasExcerpt && kind !== 'agent_finished' && !!reason;
  const description = hasExcerpt || hasSummary || hasReason ? descriptionId : undefined;
  const showHints = focused || hovered;
  const system = kind === 'check_again' || kind === 'due' || !actor;

  const content = (
    <>
      <UnreadDot unread={unread} className="mt-2" />
      {system ? (
        <SystemAvatar kind={kind} />
      ) : (
        <Avatar name={actor.name} kind={actor.kind} hue={actor.hue} size={22} decorative className="mt-px" />
      )}
      <span className="flex min-w-0 flex-col gap-0.75">
        <span className="flex min-w-0 items-center gap-2 text-md whitespace-nowrap text-fg-2">
          {isGroup ? <Triangle open={open} /> : null}
          <b className={cn('min-w-0 truncate', unread ? 'font-semibold text-fg' : 'font-[450] text-fg-2')}>
            {words.lead}
          </b>
          {words.what ? <span className="shrink-0">{words.what}</span> : null}
          {words.forText ? <span className="min-w-0 truncate text-fg-3">{words.forText}</span> : null}
        </span>
        <span
          className={cn('flex min-w-0 items-center gap-2', full ? 'whitespace-normal' : 'whitespace-nowrap')}
        >
          <span className="shrink-0 text-xs font-medium text-fg-3 tabular-nums">{task.key}</span>
          <StatusGlyph status={task.status} decorative />
          <span
            className={cn(
              'min-w-0',
              full ? 'text-pretty' : 'truncate',
              unread ? 'font-medium text-fg' : 'font-[450] text-fg-2',
            )}
          >
            {task.title}
          </span>
          {task.archived ? <ArchivedTag /> : null}
          {chip ? <span className="ml-auto flex shrink-0 items-center pl-2">{chip}</span> : null}
        </span>
        {hasExcerpt ? (
          <Excerpt
            id={descriptionId}
            text={excerpt}
            deleted={commentDeleted}
            names={mentionNames}
            full={full}
          />
        ) : null}
        {hasSummary ? (
          <span
            id={descriptionId}
            data-summary=""
            className="block max-w-190 truncate border-l-2 border-line pl-2.5 text-sm leading-normal text-fg-2"
          >
            {summary}
          </span>
        ) : null}
        {hasReason ? <Excerpt id={descriptionId} text={reason} full={full} /> : null}
      </span>
      <span className="mt-0.5 flex items-center gap-2.5 whitespace-nowrap">
        <span
          aria-hidden
          data-key-hints=""
          className={cn(
            'items-center gap-1.5 text-xs text-fg-3',
            showHints
              ? 'inline-flex'
              : 'hidden group-hover/nt:inline-flex group-has-[:focus-visible]/nt:inline-flex',
          )}
        >
          {isGroup ? (
            <>
              <Kbd>{open ? '←' : '→'}</Kbd>
              {open ? 'Close' : 'Open'}
            </>
          ) : (
            <>
              <Kbd>↵</Kbd>Open
            </>
          )}
          <Kbd>Space</Kbd>Peek
          <Kbd>U</Kbd>
          {unread ? 'Mark read' : 'Mark unread'}
        </span>
        <time dateTime={dateTime} className="min-w-13 text-right text-xs text-fg-3 tabular-nums">
          {time}
        </time>
      </span>
    </>
  );

  const grid =
    'grid w-full grid-cols-[7px_22px_minmax(0,1fr)_auto] items-start gap-x-3 py-2.5 pr-4.5 pl-3.5 text-left no-underline outline-none';
  const shared = {
    id,
    'aria-label': sentence,
    'aria-describedby': description,
    'aria-keyshortcuts': 'U',
    onFocus,
  };

  return (
    <div
      data-notification={kind}
      data-unread={unread || undefined}
      data-focused={focused || undefined}
      data-grouped={isGroup || undefined}
      className={cn(
        'group/nt relative border-b border-line-soft text-md text-fg',
        focused
          ? 'bg-accent-soft shadow-[inset_0_0_0_2px_var(--accent)]'
          : cn(
              hovered ? 'bg-bg-grp' : 'hover:bg-bg-grp',
              'has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--accent)]',
            ),
        className,
      )}
    >
      {isGroup ? (
        <button
          {...shared}
          ref={rowRef as Ref<HTMLButtonElement>}
          type="button"
          aria-expanded={open}
          onClick={group.onToggle}
          className={cn(grid, 'cursor-pointer border-0 bg-transparent font-sans')}
        >
          {content}
        </button>
      ) : href ? (
        <a {...shared} ref={rowRef as Ref<HTMLAnchorElement>} href={href} onClick={onClick} className={grid}>
          {content}
        </a>
      ) : (
        <button
          {...shared}
          ref={rowRef as Ref<HTMLButtonElement>}
          type="button"
          onClick={onClick}
          className={cn(grid, 'cursor-pointer border-0 bg-transparent font-sans')}
        >
          {content}
        </button>
      )}
      {open ? (
        <ul
          aria-label={`${group.count} notifications`}
          className="m-0 mr-4.5 mb-2.5 ml-16.75 -mt-1 flex list-none flex-col gap-2 border-l-2 border-line p-0 pl-2.5"
        >
          {group.items.map((item) => (
            <li key={item.id} data-group-item="" className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <Tag tone="outline">{item.commentKind === 'note' ? 'Note' : 'Comment'}</Tag>
                <span className="text-xs text-fg-3 tabular-nums">{item.time}</span>
              </span>
              <Excerpt text={item.excerpt} deleted={item.commentDeleted} names={mentionNames} full={full} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A loading row (frames 022, 025): dot space, a round avatar and two bars. Hidden from assistive tech. */
export function NotificationRowSkeleton({
  widths = ['45%', '60%'],
  className,
}: {
  widths?: readonly [string, string];
  className?: string;
}) {
  return (
    <div
      aria-hidden
      data-notification-skeleton=""
      className={cn(
        'grid h-15.5 grid-cols-[7px_22px_minmax(0,1fr)_60px] items-center gap-x-3 border-b border-line-soft pr-4.5 pl-3.5',
        className,
      )}
    >
      <span />
      <Skeleton round height={22} />
      <span className="flex flex-col gap-2">
        <Skeleton width={widths[0]} />
        <Skeleton width={widths[1]} />
      </span>
      <Skeleton width={48} />
    </div>
  );
}

export interface InboxDayHeaderProps {
  /** "Today", "Yesterday", "Earlier". */
  title: string;
  count?: number;
  className?: string;
}

/** A day's heading in the Inbox list (m9.css .ibx .grp): the name in --fg-2 and its count in --fg-3. */
export function InboxDayHeader({ title, count, className }: InboxDayHeaderProps) {
  return (
    <h2
      className={cn(
        'm-0 flex h-10 items-center gap-2 border-b border-line px-4 text-sm font-normal text-fg-2',
        className,
      )}
    >
      <span>{title}</span> {count != null ? <span className="text-fg-3 tabular-nums">{count}</span> : null}
    </h2>
  );
}

export type InboxTab = 'unread' | 'all';

export interface InboxTabsProps {
  value: InboxTab;
  onChange: (value: InboxTab) => void;
  /** Unread count after "Unread"; 0 or unset shows none. Above 99 reads "99+". */
  unreadCount?: number;
  /** Count after "All", when the screen knows it. */
  allCount?: number;
  /** Draw the V hint after the tabs (default). */
  showKey?: boolean;
  className?: string;
}

function tabCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/**
 * Unread and All in the Inbox header (m9.css .ibx-tabs; frames 009–014). One of two, as a toggle group: arrow
 * keys move, Space or Enter picks, and V (bound by the screen) switches. The chosen tab sits on --bg-lane;
 * its count is bold in --fg, the other's plain in --fg-2.
 */
export function InboxTabs({
  value,
  onChange,
  unreadCount = 0,
  allCount,
  showKey = true,
  className,
}: InboxTabsProps) {
  const items: { id: InboxTab; label: string; count: number | null; spoken: string }[] = [
    {
      id: 'unread',
      label: 'Unread',
      count: unreadCount > 0 ? unreadCount : null,
      spoken: unreadCount > 0 ? `Unread, ${unreadCount}` : 'Unread',
    },
    {
      id: 'all',
      label: 'All',
      count: allCount != null && allCount > 0 ? allCount : null,
      spoken: allCount != null && allCount > 0 ? `All, ${allCount}` : 'All',
    },
  ];
  return (
    <div className={cn('flex items-center gap-1', className)}>
      <ToggleButtonGroup
        aria-label="Show"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[value]}
        onSelectionChange={(keys) => {
          const next = [...keys][0];
          if (next != null && next !== value) onChange(String(next) as InboxTab);
        }}
        className="flex items-center gap-0.5"
      >
        {items.map((item) => (
          <ToggleButton
            key={item.id}
            id={item.id}
            aria-label={item.spoken}
            className={({ isSelected }) =>
              cn(
                'flex h-7.5 cursor-pointer items-center gap-1.5 rounded-md px-2.75 text-sm font-medium outline-none focus-visible:shadow-[var(--focus-ring)]',
                isSelected ? 'bg-bg-lane text-fg' : 'text-fg-2 hover:text-fg',
              )
            }
          >
            {({ isSelected }) => (
              <>
                {item.label}
                {item.count != null ? (
                  <span
                    data-count={item.count}
                    className={cn(
                      'text-xs tabular-nums',
                      isSelected ? 'font-semibold text-fg' : 'font-normal text-fg-2',
                    )}
                  >
                    {tabCount(item.count)}
                  </span>
                ) : null}
              </>
            )}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {showKey ? (
        <Kbd aria-hidden className="ml-1">
          V
        </Kbd>
      ) : null}
    </div>
  );
}

export interface FromInboxChipProps {
  /** Back to the Inbox. Use href or onPress. */
  href?: string;
  onPress?: () => void;
  /** Defaults to "Back to Inbox". */
  label?: string;
  /** Key drawn after the label; the screen binds it. Defaults to Esc; null hides it. */
  kbd?: string | null;
  className?: string;
}

/**
 * "Back to Inbox" (m9.css .from-ibx; frames 029–030): a --bg-lane pill after the task's breadcrumb when the
 * task was opened from the Inbox (?n= in the address). Esc goes back too; the screen binds it. React Aria
 * drops aria-keyshortcuts on links and buttons, so the Esc chip is visual only.
 */
export function FromInboxChip({
  href,
  onPress,
  label = 'Back to Inbox',
  kbd = 'Esc',
  className,
}: FromInboxChipProps) {
  const classes = cn(
    'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-pill bg-bg-lane px-2.25 text-xs font-medium whitespace-nowrap text-fg-2 no-underline outline-none hover:text-fg focus-visible:shadow-[var(--focus-ring)]',
    className,
  );
  const inner = (
    <>
      <ChevronLeftGlyph />
      {label}
      {kbd ? (
        <Kbd aria-hidden className="h-4 min-w-4">
          {kbd}
        </Kbd>
      ) : null}
    </>
  );
  return href ? (
    <AriaLink href={href} onPress={onPress} data-part="from-inbox" className={classes}>
      {inner}
    </AriaLink>
  ) : (
    <AriaButton onPress={onPress} data-part="from-inbox" className={classes}>
      {inner}
    </AriaButton>
  );
}
