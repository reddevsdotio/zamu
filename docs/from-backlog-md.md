# Coming from Backlog.md

[Backlog.md](https://github.com/MrLesk/Backlog.md) keeps a project's tasks as Markdown files in the
repository. Zamu reads that folder. This page takes a repository with a `backlog/` folder to a Zamu project
in two ways, and back again:
- **Mirror.** The files stay the place where tasks change. Your agents keep using the `backlog` CLI, and Zamu
  shows every push. You get a board and a list across all your projects, comments, and pull requests on tasks.
- **Import.** Zamu reads the files once and owns the tasks from then on. Agents use the `zamu` CLI, and the
  folder can stay in the repository as a copy.

You can start with a mirror and switch to Zamu later. You can also leave at any time, because
`zamu backlog export` writes the tasks back as files the `backlog` CLI reads.

The steps below were run with Backlog.md 1.57 on a small repository named Storefront, whose tasks have the
prefix `shop`. The [Backlog.md page](backlog-md.md) is the reference for everything this page passes over:
tokens, mappings, webhooks and the rules of the export.

## What you need

- A Zamu server. [Self-hosting](self-hosting.md) starts one with Docker Compose. Set `APP_ENCRYPTION_KEY`
  on it, because Zamu encrypts the git token with that key (see
  [Git connections and Backlog.md](self-hosting.md#git-connections-and-backlogmd)).
- The owner or admin role in the workspace.
- A read-only access token for the git host. Zamu reads the files through the host's API. It never clones
  the repository and never writes to it. [Git connections](backlog-md.md#git-connections) lists the token each
  host needs.
- The Backlog.md folder on the default branch, on GitHub, GitLab, Gitea or Forgejo.

Add the token once, in Settings > Git connections > Add connection. Pick the provider, enter the host
(`github.com`, or your server's address) and paste the token.

## Mirror or import

| Question                  | Mirror                                                                  | Import                                 |
| ------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| Where do tasks change?    | In the files, with the `backlog` CLI                                    | In Zamu, in the web app or with `zamu` |
| What do agents run?       | `backlog`, and `zamu` to read and comment                               | `zamu`                                 |
| What does Zamu add?       | Comments, cycles, check-again days, pull request links, waves and gates | The same, and every field is editable  |
| Can you change your mind? | Yes. Switch to Zamu, or delete the project                              | Yes. Export the tasks back to files    |

A mirror changes nothing in the repository, so it is the way to look at Zamu without a commitment. An import
suits a team that wants people and agents to change tasks in one place, with a record of who made each
change.

There is no two-way sync. One side owns the tasks at a time, and
[Mirror or import](backlog-md.md#mirror-or-import) says why.

## Route 1: mirror the folder

### Set up the mirror

1. Press ⌘K (Ctrl+K on Windows and Linux) and choose New from Backlog.md. The "+" next to Projects in the
   sidebar opens the same dialog.
2. Paste the URL you clone from. Zamu picks the connection by its host and reads the folder. For Storefront it
   answered "Found backlog/ on main · project "Storefront", prefix SHOP" and filled in the name and the key.
   The key comes from `task_prefix`, so `SHOP-1` stays `SHOP-1`.
3. Keep Mirror and press Create and continue.
4. Check the mappings. Zamu matches your statuses, priorities and assignees by name. `To Do` becomes Todo, and
   `@ana` becomes the member Ana Ruiz. An assignee that names a coding agent, such as `@claude`, gets a
   suggestion to create that agent or to map it to one you have. [Mappings](backlog-md.md#mappings) has the
   rules.
5. Read the preview. It counts the tasks, drafts, archived tasks, subtasks and milestones, and it lists every
   file it would skip. Nothing is written before the next step.
6. Press Start mirroring. Storefront's six tasks and one milestone were there a second later.

What the first read does with the folder:

| In the folder                                                       | In Zamu                                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `tasks/`                                                            | Tasks with the same numbers. `SHOP-1.1` is a subtask of `SHOP-1`.             |
| `drafts/`                                                           | Tasks in Backlog, numbered above the highest task. `DRAFT-1` became `SHOP-5`. |
| `archive/tasks/`, `completed/`                                      | Archived tasks, with their own status                                         |
| `milestones/`                                                       | Milestones                                                                    |
| Labels, due dates, dependencies, priorities                         | The same fields on the task                                                   |
| Acceptance criteria, definition of done, plan, notes, final summary | The task's [work record](agents.md#the-work-record)                           |
| `docs/`, `decisions/`                                               | Not read. They stay in the repository.                                        |
| `config.yml`                                                        | Read for the project name, the prefix and the statuses. Never written.        |

Anything else in a task file, such as references or extra assignees, shows read-only in the task's "From the
file" section.

### Work in the files, read in Zamu

Install `zamu` and log in, as
[Use zamu in an agent's environment](agents.md#use-zamu-in-an-agents-environment) describes. The setup linked the project to the repository, so in a clone `zamu` finds the project by itself:

```sh
zamu whoami                      # names the project it picked for this clone
zamu backlog status              # state of the mirror, last read, counts, problems
zamu tasks list --project SHOP
zamu tasks show SHOP-1
```

Tasks still change in the files. After a push, a refresh reads them:

```sh
backlog task edit 1 --check-ac 1 --append-notes "Button renders on Safari 18"
git add backlog && git commit -m "chore(backlog): check the first criterion" && git push
zamu backlog refresh --wait
```

```text
Refreshed SHOP: read Backlog.md at 4340882, 6 tasks, 1 milestone, no problems.
```

Without the refresh, Zamu reads the default branch once an hour. With a
[webhook](backlog-md.md#webhooks) on the git host, a push shows up within seconds.

Zamu refuses a change that belongs in the files, and says which command makes it:

```text
$ zamu tasks update SHOP-1 --status done
error: SHOP-1 is mirrored from Backlog.md, so its status can't change here (task_mirrored).
  file:  backlog/tasks/shop-1 - Add-Apple-Pay-to-checkout.md (main)
  edit the file and push, or run: backlog task edit 1 -s Done
  still allowed here: comments (zamu comments add SHOP-1) and cycles (zamu tasks update SHOP-1 --cycle <number>)
```

New tasks are refused the same way. Comments work, and they live in Zamu only:

```sh
zamu comments add SHOP-2 "Is the retry limit five or ten?"
```

[What a mirror owns](backlog-md.md#what-a-mirror-owns) lists every field on each side.

### Tell your agents

Run this in the clone and commit the result:

```sh
zamu agents
git add AGENTS.md && git commit -m "docs: zamu instructions for agents"
```

It adds a short block to `AGENTS.md` (or `CLAUDE.md`) below the Backlog.md guidelines, which it leaves alone.
The block says that the task files own the tasks and that `zamu backlog refresh --wait` reads them after a
push.

## Route 2: import, so Zamu owns the tasks

There are two ways in, and both end in the same state.

**Import once.** Open New from Backlog.md, paste the URL, pick Import once and follow the same steps. The last
button reads Import 6 tasks. Zamu reads the folder one time and owns the tasks right after.

**Switch a mirror.** In the project's Settings > Backlog.md, press Switch to Zamu. The dialog first asks the
git host for open pull requests that change the task files, because their edits would never arrive. Then you
type the project key to confirm. [Switch to Zamu](backlog-md.md#switch-to-zamu) describes the check.

Neither can be undone in Zamu, but the [export](#go-back-to-backlogmd) writes the tasks back to files.

After either one:
- Every field of every task is editable, in the web app and with `zamu`. Criteria and done items keep their
  checks.
- Tasks keep their numbers, and new ones continue the count. Storefront's next task was `SHOP-6`.
- The Backlog.md ID still finds a task: `zamu tasks show SHOP-1.1`.
- Zamu no longer reads the folder. Commits to the task files change nothing in Zamu.

Then tell your agents, in the clone:

```sh
zamu agents
git add AGENTS.md && git commit -m "docs: tasks are in Zamu"
```

This time `zamu agents` replaces the Backlog.md guidelines block with one line. It says that tasks are in Zamu
and that the `backlog` CLI is only for documents and decisions. Agents then work with `zamu`, whose flags for
the work record keep the names of the Backlog.md CLI:

```sh
zamu tasks create "Show saved cards at checkout" --priority medium
zamu tasks update SHOP-1 --check-ac 2 --append-notes "Ledger row written in sandbox"
```

[Instructions for agents](agents.md#instructions-for-agents) covers the rest.

## What stays in the files and what moves

| What                                          | Mirror                              | After an import or a switch               |
| --------------------------------------------- | ----------------------------------- | ----------------------------------------- |
| Tasks, subtasks and their work record         | The files own them                  | Zamu owns them                            |
| Milestones and labels                         | The files own them                  | Zamu owns them                            |
| Drafts                                        | The files own them                  | Zamu owns them, as tasks in Backlog       |
| Archived tasks                                | The `archive/tasks/` folder decides | Zamu owns them, archived                  |
| Documents and decisions                       | Stay in the files                   | Stay in the files. Zamu never reads them. |
| `config.yml`                                  | Stays in the files                  | Stays in the files                        |
| Comments, cycles, check-again days            | In Zamu only                        | In Zamu only                              |
| Waves, gates and a milestone's plan link      | In Zamu only                        | In Zamu only                              |
| Pull request links and the history of changes | In Zamu only                        | In Zamu only                              |

Three things Zamu does not carry over from a folder:
- **Documents and decisions.** Zamu has no pages for them. Keep writing them with `backlog doc` and
  `backlog decision`.
- **More than one assignee.** A task gets the first assignee that maps to a member. The others stay listed in
  "From the file".
- **Earlier history.** A task's history in Zamu starts at the first read. What changed before is in
  `git log`.

## Keep the folder as a copy

A project that Zamu owns can write its tasks back into the folder, so the repository still holds a copy that
people and tools read. Run the export in a clone:

```sh
zamu backlog export --dry-run    # list what would change, write nothing
zamu backlog export              # write backlog/tasks, backlog/archive/tasks and backlog/milestones
git add backlog && git commit -m "chore(backlog): export from Zamu"
zamu backlog export --check      # exit code 0 when the folder matches, 8 when it is behind
```

The first export rewrites every task file once, because it adds `updated_date` and sorts the labels. Later
exports touch only the tasks that changed.

Remove the files under `backlog/drafts/` that Zamu read in, once. Each of those drafts is now a task under
`tasks/` with the status `Backlog`. The export leaves draft files alone, so the `backlog` CLI would list the
draft twice.

The copy is as fresh as the last export, and Zamu does not read edits made to it.
[Keep the copy current](backlog-md.md#keep-the-copy-current) has a nightly script for it.

## Go back to Backlog.md

You leave with the same command. These steps brought Storefront back to a folder that the `backlog` CLI works
in.
1. Export and commit, as above.
2. Add Zamu's statuses to `backlog/config.yml`. The export writes `Backlog`, `In Review` and `Canceled` next
   to the names your files had. The `backlog` CLI lists those tasks, but it refuses to set a status that
   `config.yml` does not name:

   ```yaml
   statuses: ["Backlog", "To Do", "In Progress", "In Review", "Done", "Canceled"]
   ```

3. Remove the draft files that Zamu read in, if you have not done so (see
   [Keep the folder as a copy](#keep-the-folder-as-a-copy)).
4. Put the Backlog.md guidelines back into `AGENTS.md`, then delete the zamu block and the line above it by
   hand:

   ```sh
   backlog agents --update-instructions
   ```

5. Check the result:

   ```sh
   backlog task list --plain
   ```

6. Delete the project in Zamu, in its Settings > General, or keep it to read the comments.

What the files then hold, and what they don't:
- They hold every task with its number, status, assignee, labels, milestone, dependencies, parent, priority,
  due date and the whole work record. Work notes written in Zamu are in the implementation notes, each with
  its author and date.
- A waived criterion comes out unchecked, with its reason in a block at the end of the file. Backlog.md has no
  waived state.
- A task that was assigned in Zamu gets `@` and the member's name, such as `@Tomás Berg`. A task whose
  assignee did not change keeps the name the file had.
- They don't hold comments, cycles, check-again days, waves, gates, pull request links or the history. Copy
  what you need before you delete the project. [What is not exported](backlog-md.md#what-is-not-exported) has
  the full list.

The way back in stays open too. A mirror or an import of the exported folder gives every task its number
again and reads the waived reasons back.
