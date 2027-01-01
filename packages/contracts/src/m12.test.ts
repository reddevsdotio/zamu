// M12 contracts: the priority level of a project in the project shapes, the inputs and the CLI's
// output, and what a client reads from a server that doesn't send it yet.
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
