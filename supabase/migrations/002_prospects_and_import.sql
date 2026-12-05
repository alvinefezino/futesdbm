-- Run after 001_init.sql
-- 1. Categories are now: student, donor, prospect
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'stakeholder_role'
      AND e.enumlabel = 'dignitary'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'stakeholder_role'
      AND e.enumlabel = 'prospect'
  ) THEN
    ALTER TYPE stakeholder_role RENAME VALUE 'dignitary' TO 'prospect';
  END IF;
END $$;

-- 2. Excel lists often have no email, so email becomes optional (but unique when present)
ALTER TABLE stakeholders ALTER COLUMN email DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'stakeholders_email_key'
      AND conrelid = 'stakeholders'::regclass
  ) THEN
    ALTER TABLE stakeholders ADD CONSTRAINT stakeholders_email_key UNIQUE (email);
  END IF;
END $$;

-- 3. Large broadcasts are sent in chunks, so each broadcast remembers its audience filter
ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS exclude_inactive boolean NOT NULL DEFAULT true;

-- 4. Speed up filtering when there are thousands of rows
CREATE INDEX IF NOT EXISTS stakeholders_role_active_idx ON stakeholders (role, active);
