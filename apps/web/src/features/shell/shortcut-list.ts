// The keyboard shortcut list (?), from .agent/design/m5/shortcuts.md and the M6 additions in
// .agent/design/m6/shortcuts.md (M6, M7 and M8 sections), and the M9 keys of .agent/design/m9/README.md
// (the Inbox, Open in desktop app, the desktop app's own keys). On Windows and Linux ⌘ reads Ctrl.

import type { DesktopPlatform } from '@zamu/contracts';
import { desktopKey } from '~/features/desktop/bridge';

export interface ShortcutRow {
  /** Chips in order. */
  keys: readonly string[];
  /** How the chips join: `seq` for sequences (G then H), `or` for alternatives (J / K), `to` for ranges (1–6). */
  join?: 'seq' | 'or' | 'to';
  action: string;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  rows: readonly ShortcutRow[];
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'global',
    title: 'Global',
    rows: [
      { keys: ['⌘K'], action: 'Command palette' },
      { keys: ['C'], action: 'New task in the current project' },
      { keys: ['/'], action: 'Search the current view' },
      { keys: ['G', 'H'], join: 'seq', action: 'Go to Home' },
      { keys: ['G', 'I'], join: 'seq', action: 'Go to Inbox' },
      { keys: ['G', 'P'], join: 'seq', action: 'Jump to a project' },
      { keys: ['G', 'L'], join: 'seq', action: "Current project's List" },
      { keys: ['G', 'B'], join: 'seq', action: "Current project's Board" },
      { keys: ['G', 'M'], join: 'seq', action: "Current project's Milestones" },
      { keys: ['G', 'Y'], join: 'seq', action: "Current project's Cycles" },
      { keys: ['['], action: 'Collapse or expand the sidebar' },
      { keys: ['?'], action: 'Keyboard shortcuts' },
    ],
  },
  {
    id: 'lists',
    title: 'Lists and boards',
    rows: [
      { keys: ['J', 'K'], join: 'or', action: 'Next or previous row or card' },
      { keys: ['←', '→'], join: 'or', action: 'Previous or next column, or collapse and expand a group' },
      { keys: ['X'], action: 'Select or unselect' },
      { keys: ['⇧↓', '⇧↑'], join: 'or', action: 'Extend the selection' },
      { keys: ['⌘A'], action: 'Select everything in the view' },
      { keys: ['Space'], action: 'Peek' },
      { keys: ['↵'], action: 'Open the task view' },
      { keys: ['Esc'], action: 'Clear the selection' },
      { keys: ['V'], action: 'Switch between list and board' },
    ],
  },
  {
    id: 'task',
    title: 'A selected or open task',
    rows: [
      { keys: ['S'], action: 'Status' },
      { keys: ['P'], action: 'Priority' },
      { keys: ['A'], action: 'Assignee' },
      { keys: ['I'], action: 'Assign to me' },
      { keys: ['L'], action: 'Labels' },
      { keys: ['⇧D'], action: 'Due date' },
      { keys: ['⇧M'], action: 'Milestone' },
      { keys: ['⇧C'], action: 'Cycle' },
      { keys: ['⇧B'], action: 'Add blocker' },
      { keys: ['⇧S'], action: 'Add subtask' },
      { keys: ['⇧P'], action: 'Link a pull request (task view and peek)' },
      { keys: ['⇧E'], action: 'Archive, or restore an archived task' },
      { keys: ['⇧W'], action: 'Set the check-again day' },
      { keys: ['M'], action: 'Comment' },
      { keys: ['⌘Z'], action: 'Undo archiving, while the toast shows' },
      { keys: ['⌘C'], action: 'Copy the task key' },
      { keys: ['⌘⇧C'], action: 'Copy the link' },
      { keys: ['⇧O'], action: 'Open the task in the desktop app (task view)' },
    ],
  },
  {
    id: 'inbox',
    title: 'Inbox',
    rows: [
      { keys: ['J', 'K'], join: 'or', action: 'Next or previous notification' },
      { keys: ['←', '→'], join: 'or', action: 'Close or open a group' },
      { keys: ['↵'], action: 'Open the task and mark it read' },
      { keys: ['Space'], action: 'Peek' },
      { keys: ['U'], action: 'Mark the focused row read or unread, also in its peek' },
      { keys: ['⇧U'], action: 'Mark all read' },
      { keys: ['⌘Z'], action: 'Undo mark all read, while the toast shows' },
      { keys: ['V'], action: 'Switch between Unread and All' },
      { keys: ['Esc'], action: 'Back to the Inbox from a task opened there' },
    ],
  },
  {
    id: 'task-view',
    title: 'Task view',
    rows: [
      { keys: ['J', 'K'], join: 'or', action: 'Next or previous task in the list you came from' },
      { keys: ['Esc'], action: 'Back to the list or board' },
      { keys: ['E'], action: 'Edit the title' },
      { keys: ['D'], action: 'Edit the description, or show it under a summary' },
      { keys: ['⇧A'], action: 'Add a criterion' },
      { keys: ['⇧X'], action: 'Move focus to the first open criterion' },
      { keys: ['N'], action: 'Write a note' },
    ],
  },
  {
    id: 'work-record',
    title: 'Criteria and done items',
    rows: [
      { keys: ['↑', '↓'], join: 'or', action: 'Previous or next line' },
      { keys: ['X'], action: 'Check or uncheck the focused line' },
      { keys: ['W'], action: 'Waive the focused line, or remove its waiver' },
      { keys: ['E'], action: 'Reword the focused line' },
      { keys: ['⌥↑', '⌥↓'], join: 'or', action: 'Move the line up or down' },
      { keys: ['⌫'], action: 'Remove the line, with Undo' },
      { keys: ['↵'], action: 'Add the line and keep the field open' },
      { keys: ['Esc'], action: 'Leave the list' },
    ],
  },
  {
    id: 'finishing',
    title: 'Finishing with open items',
    rows: [
      { keys: ['↑', '↓'], join: 'or', action: 'Move between the open items' },
      { keys: ['X'], action: 'Check the focused item' },
      { keys: ['W'], action: 'Waive the focused item' },
      { keys: ['⌘↵'], action: 'Move the task anyway' },
      { keys: ['Esc'], action: 'Cancel: the status stays as it was' },
    ],
  },
  {
    id: 'waves',
    title: 'Waves and gates (milestone page)',
    rows: [
      { keys: ['G'], action: 'Record the gate result, while a wave or its gate has focus' },
      { keys: ['⌥↓', '⌥↑'], join: 'or', action: 'Move the focused task to the next or previous wave' },
      { keys: ['←', '→'], join: 'or', action: 'Collapse or expand the focused wave' },
      { keys: ['⇧N'], action: 'Add a wave' },
      { keys: ['⌘↵'], action: 'Record the gate result, or start a task in a locked wave anyway' },
      { keys: ['Esc'], action: 'Cancel a move or the result' },
    ],
  },
  {
    id: 'menus',
    title: 'Pickers and menus',
    rows: [
      { keys: ['↑', '↓'], join: 'or', action: 'Move' },
      { keys: ['↵'], action: 'Pick, or toggle in multi-pick menus' },
      { keys: ['1', '6'], join: 'to', action: 'Status in the status picker' },
      { keys: ['0', '4'], join: 'to', action: 'Priority in the priority picker' },
      { keys: ['⌘↵'], action: 'Create a subtask from the typed text' },
      { keys: ['⌫'], action: 'Back out of a palette step' },
    ],
  },
  {
    id: 'dialogs',
    title: 'Dialogs and the comment box',
    rows: [
      { keys: ['⌘↵'], action: 'Submit' },
      { keys: ['Esc'], action: 'Cancel' },
      { keys: ['@'], action: 'Mention someone' },
    ],
  },
];

