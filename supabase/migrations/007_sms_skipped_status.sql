-- Record recipients who are no longer eligible without treating them as provider failures.
ALTER TABLE sms_broadcast_logs
  DROP CONSTRAINT IF EXISTS sms_broadcast_logs_status_check;

ALTER TABLE sms_broadcast_logs
  ADD CONSTRAINT sms_broadcast_logs_status_check
  CHECK (status IN ('queued', 'submitted', 'delivered', 'failed', 'unknown', 'dry_run', 'skipped'));
