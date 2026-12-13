# ENG-135180 — Domain Analysis & Requirements

**Ticket:** `ENG-135180` — Class Waitlist SMS Notification Job (Twilio Mock)  
**Client Context:** Fitness/class studio replacing paper and Excel waitlist tracking (prone to manual entry errors and data loss) with an automated, auditable waitlist and SMS notification workflow.  
**Scope:** Capstone 1 — Domain analysis and architectural planning only.

---

## 1. Agile User Stories & Acceptance Criteria

### User Story 1: Member Joins a Class Waitlist
> **As a** studio member,  
> **I want to** join the waitlist for a full fitness class using my mobile number,  
> **So that** I am automatically queued in first-in, first-out (FIFO) order when a spot becomes available.

#### Acceptance Criteria

- **AC-1.1 — Successful Waitlist Enrollment (Happy Path)**
  - **Given** a scheduled class exists, is at full capacity (`enrolled_count == capacity`), and has waitlist enrollment open,
  - **And** the member provides a valid E.164 phone number (e.g., `+15550100101`) that is not already active on that class's waitlist or roster,
  - **When** the member (or front-desk staff on their behalf) submits a join-waitlist request with an idempotency key,
  - **Then** the system creates a waitlist entry with status `WAITING`, assigns the next monotonic FIFO position for that class, persists the record in PostgreSQL, and returns `201 Created` with the assigned queue position.

- **AC-1.2 — Idempotent Retry on Flaky Connection**
  - **Given** a member submitted a join-waitlist request with `Idempotency-Key: <key>` and the server already processed it,
  - **When** the client retries the exact same request due to a network drop or timeout,
  - **Then** the system does **not** create a duplicate waitlist entry and returns the original response (`201 Created` / stored payload) with the original queue position.

- **AC-1.3 — Class Not Full**
  - **Given** a scheduled class still has available spots (`enrolled_count < capacity`),
  - **When** a member attempts to join the waitlist,
  - **Then** the system rejects the waitlist request (`409 Conflict` or `422 Unprocessable Entity` per API contract) and directs the client to standard class enrollment instead.

---

### User Story 2: Spot Opens & SMS Notification Sent
> **As a** studio operator,  
> **I want** the system to automatically select the next eligible waitlisted member when a spot opens and send them an SMS via the Twilio mock gateway,  
> **So that** open spots are filled promptly without manual phone calls or spreadsheet updates.

#### Acceptance Criteria

- **AC-2.1 — Spot Opens & Notification Job Created**
  - **Given** a class has `enrolled_count < capacity` (e.g., due to a member cancellation) and at least one waitlist entry in `WAITING` status,
  - **And** no other active `PENDING`, `SENT`, or `DELIVERED` notification job currently holds the newly opened spot,
  - **When** the spot-opening event triggers the waitlist dispatcher,
  - **Then** the system atomically selects the lowest-position `WAITING` entry, transitions the waitlist entry to `NOTIFIED`, creates a `NotificationJob` in `PENDING` state with a bounded `claim_expires_at` timestamp (e.g., `now + 15 minutes`), and enqueues/dispatches the SMS.

- **AC-2.2 — SMS Dispatched & Delivery Callback**
  - **Given** a `NotificationJob` is in `PENDING` state,
  - **When** the notification worker calls the Twilio Mock SMS API with the member's E.164 phone number, class details, and claim instructions/token,
  - **Then** upon `202`/`201` acceptance from Twilio Mock, the job transitions to `SENT` and stores the external `provider_message_sid`.
  - **And** when the Twilio Mock webhook reports `delivered`, the job transitions from `SENT` to `DELIVERED` and records `delivered_at`.

---

### User Story 3: Member Confirms or Claim Window Expires, Next Member Notified
> **As a** waitlisted member,  
> **I want to** confirm my spot by replying to the SMS within the claim window, and if I do not confirm in time, have the studio automatically offer the spot to the next person in line,  
> **So that** the process is fair, deterministic, and never leaves a spot stranded.

#### Acceptance Criteria

- **AC-3.1 — Member Confirms Within Claim Window**
  - **Given** a `NotificationJob` is in `SENT` or `DELIVERED` state and `current_time <= claim_expires_at`,
  - **And** the class still has at least one unallocated spot,
  - **When** the member confirms (via inbound SMS reply such as `YES` / `CONFIRM` or confirmation endpoint),
  - **Then** the system atomically transitions the `NotificationJob` to `CLAIMED`, transitions the waitlist entry to `CONFIRMED`, increments the class `enrolled_count` (or converts the held spot to an active enrollment), records `claimed_at`, and sends a confirmation reply.

- **AC-3.2 — Claim Window Expires & Next Member Notified**
  - **Given** a `NotificationJob` is in `SENT` or `DELIVERED` state and `current_time > claim_expires_at` without confirmation,
  - **When** the expiration sweeper job runs,
  - **Then** the system atomically transitions the `NotificationJob` to `EXPIRED`, marks the corresponding waitlist entry as `EXPIRED`, releases the held spot, and immediately triggers the dispatcher to notify the next `WAITING` member in FIFO order (returning to **AC-2.1**).

