export const ANALYTICS_EVENT_MESSAGE =
  '[Analytics] User interacted with Class Waitlist SMS Notification Job (Twilio Mock)';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const E164_REGEX = /^\+[1-9][0-9]{1,14}$/;

export function sanitizeText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

export function trackPrimaryAction(action) {
  console.info(ANALYTICS_EVENT_MESSAGE, { action: sanitizeText(String(action)) });
}

export function filterEndpoints(endpoints, rawQuery) {
  const query = sanitizeText(rawQuery).toLowerCase();
  if (!query) {
    return endpoints;
  }
  return endpoints.filter((ep) => {
    const haystack = `${ep.method} ${ep.path} ${ep.summary}`.toLowerCase();
    return haystack.includes(query);
  });
}

export function validateTryItForm(input) {
  const sessionId = typeof input?.sessionId === 'string' ? input.sessionId.trim() : '';
  const phoneE164 = typeof input?.phoneE164 === 'string' ? input.phoneE164.trim() : '';
  const idempotencyKey = typeof input?.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';

  const errors = {};

  if (!UUID_REGEX.test(sessionId)) {
    errors.sessionId = 'Session UUID must be a valid UUID v4.';
  }
  if (!E164_REGEX.test(phoneE164)) {
    errors.phoneE164 = 'Phone number must be valid E.164 format (e.g. +15550100101).';
  }
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    errors.idempotencyKey = 'Idempotency-Key must be between 8 and 128 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors
  };
}

