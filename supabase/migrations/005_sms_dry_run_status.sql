-- Distinguish intentional test-mode skips from provider failures.
ALTER TABLE sms_broadcast_logs
  DROP CONSTRAINT IF EXISTS sms_broadcast_logs_status_check;

ALTER TABLE sms_broadcast_logs
  ADD CONSTRAINT sms_broadcast_logs_status_check
  CHECK (status IN ('queued', 'submitted', 'delivered', 'failed', 'unknown', 'dry_run'));

UPDATE sms_broadcast_logs
SET status = 'dry_run',
    provider_status = 'DRY_RUN',
    error_code = NULL,
    error_message = NULL,
    updated_at = now()
WHERE status = 'failed'
  AND error_code = 'TEST_MODE_DRY_RUN';

UPDATE sms_broadcasts b
SET failed_count = (
      SELECT count(*)::integer
      FROM sms_broadcast_logs l
      WHERE l.broadcast_id = b.id AND l.status = 'failed'
    ),
    submitted_count = (
      SELECT count(*)::integer
      FROM sms_broadcast_logs l
      WHERE l.broadcast_id = b.id AND l.status = 'submitted'
    ),
    delivered_count = (
      SELECT count(*)::integer
      FROM sms_broadcast_logs l
      WHERE l.broadcast_id = b.id AND l.status = 'delivered'
    ),
    status = CASE
      WHEN b.status = 'completed_with_errors'
        AND NOT EXISTS (
          SELECT 1 FROM sms_broadcast_logs l
          WHERE l.broadcast_id = b.id AND l.status IN ('queued', 'failed')
        )
      THEN 'completed'
      ELSE b.status
    END
WHERE b.mode = 'test'
  AND EXISTS (
    SELECT 1 FROM sms_broadcast_logs l
    WHERE l.broadcast_id = b.id AND l.status = 'dry_run'
  );
