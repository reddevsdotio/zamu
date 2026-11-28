# Design brief: M9 screens (notifications, Inbox, and the desktop app)

The design was built from this brief as a page on the existing canvas that holds the M5 "Margin" design and the M6
to M8 pages (https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5), reusing `margin.css`, `screens.css`, the sample
data and every component. See [README.md](README.md). To build it somewhere else, start from these files and
everything below the line:

- `.agent/design/m5/tokens.css`
- `.agent/design/m5/round2/source/margin.css` and `.agent/design/m5/round2/source/screens.css`
- `.agent/design/m5/components.md`, `.agent/design/m5/shortcuts.md` and `.agent/design/m6/components.md`
- From `.agent/design/m5/round2/screens/`, in light and dark: the kit (001, 002), the shell (003 to 006), the
  list (011), the task view (051), the peek (067), Home (099 to 101) and a settings page (116)
- The logo: `assets/icon.svg`, `assets/logo-light.svg`, `assets/logo-dark.svg` and `apps/web/public/favicon.svg`

The pass is one round. It covers two releases, and each section says which release it belongs to, so the
screens can be built in two steps.

---

Add screens and states to a web app whose other screens already exist, and design the few screens of a desktop
app that wraps it. You don't need access to any code repository. Everything you need is in this brief and the
uploaded files.

## Product

Zamu is an open-source, self-hosted project management tool for solo developers and small teams who run
several software projects. AI coding agents are members of the workspace, next to people. They get tasks
assigned, update status, comment, write work notes and a final summary. Every change shows who made it, and
for agents, which person they act for ("claude-dev for Ana"). Agents work through a CLI. People use the web
app to plan, review and follow the work.

Audience: developers. They work fast, use the keyboard, and want dense views they can read at a glance. The
tool should feel calm, quick and quiet.

## What changes, and why

Today nothing tells a person that something needs them. Home shows counts (needs your review, mentions, open
criteria, check again), but only when they look. These two releases add that:

- **M9 release 1, notifications.** The server records notifications for people and agents, with read state.
  The web app gets an **Inbox** page, an unread count in the sidebar, and a settings page with a switch per
  kind of notification. A task gets "Open in desktop app".
- **M9 release 2, the desktop app.** A desktop app for macOS, Windows and Linux. It is a window onto a Zamu
  server: it shows the server's own web pages, so almost every screen is the web app you already designed. It
  adds operating-system notifications, a tray (menu bar) icon with the unread count, `zamu://` links that open
  a task in the app, and a short list of saved servers. The app needs a handful of screens of its own: adding
  a server, a server that cannot be reached, its settings, an update, and its icons.

The aim is that a person sees what needs them within a minute, can act on it from the notification, and is
never nagged.

## Starting point

The app follows the "Margin" direction from M5 with the M6 to M8 additions: a collapsible sidebar, one main
pane, a slim view header, a full-page task view with a peek, pickers, and a command palette.

- Keep the direction, its tokens and its components. Add tokens only where a new piece needs one, and list
  every addition.
- Reuse the existing rows, avatars (round for people, square for agents), status and priority glyphs, chips,
  tabs with counts, toggles, menus, the toast with Undo, the confirm dialog, and the existing empty, loading
  and error patterns.
- Quiet by default still holds. The unread count must not shout: a person who ignores the Inbox for a day
  should not feel punished.

## Constraints

- Built in React with React Aria Components and Tailwind v4. Tokens are CSS custom properties, colours in
  OKLCH.
- One accent colour. Status and label colours are separate, muted sets.
- Light and dark themes are equals. The desktop app follows the system theme unless the person picked one.
- Web: 1440, 1280 and 1024px. At 1024 the sidebar collapses to icons. No phone layouts.
- Desktop window: smallest size 1024 × 640. Show the desktop screens at 1280 × 800.
- WCAG AA contrast in both themes. Colour is never the only signal: unread also has a dot or weight, and every
  state has a word or a glyph.
- Keyboard first. Every action is reachable from the command palette. Existing keys are listed under
  Keyboard; propose keys for the new actions and resolve conflicts.
- No charts.
- The desktop app's own screens (add a server, unreachable, settings, update) are shown before any server page
  has loaded, so they cannot depend on the server. They use the same tokens and look like Zamu, without the
  sidebar.
- The tray menu and the operating-system notifications are native. They can't be styled: design their
  content (wording, order, grouping), and draw them on a plausible macOS, Windows and Linux (GNOME) frame.

## Domain

What exists today:

- **Workspace**: projects and members. A member is a person or an agent. Each agent acts for one person. One
  server can hold several workspaces; the workspace switcher sits at the top of the sidebar.
- **Project**: a name plus a short uppercase key, e.g. "Payments" with key PAY.
- **Task**: key (PAY-42), title, status, priority, assignee, labels, due date, check-again day, acceptance
  criteria, a plan, work notes, a final summary, pull requests, comments and history.