const ERD_TABLES = [
  {
    name: 'members',
    summary: 'Studio members eligible to join class waitlists.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'full_name', type: 'VARCHAR(120)', rules: 'NOT NULL' },
      { name: 'phone_e164', type: 'VARCHAR(16)', rules: 'NOT NULL, UNIQUE, CHECK (^\\+[1-9][0-9]{1,14}$)' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: ['PRIMARY KEY (id)', 'UNIQUE uq_members_phone_e164 (phone_e164)']
  },
  {
    name: 'class_types',
    summary: 'Catalog of studio class formats and durations.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'name', type: 'VARCHAR(120)', rules: 'NOT NULL, UNIQUE' },
      { name: 'duration_minutes', type: 'INTEGER', rules: 'NOT NULL, CHECK (duration_minutes > 0)' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: ['PRIMARY KEY (id)', 'UNIQUE uq_class_types_name (name)']
  },
  {
    name: 'class_sessions',
    summary: 'Scheduled class instances with capacity and enrollment counters.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'class_type_id', type: 'UUID', rules: 'FK -> class_types(id) ON DELETE RESTRICT' },
      { name: 'capacity', type: 'INTEGER', rules: 'NOT NULL, CHECK (capacity > 0)' },
      { name: 'enrolled_count', type: 'INTEGER', rules: 'NOT NULL DEFAULT 0, CHECK (0 <= enrolled_count <= capacity)' },
      { name: 'starts_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: ['idx_class_sessions_starts_at (starts_at) — Upcoming schedule & dispatcher filtering']
  },
  {
    name: 'waitlist_entries',
    summary: 'FIFO queue of waitlisted members per class session.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'session_id', type: 'UUID', rules: 'FK -> class_sessions(id) ON DELETE CASCADE' },
      { name: 'member_id', type: 'UUID', rules: 'FK -> members(id) ON DELETE CASCADE' },
      { name: 'position', type: 'INTEGER', rules: 'NOT NULL, CHECK (position > 0), UNIQUE(session_id, position)' },
      { name: 'status', type: 'VARCHAR(32)', rules: 'WAITING | NOTIFIED | CONFIRMED | EXPIRED | DECLINED | FAILED_NOTIFICATION | CANCELLED' },
      { name: 'joined_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: [
      'UNIQUE uq_waitlist_entries_session_member (session_id, member_id)',
      'idx_waitlist_entries_session_status_pos (session_id, status, position) — Fast FIFO next-member lookup'
    ]
  },
  {
    name: 'notification_jobs',
    summary: 'State machine tracking SMS dispatch, retries, and claim expiration.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'entry_id', type: 'UUID', rules: 'FK -> waitlist_entries(id) ON DELETE CASCADE' },
      { name: 'status', type: 'VARCHAR(24)', rules: 'PENDING | SENT | DELIVERED | FAILED | CLAIMED | EXPIRED' },
      { name: 'attempts', type: 'INTEGER', rules: 'NOT NULL DEFAULT 0, CHECK (attempts >= 0)' },
      { name: 'next_retry_at', type: 'TIMESTAMPTZ', rules: 'NULLABLE' },
      { name: 'claim_expires_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL' },
      { name: 'idempotency_key', type: 'VARCHAR(128)', rules: 'NOT NULL, UNIQUE' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' },
      { name: 'updated_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: [
      'idx_notification_jobs_pending_retry (status, next_retry_at) WHERE status = PENDING — Retry worker polling',
      'idx_notification_jobs_active_expiry (claim_expires_at) WHERE status IN (SENT, DELIVERED) — Expiry sweeper',
      'idx_notification_jobs_entry_id (entry_id) — FK join acceleration'
    ]
  },
  {
    name: 'sms_messages',
    summary: 'Immutable log of Twilio Mock SMS dispatches and webhook statuses.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'job_id', type: 'UUID', rules: 'FK -> notification_jobs(id) ON DELETE CASCADE' },
      { name: 'provider_sid', type: 'VARCHAR(64)', rules: 'NOT NULL, UNIQUE' },
      { name: 'to_e164', type: 'VARCHAR(16)', rules: 'NOT NULL, CHECK (^\\+[1-9][0-9]{1,14}$)' },
      { name: 'body', type: 'TEXT', rules: 'NOT NULL, CHECK (char_length(body) > 0)' },
      { name: 'status', type: 'VARCHAR(24)', rules: 'QUEUED | SENT | DELIVERED | UNDELIVERED | FAILED' },
      { name: 'error_code', type: 'VARCHAR(32)', rules: 'NULLABLE' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: ['idx_sms_messages_job_id (job_id) — Retrieve SMS attempts per job']
  },
  {
    name: 'audit_log',
    summary: 'Chronological audit trail replacing paper/Excel history.',
    columns: [
      { name: 'id', type: 'UUID', rules: 'PRIMARY KEY DEFAULT gen_random_uuid()' },
      { name: 'entity_type', type: 'VARCHAR(64)', rules: 'NOT NULL' },
      { name: 'entity_id', type: 'UUID', rules: 'NOT NULL' },
      { name: 'action', type: 'VARCHAR(64)', rules: 'NOT NULL' },
      { name: 'payload', type: 'JSONB', rules: 'NOT NULL DEFAULT {}' },
      { name: 'created_at', type: 'TIMESTAMPTZ', rules: 'NOT NULL DEFAULT now()' }
    ],
    indexes: ['idx_audit_log_entity (entity_type, entity_id, created_at DESC) — Chronological entity audit queries']
  }
];

const FALLBACK_ENDPOINTS = [
  {
    method: 'GET',
    path: '/sessions',
    summary: 'List scheduled class sessions (paginated, documents empty state)',
    example: JSON.stringify(
      {
        items: [{ id: '11111111-1111-4111-8111-111111111111', classTypeName: 'Morning Pilates', capacity: 12, enrolledCount: 12 }],
        pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1, hasNext: false }
      },
      null,
      2
    )
  },
  {
    method: 'POST',
    path: '/sessions/{id}/waitlist',
    summary: 'Join a class session waitlist in FIFO order',
    example: JSON.stringify({ fullName: 'Alex Rivera', phoneE164: '+15550100101' }, null, 2)
  },
  {
    method: 'GET',
    path: '/sessions/{id}/waitlist',
    summary: 'List waitlist entries for a class session (paginated + empty state)',
    example: JSON.stringify(
      { items: [], pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0, hasNext: false } },
      null,
      2
    )
  },
  {
    method: 'DELETE',
    path: '/sessions/{id}/waitlist',
    summary: 'Remove a member from a class session waitlist (?memberId=UUID)',
    example: 'DELETE /v1/sessions/11111111-1111-4111-8111-111111111111/waitlist?memberId=33333333-3333-4333-8333-333333333333'
  },
  {
    method: 'POST',
    path: '/jobs/notify-next',
    summary: 'Dispatch SMS notification to the next waiting member (requires Idempotency-Key)',
    example: JSON.stringify({ sessionId: '11111111-1111-4111-8111-111111111111', claimWindowMinutes: 15 }, null, 2)
  },
  {
    method: 'GET',
    path: '/jobs/{id}',
    summary: 'Get notification job status and SMS delivery attempts',
    example: JSON.stringify(
      { id: '44444444-4444-4444-8444-444444444444', status: 'DELIVERED', attempts: 1, claimExpiresAt: '2026-12-15T12:15:00Z' },
      null,
      2
    )
  },
  {
    method: 'POST',
    path: '/webhooks/twilio-status',
    summary: 'Receive Twilio Mock SMS delivery status callback',
    example: JSON.stringify(
      { providerSid: 'SM00000000000000000000000000000001', toE164: '+15550100101', messageStatus: 'DELIVERED', errorCode: null },
      null,
      2
    )
  },
  {
    method: 'POST',
    path: '/waitlist/{id}/claim',
    summary: 'Confirm or decline an offered waitlist spot within claim window',
    example: JSON.stringify({ decision: 'CONFIRM' }, null, 2)
  }
];

function parseOpenApiEndpoints(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const endpoints = [];
  let inPaths = false;
  let currentPath = null;
  let currentMethod = null;

  for (const line of lines) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^[a-zA-Z0-9_-]+:\s*/.test(line)) {
      break;
    }
    if (!inPaths) continue;

    const pathMatch = line.match(/^ {2}(\/[^:]+):\s*$/);
    if (pathMatch) {
      currentPath = pathMatch[1];
      currentMethod = null;
      continue;
    }

    const methodMatch = line.match(/^ {4}(get|post|put|patch|delete):\s*$/);
    if (methodMatch && currentPath) {
      currentMethod = methodMatch[1].toUpperCase();
      const fallback = FALLBACK_ENDPOINTS.find(
        (f) => f.path === currentPath && f.method === currentMethod
      );
      endpoints.push({
        method: currentMethod,
        path: currentPath,
        summary: fallback ? fallback.summary : `${currentMethod} ${currentPath}`,
        example: fallback ? fallback.example : '{}'
      });
      continue;
    }

    const summaryMatch = line.match(/^ {6}summary:\s*(.+)$/);
    if (summaryMatch && endpoints.length > 0 && currentMethod) {
      endpoints[endpoints.length - 1].summary = summaryMatch[1].trim();
    }
  }

  return endpoints.length > 0 ? endpoints : FALLBACK_ENDPOINTS;
}

function renderErd() {
  const listEl = document.getElementById('erd-table-list');
  const detailEl = document.getElementById('erd-table-detail');
  if (!listEl || !detailEl) return;

  let selectedName = ERD_TABLES[0].name;

  function updateDetail(table) {
    detailEl.innerHTML = '';
    detailEl.setAttribute('aria-labelledby', `erd-tab-${table.name}`);
    const heading = document.createElement('h3');
    heading.textContent = table.name;
    const desc = document.createElement('p');
    desc.textContent = table.summary;

    const tableEl = document.createElement('table');
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const label of ['Column', 'Type', 'Constraints & Rules']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    tableEl.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const col of table.columns) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = col.name;
      tdName.appendChild(code);

      const tdType = document.createElement('td');
      tdType.textContent = col.type;

      const tdRules = document.createElement('td');
      tdRules.textContent = col.rules;

      tr.append(tdName, tdType, tdRules);
      tbody.appendChild(tr);
    }
    tableEl.appendChild(tbody);

    const idxHeading = document.createElement('h3');
    idxHeading.textContent = 'Indexes & Keys';
    const idxList = document.createElement('ul');
    for (const idx of table.indexes) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = idx;
      li.appendChild(code);
      idxList.appendChild(li);
    }

    detailEl.append(heading, desc, tableEl, idxHeading, idxList);
  }

  function renderButtons() {
    listEl.innerHTML = '';
    ERD_TABLES.forEach((table, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `erd-tab-${table.name}`;
      btn.className = 'erd-table-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-controls', 'erd-table-detail');
      btn.setAttribute('aria-selected', String(table.name === selectedName));
      btn.textContent = table.name;
      btn.addEventListener('click', () => {
        selectedName = table.name;
        trackPrimaryAction(`erd_select_${table.name}`);
        renderButtons();
        updateDetail(table);
      });
      btn.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const nextIdx =
            event.key === 'ArrowDown'
              ? (idx + 1) % ERD_TABLES.length
              : (idx - 1 + ERD_TABLES.length) % ERD_TABLES.length;
          const nextTable = ERD_TABLES[nextIdx];
          selectedName = nextTable.name;
          trackPrimaryAction(`erd_select_${nextTable.name}`);
          renderButtons();
          updateDetail(nextTable);
          document.getElementById(`erd-tab-${nextTable.name}`)?.focus();
        }
      });
      listEl.appendChild(btn);
    });
  }

  renderButtons();
  updateDetail(ERD_TABLES[0]);
}

