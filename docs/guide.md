# Using the app

This page is for people who use Zamu in the browser. It goes through the screens in the order you meet
them, from your workspace and Home down to a single task, and says what you can do on each.

Every key is in [Keyboard shortcuts](keyboard.md). On Windows and Linux, press Ctrl where this page shows ⌘.
AI coding agents work through the `zamu` CLI instead, and [Agents](agents.md) is their page.

[Zamu for desktop](desktop.md) shows the same pages in its own window, with OS notifications for your Inbox.
Everything on this page works there too.

## Workspaces

A **workspace** holds projects, their tasks, members, agents and API keys. An **agent** is an AI coding
agent that is a member of the workspace. It acts for one person, its **responsible person**.

One server can hold several workspaces, and you can belong to more than one, with a role in each. Nothing
crosses between them. Home, search, the command palette and every list show the workspace you are in.

Each browser tab stays in its own workspace, so two tabs can show two workspaces side by side.

### Addresses

Every page lives under the workspace's slug, the part of the address after `/w/`.

| Address                 | Opens                              |
| ----------------------- | ---------------------------------- |
| `/w/acme/`              | Home of the workspace `acme`       |
| `/w/acme/p/PAY/PAY-142` | The task PAY-142 in that workspace |
| `/`                     | The workspace you used last        |

Two workspaces can each have a project `PAY`. A link always opens the task of its own workspace.

Links from before 0.10, such as `/p/PAY/PAY-142` and `/settings/members`, open the same page in the
workspace you used last.

### Switch workspaces

Open the workspace menu at the top of the sidebar. It lists every workspace you belong to under
"Workspaces", with a check on the current one. Choose another to open its Home.

From the keyboard, open the command palette (⌘K) and pick "Switch to Globex". The palette has one such
command for each of your other workspaces.

### Create a workspace

1. Choose "New workspace" in the workspace menu or the palette. The New workspace dialog opens and says "You
   become its owner. Projects, members and API keys stay inside it."
2. Type a Name. The dialog suggests the Address, the slug after `/w/`, from the name. You can change it.
3. Press Create workspace (⌘Enter).

The new workspace's Home opens. It starts with "Nothing to show yet" and two steps: create a project, then
add an agent.

An address follows these rules:
- It is 2 to 40 lower-case letters, digits and hyphens.
- It starts with a letter.
- It can't be a word the app uses, such as `settings` or `api`. The dialog says so under the field: "This
  address is reserved. Pick another."
- It can't belong to another workspace: "The address globex is taken. Pick another." An address another
  workspace used before is taken too.

