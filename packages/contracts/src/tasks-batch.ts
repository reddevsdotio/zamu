// POST /tasks/batch (M10): several new tasks of one project, created together or not at all. The
// entries of a batch name each other by `ref` (a short name that lives only in the file) and tasks
// that exist by key, so a plan can be written as one JSON file.
// What one entry may hold is the schema; what the entries say about each other (unknown or repeated
// refs, loops, depth) is tasksBatchIssues, which the server and `zamu tasks create --from` both call.
// Problem paths name the entry and the field: `tasks[3].parent`, counted from 0 like the JSON array.
import { z } from 'zod';
import { CreateTaskInput, MAX_BULK_TASKS, MAX_TASK_BLOCKERS, MilestoneName } from './inputs';
import { ProjectKeyInput, splitTaskKey, TaskKey, WaveId } from './primitives';
import type { ProblemIssue } from './problem';

/** Most tasks one POST /tasks/batch creates. */
export const MAX_BATCH_TASKS = MAX_BULK_TASKS;
/** Longest ref of a batch entry, in characters. */
export const MAX_BATCH_REF_LENGTH = 32;

/**
 * The name other entries of the same file use for this one, compared with case. A ref that reads as
 * a task key of the file's project (PAY-12 in PAY) is refused by tasksBatchIssues: nobody could
 * tell which task it means.
 */
export const BatchRef = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/,
    `Use letters, digits and dashes, ${MAX_BATCH_REF_LENGTH} characters or fewer, starting with a letter or digit`,
  );

/** A task another entry names (by its ref) or one that exists (by its key, any case). */
const BatchTaskRef = z.string().trim().min(1, 'Name a ref of this file or a task key').max(64);

/** A milestone by name (ignoring case) or id. */
const BatchMilestone = MilestoneName;

/** A wave by id, or by number (2, "2" or "W2") or name within the entry's milestone. */
const BatchWave = z.union([z.number().int().min(1).max(999_999).transform(String), MilestoneName], {
  error: 'Use a wave number, name or id',
});

/**
 * One task of a batch: the fields of CreateTaskInput without `project`, with `ref` added, and
 * `parent`, `blockedBy`, `milestone` and `wave` by name. Unknown fields are refused, so a typo in a
 * file never drops a value silently.
 */
export const CreateTasksBatchEntry = z.strictObject({
  ...CreateTaskInput.omit({ project: true, parent: true, blockedBy: true, milestone: true, wave: true })
    .shape,
  /** Optional, unique in the file. */
  ref: BatchRef.optional(),
  /** An entry's ref or a task key. Null or omitted: top level. One level deep, as everywhere. */
  parent: BatchTaskRef.nullable().optional(),
  /** Entries' refs and task keys, de-duplicated. Refs may name later entries. */
  blockedBy: z
    .array(BatchTaskRef)
    .max(MAX_TASK_BLOCKERS, `Use ${MAX_TASK_BLOCKERS} tasks or fewer`)
    .transform((values) => [...new Set(values)])
    .optional(),
  milestone: BatchMilestone.nullable().optional(),
  /** Without `milestone`, only a wave id works: numbers and names count within a milestone. */
  wave: BatchWave.nullable().optional(),
});
export type CreateTasksBatchEntry = z.output<typeof CreateTasksBatchEntry>;

/** POST /tasks/batch, and the file `zamu tasks create --from` reads. */
export const CreateTasksBatchInput = z.strictObject({
  project: ProjectKeyInput,
  tasks: z
    .array(CreateTasksBatchEntry)
    .min(1, 'Add at least one task')
    .max(MAX_BATCH_TASKS, `Create ${MAX_BATCH_TASKS} tasks or fewer at once`),
});
export type CreateTasksBatchInput = z.output<typeof CreateTasksBatchInput>;

/** The tasks created, in the order of the file. */
export const CreateTasksBatchResult = z.object({
  tasks: z.array(
    z.object({
      /** The entry's ref; null when it had none. */
      ref: z.string().nullable(),
      key: TaskKey,
      title: z.string(),
    }),
  ),
});
export type CreateTasksBatchResult = z.output<typeof CreateTasksBatchResult>;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** The problem path of an entry or one of its fields: `tasks[3]`, `tasks[3].parent`. */
export function batchIssuePath(index: number, field?: string): string {
  return field ? `tasks[${index}].${field}` : `tasks[${index}]`;
}

/**
 * The entry (from 0) and field a problem path of a batch names, or null for other paths. `field` is
 * empty when the path names the whole entry.
 */
export function parseBatchIssuePath(path: string): { index: number; field: string } | null {
  const match = /^tasks\[(\d+)\](?:\.(.+))?$/.exec(path);
  return match ? { index: Number(match[1]), field: match[2] ?? '' } : null;
}

