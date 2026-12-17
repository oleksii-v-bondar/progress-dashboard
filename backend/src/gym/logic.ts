export type Effort = 'easy' | 'ok' | 'hard' | 'failed';
export interface PastSet { reps_done: number; effort: Effort; weight_used: number; }
export interface SuggestInput {
  lastSets: PastSet[] | null;
  targetReps: number;
  startingWeight: number | null;
}
export interface Suggestion { weight: number | null; reason: string; }

export type Phase = 'easy' | 'middle' | 'hard';
export const PHASE_ORDER: Phase[] = ['easy', 'middle', 'hard'];
export const PHASES: Record<Phase, { label: string; min: number; max: number }> = {
  easy: { label: 'Easy', min: 18, max: 20 },
  middle: { label: 'Middle', min: 10, max: 12 },
  hard: { label: 'Hard', min: 6, max: 8 },
};
export const isPhase = (v: unknown): v is Phase => PHASE_ORDER.includes(v as Phase);

// Calendar dates are YYYY-MM-DD strings; arithmetic is done on whole UTC days so DST never matters.
const DAY_MS = 86_400_000;
const toDays = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const fromDays = (days: number) => new Date(days * DAY_MS).toISOString().slice(0, 10);

export function mondayOf(date: string): string {
  const days = toDays(date);
  const sinceMonday = (new Date(days * DAY_MS).getUTCDay() + 6) % 7;
  return fromDays(days - sinceMonday);
}

export function phaseOn(cycleStart: string, today: string): Phase {
  const weeks = Math.round((toDays(mondayOf(today)) - toDays(mondayOf(cycleStart))) / 7);
  return PHASE_ORDER[((weeks % 3) + 3) % 3];
}

export function cycleStartFor(phase: Phase, today: string): string {
  return fromDays(toDays(mondayOf(today)) - PHASE_ORDER.indexOf(phase) * 7);
}

// The suggested weight is always last session's top weight; whether to go up or down is only
// a hint, because the right step size differs per exercise.
export function suggestNextWeight(input: SuggestInput): Suggestion {
  const { lastSets, targetReps, startingWeight } = input;
  if (!lastSets || lastSets.length === 0) {
    if (startingWeight != null) return { weight: startingWeight, reason: `Starting weight ${startingWeight} kg` };
    return { weight: null, reason: 'Enter a starting weight for this exercise' };
  }
  const lastWeight = Math.max(...lastSets.map((s) => s.weight_used));
  const anyFailed = lastSets.some((s) => s.effort === 'failed');
  const missedReps = lastSets.some((s) => s.reps_done < targetReps);
  if (anyFailed || missedReps) {
    return { weight: lastWeight, reason: 'Missed reps / failed a set last time — consider decreasing the weight' };
  }
  if (lastSets.every((s) => s.effort === 'easy')) {
    return { weight: lastWeight, reason: 'Last time felt easy — consider increasing the weight' };
  }
  return { weight: lastWeight, reason: 'Hold — you hit your reps but it was tough' };
}

export interface PhaseSuggestInput {
  phase: Phase;
  samePhaseSets: PastSet[] | null;
  latestSets: PastSet[] | null;
  startingWeight: number | null;
}

const roundHalf = (x: number) => Math.round(x * 2) / 2;

// Double progression inside the phase's rep range. Reaching failure is the goal in Middle and
// Hard weeks, so only Easy weeks treat a hard/failed set as "too heavy".
export function suggestPhaseWeight({ phase, samePhaseSets, latestSets, startingWeight }: PhaseSuggestInput): Suggestion {
  const { label, min, max } = PHASES[phase];
  if (samePhaseSets && samePhaseSets.length > 0) {
    const weight = Math.max(...samePhaseSets.map((s) => s.weight_used));
    const tooHeavy = samePhaseSets.some(
      (s) => s.reps_done < min || (phase === 'easy' && (s.effort === 'hard' || s.effort === 'failed')),
    );
    if (tooHeavy) return { weight, reason: `Last ${label} week was too heavy for ${min}–${max} reps — consider decreasing the weight` };
    const topped = samePhaseSets.every((s) => s.reps_done >= max && (phase !== 'easy' || s.effort === 'easy'));
    if (topped) return { weight, reason: `Hit ${max} reps on every set last ${label} week — consider increasing the weight` };
    return { weight, reason: `Hold — keep working toward ${max} reps` };
  }
  if (latestSets && latestSets.length > 0) {
    if (Math.max(...latestSets.map((s) => s.weight_used)) <= 0) {
      return { weight: null, reason: `First ${label} week — pick a weight you can do for ${min}–${max} reps` };
    }
    const best = latestSets.reduce((a, b) => (epley(b.weight_used, b.reps_done) > epley(a.weight_used, a.reps_done) ? b : a));
    const estimate = roundHalf(epley(best.weight_used, best.reps_done) / (1 + max / 30));
    const tail = phase === 'easy' ? '; stay well short of failure' : '';
    return {
      weight: null,
      reason: `First ${label} week — about ${estimate} kg for ${max} reps (from ${best.weight_used} kg × ${best.reps_done})${tail}`,
    };
  }
  return suggestNextWeight({ lastSets: null, targetReps: max, startingWeight });
}

export interface SessionPoint { date: string; topWeight: number; bestE1rm: number; }
export type TrendLabel = 'progressing' | 'steady' | 'regressing' | 'insufficient';
export interface TrendResult { series: SessionPoint[]; label: TrendLabel; slope: number; }

export function epley(weight: number, reps: number): number {
  return weight * (1 + reps / 30);
}

function leastSquaresSlope(ys: number[]): number {
  const n = ys.length;
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (ys[i] - meanY);
    den += (i - meanX) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export function computeTrend(
  sessions: Array<{ date: string; sets: Array<{ weight_used: number; reps_done: number }> }>,
  window = 5,
): TrendResult {
  const points: SessionPoint[] = sessions
    .filter((s) => s.sets.length > 0)
    .map((s) => ({
      date: s.date,
      topWeight: Math.max(...s.sets.map((x) => x.weight_used)),
      bestE1rm: Math.max(...s.sets.map((x) => epley(x.weight_used, x.reps_done))),
    }));
  const series = points.slice(-window);
  if (series.length < 2) return { series, label: 'insufficient', slope: 0 };
  const slope = leastSquaresSlope(series.map((p) => p.bestE1rm));
  const label: TrendLabel = slope > 0.1 ? 'progressing' : slope < -0.1 ? 'regressing' : 'steady';
  return { series, label, slope };
}
