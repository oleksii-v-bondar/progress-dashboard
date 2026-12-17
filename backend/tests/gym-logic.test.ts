import { describe, it, expect } from 'vitest';
import {
  suggestNextWeight, suggestPhaseWeight, computeTrend, epley, mondayOf, phaseOn, cycleStartFor, PHASE_ORDER,
  type Effort, type PastSet,
} from '../src/gym/logic';

describe('suggestNextWeight', () => {
  const base = { targetReps: 8, startingWeight: null as number | null };

  it('uses the starting weight when there is no history', () => {
    expect(suggestNextWeight({ ...base, lastSets: null, startingWeight: 40 }))
      .toEqual({ weight: 40, reason: 'Starting weight 40 kg' });
  });

  it('asks for a weight when there is no history and no starting weight', () => {
    expect(suggestNextWeight({ ...base, lastSets: [] }).weight).toBeNull();
  });

  it('keeps the heaviest weight and hints to decrease when any set failed', () => {
    const r = suggestNextWeight({ ...base, lastSets: [
      { weight_used: 50, reps_done: 8, effort: 'ok' },
      { weight_used: 52.5, reps_done: 8, effort: 'failed' },
    ] });
    expect(r.weight).toBe(52.5);
    expect(r.reason).toMatch(/consider decreasing/i);
  });

  it('keeps the weight and hints to decrease when target reps were missed', () => {
    const r = suggestNextWeight({ ...base, lastSets: [{ weight_used: 50, reps_done: 6, effort: 'hard' }] });
    expect(r.weight).toBe(50);
    expect(r.reason).toMatch(/consider decreasing/i);
  });

  it('keeps the weight and hints to increase when every set felt easy', () => {
    const r = suggestNextWeight({ ...base, lastSets: [
      { weight_used: 50, reps_done: 8, effort: 'easy' },
      { weight_used: 50, reps_done: 8, effort: 'easy' },
    ] });
    expect(r.weight).toBe(50);
    expect(r.reason).toMatch(/consider increasing/i);
  });

  it('holds when reps were hit but not every set was easy', () => {
    const r = suggestNextWeight({ ...base, lastSets: [
      { weight_used: 50, reps_done: 8, effort: 'easy' },
      { weight_used: 50, reps_done: 8, effort: 'hard' },
    ] });
    expect(r.weight).toBe(50);
    expect(r.reason).not.toMatch(/consider (de|in)creasing/i);
  });

  it('keeps assisted (negative) weights unchanged', () => {
    const r = suggestNextWeight({ ...base, lastSets: [{ weight_used: -20, reps_done: 8, effort: 'failed' }] });
    expect(r.weight).toBe(-20);
  });
});

describe('computeTrend', () => {
  const s = (date: string, w: number, reps = 5) => ({ date, sets: [{ weight_used: w, reps_done: reps }] });

  it('is insufficient with fewer than two non-empty sessions', () => {
    expect(computeTrend([s('d1', 50), { date: 'd2', sets: [] }])).toMatchObject({ label: 'insufficient', slope: 0 });
  });

  it('detects progression and uses Epley for e1RM', () => {
    const r = computeTrend([s('d1', 50), s('d2', 52.5), s('d3', 55)]);
    expect(r.label).toBe('progressing');
    expect(r.series[0]).toEqual({ date: 'd1', topWeight: 50, bestE1rm: epley(50, 5) });
    expect(epley(50, 5)).toBeCloseTo(58.333, 3);
  });

  it('detects regression', () => {
    expect(computeTrend([s('d1', 55), s('d2', 52.5), s('d3', 50)]).label).toBe('regressing');
  });

  it('is steady when flat', () => {
    expect(computeTrend([s('d1', 50), s('d2', 50)]).label).toBe('steady');
  });

  it('keeps only the last five sessions', () => {
    const r = computeTrend([1, 2, 3, 4, 5, 6, 7].map((i) => s(`d${i}`, 40 + i)));
    expect(r.series).toHaveLength(5);
    expect(r.series[0].date).toBe('d3');
  });
});

