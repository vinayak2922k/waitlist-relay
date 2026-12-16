# ENG-135180 — Class Waitlist SMS Notification Job (Twilio Mock)

**Scope:** Capstone 1 — Architectural Planning & Documentation (No feature/business code).

## Problem Statement

A fitness/class studio currently tracks class waitlists on paper and Excel spreadsheets, leading to lost member entries, out-of-order offers, and double-booked spots. This architecture replaces manual tracking with an auditable PostgreSQL 16 FIFO waitlist queue, a deterministic Twilio Mock SMS notification job state machine, and an OpenAPI 3.1 contract resilient to flaky 3G retries.

---

## Architecture Summary

- **Database (`PostgreSQL 16` + `Flyway`):**
  - 7 normalized tables (`members`, `class_types`, `class_sessions`, `waitlist_entries`, `notification_jobs`, `sms_messages`, `audit_log`) in [V1__init.sql](src/main/resources/db/migration/V1__init.sql) and [V2__indexes.sql](src/main/resources/db/migration/V2__indexes.sql).
  - Enforces E.164 phone uniqueness, `(session_id, member_id)` and `(session_id, position)` uniqueness, status `CHECK` constraints, `ON DELETE` rules, and partial indexes for `FOR UPDATE SKIP LOCKED` dispatching and claim-window expiration sweeping.
- **API Contracts (`OpenAPI 3.1` + `RFC 7807`):**
  - Full specification in [openapi.yaml](openapi.yaml) covering `/sessions`, `/sessions/{id}/waitlist`, `/jobs/notify-next`, `/jobs/{id}`, `/webhooks/twilio-status`, and `/waitlist/{id}/claim`.
  - Shared `ProblemDetails` (`application/problem+json`) across `400`, `404`, `409`, `422`, `429`, and `503`.
  - Required `Idempotency-Key` header for 3G retry safety and deterministic Twilio Mock failure triggers (`0000`, `9999`, `8888`).
- **Architecture Handbook (`/handbook`):**
  - Static HTML/CSS/vanilla JS site in [handbook/](handbook/index.html) using a strictly monochromatic palette (`#0A0A0A`, `#171717`, `#404040`, `#737373`, `#D4D4D4`, `#FAFAFA`), `16px`/`32px` spacing, light/dark toggle, interactive ERD, OpenAPI explorer, Mermaid diagrams, edge-case matrix, and ADRs.

---

## Repository Structure

```text
├── docs/
│   ├── 01-requirements.md
│   ├── 02-erd.md
│   └── 03-api-contracts.md
├── src/main/resources/db/migration/
│   ├── V1__init.sql
│   └── V2__indexes.sql
├── handbook/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── schema-tests/
├── contract-tests/
├── handbook-tests/
├── openapi.yaml
├── PROMPTS.md
└── README.md
```

---

## How to Run Tests & Linting

```bash
# 1. Schema tests (PostgreSQL 16 via PGlite)
cd schema-tests && npm install && npm test

# 2. OpenAPI 3.1 contract tests
cd ../contract-tests && npm install && npm test

# 3. Handbook tests & ESLint
cd ../handbook-tests && npm install && npm test
npx eslint --config eslint.config.mjs ../handbook/app.js handbook.test.js ../schema-tests/schema.test.js ../contract-tests/openapi.test.js
```

---

## Screenshots

> Add captured screenshots of the deployed `/handbook` site before final submission:

- **Light Mode (Desktop):** `docs/screenshots/handbook-light.png` *(pending capture)*
- **Dark Mode (Desktop):** `docs/screenshots/handbook-dark.png` *(pending capture)*
- **Interactive ERD & API Explorer:** `docs/screenshots/handbook-erd-api.png` *(pending capture)*
