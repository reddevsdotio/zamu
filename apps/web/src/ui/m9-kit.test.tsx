import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Sidebar, type SidebarProps } from './layout/Sidebar';
import { commentHitClass, highlightMentions, MentionedPill } from './Mention';
import {
  FromInboxChip,
  InboxDayHeader,
  type InboxTab,
  InboxTabs,
  NotificationRow,
  type NotificationRowProps,
  NotificationRowSkeleton,
  notificationSentence,
  notificationWords,
} from './Notifications';
import { SettingSwitchList, SettingSwitchRow } from './SettingSwitchRow';

// Kit pieces of M9: the Inbox slot in the sidebar, notification rows in every kind and state, the Inbox
// tabs, "Back to Inbox", mentions and the settings switch rows. Times are display strings: no test reads
// the real clock.

const PAY_142 = { key: 'PAY-142', title: 'Retry failed payouts', status: 'in_review' as const };
const TOMAS = { name: 'Tomás Ferrer', kind: 'person' as const };
const CLAUDE = { name: 'claude-dev', kind: 'agent' as const };

function row(props: Partial<NotificationRowProps> = {}) {
  return render(
    <NotificationRow
      kind="mention"
      unread
      actor={TOMAS}
      task={PAY_142}
      time="9:41"
      href="/w/acme/p/PAY/PAY-142?n=1"
      {...props}
    />,
  );
}

function Grouped({ onToggle }: { onToggle: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <NotificationRow
      kind="mention"
      unread
      actor={{ name: 'review-bot', kind: 'agent' }}
      onBehalfOf={{ name: 'Tomás Ferrer' }}
      task={PAY_142}
      time="8:50"
      mentionNames={['Ana Ruiz']}
      group={{
        count: 3,
        expanded,
        onToggle: () => {
          onToggle();
          setExpanded((open) => !open);
        },
        items: [
          {
            id: 'a',
            commentKind: 'note',
            time: '8:50',
            excerpt: 'Replayed. @Ana Ruiz the two left are closed.',
          },
          { id: 'b', commentKind: 'note', time: '8:44', excerpt: null, commentDeleted: true },
          { id: 'c', commentKind: 'comment', time: '8:41', excerpt: 'Backoff table looks right.' },
        ],
      }}
    />
  );
}

