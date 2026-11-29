import { type ReactNode, useState } from 'react';
import { Avatar } from '../Avatar';
import { CheckAgainChip } from '../CheckAgain';
import { cn } from '../cn';
import { ProjectTile } from '../layout/ProjectTile';
import { Sidebar, SidebarPersonButton, SidebarWorkspaceButton } from '../layout/Sidebar';
import { commentHitClass, highlightMentions, MentionedPill } from '../Mention';
import {
  FromInboxChip,
  InboxDayHeader,
  type InboxTab,
  InboxTabs,
  NotificationRow,
  type NotificationRowProps,
  NotificationRowSkeleton,
} from '../Notifications';
import { SettingSwitchList, SettingSwitchRow } from '../SettingSwitchRow';
import { UpdateCard } from '../UpdateCard';

/**
 * /__ui, M9: the Inbox kit once per theme, in the states of frames 001 to 034: the sidebar's Inbox item
 * (no count, 3, 120 as 99+ while current, collapsed with its dot), the Unread and All tabs, notification rows
 * of every kind (unread, read, focused, hovered with key hints, grouped closed and open, long text clamped
 * and in full, a deleted comment, an archived task, a git move), loading rows, "Back to Inbox", a comment
 * landed on from the Inbox, and the notification switches. Times are fixed strings, as a screen passes them
 * once useNow() has a value. R2: the desktop app's update card at the sidebar foot (094, 096).
 */
export function M9Gallery() {
  return (
    <section aria-label="M9 · Inbox kit" data-frame="m9" className="flex flex-col">
      <M9Frame theme="light" />
      <M9Frame theme="dark" />
    </section>
  );
}

/** The gallery's today: the check-again chips count from it. */
const TODAY = '2026-11-28';
const NAMES = ['Ana Ruiz'];
const noop = () => {};

const TOMAS = { name: 'Tomás Ferrer', kind: 'person' as const };
const CLAUDE = { name: 'claude-dev', kind: 'agent' as const };
const REVIEW_BOT = { name: 'review-bot', kind: 'agent' as const, hue: 240 };
const PAY_142 = { key: 'PAY-142', title: 'Retry failed payouts', status: 'in_review' as const };

const LONG_MENTION =
  '@Ana Ruiz here is where I landed after two days on this. The settlement file carries the final amount, but the merchant name can change between the authorisation and the settlement, and about 3% of rows change currency too because the card was used abroad. Matching on amount alone pairs the wrong rows.\n\nI think we match on the network reference first, fall back to amount plus a 3-day window, and send everything left to the review queue with both rows side by side. That keeps the false matches near zero and the queue under 40 rows a day on last month’s data.\n\nCan you look before Thursday? claude-dev has the branch ready once we agree.';

const GROUP_ITEMS = [
  {
    id: 'g1',
    commentKind: 'note' as const,
    time: '8:50',
    excerpt:
      'Replayed last week’s failures against the new schedule: 212 of 214 recover. @Ana Ruiz the two left are closed accounts.',
  },
  {
    id: 'g2',
    commentKind: 'note' as const,
    time: '8:44',
    excerpt: '@Ana Ruiz the alert threshold is still 8 attempts; say if on-call wants it lower.',
  },
  {
    id: 'g3',
    commentKind: 'comment' as const,
    time: '8:41',
    excerpt: 'Backoff table looks right. @Ana Ruiz one question on the 6-hour cap, see the note below.',
  },
];

/** "Due today" on the task line (frames 009, 012): the screen draws it; the words follow the design. */
function DueToday() {
  return <span className="text-xs font-medium whitespace-nowrap text-fg">Due today</span>;
}

function Row(props: Partial<NotificationRowProps> & Pick<NotificationRowProps, 'kind' | 'task' | 'time'>) {
  return (
    <NotificationRow
      unread
      href="#inbox"
      mentionNames={NAMES}
      onClick={(e) => e.preventDefault()}
      {...props}
    />
  );
}

function GroupRow({ initiallyOpen, unread = true }: { initiallyOpen: boolean; unread?: boolean }) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  return (
    <Row
      kind="mention"
      unread={unread}
      actor={REVIEW_BOT}
      onBehalfOf={{ name: 'Tomás Ferrer' }}
      task={PAY_142}
      time="8:50"
      group={{ count: 3, expanded, onToggle: () => setExpanded((open) => !open), items: GROUP_ITEMS }}
    />
  );
}

function SideBox({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-fg-3">{caption}</span>
      <div className="flex h-95 overflow-hidden rounded-md border border-line">{children}</div>
    </div>
  );
}

