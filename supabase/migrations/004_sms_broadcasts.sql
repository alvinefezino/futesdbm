-- Run after 001_init.sql. This migration safely reconciles the checked-in
-- 002/003 changes before adding the separate SMS channel.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'stakeholder_role' AND e.enumlabel = 'dignitary'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'stakeholder_role' AND e.enumlabel = 'prospect'
  ) THEN
    ALTER TYPE stakeholder_role RENAME VALUE 'dignitary' TO 'prospect';
  END IF;
END $$;

ALTER TABLE stakeholders ALTER COLUMN email DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stakeholders_email_key'
      AND conrelid = 'stakeholders'::regclass
  ) THEN
    ALTER TABLE stakeholders ADD CONSTRAINT stakeholders_email_key UNIQUE (email);
  END IF;
END $$;

ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS exclude_inactive boolean NOT NULL DEFAULT true;
ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS audience jsonb;

CREATE INDEX IF NOT EXISTS stakeholders_role_active_idx ON stakeholders (role, active);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'sms_consent_status') THEN
    CREATE TYPE sms_consent_status AS ENUM ('unknown', 'opted_in', 'opted_out');
  END IF;
END $$;

ALTER TABLE stakeholders
  ADD COLUMN IF NOT EXISTS sms_opted_out boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sms_consent_status sms_consent_status NOT NULL DEFAULT 'unknown';

CREATE TABLE IF NOT EXISTS sms_broadcasts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_by uuid REFERENCES auth.users(id),
  name text,
  body text NOT NULL,
  audience jsonb NOT NULL,
  sender_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('test', 'live')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'queued', 'sending', 'submitted', 'completed', 'completed_with_errors', 'failed', 'cancelled')),
  total_recipients integer NOT NULL CHECK (total_recipients >= 0),
  submitted_count integer NOT NULL DEFAULT 0,
  delivered_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  estimated_segments integer NOT NULL DEFAULT 0,
  estimated_cost_ngn numeric(12, 2) NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE (idempotency_key)
);

CREATE TABLE IF NOT EXISTS sms_broadcast_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  broadcast_id bigint NOT NULL REFERENCES sms_broadcasts(id) ON DELETE CASCADE,
  stakeholder_id bigint REFERENCES stakeholders(id) ON DELETE SET NULL,
  recipient_phone text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'submitted', 'delivered', 'failed', 'unknown', 'dry_run')),
  provider_message_id text,
  provider_status text,
  error_code text,
  error_message text,
  segments integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  claimed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broadcast_id, recipient_phone)
);

CREATE INDEX IF NOT EXISTS sms_broadcasts_created_at_idx ON sms_broadcasts (created_at DESC);
CREATE INDEX IF NOT EXISTS sms_broadcast_logs_broadcast_id_idx ON sms_broadcast_logs (broadcast_id);
CREATE INDEX IF NOT EXISTS sms_broadcast_logs_stakeholder_id_idx ON sms_broadcast_logs (stakeholder_id);
CREATE INDEX IF NOT EXISTS sms_broadcast_logs_status_idx ON sms_broadcast_logs (status);
CREATE INDEX IF NOT EXISTS sms_broadcast_logs_provider_message_id_idx ON sms_broadcast_logs (provider_message_id);
CREATE INDEX IF NOT EXISTS sms_broadcast_logs_created_at_idx ON sms_broadcast_logs (created_at DESC);

ALTER TABLE sms_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_broadcast_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff only" ON sms_broadcasts;
CREATE POLICY "staff only" ON sms_broadcasts
  FOR ALL TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "staff only" ON sms_broadcast_logs;
CREATE POLICY "staff only" ON sms_broadcast_logs
  FOR ALL TO authenticated
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION claim_sms_chunk(p_broadcast_id bigint, p_limit integer)
RETURNS SETOF sms_broadcast_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM sms_broadcasts b
    WHERE b.id = p_broadcast_id
      AND b.status IN ('draft', 'queued', 'sending')
  ) THEN
    RETURN;
  END IF;

  UPDATE sms_broadcasts
  SET status = 'sending',
      started_at = COALESCE(started_at, now())
  WHERE id = p_broadcast_id;

  RETURN QUERY
  UPDATE sms_broadcast_logs l
  SET claimed_at = now(),
      claimed_by = auth.uid(),
      updated_at = now()
  WHERE l.id IN (
    SELECT q.id
    FROM sms_broadcast_logs q
    WHERE q.broadcast_id = p_broadcast_id
      AND q.status = 'queued'
      AND q.claimed_at IS NULL
    ORDER BY q.id
    FOR UPDATE SKIP LOCKED
    LIMIT GREATEST(p_limit, 1)
  )
  RETURNING l.*;
END;
$$;

REVOKE ALL ON FUNCTION claim_sms_chunk(bigint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_sms_chunk(bigint, integer) TO authenticated;
