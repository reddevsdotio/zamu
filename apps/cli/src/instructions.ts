// The guides `zamu instructions` prints (M6): an overview, three steps of the work on a task, (M8)
// planning a milestone in waves with gates and (M10) checking on tasks that wait for a day. They are
// bundled with the CLI so an agent reads the version that matches its zamu. AGENTS.md only points here
// (zamu agents), so the guidance changes with an upgrade, not with an edit in every repository.
import type { CliInstructionTopic } from '@zamu/contracts';

const OVERVIEW = `# Working with zamu

Tasks for this project live in Zamu. You read and change them with the zamu CLI. Every change
records who made it and the person an agent acts for, plus the machine and git branch it came from.

A task has a work record:
- Acceptance criteria: numbered lines that say what must be true when the task is done.
- Definition of done: checks every task in the project needs, such as tests and lint.
- Plan: how the work will be done, written when it starts.
- Work notes: short notes added while working.
- Final summary: what changed, how it was checked, and what is left.

The work, in three guides:
  zamu instructions creating     search first, then a task with testable criteria
  zamu instructions working      the plan, notes after each step, checking what is proven
  zamu instructions finishing    the final summary, In review, the final report

Planning a milestone:
  zamu instructions planning     the plan link, waves with gates, zamu milestones show

Waiting for something, and looking again on a day:
  zamu instructions checking     check-again days, the "How to check" note, the sweep

Basics:
  zamu whoami                                   who you act as, in which workspace, and which
                                                project applies here
  zamu tasks list --mine --status todo,in_progress
                                                your tasks in every project, in the order the
                                                workspace cares about: take the first one you can
                                                start, unless a person named another
  zamu search "failed payout"                   tasks with this text, in every project you can read
  zamu tasks show KEY                           the task, its work record and its history
  zamu tasks list --drift                       open tasks whose status is out of date, and why
  zamu inbox                                    unread notifications: mentions of you, tasks
                                                assigned to you; zamu inbox read ID marks one read
  zamu open KEY                                 the task's page, in the desktop app or the browser
  zamu projects create KEY "Name" --link --agents
                                                a project for this clone, with its repository and the
                                                zamu block in AGENTS.md (a key for the whole workspace)
  zamu usage summary, zamu usage events, zamu usage lifecycle
                                                how the workspace uses Zamu, and how long tasks stay in
                                                each status (owners, admins and agents that act for one)
  Add --json to any command for versioned output (zamu.v1.*).

Credentials: ZAMU_KEY (with ZAMU_URL), or the logins zamu login stores, one per workspace. In a clone
zamu picks the login whose workspace has this repository's project. zamu workspaces lists the logins;
--workspace <slug> picks one when a clone matches several (exit code 1, "matches 2 logins").

Rules:
- Search before you create a task. Two tasks for one piece of work split its history.
- Check an item only when you have proven it. Waive an item that no longer applies, with a reason.
- Stop at In review. A person, or the merge of the task's pull request, moves the task to Done.
- Zamu refuses an agent that moves a task to In review or Done while a criterion or done item is
  open (exit code 1, OPEN_ITEMS). The message lists each open item and the flags that settle it.
- A milestone's tasks can run in waves. Zamu refuses an agent that starts a task in a wave whose
  earlier gate has not passed (exit code 1, WAVE_LOCKED). Work on the wave it waits for instead.
- If the server can't be reached, zamu may queue a write and exit with code 7. Name every queued
  write in your final report.
- In a project owned by Zamu, never write Backlog.md task files by hand. Tasks are in Zamu, and any
  task files in the repository are a copy that zamu backlog export writes. The backlog CLI is only
  for documents and decisions.
- Don't run zamu backlog export after each change. Where the copy is kept current, a scheduled job
  exports it. Export by hand only when a person asks.
- In a project that still mirrors Backlog.md, the task files hold the work record. Change it in the
  files (or with backlog task edit) and push; zamu shows it read-only. Comments still go through zamu.

Exit codes: 0 ok, 1 usage or rejected input (OPEN_ITEMS and WAVE_LOCKED too), 2 not logged in or key refused,
3 not found, 4 outside the key's scope, 5 server, 6 the change belongs in Backlog.md, 7 queued,
8 the Backlog.md copy is behind (only zamu backlog export --check).
`;

