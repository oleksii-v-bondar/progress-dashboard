import type { GymExercise, GymPhase } from '@shared/types';

// Rep ranges mirror PHASES in backend/src/gym/logic.ts.
export const PHASES: Record<GymPhase, { label: string; min: number; max: number; goal: string }> = {
  easy: { label: 'Easy', min: 18, max: 20, goal: 'Light — stop well before failure' },
  middle: { label: 'Middle', min: 10, max: 12, goal: 'Work to technical failure (log it as hard)' },
  hard: { label: 'Hard', min: 6, max: 8, goal: 'Heavy' },
};
export const PHASE_ORDER: GymPhase[] = ['easy', 'middle', 'hard'];

export const nextPhase = (p: GymPhase): GymPhase => PHASE_ORDER[(PHASE_ORDER.indexOf(p) + 1) % PHASE_ORDER.length];

/** The phase's range for a periodized exercise, or null when the exercise uses its own target reps. */
export function phaseRange(ex: Pick<GymExercise, 'fixed_reps'>, phase: GymPhase | null) {
  return phase && !ex.fixed_reps ? PHASES[phase] : null;
}

export function repsLabel(ex: Pick<GymExercise, 'fixed_reps' | 'target_reps'>, phase: GymPhase | null): string {
  const range = phaseRange(ex, phase);
  return range ? `${range.min}–${range.max}` : String(ex.target_reps);
}
