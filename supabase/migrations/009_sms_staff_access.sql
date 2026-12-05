DROP POLICY IF EXISTS "staff only" ON sms_broadcasts;
DROP POLICY IF EXISTS "staff only" ON sms_broadcast_logs;
DROP POLICY IF EXISTS "staff read" ON sms_broadcasts;
DROP POLICY IF EXISTS "staff read" ON sms_broadcast_logs;
DROP POLICY IF EXISTS "sms staff read" ON sms_broadcasts;
DROP POLICY IF EXISTS "sms staff read" ON sms_broadcast_logs;

REVOKE ALL ON TABLE sms_broadcasts, sms_broadcast_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE sms_broadcasts, sms_broadcast_logs TO authenticated;

CREATE POLICY "sms staff read" ON sms_broadcasts
  FOR SELECT TO authenticated
  USING (COALESCE(auth.jwt() -> 'app_metadata' ->> 'sms_staff', 'false') = 'true');

CREATE POLICY "sms staff read" ON sms_broadcast_logs
  FOR SELECT TO authenticated
  USING (COALESCE(auth.jwt() -> 'app_metadata' ->> 'sms_staff', 'false') = 'true');

CREATE OR REPLACE FUNCTION cancel_sms_broadcast(p_broadcast_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'sms_staff', 'false') <> 'true' THEN
    RAISE EXCEPTION 'SMS staff authorization required';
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

REVOKE ALL ON FUNCTION cancel_sms_broadcast(bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION cancel_sms_broadcast(bigint) TO authenticated;