const CREATING = `# Creating a task

1. Search first. Look for a task that already covers the work:
     zamu tasks list --search "failed payout"
   This finds the text in titles, descriptions and keys, in any status, in every project you can read.
   It matches the text as one phrase, so search for one or two words and try another one before you
   decide there is no task. --project KEY looks in one project only. zamu search "failed payout" is
   the same command.
   Read the likely matches with zamu tasks show KEY. Add to an existing task rather than open a
   second one.

2. Give it a short title that names the outcome: "Retry failed payouts", not "Work on payouts".

3. Write acceptance criteria that can be tested. Each one is a single line a reviewer can check with
   a command, a test or a look at the screen.
     Testable: "A failed payout is retried up to 8 times, 1 minute to 6 hours apart"
     Not testable: "Retries work well"
   Three to seven criteria is usual. When there are many more, split the task.

4. Create it:
     zamu tasks create "Retry failed payouts" --project KEY --description - \\
       --ac "A failed payout is retried up to 8 times, 1 minute to 6 hours apart" \\
       --ac "On-call is alerted once after the last attempt" < description.md
   The project's default done items are added for you. --dod "..." adds more, and
   --no-dod-defaults leaves the defaults out.

5. Create several tasks with one command from a JSON file, up to 100 of one project. Don't loop over
   zamu tasks create: the file creates all of them or none, and they can name each other.
     {
       "project": "PAY",
       "tasks": [
         { "ref": "ledger", "title": "Ledger entries for payouts", "priority": "high",
           "description": "Markdown.", "labels": ["core"],
           "criteria": ["Entries balance for every payout in the staging run"] },
         { "ref": "screens", "title": "Payout screens", "blockedBy": ["ledger"],
           "criteria": ["The list shows the last 50 payouts"], "doneItems": ["Screenshot attached"] },
         { "title": "Empty state for payouts", "parent": "screens" }
       ]
     }
   Only title is required. ref is a name other entries use in parent and blockedBy; both take task
   keys too. An entry also takes status, assignee, dueDate, milestone, wave, cycle, plan,
   skipDefaultDoneItems and checkAgain, as { "on": "2026-12-03", "reason": "text" }.
     zamu tasks create --from tasks.json --dry-run    checks the file and creates nothing
     zamu tasks create --from tasks.json              prints the ref and the key of each task
   "-" as the file reads stdin. A refusal names the entry and the field.

6. Leave the plan for later. It is written when the work starts, with what is known then.

Work you find outside the task's scope gets a task of its own; don't grow this one. --parent KEY
makes a subtask, and --blocked-by KEY records that it waits on another task.
`;

const WORKING = `# Working on a task

Check zamu inbox when you start and after each step: a person may have mentioned you, or assigned
you a task. Mark what you handled read: zamu inbox read ID. Leave the rest unread.

To pick a task, run zamu tasks list --mine --status todo and take the first one you can start, unless a
person named another. The list is in the order the workspace cares about: Urgent and High tasks of any
project come first, then the other tasks by their project's priority.

1. Check the task's wave before you start. zamu tasks show KEY names its milestone and wave, and
   zamu milestones show <milestone> lists the waves and what each gate checks. A task in a locked
   wave can't start until the gates before it pass (WAVE_LOCKED): pick a task of the current wave.

2. Start it and write the plan in one command, from the git branch you will work on:
     zamu tasks update KEY --status in_progress --plan - < plan.md
   The plan says how the work will be done: the steps, the files, the risks. It is Markdown.
   Replace it with --plan when it changes. zamu records the branch, so the pull request opened from
   it links to the task by itself.
   To see where a task stands, run zamu tasks show KEY --brief: the fields, the criteria and the done
   items, without the description, plan and history. An update that changes an item prints the
   numbered lists itself, so you don't need to read the task again.

3. Add a note after each step that changes something: what you did, what you found, what failed.
     zamu notes add KEY "Migration written and tested on a copy of the data"
     zamu tasks update KEY --check-ac 2 --append-notes "Retry schedule covered by tests"
   Keep notes short. They tell the next person, or your next session, where things stand.

4. Check criteria when you have proven them, not before:
     zamu tasks update KEY --check-ac 2
     zamu tasks update KEY --check-ac 3 --check-ac 4 --check-dod 1
   Several flags go in one request. --uncheck-ac N takes a check back.
   The update may end with a hint, when the items and the status no longer agree:
     Hint: KEY is still Todo. Add --status in_progress when you start it.
     Hint: every item of KEY is settled. Move it to In review with --status in_review.
   Follow it. For the second one, zamu instructions finishing has the steps before In review.
   zamu tasks list --mine --drift lists your tasks with a status that is out of date.

5. Change the criteria when the work shows they were wrong, and say why in a note:
     zamu tasks update KEY --ac "Retries stop when the payout is canceled" --remove-ac 3
   Numbers are positions in the list. They shift after a removal, so take the numbers for
   the next change from the lists the update prints.

6. Waive an item that no longer applies, with the reason:
     zamu tasks update KEY --waive-ac 5 --reason "Load test replaced by a replay of last week's traffic"
   --unwaive-ac N takes a waiver back. --waive-dod N and --unwaive-dod N do the same for done items.

7. Comments are for people: questions, decisions, blockers. @name mentions someone.
     zamu comments add KEY "@ana Should refunds retry too?"

8. A pull request for several tasks links the others through its description: put a line such as
   "Closes: KEY-1, KEY-2" in it. zamu pr link KEY URL links a request by hand.

9. When the task waits on something outside your control, set a day to look again instead of
   leaving it In progress:
     zamu tasks update KEY --check-again 2026-12-03 --reason "Waiting for the bank's answer"
   --no-check-again clears it. Say how to check in a note: zamu instructions checking has the steps.

10. When every task of a wave is done or canceled, run the checks its gate describes and record the
    result with a note that says what was checked:
      zamu waves pass <milestone> W3 --note "Ran the payout suite and checked both themes at 1024"
      zamu waves fail <milestone> W3 --note - < what-failed.md
    A pass is refused while a task of the wave is open (GATE_TASKS_OPEN): the message lists them.
    On a failure, log each fix as a task in the same wave (zamu waves put <milestone> W3 KEY), then
    record the gate again when the fixes are done.

When you are blocked, say on what in a note or a comment.
`;

