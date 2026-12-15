import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(__dirname, '../src/main/resources/db/migration');

async function createMigratedDb() {
  const db = new PGlite();
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^V\d+__.+\.sql$/.test(f))
    .sort((a, b) => {
      const va = Number(a.match(/^V(\d+)__/)[1]);
      const vb = Number(b.match(/^V(\d+)__/)[1]);
      return va - vb;
    });

  if (files.length === 0) {
    throw new Error(`No Flyway migration files found in ${MIGRATIONS_DIR}`);
  }

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await db.exec(sql);
  }
  return db;
}

async function seedBaseFixtures(db) {
  const memberRes = await db.query(
    `INSERT INTO members (full_name, phone_e164)
     VALUES ('Member One', '+15550100101')
     RETURNING id`
  );
  const memberId = memberRes.rows[0].id;

  const typeRes = await db.query(
    `INSERT INTO class_types (name, duration_minutes)
     VALUES ('Morning Pilates', 50)
     RETURNING id`
  );
  const classTypeId = typeRes.rows[0].id;

  const sessionRes = await db.query(
    `INSERT INTO class_sessions (class_type_id, capacity, enrolled_count, starts_at)
     VALUES ($1, 12, 12, '2026-12-20T09:00:00Z')
     RETURNING id`,
    [classTypeId]
  );
  const sessionId = sessionRes.rows[0].id;

  return { memberId, classTypeId, sessionId };
}