/** Single keys never fire in text fields; G then D and G then M changed meaning in M5. */
export const SHORTCUT_NOTES: readonly string[] = [
  'Single keys do nothing while you type in a field. Esc leaves the field first.',
  'Changed in 0.7.0: P sets the priority (it no longer opens New project), G then M opens Milestones, and Home replaces the dashboard and My tasks (G then H).',
];

/**
 * The list as the page shows it. Inside the desktop app (`platform` set) ⇧O has nothing to open, and the
 * app's own keys join the list: the servers (⌘1 to ⌘9), App settings, closing and quitting.
 */
export function shortcutGroups(platform?: DesktopPlatform | null): readonly ShortcutGroup[] {
  if (!platform) return SHORTCUT_GROUPS;
  const key = (k: string) => desktopKey(platform, k);
  const groups = SHORTCUT_GROUPS.map((group) =>
    group.id === 'task' ? { ...group, rows: group.rows.filter((row) => row.keys[0] !== '⇧O') } : group,
  );
  const desktop: ShortcutGroup = {
    id: 'desktop',
    title: 'Desktop app',
    rows: [
      { keys: [key('1'), key('9')], join: 'to', action: 'Switch to saved server 1 to 9' },
      { keys: [key(',')], action: 'App settings' },
      { keys: [key('W')], action: 'Close the window and keep running' },
      { keys: [key('Q')], action: 'Quit' },
    ],
  };
  return [groups[0] as ShortcutGroup, desktop, ...groups.slice(1)];
}