On servers set to `WORKSPACE_CREATION=owners`, only people who already own a workspace see "New workspace".
See [Workspaces](self-hosting.md#workspaces) in Self-hosting.

### Join from an invitation

An invitation opens the workspace that sent it once you accept.

If you already have an account, sign in with the invited email. Then choose "Join Acme" on the invitation
page. The button carries the workspace's name. When you are signed out, the page offers "Sign in to join".

### Without a workspace

Someone who belongs to no workspace, for example after leaving the last one, gets a page of their own. What
it shows depends on the server:
- When the server lets you create a workspace, the page shows "Create a workspace" with the same Name and
  Address fields.
- Otherwise it says "Ask an owner for an invitation", since the link in an invitation opens its workspace.

Both show who is signed in and Sign out.

## Sidebar

The sidebar on the left is how you move around the workspace. From top to bottom it holds:
1. The workspace menu, with your workspaces, New workspace, Workspace settings, Invite people, New project
   and New from Backlog.md.
2. Search or jump to, which opens the [command palette](#command-palette) (⌘K).
3. Home, with the number of things that need you.
4. [Inbox](#inbox), with the number of unread notifications.
5. Your projects, by name, each with its number of open tasks.
6. Workspace settings, which opens [General](#workspace-settings).
7. Your menu, with the theme (System, Light or Dark), My API keys, Keyboard shortcuts and Sign out. In
   [Zamu for desktop](desktop.md) it also lists the app's servers, Add a server… and App settings.

The current project expands to List, Board, Milestones, Cycles and Settings. Milestones and Cycles show only
when the project uses them. A **milestone** is a goal with an optional target date. A **cycle** is a
numbered, dated period of work, usually two weeks.

The "+" next to Projects creates a project or a project from Backlog.md (see
[Projects that mirror Backlog.md](#projects-that-mirror-backlogmd)). From a clone, `zamu projects create` does
the same and links the repository (see
[Create the project from the clone](agents.md#create-the-project-from-the-clone)).

Home's count is a filled pill: things that wait on you now. The Inbox count is a plain number, 99+ above 99,
and it counts what you haven't read yet. In the collapsed sidebar the Inbox icon gets a small dot instead.

`[` collapses the sidebar to icons and back. The app remembers your choice. Below 1100 pixels wide, the
sidebar stays collapsed.

The Dashboard, My tasks and Projects pages are gone. Their old links open Home.

## Home

Home (`/w/<slug>/`) shows what needs attention, across every project you can see in the workspace. Each task
sits under the reason it needs someone. "All clear" means nothing waits.

Home has three tabs:
- **Mine** shows what waits on you. Its groups are listed below.
- **Everyone** shows tasks in review, merged with open criteria, blocked, overdue, due this week and with a
  status out of date, across the workspace.
- **Agents** shows one card per agent: working or idle, its current task, what it did today and its last
  actions. It also has "Waiting on a person", the questions and review requests from agents that nobody
  answered yet.

Each group shows five tasks, then "Show N more". Only the first group with tasks starts open; the others
are one line each, with their count. Zamu remembers the groups you open and collapse, per workspace and tab,
in this browser. Typing in Home's search opens every group and shows every match.

A row shows the task's key, its title, one pill and how long it has waited. The pill is the most pressing
of: the group's own marker, blocked, overdue, open criteria, how many tasks it blocks, and a status out of
date. Hover a row to see its project. Urgent and High tasks have a priority mark before the title.

Mine and Everyone start with a deadlines strip. It holds milestones and cycles that end within 2 days, and
tasks due within 2 days or overdue.

Filter Home by project, label and priority. Labels with the same name in several projects are one entry in
the filter. C on Home asks which project the new task goes to.

### Groups on Mine

On each tab a task shows once, in the first group it fits. Mine's groups come in this order:

| Group                     | Holds                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| Needs your review         | Tasks in review that wait on you                                                           |
| Merged with open criteria | Done tasks that a merged pull request closed while a criterion or done item was still open |
| Check again               | Your open tasks whose check-again day is today or past                                     |
| Mentions                  | Unanswered comments that mention you                                                       |
| Blocked                   | Your open tasks that are blocked                                                           |
| Overdue                   | Your open tasks that are overdue                                                           |
| Status out of date        | Your tasks and your agents' whose status has fallen behind the work                        |
| Assigned to you           | The rest of your open tasks                                                                |

Criteria and done items are the checklists of a task's [work record](#the-work-record), and
[Pull requests on tasks](#pull-requests-on-tasks) says how a merge closes a task while one is open. A
check-again day is the day you set to look at a waiting task again (see [Check again](#check-again)).

Your tasks are the ones assigned to you, and the ones you created that nobody holds yet.

A task in review waits on the responsible person of the agent that holds it. When no agent holds it, it waits
on whoever created it. Merged with open criteria shows a task to that same person.

A task in "Needs your review" that has open acceptance criteria shows how many are settled, such as "4 of 6
criteria".

Reviews that have waited more than a week sit behind "Older than a week" at the end of Needs your review,
oldest first. The week counts from the task's last move to In review.

The count after Home in the sidebar adds up Mine's review, merged with open criteria, check again, mentions,
blocked and overdue items.

### Status out of date

Status out of date lists tasks whose status no longer says what is going on. The pill on each row says why:

| Pill                | Why the task is there                                                                  |
| ------------------- | -------------------------------------------------------------------------------------- |
| All items settled   | Every criterion and done item is checked or waived, and the task is not In review yet  |
| Started, still Todo | At least one item is checked, and the task is still in Todo (or "still Backlog")       |
| Quiet for 12 days   | The task is In progress, and nobody changed it or commented on it for more than 7 days |

A task In progress that waits on something is not quiet while its check-again day lies ahead. So set a day
(Shift+W) when you know it will take a while.

On Mine the group holds your tasks, your agents' tasks, and tasks nobody holds that you or your agents
created. On Everyone it comes last and holds the tasks no group above it has.

The group is a hint, and nobody waits on it. The counts on the tabs and in the sidebar leave it out.
`zamu tasks list --drift` lists the same kinds of task in the terminal.

### When items leave

Items leave on their own when the reason clears: answer the comment, finish the review, close the blocker,
settle the open items, clear or move the check-again day, move the task to the status it is really in.

A task leaves Merged with open criteria once every item is checked or waived, or when the task is reopened.

Archived tasks never show on Home.

## Project priority

Every project has a priority level: High, Normal or Low. New projects are Normal. Inside its level a project
can also have a position, which says which of two High projects comes first. The level and the position decide
whose tasks come first on Home and in `zamu tasks list` when they show several projects.

Tasks sort in this order:
1. Urgent tasks, from any project.
2. High tasks, from any project.
3. All other tasks, by their project's level: High projects first, then Normal, then Low. Inside one level,
   Medium tasks come first, then Low, then tasks with no priority.

Two Urgent tasks, or two High tasks, sort by their projects' levels. When two tasks have the same priority and
their projects the same level, the projects' positions decide.

For example, Payments is a High project and Newsletter a Low one. A security task in Newsletter is marked
High, so it comes before the Medium tasks of Payments. The other Newsletter tasks come after everything in
Payments. So mark a task High when it matters to the whole workspace, not only to its project.

Mobile app is a High project too, and its position is below Payments. A Medium task of Payments comes before a
Medium task of Mobile app. A Low task of Payments comes after both, because the task's priority counts before
the position.

### Where the order applies

| Home group                                   | Sorted by                                      |
| -------------------------------------------- | ---------------------------------------------- |
| Assigned to you                              | This order, then the due date                  |
| Blocked                                      | This order, then the due date                  |
| Mentions, Merged with open criteria          | This order, then the newest comment or merge   |
| Overdue, Due this week                       | The due date, then this order                  |
| Check again                                  | The check-again day, then this order           |
| Status out of date                           | The reason the task is there, then this order  |
| Needs your review, Older than a week, Agents | Time. Project and task priority change nothing |

The command palette's task search follows the order too. The list and the board of one project don't change,
because all their tasks have the same project.

### Rank the projects

The Projects page shows every project of the workspace in one list, the most important first. Open Workspace
settings in the sidebar, then Projects (`/w/<slug>/settings/projects`).

Two lines divide the list into the three levels: "Normal starts here" and "Low starts here". Projects above the
Normal line are High, projects between the lines are Normal, and projects below the Low line are Low. A level
can be empty.

Inside a level, the ranked projects come first. A ranked project has a position, and its number counts down the
whole list. Unranked projects have no position. They follow under "Not ranked", by name. Their tasks come after
those of the ranked projects when level and task priority are equal, and between two unranked projects the
position decides nothing. Every project starts unranked.

Owners and admins change the order by dragging:
- Drag a project to change its position. When it crosses a line, its level changes too.
- Drag a line to change the level of every project it passes. The Normal line stays above the Low line.

A drop saves at once. There is no Save button, and to undo a move you drag the project or the line back. The drop
ranks every project of a level that gained a project or changed its order, in the order shown. A level that only
lost a project keeps the positions it had.

The handles work from the keyboard too. [Projects page](keyboard.md#projects-page) in Keyboard shortcuts lists
the keys.

"On Home", beside the list, previews Assigned to you: the first eight of your own open tasks in the order Home
gives them. While you move a project or a line, the preview shows the order the drop would give and marks the
tasks that change place.

Members see the same list and a preview of their own tasks. They get no handles, and the page says "Owners and
admins set this order." Agents can't rank projects, even when they act for an owner.

### Set the level of one project

Owners and admins can also set a level in the project's Settings > General, or in the New project dialog. Members
see it in Settings > General as text. `zamu projects update PAY --priority high` does the same with an owner's or
admin's key. Agents can't set it, even when they act for an owner, so an agent can't move its own project up.

A level that changes this way leaves the project unranked. Give it a position on the Projects page.

A project that mirrors Backlog.md has a level and a position too. They are not written to the files.

## Inbox

The Inbox (`/w/<slug>/inbox`, G then I) tells you when something happened that concerns you. Home shows what
waits on you now; the Inbox keeps the trail of what changed, read or not.

### What notifies you

| Notification      | When                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Mentioned you     | A comment or a work note mentions you. The row shows the start of the text                |
| Assigned you      | A person or an agent assigns you a task                                                   |
| Needs your review | A task moves to In review and waits on you, by the rule of Home's Needs your review       |
| Agent finished    | An agent acting for you moves a task to In review or Done. The row shows its summary line |
| Check again       | A task of yours reaches its check-again day. The row shows the reason                     |
| Due               | A task of yours is due today                                                              |

Check-again and due notifications arrive at 7:00 server time (`APP_TIME_ZONE`), once per task and day. For
those two, a task is yours when it is assigned to you or to an agent acting for you, or when you created it
and nobody holds it. Done, Canceled and archived tasks get none.

The rules:
- Nobody is notified about their own change.
- When your agent moves a task to In review, you get one notification, Agent finished, and not Needs your
  review as well.
- A move to In review by a pull request names the request instead of a person, such as "#482 opened".
- Editing a comment notifies only the people the edit adds. When a comment is deleted, its row reads
  "Comment deleted".
- Comments on your tasks that don't mention you, Backlog.md refreshes and archived tasks notify nobody.
- Notifications are kept for 90 days.

### Unread and All

The Inbox has two tabs: Unread, the default, and All. V switches between them. Rows sit under Today,
Yesterday and Earlier, in your browser's time zone. An unread row has a dot and bold text; a read row has
neither.

Each row says who did what on which task, with the task's key, status and title. A mention adds two lines of
its text, and Agent finished the first line of the summary.

Load 50 more, at the foot of the page, reads the next notifications. "Nothing new" means you have read
everything, and "Nothing here yet" means nothing has notified you so far.

### Grouped rows

Mentions from one person or agent on one task within 30 minutes fold into one row, such as "review-bot
mentioned you 3 times". → or a click opens the group and lists each comment or note.

### Read, unread and mark all read

Opening a notification (Enter or a click) marks it read. U marks the focused row read or unread. Space peeks
at the task, as in the lists, and the keys of a selected task, such as S (status) and A (assignee), act on
the focused row's task.

Mark all read (Shift+U) marks every notification that was unread when the page loaded, grouped rows
included. A notification that arrives after that stays unread. Undo in the toast, or ⌘Z while it shows,
marks exactly those unread again.

### Landing on a mention

A mention opens the task view scrolled to the comment or note, which is marked for 3 seconds. A "Back to
Inbox" chip sits at the top of the task, and Esc goes back as well.

### Notification settings

Settings > You > Notifications has a switch for each kind: Mentions, Assigned to you, Needs your review,
Agent finished, and Check-again and due dates. All are on until you switch one off, and changes save as you
make them.

A switched-off kind writes nothing. Switching it back on brings back nothing from the time it was off.

Agents have no switches. They read their notifications, mentions and assignments only, with `zamu inbox`
(see [The Inbox](agents.md#the-inbox) in Agents).

### Open in desktop app

Open in desktop app opens the task in [Zamu for desktop](desktop.md). It is in the task's menu and the
palette, and Shift+O does the same in the task view. The page can't tell whether the app is installed, so
when nothing has opened after 2 seconds, a toast offers the download.

Settings > You > Notifications links to the download too. From the terminal, `zamu open PAY-142` opens a
task in the app when it is installed, else in the browser.

To open the task links you click in chat or email in the app, turn on Open task links in the desktop app in
Settings > You > Notifications. It counts for the browser you turn it on in.
[Open web links in the app](desktop.md#open-web-links-in-the-app) says what stays in the browser and where
Chrome needs a click.

Inside the desktop app, Open in desktop app and Shift+O are gone: the task is already there. Settings > You >
Notifications then links to App settings, where the app's own notifications have their switch.

## List and board

Every project has a list and a board. To change between them, use the List / Board switch in the header,
press V, or press G then L and G then B. The project remembers the last one you used.

The header row holds the project name, the switch, Filter, Display, search (/), and New task. In a project
that mirrors Backlog.md, it also shows the mirror's state and Refresh now.

A **mirrored** project reads its tasks from Markdown files in a repository (see
[Projects that mirror Backlog.md](#projects-that-mirror-backlogmd)). The other projects are **native**.

### Open and move tasks

In the list:
- Enter or a click opens the task view.
- Space opens the **peek**, a smaller view of the task that opens over the list.
- ← and → on a group row fold and unfold it.

On the board:
- Drag a card to another column, or press Shift+← and Shift+→.
- Shift+J moves a card down and Shift+K moves it up, when the order is Manual.
- ⌘Z undoes the last move from the toast.

### Filter

Filter adds conditions:
- status, priority, assignee and labels
- due date: overdue, due soon, has a due date, or no due date
- blocked
- milestone and cycle
- Waiting, when the check-again day is ahead, and Ready to check, when it has come
- Archived

Active filters show as chips under the header, with the number of matching tasks and Clear. Filters live in
the page address, so a link keeps them.

### Display

Display sets how the view looks.

| Option                  | Choices                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| Layout                  | List or board                                                                                         |
| Grouping                | Status, priority, assignee, milestone, cycle, label or none. On the board, the groups are the columns |
| Swimlanes               | On the board                                                                                          |
| Order                   | Priority, due date, last updated, created, or manual (the board order you set by hand)                |
| Subtasks                | Nested under their parent in the list, or as their own cards on the board                             |
| Empty groups or columns | Shown or hidden                                                                                       |
| "Hide done tasks after" | A number of days, 14 by default                                                                       |
| "Waiting tasks"         | Shown, "Shown, dimmed" (the default) or Hidden                                                        |
| "Archived tasks"        | Hidden (the default) or Shown, the same as the Archived filter                                        |
| Properties              | Which properties rows and cards show                                                                  |

Waiting tasks are the tasks whose check-again day is ahead. A board column that hides some ends with a line
such as "2 waiting, hidden".

Display options are saved for you, per project and per view. Reset to default puts them back.

By default, cards and rows show the key, the title, labels, subtask progress, the due date when set and the
Blocked marker. They show the priority only when it is Urgent or High, and the assignee only when it is
someone else.

Three chips under "Shown on rows" and "Shown on cards" add more:

| Chip         | Default | Shows                                                |
| ------------ | ------- | ---------------------------------------------------- |
| Criteria     | Off     | The criteria marker, after the subtask progress      |
| Check again  | On      | The check-again day                                  |
| Pull request | Off     | The newest linked request, with its number and state |

The criteria marker reads "4/6", the acceptance criteria checked of the total. It fills in once none is
open. A task without criteria shows nothing.

### Selecting several tasks

1. Press X to select the task under the cursor.
2. Extend the selection with Shift+click, or with Shift+↓ and Shift+↑. ⌘A selects everything in the view.
3. With two or more tasks selected, use the bar at the bottom. It changes their status, assignee, labels,
   priority, due date, milestone or cycle in one go, or archives them (Shift+E).

The task keys, such as S, P, A, L and Shift+D, act on the whole selection too. Esc clears it.

Changes to several tasks work in native projects only. In a mirrored project the bar offers Copy keys, Copy
links and Open in Backlog.md.

## Task view and peek

![The task view of CHK-1, with its subtasks, the task it blocks and the properties sidebar](images/task-view-light.png)

A task opens as a full page at `/w/acme/p/PAY/PAY-142`. This is the task view, where you read a task and
change it.

On the left, from the top:
1. The title.
2. The final summary, when there is one.
3. The Markdown description.
4. The pull requests.
5. The acceptance criteria.
6. The definition of done.
7. The plan.
8. The Subtasks and Blocked by boxes.
9. The activity and the comment box (M).

The summary, the criteria, the definition of done and the plan belong to the task's work record. See
[The work record](#the-work-record).

The properties are on the right: status, priority, assignee, Criteria and Done items, Pull request, Check
again, labels, due date, parent, milestone, wave and cycle. Each has its picker. Criteria and Done items
show their counts, and a click moves to the list. The wave shows only when the milestone has waves (see
[Milestones in waves](#milestones-in-waves)).

| Key   | Action                                                                              |
| ----- | ----------------------------------------------------------------------------------- |
| E     | Edit the title                                                                      |
| D     | Edit the description                                                                |
| J / K | Next and previous task of the list or board you opened it from ("12 of 40 in List") |
| Esc   | Back to that list or board, with the task still under the cursor                    |

Copy link copies the task's address.

Old links to the list with `?task=PAY-142` open the task view.

### The peek

The peek opens over the list, the board or Home with Space. Use it to look at a task without leaving the
page you are on.

It shows the task's properties as chips, with the criteria and done items counts, and the latest comment. A
task with a final summary opens on the summary instead of the description.

J and K move the peek to the next task. Open goes to the task view. Space or Esc closes the peek.

## Command palette

The command palette is one search box for pages, tasks and actions. ⌘K opens it from any page.

Type to find:

| Kind       | What you find                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| Pages      | Home, the Inbox, and the list, board, milestones, cycles and settings of each project                |
| Projects   | G then P opens the palette on projects only                                                          |
| Tasks      | By key (`PAY-142`) or by words of the title. Archived tasks come last, tagged Archived               |
| Actions    | Create a task or a project, switch the theme, collapse the sidebar, open the shortcut list           |
| Workspaces | "Switch to Globex" for each of your other workspaces, "New workspace" and "Go to workspace settings" |

Create task "…" starts quick create, the dialog C opens, with the words you typed as the title.

On a task, or with tasks selected, the palette starts with their actions: Change status, Set priority,
Assign, Add labels, Set due date, Move to milestone, Add to cycle, Add blocker, Add subtask, Assign to me,
Copy key, Copy link and Open in desktop app.

Some actions have a second step, such as Set status with the six statuses. Backspace in an empty step goes
back to the actions.

The palette shows each action's key, so you learn them as you go.

## Labels

Labels belong to one project. Press L on a task to open the label picker. Type a name that doesn't exist
and the picker creates the label.

Names are unique in the project, ignoring case, and up to 40 characters. The app picks one of nine colours
for a new label. Tab in the picker moves to the swatches if you want another.

Manage labels in the project's Settings > Labels. The list shows how many tasks use each label. You can
rename a label in place, change its colour, or delete it.

Deleting asks first and says how many tasks lose the label. The tasks keep everything else. Renames and
deletes leave no history lines, and the task history keeps the name it recorded.

## Due dates

A due date is a day, with no time. To set one, press Shift+D, then do one of these:
- Type a date, such as "nov 4", "tomorrow", "+3d" or "2026-11-20".
- Pick Today, Tomorrow or Next week.
- Pick a day in the calendar.

Clear due date removes it.

Rows and cards show the date like this:

| When                         | Shows               |
| ---------------------------- | ------------------- |
| No due date                  | Nothing             |
| Later                        | Nov 14              |
| Within 2 days                | Tomorrow, In 2 days |
| Today                        | Today               |
| Past, and the task is open   | 3 days overdue      |
| Past, and the task is closed | Oct 31 · done       |

Days follow the server's `APP_TIME_ZONE` (UTC when it is not set).

## Blocked by

A task can wait on other tasks of the same project, its blockers. Add them in the Blocked by box of the task
view, or with Shift+B. The blocker shows the other side: "Blocks PAY-150".

A task with at least one open blocker shows a Blocked marker. It is a marker only. Nothing stops a blocked
task from changing status. Once every blocker is Done or Canceled, the marker goes away.

The app refuses a link that would close a loop and gives the reason, for example "Can't add: PAY-150
already waits on PAY-142."

A blocker that is hidden or that you can't see reads "Removed task".

## Subtasks

A task can have subtasks in the same project. Add them in the Subtasks box of the task view or with Shift+S.
Type a title and press ⌘Enter to create a new subtask, or pick an existing task. A new subtask takes the
parent's assignee.

The parent shows its progress as done of total, with canceled subtasks left out.

In the list, subtasks can nest under their parent. On the board they are hidden by default. The parent card
reads "5 subtasks · 2 done" and expands in place to list them. Turn on "Show subtasks as cards" in Display to
see them as cards.

Subtasks go one level deep. A subtask can't have subtasks of its own.

## Milestones in waves

A milestone can run in waves: ordered groups of its tasks, each ending at a gate. The gate says what must be
checked before the next wave starts, such as "Every payout screen works in light and dark". Agents usually
set the waves up from the CLI after writing the plan (see
[Plans, waves and gates](agents.md#plans-waves-and-gates)). The milestone page shows where the plan stands and
lets people change it.

### The milestone page

The header shows the tasks, done and waves counts, and the link to the plan. A web address opens in a new
tab; anything else is a file path. Copy copies it, and "+ Add a link to the plan" sets one.

Waves are numbered from 1 in their order: W1, W2, W3. Each header shows the number, the name, a progress bar
with "4 of 6", and the gate's state: Gate open, Gate passed, Gate failed, or a lock with what it waits for
("Locked until W3 passes").
- The current wave is the first one whose gate has not passed. Its number is in the accent colour and it
  starts open. Passed and locked waves start collapsed. ← and → collapse and expand the focused wave.
- With more than six waves, the passed waves from W1 fold into one line, such as "7 waves, all passed".
- A wave with many tasks shows the first few and "24 more tasks in this wave · Show all".
- With waves, the page groups by wave. Display still offers the status grouping, and filters apply inside
  the waves.
- Tasks in no wave sit under "Not in a wave" at the end: "No gate. These never hold a wave up."
- A milestone without waves looks as before, with "+ Add waves" to start.

### Gates

The gate sits at the end of its wave with its description, Fail and Pass, and the latest result: the note,
who recorded it (with the person an agent acts for) and when. A long note is clipped, with "Show the whole
note".
- Pass stays disabled while a task of the wave is open, with the reason ("Pass unlocks when the 2 open tasks
  are done"). Hidden tasks don't count, and archived ones count by their status.
- Fail works at any time and reopens no task. Log the fix as a task in the same wave.

To record a result, press Pass or Fail, or G while the wave or its gate has focus. Pick Passed or Failed,
write the note and press ⌘Enter; Esc cancels. The note is required: say what was checked. "Record again"
records a new result later, either way.

Every result is kept, and the latest is the gate's state. A gate never goes back to Open. A pass that comes
before new work stays a pass: a task added to a passed wave, or reopened in it, shows as "1 task open" next
to the passed pill.

When a gate fails, a line across the top of the page names the wave and offers "Go to the gate". When every
gate has passed, a line says so and counts any task still open.

### The lock

A wave is locked until every gate before it has passed, and its tasks carry a lock glyph.
- An agent that starts a task in a locked wave is refused (`WAVE_LOCKED`).
- A person is warned instead. Moving such a task to In progress or In review, from the task view, the list,
  the board, the peek, the palette or a status key, opens "W4 is still locked" with what it waits for.
  Start anyway (⌘Enter) makes the change; Cancel leaves the task as it was.
- Moves made by a merged pull request or a Backlog.md refresh are never refused.

### Change the waves

- "+ Add a wave", or Shift+N, adds a wave at the end with the next number.
- The menu on a wave header renames it, moves it up or down, and removes it. Dragging the header's grip
  reorders.
- Removing a wave asks first and moves its tasks to "Not in a wave". The waves after it renumber.
- Edit the gate description in the gate box.
- Drag a task to another wave, or press Alt+↑ and Alt+↓ to move the focused task to the previous or next
  wave ("Moving PAY-173 to W4"). Past the last wave it goes to "Not in a wave".
- The task view's Wave field picks among the milestone's waves. The task's history records each wave change
  ("W3 · Screens", or "a removed wave").

A task is in at most one wave, of its own milestone. Putting it in a wave of another milestone moves it to
that milestone. Moving it to another milestone, or out of its milestone, takes it out of its wave. Anyone who
can change the project's tasks can change waves and record gates, agents included, also on a Completed
milestone.

### The milestone list

Each milestone shows one line under its name: "Wave 3 of 5 · gate open", "Gate failed in wave 8 of 12",
"All 4 gates passed" (with "· 1 task open" when a task of the milestone is still open), or "No waves".

In a project that mirrors Backlog.md, waves, gates and the plan link live in Zamu only and are never written
to the files. A refresh that changes a task's milestone takes it out of its wave.

## Check again

A **check-again day** says when to look at a task again and why it waits, for example "Waiting for the bank
to send the new host and key". Use it instead of leaving a task In progress while it waits on someone outside
the team.

To set one:
1. Press Shift+W, or choose Check again in the properties. The picker opens.
2. Choose the day. Type it ("dec 3", "in 2 weeks"), pick In a week, In two weeks or In a month, or pick a
   day in the calendar. Any day works, past days included.
3. Say why. The reason is required, up to 200 characters.
4. Press Enter to set both.

Clear takes the day off.

What rows and cards show depends on the day:

| When             | The chip reads                                                                    |
| ---------------- | --------------------------------------------------------------------------------- |
| The day is ahead | "Until Dec 3", in grey. The task is waiting                                       |
| From the day on  | "Check again: today", then "Check again: yesterday" and "Check again: 3 days ago" |

Display > "Waiting tasks" shows waiting tasks dimmed by default. From the day on, the task shows on your
Home under Check again when it is yours. The chip never uses the overdue colour.

The Waiting and Ready to check filters list the tasks on either side of the day.

Whoever looks on the day may not know the task, so say how to check it in a note headed "How to check".
Agents read that note when they go through the tasks whose day has come (see
[The sweep](agents.md#the-sweep)).

The day stays until someone changes or clears it, or the task moves to Done or Canceled. That move clears
the day and adds a line to the history.

Days follow the server's `APP_TIME_ZONE`. Mirrored tasks can have a day too, as it is not a Backlog.md
field.

## The work record

The **work record** is what a task needs and what happened while someone worked on it. Agents write most of
it through `zamu` (see [The work record](agents.md#the-work-record) in Agents). People read and edit it in the
task view.

It has five parts:
- **Acceptance criteria** say what must be true when the task is done. They are numbered.
- **Definition of done** lists the checks every task passes, such as "Tests and lint pass". Each one is a
  done item. A new task starts with the project's defaults (see [Task defaults](#task-defaults)).
- **The plan** is Markdown, usually written by the agent when work starts.
- **The final summary** is Markdown, written before review.
- **Notes** are short entries in the activity, one per step of the work. See
  [Notes in the activity](#notes-in-the-activity).

The plan is open while the task is in progress and collapsed in review and done. Long plans are clipped
after 12 lines, with "Show all".

The final summary sits right under the title, and the description folds to two lines under it. D shows the
description again.

### Criteria and done items

Each criterion and done item is open, checked or waived. Waived means it no longer applies. A waived item
always has a reason, shown under the line: "Waived by Ana Ruiz: Alerting moves to its own task". A waived
line has a dashed box and struck-through text.

To work on the lists, click a box or move into the list with Shift+X. Then use the keys:

| Key           | Action                                                        |
| ------------- | ------------------------------------------------------------- |
| X             | Check or uncheck                                              |
| W             | Waive (type the reason and press Enter), or remove the waiver |
| E             | Reword                                                        |
| Alt+↑ / Alt+↓ | Reorder                                                       |
| Backspace     | Remove the line, with Undo in the toast                       |

Shift+A or "Add a criterion" adds a criterion. Enter adds it and keeps the field open for the next one.

### Finishing with open items

When you move a task to In review or Done while a criterion or done item is open, a dialog lists the open
items first: "2 items are still open". You can then:
- check what is done (X)
- waive what no longer applies (W, with a reason)
- move the task as it is (⌘Enter)

Esc cancels and leaves the status as it was.

The dialog shows wherever you set a status: the task view, the peek, a list or board row, a drag on the
board, and the command palette. When you move several selected tasks at once, one confirm says how many of
them have open items.

Agents get no dialog. The server refuses an agent's move to In review or Done while an item is open, and
`zamu` tells it which items to check or waive.

### Notes in the activity

A **note** is a short entry an agent writes after each step of its work, such as "Retry queue written and
tested". Notes look quieter than comments: no card, a line on the left and a Note tag.

People write notes too. N opens the comment box in note mode and M in comment mode. The Note switch in the
box changes between them.

A note reaches only the people it mentions. Notes are read-only once written.

The activity has four filters: All, Comments, Notes and History. History lists the changes only. Once a task
has more than 20 entries, each filter shows its count.

Changes and notes made through `zamu` say where they came from: the machine and the git branch, such as
"build-box · feat/payout-retries". They show on hover under All and always under Notes and History.

## Task defaults

Settings > Task defaults, in a project's settings, holds the project's definition of done. These are the
done items every new task starts with, such as "Tests and lint pass" or "Changelog has a line".

Owners and admins add, reword, reorder and remove them. Changes apply to tasks created afterwards. Existing
tasks keep their items.

An agent can leave the defaults out with `zamu tasks create --no-dod-defaults`, for a task that changes no
code.

In a project that mirrors Backlog.md the defaults apply once it is switched to Zamu.

## Pull requests on tasks

When a project links its repository, the task view lists the task's pull requests between the description
and the criteria. GitLab calls them merge requests. A project links its repository in Settings > Repository,
and [Repositories and pull requests](repositories.md) covers the setup.

Each request shows the host, the number, the title, how the request was linked and its state: Open, Draft,
Merged or Closed. A click opens the request on the host.

The Pull request row in the properties shows the newest request and how many more there are ("+3"). Rows
and cards show it when the Pull request chip is on in Display.

### How a request links to a task

A request links to a task in three ways:
- **By branch.** An agent started the task with `zamu` from a git branch, and the request was opened from
  that branch. Until a request exists, the task view shows the branch line under the description.
- **By description.** The request's description has a line such as `Closes: PAY-142, PAY-150`.
- **By hand.** You paste the request's address into the task.

To link a request by hand:
1. Press Shift+P, or choose "Link a pull request" in the task view or the peek. A field opens.
2. Paste the request's address. The field shows the request before you link it.
3. Press Enter to link it.

The field refuses an address from another repository with "That request is in another repository." It
refuses an address that is not a request and gives the reason.

To unlink a request, point at it and press its remove button. The toast has Undo. A request removed by hand
stays off the task. Neither the branch nor a `Closes:` line brings it back. Linking it by hand does.

### How requests move tasks

| The request                                           | Its tasks                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Opened, reopened or marked ready                      | Tasks in Backlog, Todo or In progress go to In review                                             |
| A draft                                               | Linked, not moved                                                                                 |
| Merged into the default branch                        | Tasks go to Done, when the project closes on merge and no other request of the task is still open |
| Merged into another branch, or closed without merging | Nothing moves                                                                                     |

The history names the host and the request: "GitHub moved this to In review · #482 opened by claude-dev".

In a project that mirrors Backlog.md, requests link and show but never move a task.

### Merged with open items

A merge moves a task to Done even when criteria or done items are still open. The task then carries the line
"Merged with 2 open criteria", or "Merged with 3 open items" when done items are open too. It also shows on
Home under "Merged with open criteria".

Check or waive the items, or reopen the task, and the line goes away.

## Archive

Archiving takes a task out of the list, the board, Home, `zamu dashboard` and every count, and keeps all of
it. You can archive a task by hand, or let the project archive finished tasks after a number of days.

Milestone and cycle progress keep counting archived tasks, so archiving never lowers a progress bar. A
parent's subtask progress counts them too.

### Archive finished tasks after some days

Each project's Settings > Archive has "Archive finished tasks". When it is on, a job archives Done and
Canceled tasks a set number of days after they reached that status. The job runs every night at 02:30 in the
server's `APP_TIME_ZONE`.
- Owners and admins turn it on or off and set the days, 1 to 365.
- Before you save, the page says how many tasks the next run would archive.
- New projects start with 14 days. Projects from before the upgrade start with it off.
- The job leaves alone tasks a merge closed with items still open (see
  [Merged with open items](#merged-with-open-items)).
- The history names Zamu as the one who archived them.

### Archive by hand

Shift+E archives the open task or the selected ones, from the list, the board or the task view. The action
bar has Archive too.

Anyone who can edit the task can archive it, in any status. Agents can too, with `zamu tasks archive`.

The toast says "3 tasks archived" with Undo, and ⌘Z undoes while it shows.

### Find archived tasks

- The Archived filter, or Display > "Archived tasks" set to Shown, adds them to the list. Their rows have a
  quiet title and "Archived Nov 12", and Restore on hover.
- Search and the command palette list archived tasks last, tagged Archived.
- "Show archived tasks in Payments" in the palette opens the list with the filter on.
- A link to an archived task opens it.

### Restore an archived task

An archived task is read-only. The task view starts with a bar, "Archived on Nov 12, 14 days after it was
done. It stays out of lists, boards and counts.", and Restore (Shift+E).

Its fields are locked. Comments and notes are refused too, and the comment box says to restore the task
first.

Restore brings the task back to lists and boards with its status. A restored Done or Canceled task counts
its days again from the restore.

### In a mirrored project

In a project that mirrors Backlog.md, the files decide. A task file under `archive/tasks/` (or the older
`completed/`) is archived here, and moving it back restores it. There is no archive setting and no Archive
button there. See [Archived tasks](backlog-md.md#archived-tasks) in Backlog.md.

## Projects that mirror Backlog.md

Backlog.md keeps a project's tasks as Markdown files in a repository. A project that mirrors Backlog.md
reads its tasks from those files. The [Backlog.md page](backlog-md.md) covers the setup.

Mirrored projects show the same fields as native ones, filled from the task files:
- labels, due dates, blockers and the parent
- the work record: criteria, done items, plan and final summary. The file's implementation notes show as one
  "Notes from the file" block.

Every field that comes from the files is read-only. A small Backlog.md badge in the task view links to the
file, and a lock shows when you point at a field or try to change it. Fields with no place here sit in "From
the file" at the bottom of the properties.

Comments and cycles stay editable, and so is the check-again day.

A task whose file sits under `archive/tasks/` is archived here.

Owners and admins can switch such a project to Zamu, which makes every field editable.

## Workspace settings

General is the first page of the workspace settings. Three things open it:
- Workspace settings in the sidebar and the workspace menu
- "Go to workspace settings" in the palette
- the address `/w/<slug>/settings`

The Projects page sets which projects come first (see [Rank the projects](#rank-the-projects)).

### Name and address

Owners and admins change the Name and the Address and press Save changes. Members see them read-only.

Old links keep working after an address change. They open the same page at the new address. The page you are
on moves there with the toast "Acme now lives at /w/acme-corp. Old links keep working."

The old address stays with the workspace for 90 days. After that another workspace may take it.

### Leave a workspace

Leave workspace says "You lose access to its projects and tasks. Your API keys for it are deleted." It asks
"Leave Acme?" first.

Two kinds of member can't leave:
- The only owner: "You are the only owner of Acme, so you can't leave it. Delete the workspace instead."
- The responsible person of agents in the workspace, until they hand the agents to someone else or remove
  them. The message names the agents.

In Settings > Members, removing a person who is the responsible person of agents in the workspace is refused
the same way: "Tomás Berg is responsible for claude-dev here. Hand them to someone else or remove them
first."

### Delete a workspace

Delete workspace is in the danger zone, for owners. It deletes the projects, tasks, agents and API keys for
every member, and can't be undone.

The confirm, "Delete Acme?", lists what goes ("Deletes Acme with 3 projects, 120 tasks, 2 agents and 4 API
keys.") and asks you to type the address.

Afterwards the app opens `/` and shows "Deleted Acme." You land in another of your workspaces, or on the
page for [people without a workspace](#without-a-workspace).

### Your own settings

Appearance holds your theme, and it is yours in every workspace. Notifications holds a switch for each kind
of [notification](#notification-settings), also yours in every workspace. Your API keys lists your keys for
the workspace you are in.

On a server that records how it is used, the foot of every settings page says so and links to
[what is recorded](usage.md#what-is-recorded).
