# ENG-135180 — Database Schema & Entity-Relationship Diagram

**Database:** PostgreSQL 16  
**Migrations:** [V1__init.sql](file:///c:/Users/VINAYAK%20SHARMA/OneDrive/Desktop/Prodesk%20IT/Prodesk%20Project%203/src/main/resources/db/migration/V1__init.sql), [V2__indexes.sql](file:///c:/Users/VINAYAK%20SHARMA/OneDrive/Desktop/Prodesk%20IT/Prodesk%20Project%203/src/main/resources/db/migration/V2__indexes.sql)  
**Schema Tests:** [schema.test.js](file:///c:/Users/VINAYAK%20SHARMA/OneDrive/Desktop/Prodesk%20IT/Prodesk%20Project%203/schema-tests/schema.test.js) (7/7 passing)

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    class_types ||--o{ class_sessions : "schedules"
    class_sessions ||--o{ waitlist_entries : "queues"
    members ||--o{ waitlist_entries : "joins"
    waitlist_entries ||--o{ notification_jobs : "triggers"
    notification_jobs ||--o{ sms_messages : "dispatches"

    members {
        uuid id PK
        varchar full_name
        varchar phone_e164 UK
        timestamptz created_at
    }

    class_types {
        uuid id PK
        varchar name UK
        integer duration_minutes
        timestamptz created_at
    }

    class_sessions {
        uuid id PK
        uuid class_type_id FK
        integer capacity
        integer enrolled_count
        timestamptz starts_at
        timestamptz created_at
    }

    waitlist_entries {
        uuid id PK
        uuid session_id FK
        uuid member_id FK
        integer position
        varchar status
        timestamptz joined_at
    }

    notification_jobs {
        uuid id PK
        uuid entry_id FK
        varchar status
        integer attempts
        timestamptz next_retry_at
        timestamptz claim_expires_at
        varchar idempotency_key UK
        timestamptz created_at
        timestamptz updated_at
    }

    sms_messages {
        uuid id PK
        uuid job_id FK
        varchar provider_sid UK
        varchar to_e164
        text body
        varchar status
        varchar error_code
        timestamptz created_at
    }

    audit_log {
        uuid id PK
        varchar entity_type
        uuid entity_id
        varchar action
        jsonb payload
        timestamptz created_at
    }
```

---

## 2. Data Dictionary

### `members`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `full_name` | `VARCHAR(120)` | NO | — | Member display name |
| `phone_e164` | `VARCHAR(16)` | NO | — | `UNIQUE` (`uq_members_phone_e164`), `CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$')` |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Record creation timestamp |

### `class_types`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `name` | `VARCHAR(120)` | NO | — | `UNIQUE` (`uq_class_types_name`) |
| `duration_minutes` | `INTEGER` | NO | — | `CHECK (duration_minutes > 0)` |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Record creation timestamp |

### `class_sessions`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `class_type_id` | `UUID` | NO | — | `FK -> class_types(id) ON DELETE RESTRICT` |
| `capacity` | `INTEGER` | NO | — | `CHECK (capacity > 0)` |
| `enrolled_count` | `INTEGER` | NO | `0` | `CHECK (enrolled_count >= 0 AND enrolled_count <= capacity)` |
| `starts_at` | `TIMESTAMPTZ` | NO | — | Scheduled class start time |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Record creation timestamp |

### `waitlist_entries`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `session_id` | `UUID` | NO | — | `FK -> class_sessions(id) ON DELETE CASCADE` |
| `member_id` | `UUID` | NO | — | `FK -> members(id) ON DELETE CASCADE` |
| `position` | `INTEGER` | NO | — | `CHECK (position > 0)`, `UNIQUE (session_id, position)` |
| `status` | `VARCHAR(32)` | NO | `'WAITING'` | `CHECK (status IN ('WAITING','NOTIFIED','CONFIRMED','EXPIRED','DECLINED','FAILED_NOTIFICATION','CANCELLED'))` |
| `joined_at` | `TIMESTAMPTZ` | NO | `now()` | Waitlist enrollment timestamp |
| *(composite)* | — | — | — | `UNIQUE (session_id, member_id)` prevents duplicate waitlist joins per session |

### `notification_jobs`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `entry_id` | `UUID` | NO | — | `FK -> waitlist_entries(id) ON DELETE CASCADE` |
| `status` | `VARCHAR(24)` | NO | `'PENDING'` | `CHECK (status IN ('PENDING','SENT','DELIVERED','FAILED','CLAIMED','EXPIRED'))` |
| `attempts` | `INTEGER` | NO | `0` | `CHECK (attempts >= 0)` |
| `next_retry_at` | `TIMESTAMPTZ` | YES | `NULL` | Scheduled time for next retry attempt |
| `claim_expires_at` | `TIMESTAMPTZ` | NO | — | Deadline for member to confirm open spot |
| `idempotency_key` | `VARCHAR(128)` | NO | — | `UNIQUE` (`uq_notification_jobs_idempotency_key`) |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Job creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | NO | `now()` | Last state transition timestamp |

### `sms_messages`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `job_id` | `UUID` | NO | — | `FK -> notification_jobs(id) ON DELETE CASCADE` |
| `provider_sid` | `VARCHAR(64)` | NO | — | `UNIQUE` (`uq_sms_messages_provider_sid`) |
| `to_e164` | `VARCHAR(16)` | NO | — | `CHECK (to_e164 ~ '^\+[1-9][0-9]{1,14}$')` |
| `body` | `TEXT` | NO | — | `CHECK (char_length(body) > 0)` |
| `status` | `VARCHAR(24)` | NO | — | `CHECK (status IN ('QUEUED','SENT','DELIVERED','UNDELIVERED','FAILED'))` |
| `error_code` | `VARCHAR(32)` | YES | `NULL` | Provider error code on failure/undelivered |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Dispatch record timestamp |

### `audit_log`
| Column | Type | Nullable | Default | Constraints & Rules |
|---|---|---|---|---|
| `id` | `UUID` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `entity_type` | `VARCHAR(64)` | NO | — | Target entity category (e.g., `NOTIFICATION_JOB`) |
| `entity_id` | `UUID` | NO | — | Target entity UUID |
| `action` | `VARCHAR(64)` | NO | — | Event name (e.g., `JOB_CREATED`, `SPOT_CLAIMED`) |
| `payload` | `JSONB` | NO | `'{}'::jsonb` | Structured event metadata (no raw PII secrets) |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Event timestamp |

---

## 3. Index Strategy & Justifications

| Index | Table & Columns | Predicate | Justification |
|---|---|---|---|
| `idx_class_sessions_starts_at` | `class_sessions (starts_at)` | — | Accelerates upcoming class schedule queries and dispatcher filtering by session start time. |
| `idx_waitlist_entries_session_status_pos` | `waitlist_entries (session_id, status, position)` | — | Supports fast FIFO lookup of the next `WAITING` member for a given class session. |
| `idx_notification_jobs_pending_retry` | `notification_jobs (status, next_retry_at)` | `WHERE status = 'PENDING'` | Partial index for the retry worker polling due `PENDING` jobs without scanning completed rows. |
| `idx_notification_jobs_active_expiry` | `notification_jobs (claim_expires_at)` | `WHERE status IN ('SENT', 'DELIVERED')` | Partial index for the expiration sweeper to locate expired claim windows efficiently. |
| `idx_notification_jobs_entry_id` | `notification_jobs (entry_id)` | — | Speeds up foreign-key joins and lookups from a waitlist entry to its notification jobs. |
| `idx_sms_messages_job_id` | `sms_messages (job_id)` | — | Speeds up retrieving all SMS dispatch records associated with a notification job. |
| `idx_audit_log_entity` | `audit_log (entity_type, entity_id, created_at DESC)` | — | Enables fast chronological audit trail queries for a specific entity. |
