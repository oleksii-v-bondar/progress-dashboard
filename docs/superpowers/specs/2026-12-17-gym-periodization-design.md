# Gym Periodization — Design

Add a rotating three-week cycle to gym plans: an **Easy** week (light weight, 18–20 reps, no
failure), a **Middle** week (moderate weight, 10–12 reps, technical failure) and a **Hard** week
(heavy weight, 6–8 reps). Builds on the gym tracker
(`2026-11-17-gym-tracker-design.md`).

## Decisions

- **Phase source:** calendar with override. Weeks rotate Easy → Middle → Hard → repeat from a
  cycle start date; the user can set "this week is X" and the cycle continues from there.
- **Scope:** per-plan **Periodization** switch. When on, every exercise follows the phase reps
  except exercises marked **Fixed reps**, which keep their `target_sets × target_reps` and the
  existing suggestion logic.
- **Phase is stamped on each workout** when it starts, so shifting the cycle never relabels
  history.
- **Weights are never auto-adjusted.** The suggested weight is the top weight from the last
  workout of the same phase; the reason text says whether to consider increasing or decreasing.
- **First time in a phase:** weight field left empty; the reason text shows an Epley estimate
  from the latest workout of that exercise in any phase.
- **Fixed parameters:** phase order Easy → Middle → Hard; ranges 18–20 / 10–12 / 6–8; weeks
  start on Monday; sets stay as `target_sets` in every phase. None of these are configurable.

## Behaviour

### Plan editor
- Plan-level **Periodization** switch. Turning it on sets the current week to Easy. Turning it
  off clears `cycle_start`; turning it on again starts a new cycle at Easy this week.
- Per-exercise **Fixed reps** checkbox, shown only while the plan is periodized.

### Plan page (periodized plans only)
- Phase card at the top:
  > **This week: Middle** · 10–12 reps · technical failure
  > Next week: Hard · 6–8 reps
- **Change** select (Easy / Middle / Hard) sets the current week's phase.
- Non-fixed exercise lines show the phase range, e.g. `3 × 10–12`; fixed-reps exercises show
  `3 × 15` as today.

### Workout
- `POST /sessions` stamps the plan's current phase on the new session (`null` if the plan is not
  periodized). Resuming an in-progress session keeps its stamped phase even across a week
  boundary or a phase change.
- Header shows a phase badge (`Easy` / `Middle` / `Hard`) when the session has a phase.
- For non-fixed exercises in a phased session the logger shows `target 18–20 reps`, pre-fills
  the reps field with the top of the range, and shows a goal reminder:
  - Easy: "Light — stop well before failure"
  - Middle: "Work to technical failure (log it as hard)"
  - Hard: "Heavy"
- Fixed-reps exercises show `target N reps` and today's behaviour.

### History
- Session list rows and session detail show the phase badge when the session has a phase.

## Weight suggestion in a phased session

Applies to non-fixed exercises when the session has a phase. Fixed-reps exercises and
non-periodized sessions keep `suggestNextWeight` unchanged, using the last finished session of
the exercise regardless of phase.

**Same-phase history** = this exercise's sets from the most recently finished session with the
same `phase` that logged it (ordered `finished_at DESC, id DESC`).

If same-phase history exists: `weight = max(weight_used)`, and the reason is chosen by checking
decrease first, then increase, else hold:

| Phase | Decrease hint if any set… | Increase hint if every set… | Otherwise |
|---|---|---|---|
| Easy (18–20) | `reps_done < 18`, or effort `hard` / `failed` | `reps_done ≥ 20` and effort `easy` | hold |
| Middle (10–12) | `reps_done < 10` | `reps_done ≥ 12` | hold |
| Hard (6–8) | `reps_done < 6` | `reps_done ≥ 8` | hold |

In Middle and Hard weeks reaching failure is the goal, so a `failed` set only triggers the
decrease hint when it fell below the range (e.g. failing at rep 11 in a Middle week is fine).

Reason texts:
- Decrease: `Last {Phase} week was too heavy for {min}–{max} reps — consider decreasing the weight`
- Increase: `Hit {max} reps on every set last {Phase} week — consider increasing the weight`
- Hold: `Hold — keep working toward {max} reps`

If no same-phase history exists:
- **Any-phase history exists** (latest finished session of this exercise, any phase including
  `null`): `weight = null`. Let `best = max over sets of epley(weight_used, reps_done)`.
  - If the top `weight_used` of that session is `> 0`: estimate
    `round0.5(best / (1 + max/30))` and reason
    `First {Phase} week — about {estimate} kg for {max} reps (from {w} kg × {r})`, where `w × r`
    is the set that produced `best`. Easy appends `; stay well short of failure`.
  - Otherwise (bodyweight / assisted): reason
    `First {Phase} week — pick a weight you can do for {min}–{max} reps`.
- **No history at all:** same as today — `starting_weight` with `Starting weight X kg`, or `null`
  with `Enter a starting weight for this exercise`.

`round0.5(x) = Math.round(x * 2) / 2`.

## Data model

New idempotent migration `database/migrations/add_gym_periodization.sql` (deploy re-runs every
migration file), also appended to `database/init.sql`:

