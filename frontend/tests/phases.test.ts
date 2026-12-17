import { describe, expect, it } from 'vitest';
import { nextPhase, phaseRange, repsLabel } from '../src/pages/gym/phases';

describe('phases', () => {
  it('cycles easy → middle → hard → easy', () => {
    expect([nextPhase('easy'), nextPhase('middle'), nextPhase('hard')]).toEqual(['middle', 'hard', 'easy']);
  });

  it('uses the phase range only for non-fixed exercises in a phased session', () => {
    expect(phaseRange({ fixed_reps: false }, 'middle')).toMatchObject({ min: 10, max: 12 });
    expect(phaseRange({ fixed_reps: true }, 'middle')).toBeNull();
    expect(phaseRange({ fixed_reps: false }, null)).toBeNull();
  });

  it('labels reps as the phase range or the fixed target', () => {
    expect(repsLabel({ fixed_reps: false, target_reps: 15 }, 'easy')).toBe('18–20');
    expect(repsLabel({ fixed_reps: true, target_reps: 15 }, 'easy')).toBe('15');
    expect(repsLabel({ fixed_reps: false, target_reps: 15 }, null)).toBe('15');
  });
});
