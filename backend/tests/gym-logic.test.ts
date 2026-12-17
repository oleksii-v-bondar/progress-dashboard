import { describe, it, expect } from 'vitest';
import { suggestNextWeight, computeTrend, epley, mondayOf, phaseOn, cycleStartFor, PHASE_ORDER } from '../src/gym/logic';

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