describe('ENG-135180 PostgreSQL Schema & Flyway Migrations', () => {
  let db;

  beforeEach(async () => {
    db = await createMigratedDb();
  });

  afterEach(async () => {
    if (db) {
      await db.close();
    }
  });

  it('creates all required tables', async () => {
    const res = await db.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`
    );
    const tables = res.rows.map((r) => r.table_name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'members',
        'class_types',
        'class_sessions',
        'waitlist_entries',
        'notification_jobs',
        'sms_messages',
        'audit_log'
      ])
    );
  });

  it('enforces every foreign key constraint', async () => {
    const { memberId, sessionId } = await seedBaseFixtures(db);

    // class_sessions.class_type_id -> class_types.id
    await expect(
      db.query(
        `INSERT INTO class_sessions (class_type_id, capacity, enrolled_count, starts_at)
         VALUES ('00000000-0000-0000-0000-000000000999', 10, 0, '2026-12-20T10:00:00Z')`
      )
    ).rejects.toThrow(/foreign key/i);

    // waitlist_entries.session_id -> class_sessions.id
    await expect(
      db.query(
        `INSERT INTO waitlist_entries (session_id, member_id, position, status)
         VALUES ('00000000-0000-0000-0000-000000000999', $1, 1, 'WAITING')`,
        [memberId]
      )
    ).rejects.toThrow(/foreign key/i);

    // waitlist_entries.member_id -> members.id
    await expect(
      db.query(
        `INSERT INTO waitlist_entries (session_id, member_id, position, status)
         VALUES ($1, '00000000-0000-0000-0000-000000000999', 1, 'WAITING')`,
        [sessionId]
      )
    ).rejects.toThrow(/foreign key/i);

    // notification_jobs.entry_id -> waitlist_entries.id
    await expect(
      db.query(
        `INSERT INTO notification_jobs (entry_id, status, claim_expires_at, idempotency_key)
         VALUES ('00000000-0000-0000-0000-000000000999', 'PENDING', '2026-12-20T09:15:00Z', 'idem-fk-1')`
      )
    ).rejects.toThrow(/foreign key/i);

    // sms_messages.job_id -> notification_jobs.id
    await expect(
      db.query(
        `INSERT INTO sms_messages (job_id, provider_sid, to_e164, body, status)
         VALUES ('00000000-0000-0000-0000-000000000999', 'SM_FK_01', '+15550100101', 'Spot open', 'QUEUED')`
      )
    ).rejects.toThrow(/foreign key/i);
  });

  it('enforces unique E.164 phone_e164 per member', async () => {
    await db.query(
      `INSERT INTO members (full_name, phone_e164)
       VALUES ('Member A', '+15550100201')`
    );

    await expect(
      db.query(
        `INSERT INTO members (full_name, phone_e164)
         VALUES ('Member B', '+15550100201')`
      )
    ).rejects.toThrow(/unique/i);

    await expect(
      db.query(
        `INSERT INTO members (full_name, phone_e164)
         VALUES ('Invalid Phone', '555-010-0201')`
      )
    ).rejects.toThrow(/check/i);
  });

  it('prevents a member from being on the same session waitlist twice', async () => {
    const { memberId, sessionId } = await seedBaseFixtures(db);

    await db.query(
      `INSERT INTO waitlist_entries (session_id, member_id, position, status)
       VALUES ($1, $2, 1, 'WAITING')`,
      [sessionId, memberId]
    );

    await expect(
      db.query(
        `INSERT INTO waitlist_entries (session_id, member_id, position, status)
         VALUES ($1, $2, 2, 'WAITING')`,
        [sessionId, memberId]
      )
    ).rejects.toThrow(/unique/i);
  });

  it('enforces unique position per session', async () => {
    const { memberId, sessionId } = await seedBaseFixtures(db);
    const secondMember = await db.query(
      `INSERT INTO members (full_name, phone_e164)
       VALUES ('Member Two', '+15550100102')
       RETURNING id`
    );

    await db.query(
      `INSERT INTO waitlist_entries (session_id, member_id, position, status)
       VALUES ($1, $2, 1, 'WAITING')`,
      [sessionId, memberId]
    );

    await expect(
      db.query(
        `INSERT INTO waitlist_entries (session_id, member_id, position, status)
         VALUES ($1, $2, 1, 'WAITING')`,
        [sessionId, secondMember.rows[0].id]
      )
    ).rejects.toThrow(/unique/i);
  });

  it('restricts status columns to allowed enum values only', async () => {
    const { memberId, sessionId } = await seedBaseFixtures(db);

    await expect(
      db.query(
        `INSERT INTO waitlist_entries (session_id, member_id, position, status)
         VALUES ($1, $2, 1, 'BOGUS_STATUS')`,
        [sessionId, memberId]
      )
    ).rejects.toThrow(/check/i);

    const entryRes = await db.query(
      `INSERT INTO waitlist_entries (session_id, member_id, position, status)
       VALUES ($1, $2, 1, 'WAITING')
       RETURNING id`,
      [sessionId, memberId]
    );
    const entryId = entryRes.rows[0].id;

    await expect(
      db.query(
        `INSERT INTO notification_jobs (entry_id, status, claim_expires_at, idempotency_key)
         VALUES ($1, 'UNKNOWN_JOB_STATUS', '2026-12-20T09:15:00Z', 'idem-status-1')`,
        [entryId]
      )
    ).rejects.toThrow(/check/i);

    const jobRes = await db.query(
      `INSERT INTO notification_jobs (entry_id, status, claim_expires_at, idempotency_key)
       VALUES ($1, 'PENDING', '2026-12-20T09:15:00Z', 'idem-status-2')
       RETURNING id`,
      [entryId]
    );
    const jobId = jobRes.rows[0].id;

    await expect(
      db.query(
        `INSERT INTO sms_messages (job_id, provider_sid, to_e164, body, status)
         VALUES ($1, 'SM_BAD_01', '+15550100101', 'Hello', 'INVALID_SMS_STATUS')`,
        [jobId]
      )
    ).rejects.toThrow(/check/i);
  });

  it('defaults timestamps correctly across all tables', async () => {
    const { memberId, classTypeId, sessionId } = await seedBaseFixtures(db);

    const memberRow = await db.query(`SELECT created_at FROM members WHERE id = $1`, [memberId]);
    expect(memberRow.rows[0].created_at).toBeInstanceOf(Date);

    const typeRow = await db.query(`SELECT created_at FROM class_types WHERE id = $1`, [classTypeId]);
    expect(typeRow.rows[0].created_at).toBeInstanceOf(Date);

    const sessionRow = await db.query(`SELECT created_at FROM class_sessions WHERE id = $1`, [sessionId]);
    expect(sessionRow.rows[0].created_at).toBeInstanceOf(Date);

    const entryRow = await db.query(
      `INSERT INTO waitlist_entries (session_id, member_id, position, status)
       VALUES ($1, $2, 1, 'WAITING')
       RETURNING id, joined_at`,
      [sessionId, memberId]
    );
    expect(entryRow.rows[0].joined_at).toBeInstanceOf(Date);

    const jobRow = await db.query(
      `INSERT INTO notification_jobs (entry_id, status, claim_expires_at, idempotency_key)
       VALUES ($1, 'PENDING', '2026-12-20T09:15:00Z', 'idem-ts-1')
       RETURNING id, created_at, updated_at, attempts`,
      [entryRow.rows[0].id]
    );
    expect(jobRow.rows[0].created_at).toBeInstanceOf(Date);
    expect(jobRow.rows[0].updated_at).toBeInstanceOf(Date);
    expect(jobRow.rows[0].attempts).toBe(0);

    const smsRow = await db.query(
      `INSERT INTO sms_messages (job_id, provider_sid, to_e164, body, status)
       VALUES ($1, 'SM_TS_01', '+15550100101', 'Spot open', 'QUEUED')
       RETURNING created_at`,
      [jobRow.rows[0].id]
    );
    expect(smsRow.rows[0].created_at).toBeInstanceOf(Date);

    const auditRow = await db.query(
      `INSERT INTO audit_log (entity_type, entity_id, action, payload)
       VALUES ('NOTIFICATION_JOB', $1, 'JOB_CREATED', '{}'::jsonb)
       RETURNING created_at`,
      [jobRow.rows[0].id]
    );
    expect(auditRow.rows[0].created_at).toBeInstanceOf(Date);
  });
});
