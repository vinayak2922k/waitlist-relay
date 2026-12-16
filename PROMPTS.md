# Prompt Log — ENG-135180

Log of prompts used to assist with **logic** (SQL, OpenAPI validation, JS state/sanitization, Vitest suites) and **CSS** (monochromatic layout and dark/light theming) for Capstone 1.

---

## 1. Domain Logic & Notification Job State Machine
- **Purpose:** Define the waitlist FIFO rules, unhappy-path edge cases, and Notification Job state transitions (`PENDING -> SENT -> DELIVERED/FAILED -> CLAIMED/EXPIRED`).
- **Prompt:**
  > Convert ENG-135180 (Class Waitlist SMS Notification Job) into Given/When/Then acceptance criteria, list the 7 unhappy paths (empty waitlist, Twilio timeouts, duplicate phones, invalid E.164, expired claims, race conditions, 3G retries), and model the job lifecycle as a Mermaid stateDiagram in `docs/01-requirements.md`.
- **Output:** `docs/01-requirements.md`
- **Revert & Retry:** None.

---

## 2. Database Schema & Constraint Test Logic (TDD)
- **Purpose:** Write failing Vitest schema assertions first, then implement PostgreSQL 16 Flyway migrations and indexes.
- **Prompt:**
  > Write Vitest tests in `/schema-tests` asserting foreign keys, unique E.164 phone numbers, unique `(session_id, member_id)` and `(session_id, position)`, status CHECK constraints, and default timestamps. After verifying the tests fail, write `V1__init.sql`, `V2__indexes.sql`, and `docs/02-erd.md`.
- **Output:** `schema-tests/schema.test.js`, `src/main/resources/db/migration/V1__init.sql`, `V2__indexes.sql`, `docs/02-erd.md`
- **Revert & Retry:** None.

---

## 3. OpenAPI 3.1 Contract & Validation Logic (TDD)
- **Purpose:** Write failing OpenAPI 3.1 contract tests first, then author `openapi.yaml` with RFC 7807 Problem Details and Twilio Mock rules.
- **Prompt:**
  > Write contract tests validating OpenAPI 3.1, shared RFC 7807 `ProblemDetails` for all errors, examples on every operation, and empty-state list responses. Then author `openapi.yaml` and `docs/03-api-contracts.md` with Twilio Mock deterministic failure triggers and retry/backoff logic.
- **Output:** `contract-tests/openapi.test.js`, `openapi.yaml`, `docs/03-api-contracts.md`
- **Revert & Retry:** None.

---

## 4. Handbook UI Logic & Monochromatic CSS (TDD)
- **Purpose:** Build the static `/handbook` site using strictly monochromatic CSS variables (`#0A0A0A`, `#171717`, `#404040`, `#737373`, `#D4D4D4`, `#FAFAFA`), `16px`/`32px` spacing, and JS logic for XSS sanitization, search empty state, and form validation.
- **Prompt:**
  > Write Vitest tests first for XSS input sanitization, endpoint search `"No data found"` empty state, form validation, and `[Analytics]` telemetry. Then build `/handbook` (`index.html`, `styles.css`, `app.js`) with a strictly monochromatic CSS palette, light/dark toggle, `16px`/`32px` spacing, interactive ERD, OpenAPI explorer, and ARIA/keyboard support.
- **Output:** `handbook-tests/handbook.test.js`, `handbook/index.html`, `handbook/styles.css`, `handbook/app.js`
- **Revert & Retry:** None.

---

## 5. Final Lint, Accessibility Audit & Release Docs
- **Purpose:** Verify zero ESLint warnings, confirm only allowed hex colors exist, polish ARIA attributes, and finalize `README.md` and `PROMPTS.md`.
- **Prompt:**
  > Run ESLint and all Vitest suites, verify only the 6 allowed hex colors are used in CSS, audit accessibility attributes for Lighthouse, and generate `README.md` and `PROMPTS.md`.
- **Output:** Updated `handbook/index.html`, `handbook/app.js`, `README.md`, `PROMPTS.md`
- **Revert & Retry:** None.