describe('phase calendar', () => {
  it('finds the Monday of a week, across a year boundary', () => {
    expect(mondayOf('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(mondayOf('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(mondayOf('2027-01-01')).toBe('2026-12-28'); // Friday
  });

  it('rotates easy → middle → hard by calendar week', () => {
    const start = '2026-12-14';
    expect(phaseOn(start, '2026-12-14')).toBe('easy');
    expect(phaseOn(start, '2026-12-20')).toBe('easy');
    expect(phaseOn(start, '2026-12-21')).toBe('middle');
    expect(phaseOn(start, '2026-12-28')).toBe('hard');
    expect(phaseOn(start, '2027-01-04')).toBe('easy');
  });

  it('handles dates before the cycle start', () => {
    expect(phaseOn('2026-12-14', '2026-12-07')).toBe('hard');
    expect(phaseOn('2026-12-14', '2026-11-30')).toBe('middle');
  });

  it('cycleStartFor makes the given phase current this week', () => {
    expect(cycleStartFor('middle', '2026-12-17')).toBe('2026-12-07');
    for (const today of ['2026-12-14', '2026-12-17', '2026-12-20']) {
      for (const p of PHASE_ORDER) expect(phaseOn(cycleStartFor(p, today), today)).toBe(p);
    }
  });
});

describe('suggestPhaseWeight', () => {
  const set = (weight_used: number, reps_done: number, effort: Effort = 'ok'): PastSet => ({ weight_used, reps_done, effort });
  const none = { samePhaseSets: null, latestSets: null, startingWeight: null };
  const same = (phase: 'easy' | 'middle' | 'hard', sets: PastSet[]) => suggestPhaseWeight({ ...none, phase, samePhaseSets: sets });

  it('keeps the heaviest same-phase weight and ignores other phases', () => {
    const r = suggestPhaseWeight({ ...none, phase: 'easy', samePhaseSets: [set(40, 20, 'easy'), set(42.5, 19)], latestSets: [set(80, 8)] });
    expect(r.weight).toBe(42.5);
  });

  it('easy: decreases below 18 reps or when a set felt hard, increases at 20 easy reps, else holds', () => {
    expect(same('easy', [set(40, 20, 'easy'), set(40, 17, 'easy')]).reason).toMatch(/consider decreasing/);
    expect(same('easy', [set(40, 20, 'hard')]).reason).toMatch(/consider decreasing/);
    expect(same('easy', [set(40, 20, 'failed')]).reason).toMatch(/consider decreasing/);
    expect(same('easy', [set(40, 20, 'easy'), set(40, 21, 'easy')]).reason).toMatch(/consider increasing/);
    expect(same('easy', [set(40, 20, 'ok')]).reason).toBe('Hold — keep working toward 20 reps');
  });

  it('middle: failure inside the range is fine, below 10 decreases, 12 on every set increases', () => {
    expect(same('middle', [set(60, 11, 'failed')]).reason).toBe('Hold — keep working toward 12 reps');
    expect(same('middle', [set(60, 9, 'failed')]).reason)
      .toBe('Last Middle week was too heavy for 10–12 reps — consider decreasing the weight');
    expect(same('middle', [set(60, 12, 'hard'), set(60, 12, 'hard')]).reason)
      .toBe('Hit 12 reps on every set last Middle week — consider increasing the weight');
  });

  it('hard: below 6 decreases, 8 on every set increases, else holds', () => {
    expect(same('hard', [set(80, 5, 'hard')]).reason).toMatch(/consider decreasing/);
    expect(same('hard', [set(80, 8, 'hard'), set(80, 8, 'failed')]).reason).toMatch(/consider increasing/);
    expect(same('hard', [set(80, 7, 'hard')]).reason).toBe('Hold — keep working toward 8 reps');
  });

  it('first time in a phase: empty weight with an Epley estimate from the latest session', () => {
    expect(suggestPhaseWeight({ ...none, phase: 'easy', latestSets: [set(80, 8, 'hard'), set(75, 8)] })).toEqual({
      weight: null,
      reason: 'First Easy week — about 61 kg for 20 reps (from 80 kg × 8); stay well short of failure',
    });
    expect(suggestPhaseWeight({ ...none, phase: 'middle', latestSets: [set(80, 8)] }).reason)
      .toBe('First Middle week — about 72.5 kg for 12 reps (from 80 kg × 8)');
  });

  it('first time in a phase with bodyweight or assisted sets: no estimate', () => {
    expect(suggestPhaseWeight({ ...none, phase: 'hard', latestSets: [set(-20, 8)] }))
      .toEqual({ weight: null, reason: 'First Hard week — pick a weight you can do for 6–8 reps' });
    expect(suggestPhaseWeight({ ...none, phase: 'hard', latestSets: [set(0, 12)] }).weight).toBeNull();
  });

  it('no history at all: falls back to the starting weight', () => {
    expect(suggestPhaseWeight({ ...none, phase: 'easy', startingWeight: 40 }))
      .toEqual({ weight: 40, reason: 'Starting weight 40 kg' });
    expect(suggestPhaseWeight({ ...none, phase: 'easy', samePhaseSets: [], latestSets: [] }))
      .toEqual({ weight: null, reason: 'Enter a starting weight for this exercise' });
  });
});
