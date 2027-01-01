import type { RankedProject } from '@zamu/contracts';
import { SetProjectRankingInput } from '@zamu/contracts';
import { describe, expect, it } from 'vitest';
import { canDrop, dropRanking, type LadderTarget, LOW_LINE, ladderRows, NORMAL_LINE } from './ranking';
import { frameProjects, projectsOf } from './ranking.testing';

// What a drop on Settings › Projects sends: a level that gained a project or changed its order is ranked as
// shown, and every other level is sent with exactly the projects it had ranked.

const before = (id: string): LadderTarget => ({ id, position: 'before' });
const after = (id: string): LadderTarget => ({ id, position: 'after' });

function drop(id: string, target: LadderTarget, projects: readonly RankedProject[] = frameProjects) {
  const result = dropRanking(projects, id, target);
  if (!result) throw new Error('The drop changes nothing');
  // The server refuses a project named twice.
  expect(SetProjectRankingInput.safeParse(result.input).success).toBe(true);
  return result;
}

const SAVED = { high: ['HBR', 'PAY'], normal: ['ATL', 'CLI'], low: ['OPS', 'LAB'] };

const summary = (projects: readonly RankedProject[]) =>
  projects.map(({ key, priority, priorityPosition }) => `${key} ${priority} ${priorityPosition ?? '-'}`);

describe('dropRanking', () => {
  it('moves a project inside its level and leaves the other levels as they were', () => {
    const { input, crossed, place } = drop('PAY', before('HBR'));
    expect(input).toEqual({ ...SAVED, high: ['PAY', 'HBR'] });
    expect(crossed).toEqual([]);
    expect(place).toBe('above Harbor');
  });

  it('moves a project across a line: its new level is ranked, the old one only loses it', () => {
    const { input, crossed, projects } = drop('ATL', after('PAY'));
    expect(input).toEqual({ ...SAVED, high: ['HBR', 'PAY', 'ATL'], normal: ['CLI'] });
    expect(crossed).toEqual(['ATL']);
    expect(summary(projects)).toEqual([
      'HBR high 0',
      'PAY high 1',
      'ATL high 2',
      'CLI normal 0',
      'DOC normal -',
      'LHT normal -',
      'WEB normal -',
      'OPS low 0',
      'LAB low 1',
    ]);
  });

  it('ranks every project of a level with unranked ones, as shown', () => {
    const inside = { ...SAVED, normal: ['WEB', 'ATL', 'CLI', 'DOC', 'LHT'] };
    expect(drop('WEB', before('ATL')).input).toEqual(inside);
    const gained = { ...SAVED, high: ['HBR'], normal: ['ATL', 'CLI', 'DOC', 'PAY', 'LHT', 'WEB'] };
    expect(drop('PAY', before('LHT')).input).toEqual(gained);
  });

  it('moves the Normal line down: High gains what it passes, Normal keeps its unranked projects', () => {
    const { input, crossed, place } = drop(NORMAL_LINE, after('CLI'));
    expect(input).toEqual({ ...SAVED, high: ['HBR', 'PAY', 'ATL', 'CLI'], normal: [] });
    expect(crossed).toEqual(['ATL', 'CLI']);
    expect(place).toBe('above Docs site');
  });

  it('moves the Normal line up: Normal gains a project on top and is ranked', () => {
    const { input, crossed } = drop(NORMAL_LINE, before('PAY'));
    expect(input).toEqual({ ...SAVED, high: ['HBR'], normal: ['PAY', 'ATL', 'CLI', 'DOC', 'LHT', 'WEB'] });
    expect(crossed).toEqual(['PAY']);
  });

  it('moves the Low line up and down', () => {
    expect(drop(LOW_LINE, before('WEB'))).toMatchObject({
      input: { ...SAVED, low: ['WEB', 'OPS', 'LAB'] },
      place: 'above Marketing site',
    });
    expect(drop(LOW_LINE, after('LAB'))).toMatchObject({
      input: { ...SAVED, normal: ['ATL', 'CLI', 'DOC', 'LHT', 'WEB', 'OPS', 'LAB'], low: [] },
      place: 'below Experiments',
    });
  });

  it('fills an empty level', () => {
    const fresh = projectsOf([
      ['ATL', 'Atlas', 'normal', null],
      ['CLI', 'CLI', 'normal', null],
    ]);
    expect(drop('CLI', before(NORMAL_LINE), fresh)).toMatchObject({
      input: { high: ['CLI'], normal: [], low: [] },
      place: 'to High',
    });
    expect(drop('ATL', after(LOW_LINE), fresh).input).toEqual({ high: [], normal: [], low: ['ATL'] });
    const level = drop('ATL', after(LOW_LINE), fresh).projects;
    expect(summary(level)).toEqual(['CLI normal -', 'ATL low 0']);
  });

  it('keeps what a level had when it only loses a project', () => {
    // An unranked one leaves: the ranked ones stay, the other unranked ones stay unranked.
    expect(drop('DOC', after('LAB')).input).toEqual({ ...SAVED, low: ['OPS', 'LAB', 'DOC'] });
    // A ranked one leaves.
    expect(drop('CLI', before('OPS')).input).toEqual({
      ...SAVED,
      normal: ['ATL'],
      low: ['CLI', 'OPS', 'LAB'],
    });
  });

  it('is nothing in the row’s own place', () => {
    for (const place of [before('PAY'), after('PAY'), after('HBR'), before(NORMAL_LINE)]) {
      expect(dropRanking(frameProjects, 'PAY', place)).toBeNull();
    }
    expect(dropRanking(frameProjects, 'GONE', before('PAY'))).toBeNull();
    expect(dropRanking(frameProjects, 'PAY', before('GONE'))).toBeNull();
  });
});

describe('canDrop', () => {
  it('keeps the Normal line above the Low line', () => {
    expect(canDrop(frameProjects, NORMAL_LINE, before(LOW_LINE))).toBe(true);
    expect(canDrop(frameProjects, NORMAL_LINE, after(LOW_LINE))).toBe(false);
    expect(canDrop(frameProjects, NORMAL_LINE, after('LAB'))).toBe(false);
    expect(canDrop(frameProjects, LOW_LINE, after(NORMAL_LINE))).toBe(true);
    expect(canDrop(frameProjects, LOW_LINE, before('HBR'))).toBe(false);
    expect(dropRanking(frameProjects, NORMAL_LINE, after('OPS'))).toBeNull();
  });

  it('takes one of the two names of the row’s own place', () => {
    expect(canDrop(frameProjects, 'PAY', after('PAY'))).toBe(true);
    expect(canDrop(frameProjects, 'PAY', before('PAY'))).toBe(false);
    expect(canDrop(frameProjects, 'PAY', after('HBR'))).toBe(false);
  });
});

describe('ladderRows', () => {
  it('counts the ranked projects down the whole list and puts one note above the unranked ones', () => {
    const rows = ladderRows(frameProjects);
    expect(rows.map((row) => (row.kind === 'line' ? row.id : row.number))).toEqual([
      1,
      2,
      NORMAL_LINE,
      3,
      4,
      null,
      null,
      null,
      LOW_LINE,
      5,
      6,
    ]);
    expect(rows.filter((row) => row.kind === 'project' && row.startsUnranked).map((row) => row.id)).toEqual([
      'DOC',
    ]);
  });

  it('names the empty levels on the line next to them', () => {
    expect(ladderRows([])).toMatchObject([
      { id: NORMAL_LINE, emptyAbove: 'high' },
      { id: LOW_LINE, emptyAbove: 'normal', emptyBelow: 'low' },
    ]);
  });
});