```sql
ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS periodized BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS cycle_start DATE;
ALTER TABLE gym_day_exercises ADD COLUMN IF NOT EXISTS fixed_reps BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_sessions ADD COLUMN IF NOT EXISTS phase TEXT
  CHECK (phase IN ('easy', 'middle', 'hard'));
```

`cycle_start` is the Monday of an Easy week; it is non-null exactly when `periodized` is true.

## Logic (`backend/src/gym/logic.ts`, pure, unit-tested)

- `type Phase = 'easy' | 'middle' | 'hard'`; `PHASE_ORDER: Phase[]`;
  `PHASES: Record<Phase, { min: number; max: number }>`.
- `mondayOf(date: string): string` — dates are `YYYY-MM-DD`, computed in UTC arithmetic on the
  date string (no time-of-day).
- `phaseOn(cycleStart: string, today: string): Phase` —
  `weeks = (mondayOf(today) − cycleStart) / 7 days`; `PHASE_ORDER[((weeks % 3) + 3) % 3]`
  (correct for dates before `cycleStart`).
- `cycleStartFor(phase: Phase, today: string): string` —
  `mondayOf(today) − indexOf(phase) × 7 days`. Invariant: `phaseOn(cycleStartFor(p, t), t) === p`.
- `suggestPhaseWeight({ phase, samePhaseSets, latestSets, startingWeight }): Suggestion` —
  implements the section above.
- `suggestNextWeight` unchanged.

"Today" is the server's local date (`new Date()` formatted `YYYY-MM-DD`), so the week changes at
Monday 00:00 server time. Accepted for a single-user app. node-postgres returns `DATE` columns as
a JS `Date` at local midnight, so routes convert `cycle_start` with the same local formatter
before calling the pure functions.

## API changes

| Method | Path | Change |
|---|---|---|
| GET | `/plans/:id` | add `periodized: boolean`, `current_phase: Phase \| null` |
| PUT | `/plans/:id` | accept `periodized: boolean` (true → `cycle_start = cycleStartFor('easy', today)` unless already periodized; false → `cycle_start = null`) and `current_phase: Phase` (400 unless the plan is or becomes periodized; sets `cycle_start = cycleStartFor(phase, today)`) |
| POST/PUT | `/days/:dayId/exercises`, `/exercises/:exId` | accept `fixed_reps: boolean` |
| GET | `/plans/:id`, `/days/:dayId` | exercises include `fixed_reps` |
| GET | `/plans/:id/export`, POST `/plans/import`, POST `/plans/:id/duplicate` | carry plan `periodized?: boolean` and exercise `fixed_reps?: boolean` (both optional, default false; imported periodized plans start at Easy this week) |
| POST | `/sessions` | stamp `phase`; response includes `phase` (new and existing in-progress session) |
| GET | `/sessions`, `/sessions/active`, `/sessions/:id` | include `phase` |
| GET | `/exercises/:exId/suggestion` | optional `?phase=easy\|middle\|hard`; invalid value → 400. With a phase and a non-fixed exercise → `suggestPhaseWeight`; otherwise `suggestNextWeight` as today |

Shared types: `GymPhase`, `GymPlanTree.periodized` / `current_phase`, `GymExercise.fixed_reps`,
`phase` on `GymSessionRow` / `GymSessionDetail` / the start-session response, and the import
type fields above.

## Frontend

- `frontend/src/pages/gym/phases.ts`: `PHASES` (mirrors the backend ranges, plus labels and goal
  reminders), `PHASE_ORDER`, `nextPhase(p)`, `phaseRange(exercise, phase)` (the phase entry, or
  `null` for fixed-reps / unphased) and `repsLabel(exercise, phase)` (`"10–12"` or `"15"`).
  Pure, unit-tested.
- `GymPlanEditorView`: Periodization switch. `ExerciseEditor`: Fixed reps checkbox.
- `GymPlanView`: phase card with Change select; `describeExercise` uses the phase range for
  non-fixed exercises.
- `GymSessionView` / `ExerciseLogger`: phase badge; passes `phase` to `gymSuggestion`; target
  range, reps pre-fill at `max`, goal reminder.
- `GymHistoryView`, `GymSessionDetailView`: phase badge.

## Error handling

- Invalid `periodized` / `fixed_reps` (non-boolean) or `current_phase` (not a phase) → 400 with a
  message, following the existing route style.
- `current_phase` on a non-periodized plan → 400 `plan is not periodized`.
- Suggestion route with an invalid `phase` query → 400.

## Testing (Vitest)

- `backend/tests/gym-logic.test.ts`: `mondayOf` (Monday, Sunday, year boundary); `phaseOn`
  (same week, Sunday→Monday rollover, multiple cycles, dates before `cycle_start`);
  `cycleStartFor` round-trip for every phase; `suggestPhaseWeight` — every row of the rules
  table for each phase, hold cases, first-time estimate and its rounding, bodyweight/assisted
  fallback, no-history fallback with and without `starting_weight`.
- `backend/tests/gym-validate.test.ts`: `fixed_reps` validation; import with and without
  `periodized` / `fixed_reps`.
- `frontend/tests/phases.test.ts`: `nextPhase`, `phaseRange` and `repsLabel` for fixed and
  phased exercises.

## Out of scope

Configurable ranges or phase order, deload weeks, per-session phase override, editing the phase
of a finished workout, per-phase set counts, client-timezone week boundaries.