- **AC-3.3 — Member Declines Explicitly**
  - **Given** a `NotificationJob` is in `SENT` or `DELIVERED` state within the claim window,
  - **When** the member replies `NO` / `DECLINE` (or cancels),
  - **Then** the system marks the waitlist entry as `DECLINED`, closes/expires the active `NotificationJob` (`EXPIRED`), releases the spot, and dispatches a `NotificationJob` to the next `WAITING` member.

---

## 2. Unhappy Paths & Edge Cases

| # | Scenario | Risk / Failure Mode | Required System Behavior |
|---|---|---|---|
| **UH-1** | **Empty Waitlist** | A spot opens in a class, but no `WAITING` entries exist. | Dispatcher performs a no-op, logs an informational audit event (`WAITLIST_EMPTY`), leaves the spot open for general booking, and creates zero `NotificationJob` records. |
| **UH-2** | **Twilio Failure / Timeouts** | Twilio Mock returns `5xx`, `429 Too Many Requests`, network timeout, or webhook reports `undelivered`/`failed`. | Transient errors (`5xx`, timeout, `429`) trigger bounded retries with exponential backoff while keeping job in `PENDING` (or retrying up to `max_attempts`). Terminal provider failures or exhausted retries transition the `NotificationJob` to `FAILED`, release the held spot, mark the waitlist entry appropriately (e.g., `FAILED_NOTIFICATION`), and advance to the next `WAITING` member. |
| **UH-3** | **Duplicate Phone Numbers** | The same phone number attempts to join the same class waitlist twice (or is already enrolled in that class). | Enforce uniqueness on `(class_id, phone_number)` for active waitlist states (`WAITING`, `NOTIFIED`). Reject duplicate joins with `409 Conflict` and a clear error code (`ALREADY_WAITLISTED` or `ALREADY_ENROLLED`) without altering existing queue position. |
| **UH-4** | **Invalid Phone Format (E.164)** | User or staff submits a local, malformed, or non-numeric phone string (e.g., `(555) 010-0101`, `12345`, `abc`). | Reject at API boundary before persistence with `400 Bad Request` (`INVALID_PHONE_FORMAT`). Strict validation against E.164 regex (`^\+[1-9]\d{1,14}$`). |
| **UH-5** | **Member Replies After Claim Window Expires** | Member replies `YES` after `claim_expires_at` has passed and the spot was expired/reassigned. | System checks job state (`EXPIRED`) and timestamp; rejects the claim, does **not** overbook the class, and sends a polite SMS informing the member that the claim window expired and the spot was offered to the next person. |
| **UH-6** | **Spot Taken Twice (Race Condition)** | Two concurrent cancellations/triggers, or a late claim races with the expiration sweeper, or two members attempt to claim the last spot simultaneously. | Prevent double-allocation using PostgreSQL row-level locking (`SELECT ... FOR UPDATE SKIP LOCKED`), optimistic locking (`version` column), and/or a partial unique index ensuring at most one active `PENDING`/`SENT`/`DELIVERED` job per held spot and `enrolled_count <= capacity` enforced transactionally. |
| **UH-7** | **Flaky 3G Client Retries (Idempotency)** | Mobile/front-desk client retries `POST` requests (join waitlist, trigger spot open, confirm) when responses drop over 3G. | Require `Idempotency-Key` header on mutating endpoints and store request hash + response snapshot in an idempotency table; duplicate keys with matching payload return the cached response without side effects; mismatched payload with the same key returns `422`/`409`. Webhook callbacks also deduplicate by `provider_message_sid` + event status. |

---

## 3. Notification Job Lifecycle State Machine

### State Definitions

- **`PENDING`**: Notification job created for a selected waitlisted member and a held spot; awaiting dispatch or retry to Twilio Mock.
- **`SENT`**: Twilio Mock accepted the SMS request and returned a `provider_message_sid`; awaiting delivery receipt or member reply.
- **`DELIVERED`**: Twilio Mock delivery webhook confirmed the SMS reached the carrier/handset; claim window remains active until `claim_expires_at`.
- **`FAILED`**: Terminal delivery/dispatch failure (invalid/unreachable number at carrier, Twilio `4xx` non-retryable error, or retry budget exhausted). Spot is released to the next waitlisted member.
- **`CLAIMED`**: Member confirmed within the claim window (`current_time <= claim_expires_at`); spot is converted to confirmed class enrollment. Terminal state.
- **`EXPIRED`**: Claim window elapsed (`current_time > claim_expires_at`) without confirmation, or member explicitly declined. Spot is released to the next waitlisted member. Terminal state.

### Mermaid State Diagram

```mermaid
stateDiagram-v2
    [*] --> PENDING : Spot opens / Member selected (hold spot)

    PENDING --> SENT : Twilio Mock accepts SMS (201/202)
    PENDING --> PENDING : Transient error / timeout (retry < max_attempts)
    PENDING --> FAILED : Non-retryable error or retries exhausted

    SENT --> DELIVERED : Webhook status = delivered
    SENT --> FAILED : Webhook status = undelivered / failed
    SENT --> CLAIMED : Member confirms within claim window
    SENT --> EXPIRED : Claim window expires or member declines

    DELIVERED --> CLAIMED : Member confirms within claim window
    DELIVERED --> EXPIRED : Claim window expires or member declines

    FAILED --> [*] : Spot released -> notify next WAITING member
    EXPIRED --> [*] : Spot released -> notify next WAITING member
    CLAIMED --> [*] : Enrollment finalized
```