function renderEndpoints(endpoints, containerEl, emptyEl) {
  containerEl.innerHTML = '';
  if (endpoints.length === 0) {
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');

  endpoints.forEach((ep, index) => {
    const item = document.createElement('article');
    item.className = 'endpoint-item';

    const bodyId = `endpoint-body-${index}`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'endpoint-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', bodyId);

    const left = document.createElement('span');
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = ep.method;
    const pathSpan = document.createElement('span');
    pathSpan.textContent = ` ${ep.path}`;
    left.append(badge, pathSpan);

    const right = document.createElement('span');
    right.textContent = ep.summary;

    toggle.append(left, right);

    const body = document.createElement('div');
    body.id = bodyId;
    body.className = 'endpoint-body hidden';

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = ep.example;
    pre.appendChild(code);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn';
    copyBtn.textContent = 'Copy Example';
    copyBtn.addEventListener('click', async () => {
      trackPrimaryAction(`copy_example_${ep.method}_${ep.path}`);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ep.example);
      }
      copyBtn.textContent = 'Copied';
      setTimeout(() => {
        copyBtn.textContent = 'Copy Example';
      }, 1500);
    });

    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      body.classList.toggle('hidden', expanded);
      trackPrimaryAction(`toggle_endpoint_${ep.method}_${ep.path}`);
    });

    body.append(pre, copyBtn);
    item.append(toggle, body);
    containerEl.appendChild(item);
  });
}

