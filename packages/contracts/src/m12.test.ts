// M12 contracts: the priority level of a project in the project shapes, the inputs and the CLI's
// output, and what a client reads from a server that doesn't send it yet. The input of the project
// ranking and its preview.
import { describe, expect, it } from 'vitest';
import { cliOutput } from './cli';
import { Project, ProjectRef } from './entities';
import { CreateProjectInput, GetProjectInput, UpdateProjectInput } from './inputs';
import {
  DEFAULT_PROJECT_PRIORITY,
  PROJECT_PRIORITIES,
  PROJECT_PRIORITY_LABELS,
  projectPriorityFromValue,
  projectPriorityToValue,
} from './primitives';
import { comparePriorityOrder, rankingPreview, SetProjectRankingInput } from './project-ranking';
import { projectFixture, projectId, repositorySettingsFixture } from './testing/fixtures';

describe('project priority', () => {
  it('maps low, normal and high to 0, 1 and 2 and refuses other values', () => {
    expect(PROJECT_PRIORITIES.map(projectPriorityToValue)).toEqual([0, 1, 2]);
    expect([0, 1, 2].map(projectPriorityFromValue)).toEqual(['low', 'normal', 'high']);
    for (const value of [-1, 3, 1.5]) expect(() => projectPriorityFromValue(value)).toThrow(RangeError);
    expect(PROJECT_PRIORITIES.map((priority) => PROJECT_PRIORITY_LABELS[priority])).toEqual([
      'Low',
      'Normal',
      'High',
    ]);
    expect(DEFAULT_PROJECT_PRIORITY).toBe('normal');
  });

  it('is on projects and references, and reads as normal without a position from an older server', () => {
    const ref = { id: projectId, key: 'PAY', name: 'Payments' };
    expect(ProjectRef.parse({ ...ref, priority: 'high' }).priority).toBe('high');
    expect(ProjectRef.parse(ref).priority).toBe('normal');
    expect(ProjectRef.safeParse({ ...ref, priority: 'urgent' }).success).toBe(false);
    expect(Project.parse(projectFixture)).toMatchObject({ priority: 'normal', priorityPosition: null });
    expect(Project.parse({ ...projectFixture, priority: 'low', priorityPosition: 0 })).toMatchObject({
      priority: 'low',
      priorityPosition: 0,
    });
    expect(Project.safeParse({ ...projectFixture, priorityPosition: -1 }).success).toBe(false);
  });

  it('is optional on create and enough for an update on its own', () => {
    expect(CreateProjectInput.parse({ key: 'PAY', name: 'Payments' })).not.toHaveProperty('priority');
    expect(CreateProjectInput.parse({ key: 'PAY', name: 'Payments', priority: 'low' }).priority).toBe('low');
    expect(UpdateProjectInput.parse({ project: 'pay', priority: 'high' })).toEqual({
      project: 'PAY',
      priority: 'high',
    });
    expect(UpdateProjectInput.safeParse({ project: 'PAY', priority: 'urgent' }).success).toBe(false);
    expect(UpdateProjectInput.safeParse({ project: 'PAY', priority: null }).success).toBe(false);
    expect(UpdateProjectInput.safeParse({ project: 'PAY' }).error?.issues[0]?.message).toContain('priority');
    expect(GetProjectInput.parse({ project: 'pay' })).toEqual({ project: 'PAY' });
  });

  it('comes back from zamu projects update, in the shape of zamu projects show', () => {
    const data = { project: { ...projectFixture, priority: 'high' as const }, repository: null };
    const output = cliOutput('projects.update', data as never);
    expect(output.schema).toBe('zamu.v1.projects.update');
    expect(output.data.project.priority).toBe('high');
    expect(
      cliOutput('projects.update', { ...data, repository: repositorySettingsFixture } as never).data
        .repository?.project.priority,
    ).toBe('normal');
  });
});

describe('project ranking', () => {
  it('takes three lists of keys in any case, and refuses a missing list, another one and a repeated key', () => {
    expect(SetProjectRankingInput.parse({ high: ['pay'], normal: [], low: [' OPS '] })).toEqual({
      high: ['PAY'],
      normal: [],
      low: ['OPS'],
    });
    expect(SetProjectRankingInput.safeParse({ high: ['PAY'], normal: [] }).success).toBe(false);
    expect(SetProjectRankingInput.safeParse({ high: [], normal: [], low: [], none: [] }).success).toBe(false);
    const twice = SetProjectRankingInput.safeParse({ high: ['PAY'], normal: ['OPS', 'pay'], low: [] });
    expect(twice.error?.issues).toMatchObject([{ path: ['normal', 1], message: 'PAY is named twice' }]);
  });

  it('sorts the preview by the order across projects, then by tail, and keeps the first rows', () => {
    const task = (projectKey: string, priority: 'none' | 'medium' | 'high', tail: number) => ({
      key: `${projectKey}-${tail}`,
      title: 'Ledger',
      priority,
      projectKey,
      tail,
    });
    const tasks = [
      task('PAY', 'medium', 1),
      task('OPS', 'medium', 2),
      task('GONE', 'high', 3),
      task('OPS', 'none', 4),
      task('WEB', 'high', 5),
      task('WEB', 'medium', 6),
    ];
    const at = (
      key: string,
      priority: 'low' | 'normal' | 'high',
      priorityPosition: number | null = null,
    ) => ({
      key,
      priority,
      priorityPosition,
    });
    const keys = (projects: ReturnType<typeof at>[], limit?: number) =>
      rankingPreview(tasks, projects, limit).map((row) => row.key);
    expect(keys([at('PAY', 'normal'), at('OPS', 'normal'), at('WEB', 'normal')])).toEqual([
      'WEB-5',
      'PAY-1',
      'OPS-2',
      'WEB-6',
      'OPS-4',
    ]);
    expect(keys([at('PAY', 'normal'), at('OPS', 'normal', 0), at('WEB', 'high')], 4)).toEqual([
      'WEB-5',
      'WEB-6',
      'OPS-2',
      'PAY-1',
    ]);
    expect(tasks[0]?.key).toBe('PAY-1');
  });

  it('puts an unranked project after every position', () => {
    const row = { priority: 'medium', projectPriority: 'normal', tail: 1 } as const;
    const unranked = { ...row, projectPosition: null };
    expect(comparePriorityOrder({ ...row, projectPosition: 99, tail: 2 }, unranked)).toBeLessThan(0);
    expect(comparePriorityOrder(unranked, { ...unranked, tail: 2 })).toBeLessThan(0);
  });
});