function GallerySidebar({
  count,
  current,
  collapsed,
  update,
}: {
  count?: number;
  current?: boolean;
  collapsed?: boolean;
  update?: boolean;
}) {
  return (
    <Sidebar
      collapsed={collapsed}
      update={update ? <UpdateCard version="0.15.0" onRestart={noop} onLater={noop} /> : null}
      workspace={<SidebarWorkspaceButton name="Northwind Labs" />}
      onSearch={noop}
      home={{ href: '#home', count: 7 }}
      inbox={{ href: '#inbox', count, isCurrent: current }}
      projects={[
        { key: 'HBR', name: 'Harbor', openCount: 123, href: '#harbor', pages: [] },
        { key: 'PAY', name: 'Payments', openCount: 40, href: '#payments', pages: [] },
      ]}
      settings={{ href: '#settings' }}
      person={<SidebarPersonButton name="Ana Ruiz" />}
    />
  );
}

function Tabs({ initial }: { initial: InboxTab }) {
  const [value, setValue] = useState<InboxTab>(initial);
  return <InboxTabs value={value} onChange={setValue} unreadCount={8} />;
}

function Switches({ off }: { off: boolean }) {
  return (
    <SettingSwitchList aria-label="Notifications">
      <SettingSwitchRow
        title="Mentions"
        description="Someone mentions you in a comment or a work note."
        defaultSelected
      />
      <SettingSwitchRow
        title="Assigned to you"
        description="A person or an agent assigns you a task."
        defaultSelected
      />
      <SettingSwitchRow
        title="Needs your review"
        description="A task moves to In review and waits on you: you created it, or its agent acts for you."
        defaultSelected={!off}
        focused={off}
      />
      <SettingSwitchRow
        title="Agent finished"
        description="An agent acting for you moves a task to In review or Done."
        defaultSelected
      />
      <SettingSwitchRow
        title="Check-again and due dates"
        description="A task of yours reaches its check-again day or its due date. Sent at 7:00, server time."
        defaultSelected={!off}
      />
    </SettingSwitchList>
  );
}