function TabsHarness({ onChange }: { onChange: (value: InboxTab) => void }) {
  const [value, setValue] = useState<InboxTab>('unread');
  return (
    <InboxTabs
      value={value}
      unreadCount={8}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

describe('notificationWords and notificationSentence', () => {
  it('words each kind as the design does', () => {
    expect(notificationWords({ kind: 'mention', actor: TOMAS })).toEqual({
      lead: 'Tomás Ferrer',
      what: 'mentioned you in a comment',
      forText: null,
    });
    expect(notificationWords({ kind: 'mention', actor: TOMAS, commentKind: 'note' }).what).toBe(
      'mentioned you in a note',
    );
    expect(
      notificationWords({
        kind: 'mention',
        actor: { name: 'review-bot', kind: 'agent' },
        onBehalfOf: { name: 'Tomás Ferrer' },
        group: { count: 3 },
      }),
    ).toEqual({ lead: 'review-bot', what: 'mentioned you 3 times', forText: 'acts for Tomás' });
    expect(notificationWords({ kind: 'assigned', actor: TOMAS }).what).toBe('assigned you');
    expect(notificationWords({ kind: 'review', actor: TOMAS }).what).toBe(
      'moved it to In review · waits on you',
    );
    expect(notificationWords({ kind: 'review', actor: null, source: '#482 opened' }).lead).toBe(
      '#482 opened',
    );
    expect(
      notificationWords({
        kind: 'agent_finished',
        actor: CLAUDE,
        onBehalfOf: { name: 'Ana Ruiz', isYou: true },
        statusTo: 'done',
      }),
    ).toEqual({ lead: 'claude-dev', what: 'finished and moved it to Done', forText: 'for you' });
    expect(notificationWords({ kind: 'check_again' })).toEqual({
      lead: 'Check again today',
      what: '',
      forText: null,
    });
    expect(notificationWords({ kind: 'due' }).lead).toBe('Due today');
  });

  it('reads a row as one sentence, starting with Unread when it is', () => {
    expect(
      notificationSentence({ kind: 'mention', unread: true, actor: TOMAS, task: PAY_142, time: '9:41' }),
    ).toBe('Unread. Tomás Ferrer mentioned you in a comment on PAY-142 Retry failed payouts, 9:41.');
    expect(
      notificationSentence({
        kind: 'agent_finished',
        unread: false,
        actor: CLAUDE,
        onBehalfOf: { name: 'Ana Ruiz', isYou: true },
        task: PAY_142,
        time: '9:12',
      }),
    ).toBe('claude-dev finished PAY-142 Retry failed payouts and moved it to In review, for you, 9:12.');
    expect(
      notificationSentence({
        kind: 'due',
        unread: true,
        task: { key: 'PAY-148', title: 'Close the November ledger', status: 'in_progress', archived: true },
        time: '7:00',
      }),
    ).toBe('Unread. Due today: PAY-148 Close the November ledger (archived), 7:00.');
    expect(
      notificationSentence({
        kind: 'review',
        unread: true,
        actor: TOMAS,
        task: PAY_142,
        time: '16:20',
      }),
    ).toBe('Unread. Tomás Ferrer moved PAY-142 Retry failed payouts to In review, waiting on you, 16:20.');
  });
});

describe('NotificationRow', () => {
  it('is a link to the task named by its sentence, with the excerpt as its description', () => {
    row({ excerpt: '@Ana Ruiz can you check the backoff numbers?', mentionNames: ['Ana Ruiz'] });
    const link = screen.getByRole('link', {
      name: 'Unread. Tomás Ferrer mentioned you in a comment on PAY-142 Retry failed payouts, 9:41.',
    });
    expect(link).toHaveAttribute('href', '/w/acme/p/PAY/PAY-142?n=1');
    expect(link).toHaveAccessibleDescription('@Ana Ruiz can you check the backoff numbers?');
    expect(link.querySelector('[data-mention]')).toHaveTextContent('@Ana Ruiz');
  });

  it('marks unread with a dot that says Unread and bold names; read rows lose both', () => {
    const { container, rerender } = row();
    const dot = container.querySelector('[data-unread-dot]');
    expect(dot).not.toBeNull();
    expect(dot).toHaveTextContent('Unread');
    expect(screen.getByText('Tomás Ferrer')).toHaveClass('font-semibold');
    expect(container.firstElementChild).toHaveAttribute('data-unread', 'true');

    rerender(
      <NotificationRow kind="mention" unread={false} actor={TOMAS} task={PAY_142} time="9:41" href="/x" />,
    );
    expect(container.querySelector('[data-unread-dot]')).toBeNull();
    expect(screen.queryByText('Unread')).toBeNull();
    expect(screen.getByText('Tomás Ferrer')).not.toHaveClass('font-semibold');
    expect(screen.getByRole('link').getAttribute('aria-label')).not.toMatch(/^Unread/);
  });

  it('shows the key hints only while focused or hovered, with Mark read or Mark unread', () => {
    const { container, rerender } = row();
    const hints = () => container.querySelector('[data-key-hints]');
    expect(hints()).toHaveClass('hidden');
    rerender(
      <NotificationRow kind="mention" unread actor={TOMAS} task={PAY_142} time="9:41" href="/x" focused />,
    );
    expect(hints()).toHaveClass('inline-flex');
    expect(hints()).toHaveTextContent('↵OpenSpacePeekUMark read');
    expect(hints()).toHaveAttribute('aria-hidden', 'true');
    expect(container.firstElementChild).toHaveAttribute('data-focused', 'true');
    rerender(
      <NotificationRow
        kind="mention"
        unread={false}
        actor={TOMAS}
        task={PAY_142}
        time="9:41"
        href="/x"
        hovered
      />,
    );
    expect(hints()).toHaveClass('inline-flex');
    expect(hints()).toHaveTextContent('Mark unread');
  });

  it('clamps long text to two lines, or shows it in full with its line breaks', () => {
    const long = 'First paragraph.\n\nSecond paragraph.';
    const { container, rerender } = row({ excerpt: long });
    expect(container.querySelector('[data-excerpt]')).toHaveAttribute('data-excerpt', 'clamped');
    expect(container.querySelector('[data-excerpt]')).toHaveClass('line-clamp-2');
    rerender(
      <NotificationRow
        kind="mention"
        unread
        actor={TOMAS}
        task={PAY_142}
        time="9:41"
        href="/x"
        excerpt={long}
        full
      />,
    );
    expect(container.querySelector('[data-excerpt]')).toHaveAttribute('data-excerpt', 'full');
    expect(container.querySelector('[data-excerpt]')).toHaveClass('whitespace-pre-line');
  });

  it('says "Comment deleted" in place of a deleted comment', () => {
    row({ excerpt: 'gone', commentDeleted: true });
    expect(screen.getByText('Comment deleted')).toBeInTheDocument();
    expect(screen.queryByText('gone')).toBeNull();
    expect(screen.getByRole('link')).toHaveAccessibleDescription('Comment deleted');
  });

  it('draws an agent summary under a rule and a check-again reason, with the chip the screen passes', () => {
    const { container, unmount } = row({
      kind: 'agent_finished',
      actor: CLAUDE,
      onBehalfOf: { name: 'Ana Ruiz', isYou: true },
      summary: 'Failed payouts now retry up to 8 times.',
    });
    expect(container.querySelector('[data-summary]')).toHaveTextContent(
      'Failed payouts now retry up to 8 times.',
    );
    expect(screen.getByText('for you')).toBeInTheDocument();
    unmount();

    const second = row({
      kind: 'check_again',
      actor: null,
      task: { key: 'PAY-131', title: 'Rotate the bank API certificate', status: 'todo' },
      reason: 'The bank issues the new certificate on Dec 1',
      chip: <span>Check again: today</span>,
      time: '7:00',
    });
    expect(second.container.querySelector('[data-system-avatar="check_again"]')).not.toBeNull();
    expect(screen.getByText('Check again today')).toBeInTheDocument();
    expect(screen.getByText('Check again: today')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleDescription(
      'The bank issues the new certificate on Dec 1',
    );
  });

  it('marks an archived task in words', () => {
    row({ task: { ...PAY_142, archived: true } });
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.getByRole('link').getAttribute('aria-label')).toContain('(archived)');
  });

  it('a grouped row is a button that opens and closes its notifications', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<Grouped onToggle={onToggle} />);
    const button = screen.getByRole('button', {
      name: 'Unread. review-bot mentioned you 3 times on PAY-142 Retry failed payouts, acting for Tomás, 8:50.',
    });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list')).toBeNull();
    await user.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: '3 notifications' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Note8:50Replayed. @Ana Ruiz the two left are closed.');
    expect(items[0]?.querySelector('[data-mention]')).toHaveTextContent('@Ana Ruiz');
    expect(items[1]).toHaveTextContent('Comment deleted');
    expect(items[2]).toHaveTextContent('Comment8:41');
  });

  it('without an href it is a button that calls onClick', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <NotificationRow
        kind="assigned"
        unread={false}
        actor={TOMAS}
        task={PAY_142}
        time="8:03"
        onClick={onClick}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Tomás Ferrer assigned you PAY-142 Retry failed payouts, 8:03.' }),
    );
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a skeleton row and a day header', () => {
    const { container } = render(
      <div>
        <InboxDayHeader title="Today" count={8} />
        <NotificationRowSkeleton />
      </div>,
    );
    expect(screen.getByRole('heading', { name: 'Today 8' })).toBeInTheDocument();
    expect(container.querySelector('[data-notification-skeleton]')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('InboxTabs', () => {
  it('switches between Unread and All and shows the unread count', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TabsHarness onChange={onChange} />);
    const unread = screen.getByRole('radio', { name: 'Unread, 8' });
    const all = screen.getByRole('radio', { name: 'All' });
    expect(unread).toBeChecked();
    expect(unread.querySelector('[data-count]')).toHaveClass('font-semibold');
    await user.click(all);
    expect(onChange).toHaveBeenCalledWith('all');
    expect(all).toBeChecked();
    expect(unread.querySelector('[data-count]')).toHaveClass('font-normal');
  });

  it('reads 99+ above 99 and leaves the count out at 0', () => {
    const { rerender } = render(<InboxTabs value="unread" unreadCount={120} onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Unread, 120' })).toHaveTextContent('Unread99+');
    rerender(<InboxTabs value="unread" unreadCount={0} onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Unread' }).querySelector('[data-count]')).toBeNull();
  });
});

describe('FromInboxChip', () => {
  it('is a link back to the Inbox with Esc as its key', () => {
    render(<FromInboxChip href="/w/acme/inbox" />);
    const link = screen.getByRole('link', { name: 'Back to Inbox' });
    expect(link).toHaveAttribute('href', '/w/acme/inbox');
    expect(link).toHaveTextContent('Back to InboxEsc');
  });

  it('is a button when given only onPress', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(<FromInboxChip onPress={onPress} kbd={null} />);
    await user.click(screen.getByRole('button', { name: 'Back to Inbox' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('mentions', () => {
  it('highlights the given names, longest first, and only whole names', () => {
    const { container } = render(
      <p>{highlightMentions('@Ana Ruiz and @Ana, not @Anabel or @Tomás', ['Ana', 'Ana Ruiz'])}</p>,
    );
    const marks = [...container.querySelectorAll('[data-mention]')].map((node) => node.textContent);
    expect(marks).toEqual(['@Ana Ruiz', '@Ana']);
    expect(container).toHaveTextContent('@Ana Ruiz and @Ana, not @Anabel or @Tomás');
    expect(highlightMentions('no mentions', ['Ana'])).toBe('no mentions');
    expect(highlightMentions('@Ana', [])).toBe('@Ana');
  });

  it('marks a landed comment and says so', () => {
    expect(commentHitClass(true)).toContain('shadow-[0_0_0_2px_var(--accent),var(--shadow-card)]');
    expect(commentHitClass(false)).not.toContain('var(--accent)');
    render(<MentionedPill />);
    expect(screen.getByText('You were mentioned')).toHaveAttribute('data-tone', 'accent');
  });
});

describe('Sidebar Inbox', () => {
  const base: Omit<SidebarProps, 'inbox'> = {
    workspace: <span>Northwind Labs</span>,
    onSearch: () => {},
    home: { href: '/w/acme', count: 7 },
    projects: [],
    settings: { href: '/w/acme/settings' },
    person: <span>Ana Ruiz</span>,
  };

  it('sits under Home with a plain bold count, the exact number in its name, and a dot on the icon', () => {
    const { container } = render(<Sidebar {...base} inbox={{ href: '/w/acme/inbox', count: 3 }} />);
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'));
    expect(links.indexOf('Inbox, 3 unread')).toBe(links.indexOf('Home, 7') + 1);
    const inbox = screen.getByRole('link', { name: 'Inbox, 3 unread' });
    const count = inbox.querySelector('[data-count]');
    expect(count).toHaveTextContent('3');
    expect(count).toHaveClass('font-semibold', 'text-fg');
    expect(count).not.toHaveClass('bg-accent');
    expect(inbox.querySelector('[data-inbox-dot]')).not.toBeNull();
    // Home keeps its filled pill.
    expect(container.querySelector('[data-count="7"]')).toHaveClass('bg-accent');
  });

  it('reads 99+ above 99, shows nothing at 0, and marks the current page', () => {
    const { rerender } = render(<Sidebar {...base} inbox={{ href: '/i', count: 120, isCurrent: true }} />);
    const inbox = screen.getByRole('link', { name: 'Inbox, 120 unread' });
    expect(inbox.querySelector('[data-count]')).toHaveTextContent('99+');
    expect(inbox).toHaveAttribute('aria-current', 'page');
    rerender(<Sidebar {...base} inbox={{ href: '/i', count: 0 }} />);
    const empty = screen.getByRole('link', { name: 'Inbox' });
    expect(empty.querySelector('[data-count]')).toBeNull();
    expect(empty.querySelector('[data-inbox-dot]')).toBeNull();
    expect(empty).not.toHaveAttribute('aria-current');
  });

  it('collapsed: the icon keeps its dot, the count and name go, the name stays accessible', () => {
    render(<Sidebar {...base} collapsed inbox={{ href: '/i', count: 3, countLabel: (n) => `${n} new` }} />);
    const inbox = screen.getByRole('link', { name: 'Inbox, 3 new' });
    expect(inbox.querySelector('[data-inbox-dot]')).not.toBeNull();
    expect(inbox.querySelector('[data-count]')).toBeNull();
    expect(inbox).not.toHaveTextContent('Inbox');
  });

  it('leaves the Inbox out when the shell passes none', () => {
    render(<Sidebar {...base} />);
    expect(screen.queryByRole('link', { name: /^Inbox/ })).toBeNull();
  });
});

describe('SettingSwitchRow', () => {
  it('is a switch named by its title and described by its sentence; a click anywhere toggles it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SettingSwitchList aria-label="Notifications">
        <SettingSwitchRow
          title="Mentions"
          description="Someone mentions you in a comment or a work note."
          defaultSelected
          onChange={onChange}
        />
        <SettingSwitchRow title="Needs your review" isSelected={false} />
      </SettingSwitchList>,
    );
    expect(screen.getByRole('group', { name: 'Notifications' })).toBeInTheDocument();
    const mentions = screen.getByRole('switch', { name: 'Mentions' });
    expect(mentions).toBeChecked();
    expect(mentions).toHaveAccessibleDescription('Someone mentions you in a comment or a work note.');
    expect(screen.getByRole('switch', { name: 'Needs your review' })).not.toBeChecked();
    await user.click(screen.getByText('Someone mentions you in a comment or a work note.'));
    expect(onChange).toHaveBeenCalledWith(false);
    expect(mentions).not.toBeChecked();
  });

  it('rings the row on keyboard focus', async () => {
    const user = userEvent.setup();
    const { container } = render(<SettingSwitchRow title="Agent finished" defaultSelected />);
    const label = container.querySelector('[data-setting-row]');
    expect(label?.className).not.toContain('inset_0_0_0_2px');
    await user.tab();
    expect(screen.getByRole('switch', { name: 'Agent finished' })).toHaveFocus();
    expect(label?.className).toContain('inset_0_0_0_2px');
  });
});
