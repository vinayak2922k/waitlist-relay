-- Flyway Migration V2: Performance & operational indexes with justifications

-- Accelerates upcoming class schedule queries and dispatcher filtering by session start time.
CREATE INDEX idx_class_sessions_starts_at
    ON class_sessions (starts_at);

-- Supports fast FIFO lookup of the next WAITING member for a given class session.
CREATE INDEX idx_waitlist_entries_session_status_pos
    ON waitlist_entries (session_id, status, position);

-- Partial index for the retry worker polling due PENDING jobs without scanning completed rows.
CREATE INDEX idx_notification_jobs_pending_retry
    ON notification_jobs (status, next_retry_at)
    WHERE status = 'PENDING';

-- Partial index for the expiration sweeper to locate expired claim windows efficiently.
CREATE INDEX idx_notification_jobs_active_expiry
    ON notification_jobs (claim_expires_at)
    WHERE status IN ('SENT', 'DELIVERED');

-- Speeds up foreign-key joins and lookups from a waitlist entry to its notification jobs.
CREATE INDEX idx_notification_jobs_entry_id
    ON notification_jobs (entry_id);

-- Speeds up retrieving all SMS dispatch records associated with a notification job.
CREATE INDEX idx_sms_messages_job_id
    ON sms_messages (job_id);

-- Enables fast chronological audit trail queries for a specific entity.
CREATE INDEX idx_audit_log_entity
    ON audit_log (entity_type, entity_id, created_at DESC);
