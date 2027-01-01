import type { RankedProject, RankingPreviewTask } from '@zamu/contracts';
import { describe, expect, it } from 'vitest';
import { dropRanking, type LadderTarget, LOW_LINE, NORMAL_LINE } from './ranking';
import { frameProjects, frameTasks, projectsOf } from './ranking.testing';
import { previewOf } from './ranking-preview';

// The preview of Home on Settings › Projects: its order, the rows a move marks and its sentence.

function moved(
  id: string,
  target: LadderTarget,
  tasks: readonly RankingPreviewTask[] = frameTasks,
  projects: readonly RankedProject[] = frameProjects,
) {
  const drop = dropRanking(projects, id, target);
  if (!drop) throw new Error('The drop changes nothing');
  const { rows, sentence } = previewOf(tasks, projects, { id, drop });
  return {
    keys: rows.map((row) => row.task.key),
    changed: rows.filter((row) => row.changed).map((row) => row.task.key),
    sentence,
  };
}

describe('previewOf', () => {
  it('lists the tasks in Home’s order and says why a High task is on top (frame 01)', () => {
    const { rows, sentence } = previewOf(frameTasks, frameProjects, null);
    expect(rows.map((row) => `${row.task.key} ${row.level}`)).toEqual([
      'HBR-65 High',
      'OPS-41 Low',
      'HBR-30 High',
      'PAY-142 High',
      'HBR-4 High',
      'ATL-12 Normal',
      'CLI-8 Normal',
      'OPS-77 Low',
    ]);
    expect(rows.some((row) => row.changed)).toBe(false);
    expect(sentence).toBe('OPS-41 is marked High, so it rises out of a Low project.');
  });

  it('says that task priority alone sorts while every project ties (frame 05)', () => {
    const fresh = frameProjects.map((project) => ({
      ...project,
      priority: 'normal' as const,
      priorityPosition: null,
    }));
    const { rows, sentence } = previewOf(frameTasks, fresh, null);
    expect(rows.map((row) => row.task.key)).toEqual(frameTasks.map((task) => task.key));
    expect(sentence).toBe('Every project is Normal, so task priority alone sorts the list.');
  });

  it('marks the tasks a line lifts above others (frame 03)', () => {
    expect(moved(NORMAL_LINE, { id: 'DOC', position: 'before' })).toEqual({
      keys: ['HBR-65', 'OPS-41', 'HBR-30', 'PAY-142', 'ATL-12', 'CLI-8', 'HBR-4', 'OPS-77'],
      changed: ['ATL-12', 'CLI-8'],
      sentence: 'With Atlas and CLI in High, ATL-12 and CLI-8 move above HBR-4.',
    });
  });

  it('marks the tasks of a project that moves down', () => {
    expect(moved('HBR', { id: 'LAB', position: 'after' })).toMatchObject({
      changed: ['HBR-30', 'HBR-4'],
      sentence: 'With Harbor in Low, HBR-30 and HBR-4 move below OPS-77.',
    });
  });

  it('names the neighbour for a move inside a level', () => {
    expect(moved('PAY', { id: 'HBR', position: 'before' })).toMatchObject({
      changed: ['PAY-142'],
      sentence: 'With Payments above Harbor, PAY-142 moves above HBR-30.',
    });
  });

  it('says so when a move changes nothing on the viewer’s Home', () => {
    expect(moved(LOW_LINE, { id: 'WEB', position: 'before' })).toMatchObject({
      changed: [],
      sentence: 'With Marketing site in Low, these tasks keep their order.',
    });
  });

  it('says which tasks leave the first eight, and marks the ones that come in', () => {
    const projects = projectsOf([
      ['AAA', 'Alpha', 'high', 0],
      ['BBB', 'Beta', 'normal', 0],
      ['CCC', 'Gamma', 'low', 0],
    ]);
    const of = (projectKey: string, count: number, from: number): RankingPreviewTask[] =>
      Array.from({ length: count }, (_, index) => ({
        key: `${projectKey}-${index + 1}`,
        title: 'Task',
        priority: 'medium',
        projectKey,
        tail: from + index,
      }));
    const tasks = [...of('AAA', 2, 1), ...of('BBB', 6, 10), ...of('CCC', 3, 20)];
    expect(moved('AAA', { id: 'CCC', position: 'after' }, tasks, projects)).toEqual({
      keys: ['BBB-1', 'BBB-2', 'BBB-3', 'BBB-4', 'BBB-5', 'BBB-6', 'CCC-1', 'CCC-2'],
      changed: ['CCC-1', 'CCC-2'],
      sentence: 'With Alpha in Low, AAA-1 and AAA-2 leave the first eight.',
    });
  });

  it('marks tasks that tied before their level was ranked', () => {
    const projects = projectsOf([
      ['AAA', 'Alpha', 'normal', null],
      ['BBB', 'Beta', 'normal', null],
      ['CCC', 'Gamma', 'normal', null],
    ]);
    const tasks: RankingPreviewTask[] = [
      { key: 'BBB-1', title: 'Later', priority: 'low', projectKey: 'BBB', tail: 1 },
      { key: 'AAA-1', title: 'Sooner', priority: 'low', projectKey: 'AAA', tail: 2 },
    ];
    const result = moved('CCC', { id: 'AAA', position: 'before' }, tasks, projects);
    expect(result.keys).toEqual(['AAA-1', 'BBB-1']);
    expect(result.changed).toHaveLength(1);
    expect(result.sentence).toMatch(/^With Gamma above Alpha, \S+ changes place\.$/);
  });

  it('has nothing to show without tasks', () => {
    expect(previewOf([], frameProjects, null).rows).toEqual([]);
  });
});
