import { describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_EVENT_MESSAGE,
  filterEndpoints,
  sanitizeText,
  trackPrimaryAction,
  validateTryItForm
} from '../handbook/app.js';

describe('ENG-135180 Architecture Handbook Core Logic', () => {
  it('sanitizes text inputs against XSS before storing in state', () => {
    const malicious = '<script>alert("xss")</script><img src=x onerror="steal()">';
    const sanitized = sanitizeText(malicious);

    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('<img');
    expect(sanitized).toContain('&lt;script&gt;');
    expect(sanitized).toContain('&quot;xss&quot;');
    expect(sanitizeText('  +15550100101  ')).toBe('+15550100101');
  });

  it('returns empty list for non-matching endpoint search queries (No data found state)', () => {
    const endpoints = [
      { method: 'GET', path: '/sessions', summary: 'List scheduled class sessions' },
      { method: 'POST', path: '/jobs/notify-next', summary: 'Dispatch SMS notification' }
    ];

    const matched = filterEndpoints(endpoints, 'notify');
    expect(matched).toHaveLength(1);
    expect(matched[0].path).toBe('/jobs/notify-next');

    const empty = filterEndpoints(endpoints, 'nonexistent-route-xyz');
    expect(empty).toHaveLength(0);
  });

  it('validates try-it form inputs and returns field errors for invalid UUID or E.164 phone', () => {
    const invalidResult = validateTryItForm({
      sessionId: 'not-a-uuid',
      phoneE164: '555-010-0101',
      idempotencyKey: 'ab'
    });

    expect(invalidResult.valid).toBe(false);
    expect(invalidResult.errors.sessionId).toBeTruthy();
    expect(invalidResult.errors.phoneE164).toBeTruthy();
    expect(invalidResult.errors.idempotencyKey).toBeTruthy();

    const validResult = validateTryItForm({
      sessionId: '11111111-1111-4111-8111-111111111111',
      phoneE164: '+15550100101',
      idempotencyKey: '8d6c2c3a-5f81-4f9e-9c12-000000000001'
    });

    expect(validResult.valid).toBe(true);
    expect(validResult.errors).toEqual({});
  });

  it('logs the required analytics message on primary user actions', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    trackPrimaryAction('select_table');

    expect(ANALYTICS_EVENT_MESSAGE).toBe(
      '[Analytics] User interacted with Class Waitlist SMS Notification Job (Twilio Mock)'
    );
    expect(spy).toHaveBeenCalledWith(
      '[Analytics] User interacted with Class Waitlist SMS Notification Job (Twilio Mock)',
      { action: 'select_table' }
    );
    spy.mockRestore();
  });
});
