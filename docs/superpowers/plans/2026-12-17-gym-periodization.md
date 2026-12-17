# Gym Periodization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rotate periodized gym plans through Easy (18–20) → Middle (10–12) → Hard (6–8) weeks, with phase-aware rep targets and weight hints.

**Architecture:** The plan stores `periodized` + `cycle_start` (Monday of an Easy week); the current phase is derived from the calendar by pure functions in `backend/src/gym/logic.ts`. Each workout stamps its phase at start, and the suggestion route looks up same-phase history. The frontend mirrors the phase ranges in `pages/gym/phases.ts` for display.

**Tech Stack:** Express + Knex (Postgres), React + TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-gym-periodization-design.md`

## Global Constraints

- Phase ranges: Easy 18–20, Middle 10–12, Hard 6–8. Order Easy → Middle → Hard → repeat. Weeks start Monday.
- Weights are never auto-adjusted; only the reason text hints at a direction.
- Migrations must be idempotent (`IF NOT EXISTS`): deploy re-runs every file in `database/migrations/`.
- Dates passed to pure logic are `YYYY-MM-DD` strings; node-postgres returns `DATE` as a local-midnight `Date`, convert with `dateStr`.
- Follow existing route style: `res.status(400).json({ error: '...' })`, `ah(...)` wrappers, `notFound(res)`.
- Backend tests: `cd backend && npx vitest run`; frontend tests: `cd frontend && npx vitest run`; typechecks: `cd backend && npx tsc --noEmit -p .`, `cd frontend && npx tsc`.

---

### Task 1: Phase calendar logic

**Files:**
- Modify: `backend/src/gym/logic.ts` (append after `Suggestion`)
- Test: `backend/tests/gym-logic.test.ts`

**Interfaces:**
- Produces: `type Phase = 'easy' | 'middle' | 'hard'`, `PHASE_ORDER: Phase[]`, `PHASES: Record<Phase, { label: string; min: number; max: number }>`, `isPhase(v: unknown): v is Phase`, `mondayOf(date: string): string`, `phaseOn(cycleStart: string, today: string): Phase`, `cycleStartFor(phase: Phase, today: string): string`.

- [ ] **Step 1: Write the failing tests** — append to `backend/tests/gym-logic.test.ts` and extend the import to `import { suggestNextWeight, computeTrend, epley, mondayOf, phaseOn, cycleStartFor, PHASE_ORDER } from '../src/gym/logic';`

```ts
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
```

- [ ] **Step 2: Run to verify failure** — `cd backend && npx vitest run tests/gym-logic.test.ts` → FAIL (`mondayOf is not a function`).

- [ ] **Step 3: Implement** — insert into `backend/src/gym/logic.ts` after `export interface Suggestion ...`:

```ts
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
```

- [ ] **Step 4: Run to verify pass** — `cd backend && npx vitest run tests/gym-logic.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git add backend/src/gym/logic.ts backend/tests/gym-logic.test.ts && git commit -m "feat(gym): phase calendar for periodization"`

---

### Task 2: Phase-aware weight suggestion

**Files:**
- Modify: `backend/src/gym/logic.ts` (append after `suggestNextWeight`)
- Test: `backend/tests/gym-logic.test.ts`

**Interfaces:**
- Consumes: `Phase`, `PHASES` (Task 1), existing `PastSet`, `Suggestion`, `epley`, `suggestNextWeight`.
- Produces: `interface PhaseSuggestInput { phase: Phase; samePhaseSets: PastSet[] | null; latestSets: PastSet[] | null; startingWeight: number | null }`, `suggestPhaseWeight(input: PhaseSuggestInput): Suggestion`.

- [ ] **Step 1: Write the failing tests** — extend the import with `suggestPhaseWeight, type PastSet, type Effort` and append:

```ts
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
```

- [ ] **Step 2: Run to verify failure** — `cd backend && npx vitest run tests/gym-logic.test.ts` → FAIL (`suggestPhaseWeight is not a function`).

- [ ] **Step 3: Implement** — insert after `suggestNextWeight` in `backend/src/gym/logic.ts`:

```ts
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
```

(`epley` is a function declaration further down the file, so it is hoisted.)

- [ ] **Step 4: Run to verify pass** — `cd backend && npx vitest run tests/gym-logic.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git add backend/src/gym/logic.ts backend/tests/gym-logic.test.ts && git commit -m "feat(gym): phase-aware weight hint"`

---

### Task 3: Schema and validation

**Files:**
- Create: `database/migrations/add_gym_periodization.sql`
- Modify: `database/init.sql` (append), `backend/src/gym/validate.ts`
- Test: `backend/tests/gym-validate.test.ts`

**Interfaces:**
- Produces: `ExerciseImport.fixed_reps?: boolean`, `PlanImport.periodized?: boolean`; `validateExerciseFields` accepts `fixed_reps`; `validatePlanImport` returns `plan.periodized: boolean`.

- [ ] **Step 1: Write the failing tests** — append inside `backend/tests/gym-validate.test.ts`:

```ts
describe('periodization fields', () => {
  it('accepts fixed_reps as a boolean only', () => {
    expect(validateExerciseFields({ fixed_reps: true }, true)).toEqual({ errors: [], fields: { fixed_reps: true } });
    expect(validateExerciseFields({ fixed_reps: 'yes' }, true).errors).toEqual(['fixed_reps must be a boolean']);
  });

  it('imports periodized and fixed_reps, defaulting periodized to false', () => {
    const r = validatePlanImport({ name: 'P', periodized: true, days: [{ name: 'A', exercises: [
      { exercise_name: 'Bench', target_sets: 3, target_reps: 8, fixed_reps: true },
      { exercise_name: 'Row', target_sets: 3, target_reps: 8 },
    ] }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.periodized).toBe(true);
    expect(r.plan.days[0].exercises.map((e) => e.fixed_reps)).toEqual([true, undefined]);
    const old = validatePlanImport({ name: 'Old', days: [] });
    expect(old.ok && old.plan.periodized).toBe(false);
  });

  it('rejects a non-boolean periodized', () => {
    expect(validatePlanImport({ name: 'P', periodized: 'yes', days: [] }))
      .toEqual({ ok: false, details: ['periodized must be a boolean'] });
  });
});
```

- [ ] **Step 2: Run to verify failure** — `cd backend && npx vitest run tests/gym-validate.test.ts` → FAIL.

- [ ] **Step 3: Implement validation** in `backend/src/gym/validate.ts`:
  - In `ExerciseImport` add `fixed_reps?: boolean;`
  - Change `PlanImport` to `export interface PlanImport { name: string; periodized?: boolean; days: DayImport[]; }`
  - In `validateExerciseFields`, after the `starting_weight` check add:
    ```ts
    check('fixed_reps', false, (v) => typeof v === 'boolean', 'must be a boolean');
    ```
  - In `validatePlanImport`, after the `name` check add:
    ```ts
    if (body.periodized !== undefined && typeof body.periodized !== 'boolean') details.push('periodized must be a boolean');
    ```
    and change the final return to
    ```ts
    return { ok: true, plan: { name: (body.name as string).trim(), periodized: body.periodized === true, days } };
    ```

- [ ] **Step 4: Migration** — create `database/migrations/add_gym_periodization.sql` and append the same SQL to `database/init.sql`:

```sql
ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS periodized BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS cycle_start DATE;
ALTER TABLE gym_day_exercises ADD COLUMN IF NOT EXISTS fixed_reps BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_sessions ADD COLUMN IF NOT EXISTS phase TEXT CHECK (phase IN ('easy', 'middle', 'hard'));
```

- [ ] **Step 5: Run to verify pass** — `cd backend && npx vitest run` → all PASS.

- [ ] **Step 6: Commit** — `git add database backend/src/gym/validate.ts backend/tests/gym-validate.test.ts && git commit -m "feat(gym): periodization schema and validation"`

---

### Task 4: Backend routes and shared types

**Files:**
- Modify: `backend/src/routes/gym/util.ts`, `backend/src/routes/gym/plans.ts`, `backend/src/routes/gym/sessions.ts`, `shared/types.ts`

**Interfaces:**
- Consumes: Task 1–3 exports.
- Produces (HTTP): plan tree `periodized`, `current_phase`; exercises `fixed_reps`; `PUT /plans/:id` accepts `periodized`, `current_phase`; sessions carry `phase`; `GET /exercises/:exId/suggestion?phase=`.
- Produces (types): `GymPhase`, `GymExercise.fixed_reps`, `GymPlanTree.periodized/current_phase`, `GymSessionRow.phase`, `GymSessionDetail.phase`, `GymPlanImport.periodized?`.

- [ ] **Step 1: util.ts** — add `import { Phase, phaseOn } from '../../gym/logic';` and append:

```ts
/** YYYY-MM-DD in the server's local timezone. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// node-postgres returns DATE columns as a Date at local midnight.
export const dateStr = (v: Date | string): string => (typeof v === 'string' ? v.slice(0, 10) : localDate(v));

export function currentPhase(plan: { periodized: boolean; cycle_start: Date | string | null }): Phase | null {
  return plan.periodized && plan.cycle_start ? phaseOn(dateStr(plan.cycle_start), localDate()) : null;
}
```

- [ ] **Step 2: plans.ts**
  - Imports: `import { cycleStartFor, isPhase, PHASE_ORDER } from '../../gym/logic';` and add `currentPhase, localDate` to the `./util` import.
  - `EX_COLS`: append `'fixed_reps'`.
  - `loadPlanTree` return object: after `is_active` add
    ```ts
    periodized: plan.periodized as boolean,
    current_phase: currentPhase(plan),
    ```
  - `treeToImport`: add `periodized: tree.periodized,` after `name`, and `fixed_reps: e.fixed_reps,` after `extra_segments: e.extra_segments,`.
  - `insertPlanTree`: plan insert becomes
    ```ts
    const [{ id }] = await trx('gym_plans')
      .insert({ name: plan.name, periodized: !!plan.periodized, cycle_start: plan.periodized ? cycleStartFor('easy', localDate()) : null })
      .returning('id');
    ```
    and each exercise row adds `fixed_reps: !!e.fixed_reps,`.
  - Replace the `PUT /plans/:id` handler with:
    ```ts
    router.put('/plans/:id', ah(async (req, res) => {
      const { id } = req.params;
      const { name, is_active, periodized, current_phase } = req.body ?? {};
      if (name !== undefined && !isNonEmptyStr(name)) return res.status(400).json({ error: 'name must be a non-empty string' });
      if (is_active !== undefined && typeof is_active !== 'boolean') return res.status(400).json({ error: 'is_active must be a boolean' });
      if (periodized !== undefined && typeof periodized !== 'boolean') return res.status(400).json({ error: 'periodized must be a boolean' });
      if (current_phase !== undefined && !isPhase(current_phase)) {
        return res.status(400).json({ error: `current_phase must be one of ${PHASE_ORDER.join(', ')}` });
      }
      const plan = await livePlan(id);
      if (!plan) return notFound(res);
      if (current_phase !== undefined && !(periodized ?? plan.periodized)) return res.status(400).json({ error: 'plan is not periodized' });
      const today = localDate();
      const patch: Record<string, unknown> = {};
      if (name !== undefined) patch.name = name.trim();
      if (is_active !== undefined) patch.is_active = is_active;
      if (periodized !== undefined && periodized !== plan.periodized) {
        patch.periodized = periodized;
        patch.cycle_start = periodized ? cycleStartFor('easy', today) : null;
      }
      if (current_phase !== undefined) patch.cycle_start = cycleStartFor(current_phase, today);
      await db.transaction(async (trx) => {
        if (is_active === true) await trx('gym_plans').whereNot({ id }).update({ is_active: false });
        if (Object.keys(patch).length) await trx('gym_plans').where({ id }).update(patch);
      });
      res.json({ id });
    }));
    ```

- [ ] **Step 3: sessions.ts**
  - Imports: `import { computeTrend, isPhase, PastSet, Phase, PHASE_ORDER, suggestNextWeight, suggestPhaseWeight } from '../../gym/logic';` and add `currentPhase` to the `./util` import.
  - `sessionRows`: add `'s.phase'` after `'s.finished_at'`.
  - Replace the `POST /sessions` handler body after the uuid check with:
    ```ts
    const day = await findLiveDay(dayId);
    if (!day) return notFound(res);
    const existing = await db('gym_sessions').where({ plan_day_id: dayId }).whereNull('finished_at')
      .orderBy('started_at', 'desc').first('id', 'started_at', 'phase');
    if (existing) return res.json(existing);
    const plan = await db('gym_plans').where({ id: day.plan_id }).first('periodized', 'cycle_start');
    const [created] = await db('gym_sessions')
      .insert({ plan_day_id: dayId, phase: plan ? currentPhase(plan) : null })
      .returning(['id', 'started_at', 'phase']);
    res.status(201).json(created);
    ```
  - Replace the suggestion route with:
    ```ts
    async function lastSessionSets(exId: string, phase?: Phase): Promise<PastSet[]> {
      const q = db('gym_set_logs as l')
        .join('gym_sessions as s', 's.id', 'l.session_id')
        .where('l.day_exercise_id', exId)
        .whereNotNull('s.finished_at');
      if (phase) q.where('s.phase', phase);
      const last = await q.orderBy([{ column: 's.finished_at', order: 'desc' }, { column: 's.id', order: 'desc' }]).first('s.id');
      if (!last) return [];
      const sets = await db('gym_set_logs').where({ session_id: last.id, day_exercise_id: exId }).select('weight_used', 'reps_done', 'effort');
      return sets.map((s: any) => ({ ...s, weight_used: Number(s.weight_used) }));
    }

    router.get('/exercises/:exId/suggestion', ah(async (req, res) => {
      const { phase } = req.query;
      if (phase !== undefined && !isPhase(phase)) return res.status(400).json({ error: `phase must be one of ${PHASE_ORDER.join(', ')}` });
      const ex = await findLiveExercise(req.params.exId);
      if (!ex) return notFound(res);
      const startingWeight = toNum(ex.starting_weight);
      if (phase && !ex.fixed_reps) {
        const samePhaseSets = await lastSessionSets(ex.id, phase);
        const latestSets = samePhaseSets.length ? null : await lastSessionSets(ex.id);
        return res.json(suggestPhaseWeight({ phase, samePhaseSets, latestSets, startingWeight }));
      }
      res.json(suggestNextWeight({ lastSets: await lastSessionSets(ex.id), targetReps: ex.target_reps, startingWeight }));
    }));
    ```

- [ ] **Step 4: shared/types.ts**
  - After `GymEffort`: `export type GymPhase = 'easy' | 'middle' | 'hard';`
  - `GymExercise`: add `fixed_reps: boolean;`
  - `export interface GymPlanTree extends GymPlan { periodized: boolean; current_phase: GymPhase | null; days: GymDay[]; }`
  - `GymPlanImport`: add `periodized?: boolean;` after `name`.
  - `GymSessionRow` and `GymSessionDetail`: add `phase: GymPhase | null;` after `finished_at`.

- [ ] **Step 5: Verify** — `cd backend && npx tsc --noEmit -p . && npx vitest run` → no type errors, all tests PASS.

- [ ] **Step 6: Commit** — `git add backend/src/routes/gym shared/types.ts && git commit -m "feat(gym): periodization API"`

---

### Task 5: Frontend phase helpers and API client

**Files:**
- Create: `frontend/src/pages/gym/phases.ts`, `frontend/tests/phases.test.ts`
- Modify: `frontend/src/api/client.ts`

**Interfaces:**
- Produces: `PHASES: Record<GymPhase, { label; min; max; goal }>`, `PHASE_ORDER`, `nextPhase(p)`, `phaseRange(ex: Pick<GymExercise,'fixed_reps'>, phase: GymPhase | null)`, `repsLabel(ex: Pick<GymExercise,'fixed_reps'|'target_reps'>, phase: GymPhase | null): string`; `api.gymUpdatePlan` accepts `periodized`, `current_phase`; `api.gymStartSession` returns `phase`; `api.gymSuggestion(exId, phase?)`.

- [ ] **Step 1: Write the failing test** — `frontend/tests/phases.test.ts`:

```ts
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
```

- [ ] **Step 2: Run to verify failure** — `cd frontend && npx vitest run tests/phases.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement** — `frontend/src/pages/gym/phases.ts`:

```ts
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
```

- [ ] **Step 4: API client** — in `frontend/src/api/client.ts` add `GymPhase` to the `@shared/types` import and change:

```ts
  gymUpdatePlan: (id: string, data: { name?: string; is_active?: boolean; periodized?: boolean; current_phase?: GymPhase }) =>
    request<{ id: string }>(`/gym/plans/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
```
```ts
  gymStartSession: (dayId: string) =>
    request<{ id: string; started_at: string; phase: GymPhase | null }>('/gym/sessions', { method: 'POST', body: JSON.stringify({ plan_day_id: dayId }) }),
```
```ts
  gymSuggestion: (exId: string, phase?: GymPhase | null) =>
    request<GymSuggestion>(`/gym/exercises/${exId}/suggestion${phase ? `?phase=${phase}` : ''}`),
```

- [ ] **Step 5: Run to verify pass** — `cd frontend && npx vitest run` → PASS.

- [ ] **Step 6: Commit** — `git add frontend/src/pages/gym/phases.ts frontend/tests/phases.test.ts frontend/src/api/client.ts && git commit -m "feat(gym): frontend phase helpers"`

---

### Task 6: Plan editor and plan page

**Files:**
- Modify: `frontend/src/pages/gym/GymPlanEditorView.tsx`, `frontend/src/pages/gym/ExerciseEditor.tsx`, `frontend/src/pages/gym/GymPlanView.tsx`

**Interfaces:**
- Consumes: Task 5 helpers and client; `GymPlanTree.periodized/current_phase`, `GymExercise.fixed_reps`.

- [ ] **Step 1: Plan editor switch** — in `GymPlanEditorView.tsx`, directly after `{saveError && ...}` add:

```tsx
      <label className="gym-check">
        <input
          type="checkbox"
          checked={plan.periodized}
          onChange={(e) => save(() => api.gymUpdatePlan(plan.id, { periodized: e.target.checked }))}
        />
        Periodization: weekly Easy 18–20 → Middle 10–12 → Hard 6–8 reps (starts with Easy this week)
      </label>
```
and pass the flag to each exercise editor: `<ExerciseEditor key={ex.id} ex={ex} periodized={plan.periodized} onSave={save} onNavigate={onNavigate} />`.

- [ ] **Step 2: Fixed reps checkbox** — in `ExerciseEditor.tsx` change the signature to
`export function ExerciseEditor({ ex, periodized, onSave, onNavigate }: { ex: GymExercise; periodized: boolean; onSave: Save; onNavigate: Navigate })`
and after the `gym-grid-2` div add:

```tsx
      {periodized && (
        <label className="gym-check">
          <input type="checkbox" checked={ex.fixed_reps} onChange={(e) => update({ fixed_reps: e.target.checked })} />
          Fixed reps (ignore the weekly phase)
        </label>
      )}
```

- [ ] **Step 3: Plan page** — in `GymPlanView.tsx`:
  - Imports: `import type { GymExercise, GymPhase } from '@shared/types';` and `import { nextPhase, PHASE_ORDER, PHASES, repsLabel } from './phases';`
  - `describeExercise(ex: GymExercise, phase: GymPhase | null = null)` with first line `const parts = [`${ex.target_sets} × ${repsLabel(ex, phase)}`];`
  - Use it as `describeExercise(ex, plan.current_phase)`.
  - After `{actionError && ...}` add:

```tsx
      {plan.current_phase && (() => {
        const cur = PHASES[plan.current_phase];
        const next = PHASES[nextPhase(plan.current_phase)];
        return (
          <div className="gym-card">
            <div className="gym-row gym-row--between gym-wrap">
              <div>
                <div className="gym-subtitle">This week: {cur.label}</div>
                <div className="gym-muted">{cur.min}–{cur.max} reps · {cur.goal}</div>
                <div className="gym-muted">Next week: {next.label} · {next.min}–{next.max} reps</div>
              </div>
              <label className="gym-field" style={{ width: 'auto' }}>
                Change
                <select
                  value={plan.current_phase}
                  disabled={busy}
                  onChange={(e) => {
                    const p = e.target.value as GymPhase;
                    act(async () => { await api.gymUpdatePlan(plan.id, { current_phase: p }); await reload(); });
                  }}
                >
                  {PHASE_ORDER.map((p) => <option key={p} value={p}>{PHASES[p].label}</option>)}
                </select>
              </label>
            </div>
          </div>
        );
      })()}
```

- [ ] **Step 4: Verify** — `cd frontend && npx tsc` → no errors.

- [ ] **Step 5: Commit** — `git add frontend/src/pages/gym && git commit -m "feat(gym): periodization switch and phase card"`

---

### Task 7: Workout runner and history

**Files:**
- Modify: `frontend/src/pages/gym/GymSessionView.tsx`, `frontend/src/pages/gym/ExerciseLogger.tsx`, `frontend/src/pages/gym/GymHistoryView.tsx`, `frontend/src/pages/gym/GymSessionDetailView.tsx`

**Interfaces:**
- Consumes: Task 5 helpers and client; `phase` on session responses.

- [ ] **Step 1: Session view**
  - Imports: add `GymPhase` to the type import; `import { PHASES } from './phases';`
  - `interface Loaded { day: GymDayDetail; sessionId: string; phase: GymPhase | null; sets: GymSetLog[]; }`
  - In the start effect: `const { id, phase } = await api.gymStartSession(dayId);` and `setLoaded({ day, sessionId: id, phase, sets: session.sets });`
  - Suggestion: `const phase = loaded?.phase ?? null;` above it, then
    ```ts
    const suggestion = useAsync(
      async () => (exId ? { exId, ...(await api.gymSuggestion(exId, phase)) } : null),
      [exId, phase],
    );
    ```
  - Header: after the superset badge add `{loaded.phase && <span className="gym-badge gym-badge--accent">{PHASES[loaded.phase].label} week</span>}`
  - `<ExerciseLogger ... phase={loaded.phase} ... />`

- [ ] **Step 2: Logger**
  - Imports: add `GymPhase` to the type import; `import { phaseRange, repsLabel } from './phases';`
  - Props: add `phase` to the destructuring and `phase: GymPhase | null;` to the prop type.
  - Before the `useState` calls: `const range = phaseRange(exercise, phase);`
  - `const [reps, setReps] = useState(String(range ? range.max : exercise.target_reps));`
  - Header text: `Set {setNumber}/{exercise.target_sets} · target {repsLabel(exercise, phase)} reps`
  - Before `<div>💡 {reason}</div>` add `{range && <div className="gym-muted">{range.goal}</div>}`

- [ ] **Step 3: History** — in `GymHistoryView.tsx` import `{ PHASES } from './phases'` and change the name line to:

```tsx
            <div style={{ fontWeight: 500 }}>
              {s.day_name}
              {s.phase && <span className="gym-badge" style={{ marginLeft: 8 }}>{PHASES[s.phase].label}</span>}
            </div>
```

- [ ] **Step 4: Session detail** — in `GymSessionDetailView.tsx` import `{ PHASES } from './phases'` and wrap the title:

```tsx
        <div className="gym-row">
          <h2 className="gym-title">{session.day_name}</h2>
          {session.phase && <span className="gym-badge">{PHASES[session.phase].label}</span>}
        </div>
```

- [ ] **Step 5: Verify** — `cd frontend && npx tsc && npx vitest run && npm run build` → no errors, tests PASS, build succeeds. Then `cd backend && npx tsc --noEmit -p . && npx vitest run`.

- [ ] **Step 6: Commit** — `git add frontend/src/pages/gym && git commit -m "feat(gym): phase targets in workout runner and history"`