- **Statuses**: Backlog, Todo, In progress, In review, Done, Canceled.
- **Home** lists what needs the viewer, in groups with counts (Mine, Everyone). The sidebar shows Home's count.
- **Mentions** in comments and notes look like `@Ana Ruiz`. A work note notifies only the people it mentions.

### Release 1: notifications

A notification is one row for one recipient: who or what caused it, what happened, which task, when, and
whether it has been read. Rows are kept 90 days.

Kinds in this release:

1. **Mention**: someone mentions you in a comment or a work note. Show the start of the text.
2. **Assigned**: a task is assigned to you (by a person, an agent, or you assigning an agent that acts for
   you).
3. **Needs your review**: a task moves to In review and now waits on you. Home's rule decides who that is:
   the person an agent assignee acts for, otherwise the task's creator.
4. **Agent finished**: an agent acting for you moves a task to In review or Done. Show the first line of its
   final summary when there is one.
5. **Check again** or **Due**: a task of yours reaches its check-again day (with its reason) or its due date.
   A check-again day only means "look again" and never reads as overdue.

When one change fits two kinds (your agent moves a task to In review, which also waits on you), the person
gets one notification, of the more specific kind: Agent finished.

Rules the screens must show:

- **Read state.** Opening a notification marks it read. A person can mark one read or unread, and mark all
  read, with Undo.
- **Grouping.** Several notifications about the same task in a short time read as one row with a count
  ("3 updates on PAY-142"), and expand.
- **Agents get notifications too.** An agent reads its own through the CLI; people never see an agent's
  inbox. Nothing to design here beyond the line in settings that says so.
- **Settings.** You > Notifications: one switch per kind, all on by default, and one line on the desktop app
  with a link to download it.
- **The sidebar.** Inbox sits near Home and carries the unread count. Home's count stays. Two counts side by
  side can compete: propose how they read together, including the collapsed sidebar at 1024.
- **Opening a mention** lands on the comment or note in the task's timeline and marks it briefly.
- **"Open in desktop app"** sits in the task's menu and the palette. The web page can't tell whether the app is
  installed, so the item needs a quiet way out ("Don't have it? Download").

### Release 2: the desktop app

- **Servers.** The app keeps a short list of servers (for example `projects.example.com` and
  `localhost:3000`), with one active. A person adds one by its address. The app checks the address and says
  plainly when it isn't a Zamu server, can't be reached, or runs a version too old for the app. A person can
  rename and remove servers and switch between them. Inside the app the web page knows it runs in the desktop
  app, so the person menu (or another place you propose) can offer the server list. Workspaces within a server
  keep using the existing workspace switcher.
- **Sign-in.** The server's own sign-in page loads inside the window, as in a browser. Nothing new to design.
- **Window.** Propose whether the window uses the native title bar, or a hidden one with the sidebar running
  under the macOS window buttons and a drag area in the view header. Show macOS and Windows.
- **Notifications.** The app shows an operating-system notification for each new unread row: title, body, the
  task key, and clicking it opens the task. Many at once collapse into one ("5 new notifications"). The app
  settings have a switch to turn them off without touching the server settings.
- **Tray.** Closing the window keeps the app running in the tray or menu bar. The icon shows when something is
  unread. Its menu: the unread count, the latest few notifications, Open Zamu, the active server with a way
  to switch, Settings, Quit.
- **`zamu://` links.** A link like `zamu://projects.example.com/w/northwind/tasks/PAY-142` opens the task in
  the app. When the link names a server that isn't saved, the app asks whether to add it before anything
  loads.
- **Server can't be reached.** The app keeps its window and shows its own page: which server, the last time it
  answered, Retry, switch server.
- **Updates.** When an update is downloaded, a quiet prompt offers to restart now or on the next launch. Linux
  packages that update elsewhere show no prompt.
- **App settings**, the app's own page: servers, notifications on or off, launch at login (off by default),
  theme, version and "Check for updates".
- **Icons.** An app icon from the Dial mark, for macOS (the rounded-square grid), Windows and Linux, and tray
  icons at 16 and 22 px: monochrome template icons for the macOS menu bar, a colour one for Windows and Linux,
  each with an unread variant.

## Screens

Show every screen in light and dark unless it is a native frame.

**Release 1**

1. **Sidebar with Inbox**: no unread, 3 unread, 120 unread; expanded and collapsed at 1024; next to Home's
   count.
2. **Inbox page**: Unread and All tabs; rows of every kind (mention with its text, assigned, needs your
   review, agent finished with its summary line, check again with its reason, due); grouped by day (Today,
   Yesterday, Earlier); unread and read rows mixed; a grouped row closed and open. At 1440 and 1280.
3. **Inbox actions**: a focused row with its key hints, mark read and unread, mark all read with the Undo
   toast, the peek open from a row.
4. **Inbox empty states**: never had a notification; all read ("Nothing new"); loading; error.
5. **Long content**: 200 notifications with paging or loading more, a mention of several paragraphs, a task
   title that wraps.
