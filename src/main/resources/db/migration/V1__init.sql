-- Flyway Migration V1: Core schema for ENG-135180 Class Waitlist SMS Notification Job

CREATE TABLE members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(120) NOT NULL,
    phone_e164 VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_members_phone_e164 UNIQUE (phone_e164),
    CONSTRAINT chk_members_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$')
);

CREATE TABLE class_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    duration_minutes INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_class_types_name UNIQUE (name),
    CONSTRAINT chk_class_types_duration CHECK (duration_minutes > 0)
);

CREATE TABLE class_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_type_id UUID NOT NULL,
    capacity INTEGER NOT NULL,
    enrolled_count INTEGER NOT NULL DEFAULT 0,
    starts_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_class_sessions_class_type
        FOREIGN KEY (class_type_id) REFERENCES class_types(id) ON DELETE RESTRICT,
    CONSTRAINT chk_class_sessions_capacity CHECK (capacity > 0),
    CONSTRAINT chk_class_sessions_enrolled CHECK (enrolled_count >= 0 AND enrolled_count <= capacity)
);

CREATE TABLE waitlist_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL,
    member_id UUID NOT NULL,
    position INTEGER NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'WAITING',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_waitlist_entries_session
        FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
    CONSTRAINT fk_waitlist_entries_member
        FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
    CONSTRAINT uq_waitlist_entries_session_member UNIQUE (session_id, member_id),
    CONSTRAINT uq_waitlist_entries_session_position UNIQUE (session_id, position),
    CONSTRAINT chk_waitlist_entries_position CHECK (position > 0),
    CONSTRAINT chk_waitlist_entries_status CHECK (
        status IN (
            'WAITING',
            'NOTIFIED',
            'CONFIRMED',
            'EXPIRED',
            'DECLINED',
            'FAILED_NOTIFICATION',
            'CANCELLED'
        )
    )
);

CREATE TABLE notification_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at TIMESTAMPTZ,
    claim_expires_at TIMESTAMPTZ NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_notification_jobs_entry
        FOREIGN KEY (entry_id) REFERENCES waitlist_entries(id) ON DELETE CASCADE,
    CONSTRAINT uq_notification_jobs_idempotency_key UNIQUE (idempotency_key),
    CONSTRAINT chk_notification_jobs_attempts CHECK (attempts >= 0),
    CONSTRAINT chk_notification_jobs_status CHECK (
        status IN ('PENDING', 'SENT', 'DELIVERED', 'FAILED', 'CLAIMED', 'EXPIRED')
    )
);

CREATE TABLE sms_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL,
    provider_sid VARCHAR(64) NOT NULL,
    to_e164 VARCHAR(16) NOT NULL,
    body TEXT NOT NULL,
    status VARCHAR(24) NOT NULL,
    error_code VARCHAR(32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_sms_messages_job
        FOREIGN KEY (job_id) REFERENCES notification_jobs(id) ON DELETE CASCADE,
    CONSTRAINT uq_sms_messages_provider_sid UNIQUE (provider_sid),
    CONSTRAINT chk_sms_messages_to_e164 CHECK (to_e164 ~ '^\+[1-9][0-9]{1,14}$'),
    CONSTRAINT chk_sms_messages_body_nonempty CHECK (char_length(body) > 0),
    CONSTRAINT chk_sms_messages_status CHECK (
        status IN ('QUEUED', 'SENT', 'DELIVERED', 'UNDELIVERED', 'FAILED')
    )
);

CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(64) NOT NULL,
    entity_id UUID NOT NULL,
    action VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