function setupThemeToggle() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const root = document.documentElement;
    const isDark = root.getAttribute('data-theme') === 'dark';
    const nextTheme = isDark ? 'light' : 'dark';
    root.setAttribute('data-theme', nextTheme);
    btn.setAttribute('aria-pressed', String(!isDark));
    btn.textContent = `Theme: ${nextTheme === 'dark' ? 'Dark' : 'Light'}`;
    trackPrimaryAction(`theme_toggle_${nextTheme}`);
  });
}

function setupTryItForm() {
  const form = document.getElementById('try-it-form');
  const sessionInput = document.getElementById('try-session-id');
  const phoneInput = document.getElementById('try-phone');
  const idemInput = document.getElementById('try-idempotency');
  const errorBox = document.getElementById('try-it-inline-error');
  const resultBox = document.getElementById('try-it-result');

  if (!form) return;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    trackPrimaryAction('validate_try_it_form');

    const sanitizedState = {
      sessionId: sanitizeText(sessionInput.value),
      phoneE164: sanitizeText(phoneInput.value),
      idempotencyKey: sanitizeText(idemInput.value)
    };

    const validation = validateTryItForm({
      sessionId: sessionInput.value,
      phoneE164: phoneInput.value,
      idempotencyKey: idemInput.value
    });

    const fieldMap = {
      sessionId: sessionInput,
      phoneE164: phoneInput,
      idempotencyKey: idemInput
    };

    for (const [key, inputEl] of Object.entries(fieldMap)) {
      const hasError = Boolean(validation.errors[key]);
      inputEl.setAttribute('aria-invalid', String(hasError));
      inputEl.classList.toggle('field-invalid', hasError);
    }

    if (!validation.valid) {
      errorBox.textContent = Object.values(validation.errors).join(' ');
      errorBox.classList.remove('hidden');
      resultBox.classList.add('hidden');
      return;
    }

    errorBox.classList.add('hidden');
    errorBox.textContent = '';
    resultBox.classList.remove('hidden');
    resultBox.innerHTML = '';
    const pre = document.createElement('pre');
    pre.textContent = JSON.stringify({ valid: true, sanitizedPayload: sanitizedState }, null, 2);
    resultBox.appendChild(pre);
  });
}

async function initHandbook() {
  setupThemeToggle();
  renderErd();
  setupTryItForm();

  const searchInput = document.getElementById('endpoint-search');
  const skeletonEl = document.getElementById('api-skeleton');
  const listEl = document.getElementById('api-endpoints-list');
  const emptyEl = document.getElementById('api-empty-state');

  let loadedEndpoints = FALLBACK_ENDPOINTS;

  try {
    const response = await fetch('../openapi.yaml');
    if (response.ok) {
      const yamlText = await response.text();
      loadedEndpoints = parseOpenApiEndpoints(yamlText);
    }
  } catch {
    loadedEndpoints = FALLBACK_ENDPOINTS;
  } finally {
    if (skeletonEl) {
      skeletonEl.classList.add('hidden');
      skeletonEl.setAttribute('aria-busy', 'false');
    }
  }

  if (listEl && emptyEl) {
    renderEndpoints(loadedEndpoints, listEl, emptyEl);
  }

  if (searchInput && listEl && emptyEl) {
    searchInput.addEventListener('input', () => {
      const filtered = filterEndpoints(loadedEndpoints, searchInput.value);
      renderEndpoints(filtered, listEl, emptyEl);
      trackPrimaryAction('search_endpoints');
    });
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    initHandbook();
  });
}
