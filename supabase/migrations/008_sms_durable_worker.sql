ALTER TABLE sms_broadcasts
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz;

ALTER TABLE sms_broadcast_logs
  DROP CONSTRAINT IF EXISTS sms_broadcast_logs_status_check;

ALTER TABLE sms_broadcast_logs
  ADD CONSTRAINT sms_broadcast_logs_status_check
  CHECK (status IN (
    'queued', 'claimed', 'sending', 'submitted', 'delivered', 'failed',
    'unknown', 'dry_run', 'skipped', 'cancelled'
  ));

ALTER TABLE sms_broadcast_logs
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS worker_id text,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempt_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;

DROP FUNCTION IF EXISTS claim_sms_chunk(bigint, integer);

DROP POLICY IF EXISTS "staff only" ON sms_broadcasts;
DROP POLICY IF EXISTS "staff only" ON sms_broadcast_logs;
DROP POLICY IF EXISTS "staff read" ON sms_broadcasts;
DROP POLICY IF EXISTS "staff read" ON sms_broadcast_logs;
CREATE POLICY "staff read" ON sms_broadcasts
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "staff read" ON sms_broadcast_logs
  FOR SELECT TO authenticated USING (true);
REVOKE INSERT, UPDATE, DELETE ON sms_broadcasts, sms_broadcast_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON sms_broadcasts, sms_broadcast_logs TO authenticated;

CREATE INDEX IF NOT EXISTS sms_broadcast_logs_claim_queue_idx
  ON sms_broadcast_logs (broadcast_id, id)
  WHERE status IN ('queued', 'claimed', 'sending');

