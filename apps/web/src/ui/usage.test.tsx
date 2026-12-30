import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveTracker } from '~/features/usage/track';
import { Button } from './Button';
import { Dialog, DialogTitle, DialogTrigger, Modal } from './Dialog';
import { Sidebar } from './layout/Sidebar';
import { Menu, MenuItem, MenuTrigger } from './Menu';
import { SegmentedControl } from './SegmentedControl';
import { Tab, TabList, TabPanel, Tabs } from './Tabs';

// The kit's `usage` prop: a selection or an open is one event, drawing the component is none, and the
// component works the same with and without it.

let events: [string, string | null][] = [];
beforeEach(() => {
  events = [];
  setActiveTracker({
    page: () => null,
    trackUi: (name, value) => events.push([name, value]),
    forget: () => {},
  });
});
afterEach(() => setActiveTracker(null));

function MemberTabs({ usage, controlled }: { usage?: 'members.tab'; controlled?: boolean }) {
  const [tab, setTab] = useState('all');
  return (
    <Tabs
      usage={usage}
      {...(controlled
        ? { selectedKey: tab, onSelectionChange: (key) => setTab(String(key)) }
        : { defaultSelectedKey: 'all' })}
    >
      <TabList aria-label="Members">
        <Tab id="all">All</Tab>
        <Tab id="people">People</Tab>
        <Tab id="secret">Secret</Tab>
      </TabList>
      <TabPanel id="all">all panel</TabPanel>
      <TabPanel id="people">people panel</TabPanel>
      <TabPanel id="secret">secret panel</TabPanel>
    </Tabs>
  );
}

describe('Tabs', () => {
  it.each([true, false])('records the tab that was picked (controlled: %s)', async (controlled) => {
    const user = userEvent.setup();
    render(<MemberTabs usage="members.tab" controlled={controlled} />);
    expect(events).toEqual([]);
    await user.click(screen.getByRole('tab', { name: 'People' }));
    await user.click(screen.getByRole('tab', { name: 'People' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('people panel');
    expect(events).toEqual([['members.tab', 'people']]);
    await user.keyboard('{ArrowLeft}');
    expect(events).toEqual([
      ['members.tab', 'people'],
      ['members.tab', 'all'],
    ]);
  });

  it('leaves out a tab the event does not list, and records nothing without a name', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<MemberTabs usage="members.tab" />);
    await user.click(screen.getByRole('tab', { name: 'Secret' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('secret panel');
    unmount();
    render(<MemberTabs />);
    await user.click(screen.getByRole('tab', { name: 'People' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('people panel');
    expect(events).toEqual([]);
  });
});

describe('SegmentedControl', () => {
  it('records the segment before its change runs', async () => {
    const user = userEvent.setup();
    const before: number[] = [];
    const items = [
      { id: 'list', label: 'List' },
      { id: 'board', label: 'Board' },
    ] as const;
    const { rerender } = render(
      <SegmentedControl
        aria-label="View"
        usage="tasks.view"
        items={items}
        value="list"
        onChange={() => before.push(events.length)}
      />,
    );
    await user.click(screen.getByRole('radio', { name: 'List' }));
    expect(events).toEqual([]);
    await user.click(screen.getByRole('radio', { name: 'Board' }));
    expect(events).toEqual([['tasks.view', 'board']]);
    expect(before).toEqual([1]);

    const onChange = vi.fn();
    rerender(<SegmentedControl aria-label="View" items={items} value="list" onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: 'Board' }));
    expect(onChange).toHaveBeenCalledWith('board');
    expect(events).toHaveLength(1);
  });
});

describe('Menu', () => {
  it('records the open and the item, also one with its own action, and leaves out data', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const own = vi.fn();
    render(
      <MenuTrigger>
        <Button>Open menu</Button>
        <Menu usage="labels.menu" onAction={onAction}>
          <MenuItem id="rename">Rename</MenuItem>
          <MenuItem id="delete" onAction={own}>
            Delete
          </MenuItem>
          <MenuItem id="reliability">reliability</MenuItem>
        </Menu>
      </MenuTrigger>,
    );
    expect(events).toEqual([]);
    for (const name of ['Rename', 'Delete', 'reliability']) {
      await user.click(screen.getByRole('button', { name: 'Open menu' }));
      await user.click(await screen.findByRole('menuitem', { name }));
    }
    expect(events).toEqual([
      ['labels.menu', 'open'],
      ['labels.menu', 'rename'],
      ['labels.menu', 'open'],
      ['labels.menu', 'delete'],
      ['labels.menu', 'open'],
    ]);
    expect(onAction).toHaveBeenCalledWith('rename', undefined);
    expect(own).toHaveBeenCalledTimes(1);
  });
});

describe('Dialog', () => {
  it('records each open once, in strict mode too', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <DialogTrigger>
          <Button>New task</Button>
          <Modal>
            <Dialog usage="quickcreate.open">
              {({ close }) => (
                <>
                  <DialogTitle>New task</DialogTitle>
                  <Button onPress={close}>Cancel</Button>
                </>
              )}
            </Dialog>
          </Modal>
        </DialogTrigger>
      </StrictMode>,
    );
    expect(events).toEqual([]);
    for (let open = 0; open < 2; open++) {
      await user.click(screen.getByRole('button', { name: 'New task' }));
      await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    }
    expect(events).toEqual([
      ['quickcreate.open', null],
      ['quickcreate.open', null],
    ]);
  });
});

describe('Sidebar', () => {
  it("records the kind of item, never the project's name", async () => {
    const user = userEvent.setup();
    const saveChoice = vi.fn();
    render(
      <Sidebar
        usage="sidebar.link"
        workspace={null}
        person={null}
        onSearch={() => undefined}
        home={{ href: '#home' }}
        inbox={{ href: '#inbox' }}
        settings={{ href: '#settings' }}
        projects={[
          {
            key: 'PAY',
            name: 'Payments',
            openCount: 3,
            href: '#project',
            isExpanded: true,
            pages: [
              { id: 'board', label: 'Board', href: '#board', onPress: saveChoice },
              { id: 'settings', label: 'Settings', href: '#project-settings' },
            ],
          },
        ]}
      />,
    );
    for (const name of ['Home', 'Inbox', 'Payments, 3 open', 'Board', 'Settings', 'Workspace settings']) {
      await user.click(screen.getByRole('link', { name }));
    }
    expect(events).toEqual([
      ['sidebar.link', 'home'],
      ['sidebar.link', 'inbox'],
      ['sidebar.link', 'project'],
      ['sidebar.link', 'board'],
      ['sidebar.link', 'project-settings'],
      ['sidebar.link', 'settings'],
    ]);
    expect(saveChoice).toHaveBeenCalledTimes(1);
  });
});
