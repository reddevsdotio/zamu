// zamu tasks create --from FILE (M10): up to 100 tasks of one project from a JSON file, created together
// or not at all (POST /tasks/batch). The file is checked here first with the server's own schema and
// rules, so a typo costs no request and --dry-run needs no server. What only the server knows (task keys,
// milestones, waves) comes back as a refusal. Either way the message names the entry by its number in the
// file, counted from 1, its title and the field; --json keeps the API's paths (tasks[0].parent).
// A batch never waits in the offline queue.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  batchIssuePath,
  type CliData,
  CreateTasksBatchInput,
  type ProblemIssue,
  parseBatchIssuePath,
  tasksBatchIssues,
  toProblemIssues,
} from '@zamu/contracts';
import type { ApiClient } from '../client';
import { type CommandContext, emit } from '../context';
import { CliError, EXIT, toCliError, usageError } from '../errors';
import { table } from '../format';
import { requireProject } from '../project';
import { normalizeChoice, resolveAssignee } from './shared';

export interface BatchOptions {
  from: string;
  project?: string;
  dryRun?: boolean;
}

/** The flags that go with --from. Every other flag of tasks create describes one task. */
const BATCH_FLAGS = new Set(['from', 'project', 'dryRun', 'json']);

const FILE_SHAPE =
  'It holds { "project": "PAY", "tasks": [{ "title": "..." }] }. See zamu instructions creating.';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Refuses a title or a flag for one task next to --from: those fields belong in the file. */
function checkAlone(titleWords: string[], options: object): void {
  const flags = Object.entries(options)
    .filter(([name, value]) => !BATCH_FLAGS.has(name) && !(name === 'dodDefaults' && value === true))
    .map(([name]) => {
      const flag = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      return name === 'dodDefaults' ? `--no-${flag}` : `--${flag}`;
    });
  const extra = [...(titleWords.length ? ['a title'] : []), ...flags];
  if (extra.length) {
    throw usageError(
      `--from reads every task from the file, so it can't go with ${extra.join(', ')}.`,
      [],
      ['Put the fields in the file. zamu instructions creating shows the format.'],
    );
  }
}

/** The file as JSON and how messages name it. "-" is stdin. */
async function readBatch(context: CommandContext, from: string): Promise<{ name: string; json: JsonObject }> {
  const name = from === '-' ? 'The file on stdin' : from;
  const text =
    from === '-'
      ? await context.io.readStdin()
      : await readFile(resolve(context.io.cwd, from), 'utf8').catch((error: NodeJS.ErrnoException) => {
          throw usageError(
            `Cannot read ${from}: ${error.code === 'ENOENT' ? 'no such file' : error.message}.`,
          );
        });
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ''));
  } catch (error) {
    throw usageError(`${name} is not valid JSON: ${(error as Error).message}`, [], [FILE_SHAPE]);
  }
  if (!isObject(json)) throw usageError(`${name} is not a JSON object.`, [], [FILE_SHAPE]);
  return { name, json };
}

/** The file's project, else --project or the folder's. Two that differ are a usage error. */
async function batchProject(
  context: CommandContext,
  name: string,
  inFile: unknown,
  flag: string | undefined,
): Promise<unknown> {
  if (inFile === undefined) return requireProject(context, flag);
  if (typeof inFile === 'string' && flag !== undefined) {
    const [file, given] = [inFile, flag].map((key) => key.trim().toUpperCase());
    if (file !== given) {
      throw usageError(`${name} is for project ${file}, and --project says ${given}. Use one of them.`);
    }
  }
  return inFile;
}

/** An entry with its status and priority spelled as the flags allow: "In progress" is in_progress. */
function normalizeEntry(entry: unknown): unknown {
  if (!isObject(entry)) return entry;
  const { status, priority } = entry;
  return {
    ...entry,
    ...(typeof status === 'string' ? { status: normalizeChoice(status) } : {}),
    ...(typeof priority === 'string' ? { priority: normalizeChoice(priority) } : {}),
  };
}