CREATE TABLE IF NOT EXISTS sms_worker_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  next_send_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO sms_worker_state (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS sms_worker_send_leases (
  lease_token uuid PRIMARY KEY,
  broadcast_log_id bigint NOT NULL UNIQUE REFERENCES sms_broadcast_logs(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

ALTER TABLE sms_worker_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_worker_send_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sms_worker_state, sms_worker_send_leases FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION create_sms_broadcast_atomic(
  p_created_by uuid,
  p_name text,
  p_body text,
  p_audience jsonb,
  p_sender_id text,
  p_mode text,
  p_total_recipients integer,
  p_estimated_segments integer,
  p_estimated_cost_ngn numeric,
  p_idempotency_key text,
  p_recipients jsonb
)
RETURNS TABLE(
  broadcast_id bigint,
  total_recipients integer,
  estimated_segments integer,
  estimated_cost_ngn numeric,
  mode text,
  status text,
  reused boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := p_created_by;
  v_broadcast sms_broadcasts%ROWTYPE;
  v_id bigint;
  v_log_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'broadcast creator is required';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('test', 'live')
     OR p_total_recipients IS NULL OR p_total_recipients < 1 OR p_total_recipients > 5000
     OR p_estimated_segments IS NULL OR p_estimated_segments < 0
     OR p_estimated_cost_ngn IS NULL OR p_estimated_cost_ngn < 0
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) < 8 OR length(p_idempotency_key) > 100
     OR p_body IS NULL OR length(p_body) < 1 OR length(p_body) > 918
     OR p_audience IS NULL OR jsonb_typeof(p_audience) <> 'object'
     OR p_sender_id IS NULL OR p_sender_id !~ '^([A-Za-z0-9]{1,11}|[0-9]{1,14})$'
     OR (p_name IS NOT NULL AND length(p_name) > 100)
     OR p_recipients IS NULL OR jsonb_typeof(p_recipients) <> 'array'
     OR jsonb_array_length(p_recipients) <> p_total_recipients THEN
    RAISE EXCEPTION 'invalid SMS broadcast payload';
  END IF;

  INSERT INTO sms_broadcasts (
    created_by, name, body, audience, sender_id, mode, status,
    total_recipients, estimated_segments, estimated_cost_ngn, idempotency_key
  ) VALUES (
    v_user_id, p_name, p_body, p_audience, p_sender_id, p_mode, 'draft',
    p_total_recipients, p_estimated_segments, p_estimated_cost_ngn, p_idempotency_key
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT * INTO v_broadcast
    FROM sms_broadcasts
    WHERE idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF NOT FOUND
       OR v_broadcast.created_by IS DISTINCT FROM v_user_id
       OR v_broadcast.body IS DISTINCT FROM p_body
       OR v_broadcast.audience IS DISTINCT FROM p_audience
       OR v_broadcast.sender_id IS DISTINCT FROM p_sender_id
       OR v_broadcast.mode IS DISTINCT FROM p_mode THEN
      RAISE EXCEPTION 'idempotency key belongs to a different SMS broadcast';
    END IF;

    SELECT count(*)::integer INTO v_log_count
    FROM sms_broadcast_logs
    WHERE sms_broadcast_logs.broadcast_id = v_broadcast.id;
    IF v_log_count <> v_broadcast.total_recipients THEN
      RAISE EXCEPTION 'existing SMS broadcast has incomplete recipient logs';
    END IF;

    IF v_broadcast.status = 'draft' THEN
      UPDATE sms_broadcasts
      SET status = 'queued'
      WHERE id = v_broadcast.id
      RETURNING * INTO v_broadcast;
    END IF;

    RETURN QUERY SELECT
      v_broadcast.id, v_broadcast.total_recipients, v_broadcast.estimated_segments,
      v_broadcast.estimated_cost_ngn, v_broadcast.mode, v_broadcast.status, true;
    RETURN;
  END IF;

  INSERT INTO sms_broadcast_logs (
    broadcast_id, stakeholder_id, recipient_phone, message, status, segments
  )
  SELECT
    v_id, recipient.stakeholder_id, recipient.recipient_phone,
    recipient.message, 'queued', recipient.segments
  FROM jsonb_to_recordset(p_recipients) AS recipient(
    stakeholder_id bigint,
    recipient_phone text,
    message text,
    segments integer
  );

  GET DIAGNOSTICS v_log_count = ROW_COUNT;
  IF v_log_count <> p_total_recipients THEN
    RAISE EXCEPTION 'SMS recipient log count did not match the broadcast total';
  END IF;

  UPDATE sms_broadcasts
  SET status = 'queued'
  WHERE id = v_id
  RETURNING * INTO v_broadcast;

  RETURN QUERY SELECT
    v_broadcast.id, v_broadcast.total_recipients, v_broadcast.estimated_segments,
    v_broadcast.estimated_cost_ngn, v_broadcast.mode, v_broadcast.status, false;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_sms_broadcast_state(p_broadcast_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cancel_requested boolean;
  v_active boolean;
  v_has_errors boolean;
BEGIN
  SELECT cancel_requested_at IS NOT NULL
    INTO v_cancel_requested
  FROM sms_broadcasts
  WHERE id = p_broadcast_id;

  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM sms_broadcast_logs WHERE broadcast_id = p_broadcast_id
  ) THEN
    RETURN;
  END IF;

  SELECT
    bool_or(status IN ('queued', 'claimed', 'sending')),
    bool_or(status IN ('failed', 'unknown', 'skipped'))
  INTO v_active, v_has_errors
  FROM sms_broadcast_logs
  WHERE broadcast_id = p_broadcast_id;

  UPDATE sms_broadcasts b
  SET submitted_count = (
        SELECT count(*)::integer FROM sms_broadcast_logs l
        WHERE l.broadcast_id = p_broadcast_id AND l.status = 'submitted'
      ),
      delivered_count = (
        SELECT count(*)::integer FROM sms_broadcast_logs l
        WHERE l.broadcast_id = p_broadcast_id AND l.status = 'delivered'
      ),
      failed_count = (
        SELECT count(*)::integer FROM sms_broadcast_logs l
        WHERE l.broadcast_id = p_broadcast_id AND l.status = 'failed'
      ),
      status = CASE
        WHEN v_cancel_requested AND NOT EXISTS (
          SELECT 1 FROM sms_broadcast_logs l
          WHERE l.broadcast_id = p_broadcast_id AND l.status = 'sending'
        ) THEN 'cancelled'
        WHEN v_active THEN CASE
          WHEN EXISTS (
            SELECT 1 FROM sms_broadcast_logs l
            WHERE l.broadcast_id = p_broadcast_id AND l.status = 'sending'
          ) THEN 'sending'
          ELSE 'queued'
        END
        WHEN v_has_errors THEN 'completed_with_errors'
        ELSE 'completed'
      END,
      completed_at = CASE
        WHEN v_active OR (v_cancel_requested AND EXISTS (
          SELECT 1 FROM sms_broadcast_logs l
          WHERE l.broadcast_id = p_broadcast_id AND l.status = 'sending'
        )) THEN NULL
        ELSE COALESCE(completed_at, now())
      END
  WHERE b.id = p_broadcast_id;
END;
$$;

UPDATE sms_broadcast_logs
SET status = 'unknown',
    claim_token = NULL,
    worker_id = NULL,
    lease_expires_at = NULL,
    error_code = 'LEGACY_BROWSER_CLAIM_UNKNOWN',
    error_message = 'A prior browser worker claimed this recipient; it was quarantined during durable-worker migration to prevent a duplicate send.',
    updated_at = now()
WHERE status = 'queued'
  AND claimed_at IS NOT NULL;

DO $$
DECLARE
  v_broadcast_id bigint;
BEGIN
  FOR v_broadcast_id IN
    SELECT DISTINCT broadcast_id
    FROM sms_broadcast_logs
    WHERE status = 'unknown'
      AND error_code = 'LEGACY_BROWSER_CLAIM_UNKNOWN'
  LOOP
    PERFORM refresh_sms_broadcast_state(v_broadcast_id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION recover_sms_worker_claims()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_broadcast_id bigint;
BEGIN
  FOR v_broadcast_id IN
    SELECT DISTINCT broadcast_id
    FROM sms_broadcast_logs
    WHERE status IN ('claimed', 'sending')
      AND lease_expires_at <= now()
  LOOP
    PERFORM 1 FROM sms_broadcasts
    WHERE id = v_broadcast_id
    FOR UPDATE;

    UPDATE sms_broadcast_logs
    SET status = 'queued',
        claim_token = NULL,
        worker_id = NULL,
        lease_expires_at = NULL,
        error_code = 'PRE_SEND_LEASE_EXPIRED',
        error_message = 'Worker lease expired before provider submission; safe to retry.',
        updated_at = now()
    WHERE broadcast_id = v_broadcast_id
      AND status = 'claimed'
      AND lease_expires_at <= now();

    UPDATE sms_broadcast_logs
    SET status = 'unknown',
        claim_token = NULL,
        worker_id = NULL,
        lease_expires_at = NULL,
        error_code = 'WORKER_INTERRUPTED_AFTER_SEND_STARTED',
        error_message = 'Worker lease expired after submission began; provider outcome is unknown and was not retried.',
        updated_at = now()
    WHERE broadcast_id = v_broadcast_id
      AND status = 'sending'
      AND lease_expires_at <= now();

    DELETE FROM sms_worker_send_leases s
    WHERE s.broadcast_log_id IN (
      SELECT id FROM sms_broadcast_logs
      WHERE broadcast_id = v_broadcast_id AND status <> 'sending'
    ) OR s.expires_at <= now();

    PERFORM refresh_sms_broadcast_state(v_broadcast_id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION claim_sms_recipient(
  p_worker_id text,
  p_allow_live boolean,
  p_lease_seconds integer
)
RETURNS SETOF sms_broadcast_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_broadcast_id bigint;
  v_log_id bigint;
  v_token uuid;
BEGIN
  IF p_worker_id IS NULL OR length(p_worker_id) < 1 OR length(p_worker_id) > 100
     OR p_lease_seconds < 30 OR p_lease_seconds > 600 THEN
    RAISE EXCEPTION 'invalid SMS worker claim parameters';
  END IF;

  INSERT INTO sms_worker_state (singleton)
  VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  PERFORM 1 FROM sms_worker_state WHERE singleton = true FOR UPDATE;
  PERFORM recover_sms_worker_claims();

  SELECT b.id
  INTO v_broadcast_id
  FROM sms_broadcasts b
  WHERE b.status IN ('queued', 'sending')
    AND b.cancel_requested_at IS NULL
    AND (b.mode = 'test' OR p_allow_live)
    AND EXISTS (
      SELECT 1 FROM sms_broadcast_logs l
      WHERE l.broadcast_id = b.id AND l.status = 'queued'
    )
  ORDER BY b.created_at, b.id
  FOR UPDATE OF b SKIP LOCKED
  LIMIT 1;

  IF v_broadcast_id IS NULL THEN
    RETURN;
  END IF;

  SELECT l.id
  INTO v_log_id
  FROM sms_broadcast_logs l
  WHERE l.broadcast_id = v_broadcast_id AND l.status = 'queued'
  ORDER BY l.id
  FOR UPDATE OF l SKIP LOCKED
  LIMIT 1;

  IF v_log_id IS NULL THEN
    RETURN;
  END IF;

  v_token := gen_random_uuid();
  UPDATE sms_broadcast_logs
  SET status = 'claimed',
      claim_token = v_token,
      worker_id = p_worker_id,
      claimed_at = now(),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  WHERE id = v_log_id;

  UPDATE sms_broadcasts
  SET status = 'sending',
      started_at = COALESCE(started_at, now())
  WHERE id = v_broadcast_id;

  RETURN QUERY SELECT * FROM sms_broadcast_logs WHERE id = v_log_id;
END;
$$;

CREATE OR REPLACE FUNCTION release_sms_recipient_claim(
  p_log_id bigint,
  p_claim_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_broadcast_id bigint;
  v_status text;
  v_token uuid;
BEGIN
  SELECT broadcast_id INTO v_broadcast_id
  FROM sms_broadcast_logs
  WHERE id = p_log_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM sms_broadcasts WHERE id = v_broadcast_id FOR UPDATE;
  SELECT status, claim_token INTO v_status, v_token
  FROM sms_broadcast_logs
  WHERE id = p_log_id
  FOR UPDATE;
  IF NOT FOUND OR v_status <> 'claimed' OR v_token IS DISTINCT FROM p_claim_token THEN
    RETURN false;
  END IF;

  UPDATE sms_broadcast_logs
  SET status = 'queued',
      claim_token = NULL,
      worker_id = NULL,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE id = p_log_id;

  PERFORM refresh_sms_broadcast_state(v_broadcast_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION begin_sms_send(
  p_log_id bigint,
  p_claim_token uuid,
  p_client_reference text,
  p_sends_per_minute integer,
  p_max_concurrent integer,
  p_send_lease_seconds integer
)
RETURNS TABLE(started boolean, wait_ms bigint, error_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_broadcast_id bigint;
  v_status text;
  v_token uuid;
  v_active integer;
  v_wait_ms bigint;
BEGIN
  IF p_sends_per_minute < 1 OR p_sends_per_minute > 600
     OR p_max_concurrent < 1 OR p_max_concurrent > 5
     OR p_send_lease_seconds < 30 OR p_send_lease_seconds > 600
     OR p_client_reference IS NULL OR length(p_client_reference) > 100 THEN
    RAISE EXCEPTION 'invalid SMS rate or lease parameters';
  END IF;

  INSERT INTO sms_worker_state (singleton)
  VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  PERFORM 1 FROM sms_worker_state WHERE singleton = true FOR UPDATE;
  PERFORM recover_sms_worker_claims();

  SELECT broadcast_id INTO v_broadcast_id
  FROM sms_broadcast_logs
  WHERE id = p_log_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0::bigint, 'CLAIM_LOST'::text;
    RETURN;
  END IF;

  PERFORM 1 FROM sms_broadcasts b
  WHERE b.id = v_broadcast_id
    AND b.mode = 'live'
    AND b.cancel_requested_at IS NULL
    AND b.status IN ('queued', 'sending')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0::bigint, 'BROADCAST_CANCELLED_OR_INVALID'::text;
    RETURN;
  END IF;

  SELECT status, claim_token
  INTO v_status, v_token
  FROM sms_broadcast_logs
  WHERE id = p_log_id
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'claimed' OR v_token IS DISTINCT FROM p_claim_token THEN
    RETURN QUERY SELECT false, 0::bigint, 'CLAIM_LOST'::text;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_active
  FROM sms_worker_send_leases
  WHERE expires_at > now();
  IF v_active >= p_max_concurrent THEN
    SELECT GREATEST(1, ceil(extract(epoch FROM (min(expires_at) - now())) * 1000)::bigint)
    INTO v_wait_ms
    FROM sms_worker_send_leases
    WHERE expires_at > now();
    RETURN QUERY SELECT false, COALESCE(v_wait_ms, 1000), 'CONCURRENCY_LIMIT'::text;
    RETURN;
  END IF;

  SELECT GREATEST(0, ceil(extract(epoch FROM (next_send_at - now())) * 1000)::bigint)
  INTO v_wait_ms
  FROM sms_worker_state
  WHERE singleton = true;
  IF v_wait_ms > 0 THEN
    RETURN QUERY SELECT false, v_wait_ms, 'RATE_LIMIT'::text;
    RETURN;
  END IF;

  INSERT INTO sms_worker_send_leases (lease_token, broadcast_log_id, expires_at)
  VALUES (p_claim_token, p_log_id, now() + make_interval(secs => p_send_lease_seconds));

  UPDATE sms_worker_state
  SET next_send_at = now() + make_interval(secs => 60.0 / p_sends_per_minute)
  WHERE singleton = true;

  UPDATE sms_broadcast_logs
  SET status = 'sending',
      client_reference = p_client_reference,
      attempt_started_at = now(),
      attempt_count = attempt_count + 1,
      lease_expires_at = now() + make_interval(secs => p_send_lease_seconds),
      updated_at = now()
  WHERE id = p_log_id;

  RETURN QUERY SELECT true, 0::bigint, NULL::text;
END;
$$;

CREATE OR REPLACE FUNCTION finish_sms_recipient(
  p_log_id bigint,
  p_claim_token uuid,
  p_status text,
  p_provider_status text,
  p_error_code text,
  p_error_message text,
  p_backoff_seconds integer DEFAULT 0
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_broadcast_id bigint;
  v_current_status text;
  v_current_token uuid;
BEGIN
  IF p_status NOT IN ('submitted', 'failed', 'unknown', 'dry_run', 'skipped') THEN
    RAISE EXCEPTION 'invalid SMS recipient completion status';
  END IF;

  INSERT INTO sms_worker_state (singleton)
  VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  PERFORM 1 FROM sms_worker_state WHERE singleton = true FOR UPDATE;

  SELECT broadcast_id INTO v_broadcast_id
  FROM sms_broadcast_logs
  WHERE id = p_log_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM sms_broadcasts WHERE id = v_broadcast_id FOR UPDATE;
  SELECT status, claim_token
  INTO v_current_status, v_current_token
  FROM sms_broadcast_logs
  WHERE id = p_log_id
  FOR UPDATE;

  IF NOT FOUND OR v_current_token IS DISTINCT FROM p_claim_token
     OR (v_current_status = 'claimed' AND p_status NOT IN ('dry_run', 'skipped'))
     OR (v_current_status = 'sending' AND p_status NOT IN ('submitted', 'failed', 'unknown')) THEN
    RETURN false;
  END IF;
  UPDATE sms_broadcast_logs
  SET status = p_status,
      provider_status = p_provider_status,
      error_code = p_error_code,
      error_message = p_error_message,
      submitted_at = CASE WHEN p_status = 'submitted' THEN now() ELSE submitted_at END,
      claim_token = NULL,
      worker_id = NULL,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE id = p_log_id;

  DELETE FROM sms_worker_send_leases WHERE lease_token = p_claim_token;
  IF p_backoff_seconds > 0 THEN
    UPDATE sms_worker_state
    SET next_send_at = GREATEST(
      next_send_at,
      now() + make_interval(secs => LEAST(p_backoff_seconds, 3600))
    )
    WHERE singleton = true;
  END IF;

  PERFORM refresh_sms_broadcast_state(v_broadcast_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION cancel_sms_broadcast(p_broadcast_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT status INTO v_status
  FROM sms_broadcasts
  WHERE id = p_broadcast_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_status IN ('completed', 'completed_with_errors', 'failed', 'cancelled', 'submitted') THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM sms_broadcast_logs WHERE broadcast_id = p_broadcast_id
  ) THEN
    UPDATE sms_broadcasts
    SET status = 'cancelled',
        cancel_requested_at = COALESCE(cancel_requested_at, now()),
        completed_at = COALESCE(completed_at, now())
    WHERE id = p_broadcast_id;
    RETURN true;
  END IF;

  UPDATE sms_broadcasts
  SET cancel_requested_at = COALESCE(cancel_requested_at, now())
  WHERE id = p_broadcast_id;

  UPDATE sms_broadcast_logs
  SET status = 'cancelled',
      claim_token = NULL,
      worker_id = NULL,
      lease_expires_at = NULL,
      error_code = 'CANCELLED',
      error_message = 'Cancelled before provider submission.',
      updated_at = now()
  WHERE broadcast_id = p_broadcast_id
    AND status IN ('queued', 'claimed');

  PERFORM refresh_sms_broadcast_state(p_broadcast_id);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION refresh_sms_broadcast_state(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION recover_sms_worker_claims() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION create_sms_broadcast_atomic(uuid, text, text, jsonb, text, text, integer, integer, numeric, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_sms_recipient(text, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION release_sms_recipient_claim(bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION begin_sms_send(bigint, uuid, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finish_sms_recipient(bigint, uuid, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION cancel_sms_broadcast(bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION claim_sms_recipient(text, boolean, integer) TO service_role;
GRANT EXECUTE ON FUNCTION create_sms_broadcast_atomic(uuid, text, text, jsonb, text, text, integer, integer, numeric, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION release_sms_recipient_claim(bigint, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION begin_sms_send(bigint, uuid, text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION finish_sms_recipient(bigint, uuid, text, text, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION cancel_sms_broadcast(bigint) TO authenticated;
