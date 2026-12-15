# ENG-135180 — API Contracts & Twilio Mock Specification

**OpenAPI Specification:** [openapi.yaml](file:///c:/Users/VINAYAK%20SHARMA/OneDrive/Desktop/Prodesk%20IT/Prodesk%20Project%203/openapi.yaml) (OpenAPI 3.1.0)  
**Contract Tests:** [openapi.test.js](file:///c:/Users/VINAYAK%20SHARMA/OneDrive/Desktop/Prodesk%20IT/Prodesk%20Project%203/contract-tests/openapi.test.js) (6/6 passing)

---

## 1. Sequence Diagram: Spot Opens → SMS → Claim

```mermaid
sequenceDiagram
    autonumber
    participant Client as Studio Staff / Scheduler
    participant API as Waitlist API (Spring Boot 3)
    participant DB as PostgreSQL 16
    participant Twilio as MockTwilioClient
    participant Member as Waitlisted Member

    Client->>API: POST /jobs/notify-next (Idempotency-Key)
    API->>DB: SELECT ... FOR UPDATE SKIP LOCKED (next WAITING entry)
    DB-->>API: WaitlistEntry (#1) + NotificationJob (PENDING)
    API-->>Client: 202 Accepted (NotificationJob: PENDING)

    API->>Twilio: sendSms(toE164, body, callbackUrl)
    Twilio-->>API: 202 Accepted (providerSid, status=SENT)
    API->>DB: Update job -> SENT, insert sms_messages

    Twilio->>API: POST /webhooks/twilio-status (DELIVERED)
    API->>DB: Update job -> DELIVERED, sms_messages -> DELIVERED
    API-->>Twilio: 200 OK (WebhookAck)

    Twilio-->>Member: SMS: "Spot open! Confirm within 15m"
    Member->>API: POST /waitlist/{id}/claim (decision=CONFIRM)
    API->>DB: Verify claim_expires_at >= now(), update job -> CLAIMED, entry -> CONFIRMED
    DB-->>API: Atomic commit (enrolled_count + 1)
    API-->>Member: 200 OK (WaitlistEntry: CONFIRMED)
```

---

## 2. Endpoint Inventory

| Method | Path | Purpose | Idempotency |
|---|---|---|---|
| `GET` | `/sessions` | List scheduled class sessions (paginated, documents empty state) | Safe / Read-only |
| `POST` | `/sessions/{id}/waitlist` | Enroll member on session waitlist in FIFO order | Optional `Idempotency-Key` |
| `GET` | `/sessions/{id}/waitlist` | List waitlist entries for a session (paginated, documents empty state) | Safe / Read-only |
| `DELETE` | `/sessions/{id}/waitlist` | Remove a member from a session waitlist (`?memberId=...`) | Idempotent delete |
| `POST` | `/jobs/notify-next` | Create & queue SMS notification for next `WAITING` member | **Required** `Idempotency-Key` |
| `GET` | `/jobs/{id}` | Inspect notification job status and retry state | Safe / Read-only |
| `POST` | `/webhooks/twilio-status` | Receive Twilio Mock delivery callback (`SENT`/`DELIVERED`/`UNDELIVERED`/`FAILED`) | Deduplicated by `providerSid` + status |
| `POST` | `/waitlist/{id}/claim` | Confirm (`CONFIRM`) or decline (`DECLINE`) an offered spot | Optional `Idempotency-Key` |

---

## 3. Pagination & Empty State Contract

All list endpoints (`GET /sessions`, `GET /sessions/{id}/waitlist`) accept:
- `page` (integer, 1-based, default `1`)
- `pageSize` (integer, `1..100`, default `20`)

Every list response returns:
```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "totalItems": 0,
    "totalPages": 0,
    "hasNext": false
  }
}
```

---

## 4. Error Handling (RFC 7807 Problem Details) & Retry/Backoff Guidance

All `4xx` and `5xx` responses return `Content-Type: application/problem+json` conforming to the shared `ProblemDetails` schema (`type`, `title`, `status`, `detail`, `instance`):

| Status | Meaning | Client Retry Guidance |
|---|---|---|
| `400 Bad Request` | Malformed UUID, invalid query param, or non-E.164 phone number | **Do not retry** — fix input. |
| `404 Not Found` | Session, waitlist entry, or job UUID does not exist | **Do not retry**. |
| `409 Conflict` | Duplicate waitlist join, spot already claimed, or claim window expired | **Do not retry** — refresh state. |
| `422 Unprocessable Entity` | Domain rule violation (e.g., class still has open spots) | **Do not retry**. |
| `429 Too Many Requests` | Rate limit exceeded | **Retry** after `Retry-After` header with jitter. |
| `503 Service Unavailable` | Twilio Mock timeout or transient DB unavailability | **Retry** using the **exact same `Idempotency-Key`**. |

### Flaky 3G Retry Policy
1. **Idempotency Key Reuse:** Generate one UUID v4 `Idempotency-Key` per user action before the first attempt and reuse it on every retry.
2. **Exponential Backoff with Full Jitter:** `delay = random(0, min(16000ms, 500ms * 2^attempt))`, max `4` attempts.
3. **Header Precedence:** If `Retry-After` is present on `429` or `503`, wait at least `Retry-After` seconds before the next attempt.

---

## 5. Twilio Mock Contract

### `MockTwilioClient` Interface Contract (Java 21)

```java
public interface MockTwilioClient {
    TwilioDispatchResult sendSms(SendSmsCommand command);
}

public record SendSmsCommand(
    String toE164,
    String body,
    String statusCallbackUrl,
    String idempotencyKey
) {}

public record TwilioDispatchResult(
    String providerSid,
    String status,      // QUEUED | SENT | FAILED
    String errorCode    // null on success, e.g. "30008" on deterministic failure
) {}
```

### Deterministic Failure Triggers

| Phone Number Suffix | Simulated Behavior | `sms_messages.status` | `errorCode` | Job Outcome |
|---|---|---|---|---|
| Ends in `0000` (e.g. `+15550100000`) | Immediate carrier rejection | `FAILED` | `"30008"` | Job transitions to `FAILED`; spot released to next member. |
| Ends in `9999` (e.g. `+15550109999`) | Gateway timeout / `503 Service Unavailable` | *(no SID issued)* | `"503"` | Job stays `PENDING`, increments `attempts`, schedules `next_retry_at`. |
| Ends in `8888` (e.g. `+15550108888`) | Accepted as `QUEUED`, async webhook `UNDELIVERED` | `UNDELIVERED` | `"30005"` | Webhook transitions job to `FAILED`; spot released to next member. |
| Any other valid E.164 | Accepted as `SENT`, async webhook `DELIVERED` | `DELIVERED` | `null` | Job transitions `SENT -> DELIVERED`; awaits member claim. |

### Webhook Payload Shape (`POST /webhooks/twilio-status`)

```json
{
  "providerSid": "SM00000000000000000000000000000001",
  "toE164": "+15550100101",
  "messageStatus": "DELIVERED",
  "errorCode": null,
  "receivedAt": "2026-12-15T12:00:04Z"
}
```
