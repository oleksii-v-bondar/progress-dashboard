ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS periodized BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_plans ADD COLUMN IF NOT EXISTS cycle_start DATE;
ALTER TABLE gym_day_exercises ADD COLUMN IF NOT EXISTS fixed_reps BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gym_sessions ADD COLUMN IF NOT EXISTS phase TEXT CHECK (phase IN ('easy', 'middle', 'hard'));