const PLANNING = `# Planning a milestone in waves

A milestone's tasks can run in waves, one after the other. Each wave ends at a gate: checks that must
pass before the next wave starts. Zamu keeps the waves, the gates and their results; the plan itself
stays where you wrote it.

1. Write the plan first, in the repository or a wiki. Then link it from the milestone:
     zamu milestones update <milestone> --plan plans/payouts-v2.html
   A web address works too (https://wiki.northwind.dev/payouts). --no-plan removes the link.

2. Add the waves in order, each with what its gate checks:
     zamu waves add <milestone> "Ledger" --gate "Entries balance for every payout in the staging run"
     zamu waves add <milestone> "Payout screens" --gate - < gate.md
   Waves are numbered from 1 in order (W1, W2). --position N adds one in between; the rest renumber.
   zamu waves update <milestone> W2 --name, --gate or --position changes one.

3. Put the tasks in their waves:
     zamu waves put <milestone> W1 PAY-160 PAY-161 PAY-162
     zamu tasks update PAY-170 --wave 2
   A task of another milestone moves to this one. none as the wave takes tasks out of their wave:
     zamu waves put <milestone> none PAY-190

4. Check the result:
     zamu milestones show <milestone>
   It lists the plan link, each wave with its gate, lock and tasks, the tasks in no wave, and a last
   line that says what comes next. Run it again whenever you pick the next task.

A plan's tasks can be created from one file, already in their waves. Add the waves first, then:
     zamu tasks create --from tasks.json
   with a milestone and a wave (a number, a name or an id) in each entry:
     { "project": "PAY", "tasks": [
       { "ref": "ledger", "title": "Ledger entries", "milestone": "Payouts v2", "wave": 1,
         "criteria": ["Entries balance for every payout in the staging run"] },
       { "title": "Payout list", "milestone": "Payouts v2", "wave": 2, "blockedBy": ["ledger"] }
     ] }
   The file creates tasks only: a milestone or wave that doesn't exist is refused, and then no task
   is created. --dry-run checks the file first. zamu instructions creating lists the fields.

A wave is locked until every gate before it has passed. Never take a task out of its wave, or put it
in another, to get around a lock. Record a gate only after running its checks, with a note that says
what was checked.

The milestone is named by id, or by name with --project (or the folder's project). A wave is named
by its number (3 or W3) or its name.
`;

