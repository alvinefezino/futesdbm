-- Store the SmartSMS msgid value separately from a provider-returned message ID.
ALTER TABLE sms_broadcast_logs
  ADD COLUMN IF NOT EXISTS client_reference text;

CREATE UNIQUE INDEX IF NOT EXISTS sms_broadcast_logs_client_reference_key
  ON sms_broadcast_logs (client_reference)
  WHERE client_reference IS NOT NULL;

-- Keep direct authenticated RPC callers within the same maximum as the action.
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
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  )
  RETURNING l.*;
END;
$$;

REVOKE ALL ON FUNCTION claim_sms_chunk(bigint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_sms_chunk(bigint, integer) TO authenticated;