function M9Frame({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <div
      id={`m9-kit-${theme}`}
      data-frame={`m9-kit-${theme}`}
      className={cn(
        theme,
        'grid w-[1440px] grid-cols-2 gap-x-10 gap-y-8 border-t border-line bg-bg px-10 pt-8 pb-10 font-sans text-md text-fg',
      )}
    >
      <div className="col-span-2 flex items-baseline gap-4">
        <h2 className="m-0 font-serif text-2xl font-medium">Inbox</h2>
        <span className="text-fg-3">
          {theme === 'dark' ? 'Dark' : 'Light'} · M9 · sidebar Inbox, tabs, notification rows, back to Inbox,
          mentions, notification switches
        </span>
      </div>

      <Sec
        title="Sidebar · Inbox under Home: none, 3, 99+ while current, collapsed with its dot (001–008)"
        full
      >
        <div className="flex items-start gap-6">
          <SideBox caption="No unread">
            <GallerySidebar />
          </SideBox>
          <SideBox caption="3 unread">
            <GallerySidebar count={3} />
          </SideBox>
          <SideBox caption="120 unread, current">
            <GallerySidebar count={120} current />
          </SideBox>
          <SideBox caption="Collapsed">
            <GallerySidebar count={8} current collapsed />
          </SideBox>
        </div>
      </Sec>

      <Sec title="Inbox tabs · Unread chosen, All chosen; V switches (009–014)">
        <div className="flex flex-col items-start gap-3">
          <Tabs initial="unread" />
          <Tabs initial="all" />
        </div>
      </Sec>

      <Sec title="Back to Inbox · after the breadcrumb when ?n= is set; Esc goes back (029–030)">
        <div className="flex items-center gap-3 text-sm">
          <ProjectTile projectKey="PAY" name="Payments" />
          <span className="font-serif text-xl">Payments</span>
          <span className="text-fg-3">/</span>
          <span className="text-sm font-medium text-fg-2">PAY-142</span>
          <FromInboxChip onPress={noop} />
        </div>
      </Sec>

      <Sec title="Rows · Today: focused, hovered, grouped closed, assigned, check again, due (009, 015)" full>
        <div className="overflow-hidden rounded-md border border-line bg-bg">
          <InboxDayHeader title="Today" count={8} />
          <Row
            kind="mention"
            actor={TOMAS}
            task={PAY_142}
            time="9:41"
            focused
            excerpt="@Ana Ruiz can you check the backoff numbers before I merge? The last retry lands six hours after the first."
          />
          <Row
            kind="agent_finished"
            actor={CLAUDE}
            onBehalfOf={{ name: 'Ana Ruiz', isYou: true }}
            task={PAY_142}
            time="9:12"
            hovered
            summary="Failed payouts now retry up to 8 times, 1 minute to 6 hours apart."
          />
          <GroupRow initiallyOpen={false} />
          <Row
            kind="assigned"
            actor={TOMAS}
            task={{ key: 'PAY-151', title: 'Payout report in CSV', status: 'todo' }}
            time="8:03"
          />
          <Row
            kind="check_again"
            task={{ key: 'PAY-131', title: 'Rotate the bank API certificate', status: 'todo' }}
            reason="The bank issues the new certificate on Dec 1"
            chip={<CheckAgainChip on={TODAY} today={TODAY} />}
            time="7:00"
          />
          <Row
            kind="due"
            task={{ key: 'PAY-148', title: 'Close the November ledger', status: 'in_progress' }}
            chip={<DueToday />}
            time="7:00"
          />
        </div>
      </Sec>

      <Sec title="Rows · All: a group open, read rows, a git move, an archived task (010, 011)" full>
        <div className="overflow-hidden rounded-md border border-line bg-bg">
          <InboxDayHeader title="Today" count={8} />
          <GroupRow initiallyOpen />
          <InboxDayHeader title="Yesterday" count={4} />
          <Row
            kind="review"
            unread={false}
            actor={TOMAS}
            task={{
              key: 'HBR-185',
              title: 'Show a sync error banner when a bank connection expires',
              status: 'in_review',
            }}
            time="16:20"
          />
          <Row kind="review" unread={false} actor={null} source="#482 opened" task={PAY_142} time="14:02" />
          <Row
            kind="agent_finished"
            unread={false}
            actor={CLAUDE}
            onBehalfOf={{ name: 'Ana Ruiz', isYou: true }}
            statusTo="done"
            task={{
              key: 'HBR-182',
              title: 'Translate onboarding into French, Dutch, German, Spanish and Italian',
              status: 'done',
            }}
            summary="All five locales ship; German and Dutch plurals now use the ICU rules."
            time="11:05"
          />
          <Row
            kind="mention"
            unread={false}
            actor={TOMAS}
            commentKind="note"
            task={{
              key: 'ATL-40',
              title: 'Move search indexing to the worker',
              status: 'done',
              archived: true,
            }}
            excerpt="Index lag is down to 40 s. @Ana Ruiz okay to drop the old cron?"
            time="9:30"
          />
        </div>
      </Sec>

      <Sec title="Long content · clamped to two lines, in full, a deleted comment (027–028)" full>
        <div className="overflow-hidden rounded-md border border-line bg-bg">
          <InboxDayHeader title="Earlier" count={225} />
          <Row
            kind="mention"
            unread={false}
            actor={TOMAS}
            task={{
              key: 'HBR-201',
              title:
                'Reconcile pending card transactions that settle with a different amount, currency or merchant name after the authorisation window closes',
              status: 'in_progress',
            }}
            excerpt={LONG_MENTION}
            time="Nov 24"
          />
          <Row
            kind="mention"
            unread={false}
            actor={TOMAS}
            full
            task={{
              key: 'HBR-201',
              title:
                'Reconcile pending card transactions that settle with a different amount, currency or merchant name after the authorisation window closes',
              status: 'in_progress',
            }}
            excerpt={LONG_MENTION}
            time="Nov 24"
          />
          <Row
            kind="mention"
            actor={TOMAS}
            task={{
              key: 'HBR-10',
              title: 'Legal review of the pricing sentence in the terms',
              status: 'todo',
            }}
            commentDeleted
            time="Nov 22"
          />
        </div>
      </Sec>

      <Sec title="Loading · rows while the Inbox loads (022, 025)">
        <div aria-busy className="overflow-hidden rounded-md border border-line bg-bg">
          <NotificationRowSkeleton />
          <NotificationRowSkeleton widths={['30%', '80%']} />
          <NotificationRowSkeleton widths={['60%', '45%']} />
        </div>
      </Sec>

      <Sec title="Landing on a mention · the comment ringed, “You were mentioned” (029–030)">
        <article
          className={cn(
            'flex flex-col gap-1.5 rounded-md bg-surface px-3.5 py-3 shadow-card',
            commentHitClass(true),
          )}
        >
          <header className="flex items-center gap-2 text-sm text-fg-3">
            <Avatar name="Tomás Ferrer" decorative />
            <b className="font-semibold text-fg">Tomás Ferrer</b>
            <span>9:41</span>
            <span className="flex-1" />
            <MentionedPill />
          </header>
          <p className="m-0 text-md leading-prose text-fg">
            {highlightMentions(
              '@Ana Ruiz can you check the backoff numbers before I merge? The last retry lands six hours after the first.',
              NAMES,
            )}
          </p>
        </article>
      </Sec>

      <Sec title="Notification switches · all on (031, 033)">
        <Switches off={false} />
      </Sec>

      <Sec title="Notification switches · two off, one focused (032, 034)">
        <Switches off />
      </Sec>

      <Sec title="Desktop app · an update is ready: Restart now or On next launch (094, 096)">
        <SideBox caption="Sidebar foot">
          <GallerySidebar count={8} update />
        </SideBox>
      </Sec>
    </div>
  );
}

function Sec({ title, full, children }: { title: string; full?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-3', full && 'col-span-2')}>
      <div className="text-sm font-semibold text-fg-3">{title}</div>
      {children}
    </div>
  );
}
