// Test support (imported by *.test.ts(x) only): the nine projects and the eight tasks of the M12 frames.
import type { RankedProject, RankingPreviewTask } from '@zamu/contracts';

type Row = [key: string, name: string, level: RankedProject['priority'], position: number | null];

export const projectsOf = (rows: readonly Row[]): RankedProject[] =>
  rows.map(([key, name, priority, priorityPosition], index) => ({
    id: `00000000-0000-4000-8000-0000000000${String(index + 10)}`,
    key,
    name,
    priority,
    priorityPosition,
    openCount: index + 1,
  }));

/** Frame 01: two High projects, a Normal level with ranked and unranked ones, two Low projects. */
export const frameProjects = projectsOf([
  ['HBR', 'Harbor', 'high', 0],
  ['PAY', 'Payments', 'high', 1],
  ['ATL', 'Atlas', 'normal', 0],
  ['CLI', 'CLI', 'normal', 1],
  ['DOC', 'Docs site', 'normal', null],
  ['LHT', 'Lighthouse', 'normal', null],
  ['WEB', 'Marketing site', 'normal', null],
  ['OPS', 'Platform ops', 'low', 0],
  ['LAB', 'Experiments', 'low', 1],
]);

const task = (
  tail: number,
  key: string,
  priority: RankingPreviewTask['priority'],
  title: string,
): RankingPreviewTask => ({ key, title, priority, projectKey: key.split('-')[0] ?? '', tail });

/** The tasks of frame 01. Their tails are the order of frame 05, where every project ties. */
export const frameTasks: RankingPreviewTask[] = [
  task(1, 'HBR-65', 'urgent', 'Make the marketing site safe to promote'),
  task(2, 'OPS-41', 'high', 'Rate-limit the public status endpoint'),
  task(3, 'HBR-30', 'medium', 'Extend the trend checks to joint accounts'),
  task(4, 'PAY-142', 'medium', 'Retry failed payouts'),
  task(5, 'ATL-12', 'medium', 'Move the importer to the new queue'),
  task(6, 'OPS-77', 'medium', 'Rotate the staging certificates'),
  task(7, 'CLI-8', 'low', 'Shell completions for fish'),
  task(8, 'HBR-4', 'none', 'Balance history and net worth chart'),
];