const FINISHING = `# Finishing a task

1. Read the record: zamu tasks show KEY --brief. Every criterion and done item has to be checked or
   waived.

2. Check only what is proven. Run the tests, open the screen, read the output. An item you could
   not verify stays open: say so in the summary, or waive it with a reason a reviewer can judge.

3. Write the final summary:
     zamu tasks update KEY --final-summary - < summary.md
   Three short paragraphs at most: what changed, how you checked it, and what is left or waived and
   why. It is the first thing a reviewer reads.

4. Move the task to In review, not Done. A person reviews it and moves it to Done.
   One command can check the last items, write the summary and move the task:
     zamu tasks update KEY --check-ac 6 --final-summary - --status in_review < summary.md
   When the project closes on merge (zamu projects show), stop at In review: merging the pull
   request moves the task to Done.
   An update that settles the last item without moving the task ends with this hint:
     Hint: every item of KEY is settled. Move it to In review with --status in_review.
   Write the summary if it is missing, then move the task.

5. If zamu answers OPEN_ITEMS (exit code 1), items are still open. The message lists each one with
   the flag that checks it and the flag that waives it. Settle them and move the task again. Never
   check an item only to get past the refusal.

6. Look for tasks you left behind:
     zamu tasks list --mine --drift
   Each row says why the status is out of date: "all items settled", "started, still Todo" (the hint
   "KEY is still Todo" warned about it) or "quiet 12 d" (In progress and untouched). Move the task,
   or set a check-again day when it waits on something. --project KEY in place of --mine lists the
   tasks of everyone in the project.

7. In your final report, name the task, its status and anything left open. If zamu queued a write
   because the server was unreachable (exit code 7), list each queued write so a person can confirm
   it went through.

In a project owned by Zamu, any Backlog.md task files are a copy written by zamu backlog export.
Never edit them by hand and never run backlog task edit there. Don't export when you finish a task
either: a scheduled job does it where one is set up, and otherwise a person asks for it. The backlog
CLI is only for documents and decisions.
`;

const CHECKING = `# Checking on tasks that wait

Some work waits for a day: a job that has to run for a week, an answer someone promised, a release.
Give the task a check-again day and write down how to check it. On that day anyone can do the check,
also an agent that has never seen the task.

1. Set the day, with the reason it waits:
     zamu tasks update KEY --check-again 2026-12-03 --reason "Nightly backups need a week of runs"
   Do this when the rest of the work is done and one item needs time, or when somebody else has to
   act first. The task keeps its status, and the item that waits stays open.

2. Add a note with the heading "How to check". Write it for somebody who knows nothing about the task:
     zamu notes add KEY - < how-to-check.md
   The note gives the commands and the limits:
     ## How to check
     Commands, from any machine with access to the backup server:
       ssh backup.example.com 'restic snapshots --latest 7'
     Good: 7 snapshots, the newest less than 26 hours old. Then check criterion 3.
     Bad: fewer than 7, or an older one. Say so in a comment to @ana.
     Limits: read only. Don't start a backup and don't delete a snapshot.
     Not ready yet: move the day by a week.
   Name the machine and the login it needs. Never put a password or a token in the note.

3. Sweep. Once a day, or when you start a session, list the tasks whose day has come:
     zamu tasks list --ready-to-check
   This covers every project you can read and prints the day and the reason under each task. --mine or
   --project KEY narrows it, and --waiting lists the days still ahead.

4. Read how to check, without the rest of the history:
     zamu tasks show KEY --section notes --newest-first
   Take the newest note headed "How to check". A task without one: read zamu tasks show KEY, and write
   the note before you go on.

5. Run the check inside its limits. Then do one of these:
   - It passed. Check the item, and say what you saw:
       zamu tasks update KEY --check-ac 3 --no-check-again --append-notes "7 snapshots, newest 5 h old"
     When that settles the last item, zamu instructions finishing has the steps to In review.
   - It is too early to tell. Move the day, with a new reason:
       zamu tasks update KEY --check-again 2026-12-10 --reason "5 of 7 snapshots so far"
   - It failed. Write what you saw in a note and leave the item open. Fix it when the fix is in the
     task's scope; otherwise open a task for it and move the day.
   - You can't run it here: no access, or it needs a person's approval. Ask in a comment that mentions
     the person, and move the day so the task comes up again.

A day that has passed stays in the list until you clear it or move it. Never clear it without an answer,
and never check an item because its day came.
`;

export const INSTRUCTIONS: Record<CliInstructionTopic, string> = {
  overview: OVERVIEW,
  creating: CREATING,
  working: WORKING,
  finishing: FINISHING,
  planning: PLANNING,
  checking: CHECKING,
};