/** Who an entry names as its assignee: me, a name, an email or an id, as --assignee takes. Null for nobody. */
function assigneeName(entry: unknown): string | null {
  const value = isObject(entry) ? entry.assignee : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** "Task 2 "Payout screens"", with a long title cut. */
function entryLabel(tasks: unknown, index: number): string {
  const entry = Array.isArray(tasks) ? tasks[index] : undefined;
  const title = isObject(entry) && typeof entry.title === 'string' ? entry.title.trim() : '';
  const short = title.length > 60 ? `${title.slice(0, 59)}…` : title;
  return `Task ${index + 1}${short ? ` "${short}"` : ''}`;
}

/** A contract or server message without the API's paths: "tasks[0]" reads "task 1". */
function plainPaths(message: string): string {
  return message.replace(/\btasks\[(\d+)\]/g, (_match, index: string) => `task ${Number(index) + 1}`);
}

/** "Task 2 "Payout screens", blockedBy: No task in the file has the ref ...". */
function issueLine(issue: ProblemIssue, tasks: unknown): string {
  const at = parseBatchIssuePath(issue.path);
  if (!at) return issue.path ? `${issue.path}: ${issue.message}` : issue.message;
  // criteria[1] and criteria.1 read "criteria 2".
  const field = at.field.replace(/(?:\[(\d+)\]|\.(\d+))/g, (_match, a, b) => ` ${Number(a ?? b) + 1}`);
  // The server repeats the path at the start of some messages.
  const message = issue.message.startsWith(`${issue.path}: `)
    ? issue.message.slice(issue.path.length + 2)
    : issue.message;
  return `${entryLabel(tasks, at.index)}${field ? `, ${field}` : ''}: ${plainPaths(message)}`;
}

const NOTHING_CREATED = 'Nothing was created.';

/** The usage error for what is wrong with the file, found before any request. */
function fileError(name: string, issues: ProblemIssue[], tasks: unknown): CliError {
  const detail = `${name} has ${issues.length === 1 ? '1 problem' : `${issues.length} problems`}. ${NOTHING_CREATED}`;
  return usageError(
    detail,
    issues,
    issues.map((issue) => issueLine(issue, tasks)),
  );
}

/** A request that got no answer, or a server error, with what that means for the tasks of the file. */
function noAnswer(error: CliError, why: string): CliError {
  const detail = `${error.problem.detail ?? error.message} ${why}`;
  return new CliError({ ...error.problem, detail }, error.exitCode, [...error.hints, why], error.message);
}

const NOT_SENT = `${NOTHING_CREATED} A file of tasks never waits in the offline queue: run this again once the server answers.`;

/** The entries with their assignees as the API takes them, each name looked up once. One that doesn't resolve names its entry. */
async function resolveAssignees(
  context: CommandContext,
  client: ApiClient,
  name: string,
  tasks: unknown[],
): Promise<unknown[]> {
  const ids = new Map<string, string>();
  const resolved: unknown[] = [];
  for (const [index, entry] of tasks.entries()) {
    const value = assigneeName(entry);
    if (value === null) {
      resolved.push(entry);
      continue;
    }
    let id = ids.get(value.toLowerCase());
    if (id === undefined) {
      id = await resolveAssignee(client, value, { allowAgents: false }).catch((cause: unknown) => {
        const error = toCliError(cause, context.url);
        if (error.exitCode === EXIT.server) throw noAnswer(error, NOT_SENT);
        const issue = { path: batchIssuePath(index, 'assignee'), message: error.message };
        throw new CliError(
          { ...error.problem, detail: `${issue.path}: ${error.message}`, issues: [issue] },
          error.exitCode,
          [issueLine(issue, tasks), ...error.hints],
          `${name} was refused. ${NOTHING_CREATED}`,
        );
      });
      ids.set(value.toLowerCase(), id);
    }
    resolved.push({ ...(entry as JsonObject), assignee: id });
  }
  return resolved;
}

/** No connection was made, so the server never saw the request. */
const NEVER_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH/;

/**
 * The failure of POST /tasks/batch. A refusal names its entries; a request that got no answer says that
 * nothing waits in the queue, and how to find out whether the tasks exist.
 */
function batchFailure(
  context: CommandContext,
  cause: unknown,
  name: string,
  project: string,
  tasks: unknown,
): CliError {
  const error = toCliError(cause, context.url);
  const { problem } = error;
  if (error.exitCode === EXIT.server) {
    // 503 is a request without an answer (toCliError), 502 to 504 a proxy that got none. A plain 500 is the
    // server's own failure, which rolled everything back.
    const unsure = problem.status >= 502 && !context.offline && !NEVER_SENT.test(error.message);
    return noAnswer(
      error,
      unsure
        ? 'Nothing was queued, but the server may have created the tasks all the same. Look before you run ' +
            `this again: zamu tasks list --project ${project} --sort created`
        : NOT_SENT,
    );
  }
  const issues = problem.issues?.filter((issue) => parseBatchIssuePath(issue.path)) ?? [];
  if (issues.length === 0) return error;
  // The hints toCliError made of the issues carry the API's paths; issueLine says the same in words.
  const others = error.hints.filter((hint) => !parseBatchIssuePath(hint.split(': ')[0] ?? ''));
  const hints =
    problem.code === 'WAVE_LOCKED'
      ? [...others.slice(0, 1), 'Leave its status out: the task then waits in Todo for its wave.']
      : others;
  return new CliError(
    problem,
    error.exitCode,
    [...issues.map((issue) => issueLine(issue, tasks)), ...hints],
    `${name} was refused. ${NOTHING_CREATED}`,
  );
}

function batchSummary(context: CommandContext, name: string, data: CliData<'tasks.batch'>): string {
  const { style } = context;
  const count = data.tasks.length === 1 ? '1 task' : `${data.tasks.length} tasks`;
  type Row = (typeof data.tasks)[number];
  const rows = table(
    data.tasks,
    [
      { header: 'REF', value: (task: Row) => task.ref ?? '-' },
      ...(data.dryRun
        ? []
        : [
            {
              header: 'KEY',
              value: (task: Row) => task.key ?? '',
              style: (_: Row, cell: string) => style.bold(cell),
            },
          ]),
      { header: 'TITLE', value: (task: Row) => task.title },
    ],
    style,
    context.io.columns,
  );
  if (!data.dryRun) return `Created ${count} in ${data.project}.\n${rows}`;
  return (
    `${name} is valid: ${count} for ${data.project}. ${NOTHING_CREATED}\n${rows}` +
    style.dim('The server checks task keys, milestones, waves, cycles and assignees when you create them.\n')
  );
}

export async function createTasksFromFile(
  context: CommandContext,
  titleWords: string[],
  options: BatchOptions,
): Promise<void> {
  checkAlone(titleWords, options);
  const { name, json } = await readBatch(context, options.from);
  const entries = Array.isArray(json.tasks) ? json.tasks.map(normalizeEntry) : json.tasks;
  const draft = {
    ...json,
    project: await batchProject(context, name, json.project, options.project),
    tasks: entries,
  };
  // `me` stands in for names still to be looked up, so the rest of the file is checked first.
  const parsed = CreateTasksBatchInput.safeParse({
    ...draft,
    tasks: Array.isArray(entries)
      ? entries.map((entry) => (assigneeName(entry) === null ? entry : { ...entry, assignee: 'me' }))
      : entries,
  });
  if (!parsed.success) throw fileError(name, toProblemIssues(parsed.error.issues), entries);
  const batch = parsed.data;
  const faults = tasksBatchIssues(batch);
  if (faults.length) throw fileError(name, faults, entries);
  const { project } = batch;
  if (options.dryRun) {
    const tasks = batch.tasks.map((task) => ({ ref: task.ref ?? null, key: null, title: task.title }));
    emit(context, 'tasks.batch', { project, dryRun: true, tasks }, (data) =>
      batchSummary(context, name, data),
    );
    return;
  }

  context.target = { ...context.target, project };
  const client = await context.client();
  const tasks = await resolveAssignees(context, client, name, entries as unknown[]);
  const input = CreateTasksBatchInput.parse({ ...draft, tasks });
  const result = await client.tasks.createBatch(input).catch((error: unknown) => {
    throw batchFailure(context, error, name, project, entries);
  });
  emit(context, 'tasks.batch', { project, dryRun: false, tasks: result.tasks }, (data) =>
    batchSummary(context, name, data),
  );
}