6. **Landing on a mention**: the task view scrolled to the comment, with the short highlight.
7. **Settings, You > Notifications**: all on, two off, the desktop app line.
8. **Open in desktop app**: the task menu item, the palette entry, and the "Don't have it?" state.

**Release 2**

9. **First launch**: a welcome with "Add a server"; the address field while checking; not a Zamu server;
   can't be reached; version too old; success handing over to the server's sign-in page.
10. **Servers**: the list with two servers, adding, renaming, removing with confirm; switching from inside the
    web page (the person menu or your proposal).
11. **Window**: the board inside the app on macOS and on Windows, with the title bar you propose, at 1280 and at
    the 1024 smallest size.
12. **Notifications**: one mention, one agent finished, five at once collapsed; on macOS, Windows and GNOME.
13. **Tray**: the icon read and unread in a light and a dark menu bar; the open menu with 3 unread; on macOS
    and Windows.
14. **A `zamu://` link** to a saved server, and to a server that isn't saved (the add prompt).
15. **Server can't be reached**, and the app coming back when it answers again.
16. **App settings** and the update prompt.
17. **Icons**: the app icon at 1024, 512, 256, 128, 64, 32 and 16 px; the tray icons at 16 and 22 px in every
    variant.

For every group also show loading and error where the screen fetches something new (the Inbox in 2, the
address check in 9).

## Keyboard

Existing keys that must keep working:

- Global: ⌘K palette, C new task, / search, G then H, P, L, B, M, Y to go places, [ sidebar, ? shortcuts.
- Lists and boards: J / K, arrows, X select, Space peek, Enter open, Esc, V switch view.
- On a task: S status, P priority, A assignee, I assign to me, L labels, ⇧D due, ⇧M milestone, ⇧C cycle,
  ⇧B blocker, ⇧S subtask, ⇧P link a pull request, ⇧E archive, ⇧W check-again day, M comment, ⌘C copy key,
  ⌘⇧C copy link.
- Task view: J / K next and previous task, E title, D description, ⇧A add a criterion, ⇧X first open
  criterion, N write a note.
- Dialogs and the comment box: ⌘Enter submit, Esc cancel, @ mention.

Propose keys for: going to the Inbox, marking a row read or unread, marking all read, switching the Unread
and All tabs, and opening a task in the desktop app. In the desktop app, propose keys for switching servers
and for opening the app settings, and say how they sit next to the operating system's own (⌘, for settings
on macOS, ⌘Q or Ctrl+Q to quit). List every new key and how each conflict is resolved.

## Sample data

Use the M5 to M8 sample data and add to it. Don't invent real company or product names.

**Workspace "Northwind Labs"**: Ana Ruiz (the viewer), Tomás Ferrer; agents claude-dev (acts for Ana) and
review-bot (acts for Tomás).

Ana's Inbox:

- Tomás mentions Ana on **PAY-142 "Retry failed payouts"**: "@Ana Ruiz can you check the backoff numbers
  before I merge? The last retry lands six hours after the first."
- claude-dev finished **PAY-142** and moved it to In review. Summary first line: "Failed payouts now retry up
  to 8 times, 1 minute to 6 hours apart."
- review-bot left two notes and one comment on PAY-142 within ten minutes (the grouped row).
- Tomás assigned **PAY-151 "Payout report in CSV"** to Ana.
- **PAY-131 "Rotate the bank API certificate"** reaches its check-again day: "The bank issues the new
  certificate on Dec 1".
- **PAY-148 "Close the November ledger"** is due today.
- Older, read: 30 rows across the last two weeks.

Servers: `projects.northwind.test` (active, "Northwind") and `localhost:3000` ("Local").

## Hand-off

Return:

1. **Screens** as PNGs named `<n>-<release>-<section>-<component>-<theme>-<state>[-1280].png`, numbered in
   canvas order, grouped by release (R1, R2).
2. **Token additions** as CSS custom properties in OKLCH with light and dark values, in a separate
   `tokens-m9.css`, with a note on each. Leave the M5 `tokens.css` unchanged, and say so if nothing was added.
3. **A component inventory** for the new pieces and their states (default, hover, keyboard focus, selected,
   unread, loading): sidebar Inbox item and count, notification row (each kind, grouped), Inbox tabs and
   actions, the mention highlight, the notification settings, the server list and address check, the
   unreachable page, the update prompt, the title bar, the tray menu and the notification wording.
4. **Icons** as SVG sources plus PNGs at every listed size, named by use (`app-1024.png`,
   `tray-macos-unread-22.png`).
5. **The shortcut list** for the new actions, with conflicts resolved.
6. **Notes** on anything you changed or questioned in this brief, and open questions for the product owner.
   Mark which release each one belongs to.

Export as HTML (`.dc.html` sources, one per section, plus a canvas file) so a developer can open it locally.