// ---------------------------------------------------------------------------
// What the entries say about each other
// ---------------------------------------------------------------------------

/** What a `parent` or `blockedBy` value of a batch points at; null when it is neither. */
export type BatchTaskTarget = { kind: 'entry'; index: number } | { kind: 'task'; key: string };

/** The index of each ref of the batch; the first entry wins when a ref repeats. */
export function batchRefIndexes(tasks: Pick<CreateTasksBatchEntry, 'ref'>[]): Map<string, number> {
  const indexes = new Map<string, number>();
  for (const [index, entry] of tasks.entries()) {
    if (entry.ref !== undefined && !indexes.has(entry.ref)) indexes.set(entry.ref, index);
  }
  return indexes;
}

/** Resolves a `parent` or `blockedBy` value: a ref of the file first, then a task key. */
export function batchTaskTarget(value: string, refs: Map<string, number>): BatchTaskTarget | null {
  const index = refs.get(value);
  if (index !== undefined) return { kind: 'entry', index };
  const key = value.toUpperCase();
  return splitTaskKey(key) ? { kind: 'task', key } : null;
}

/**
 * Everything wrong with how the entries of a parsed batch refer to each other, in file order; empty
 * when nothing is. Needs no server: existing task keys, milestones and waves are the server's to
 * check. Rules: refs are unique and no task key of the project; `parent` and `blockedBy` name a ref
 * of the file or a task key, never the entry itself; a parent has no parent; blockers don't loop;
 * a wave number or name needs a milestone.
 */
export function tasksBatchIssues(batch: CreateTasksBatchInput): ProblemIssue[] {
  const { project, tasks } = batch;
  const refs = batchRefIndexes(tasks);
  const issues: ProblemIssue[] = [];
  const add = (index: number, field: string, message: string) =>
    issues.push({ path: batchIssuePath(index, field), message });
  /** Entry indexes each entry waits on. */
  const waitsOn: number[][] = tasks.map(() => []);

  for (const [index, entry] of tasks.entries()) {
    if (entry.ref !== undefined) {
      const first = refs.get(entry.ref) as number;
      if (first !== index) add(index, 'ref', `The ref ${entry.ref} is used by ${batchIssuePath(first)} too`);
      if (splitTaskKey(entry.ref.toUpperCase())?.projectKey === project) {
        add(index, 'ref', `The ref ${entry.ref} reads as a task key of ${project}. Pick another name`);
      }
    }
    if (entry.parent) {
      const target = batchTaskTarget(entry.parent, refs);
      if (!target) add(index, 'parent', unknownTarget(entry.parent));
      else if (target.kind === 'entry') {
        if (target.index === index) add(index, 'parent', "A task can't be its own parent");
        else if (tasks[target.index]?.parent) {
          add(index, 'parent', `${entry.parent} is a subtask itself. Subtasks go one level deep`);
        }
      }
    }
    for (const value of entry.blockedBy ?? []) {
      const target = batchTaskTarget(value, refs);
      if (!target) add(index, 'blockedBy', unknownTarget(value));
      else if (target.kind === 'entry') {
        if (target.index === index) add(index, 'blockedBy', "A task can't wait on itself");
        else waitsOn[index]?.push(target.index);
      }
    }
    if (entry.wave && !entry.milestone && !WaveId.safeParse(entry.wave).success) {
      add(index, 'wave', 'Name the milestone of the wave too, or use the wave id');
    }
  }
  for (const loop of blockerLoops(waitsOn)) {
    const names = [...loop, loop[0] as number].map((index) => tasks[index]?.ref);
    add(loop[0] as number, 'blockedBy', `These tasks wait on each other: ${names.join(' → ')}`);
  }
  return issues;
}

function unknownTarget(value: string): string {
  return `No task in the file has the ref ${value}, and it is not a task key`;
}

/** Loops among "waits on" links, each once, starting at its first entry in file order. */
function blockerLoops(waitsOn: number[][]): number[][] {
  const loops: number[][] = [];
  const done = new Set<number>();
  const path: number[] = [];
  const visit = (index: number) => {
    if (done.has(index)) return;
    const start = path.indexOf(index);
    if (start >= 0) {
      const loop = path.slice(start);
      const first = loop.indexOf(Math.min(...loop));
      loops.push([...loop.slice(first), ...loop.slice(0, first)]);
      return;
    }
    path.push(index);
    for (const next of waitsOn[index] ?? []) visit(next);
    path.pop();
    done.add(index);
  };
  for (const index of waitsOn.keys()) visit(index);
  return loops;
}
