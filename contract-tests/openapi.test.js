import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '@scalar/openapi-parser';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OPENAPI_PATH = path.resolve(__dirname, '../openapi.yaml');

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function loadSpec() {
  if (!fs.existsSync(OPENAPI_PATH)) {
    throw new Error(`OpenAPI specification not found: ${OPENAPI_PATH}`);
  }
  const raw = fs.readFileSync(OPENAPI_PATH, 'utf8');
  return YAML.parse(raw);
}

function resolveRef(spec, node) {
  if (!node || typeof node !== 'object' || !node.$ref) {
    return node;
  }
  const parts = node.$ref.replace(/^#\//, '').split('/');
  let current = spec;
  for (const part of parts) {
    current = current?.[part];
  }
  return current;
}

describe('ENG-135180 OpenAPI 3.1 Contract Validation', () => {
  it('is a valid OpenAPI 3.1.x document', async () => {
    const spec = loadSpec();
    expect(spec.openapi).toMatch(/^3\.1\.\d+$/);
    const result = await validate(spec);
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('defines all required endpoints and methods', () => {
    const spec = loadSpec();
    const requiredRoutes = [
      ['/sessions', 'get'],
      ['/sessions/{id}/waitlist', 'post'],
      ['/sessions/{id}/waitlist', 'get'],
      ['/sessions/{id}/waitlist', 'delete'],
      ['/jobs/notify-next', 'post'],
      ['/jobs/{id}', 'get'],
      ['/webhooks/twilio-status', 'post'],
      ['/waitlist/{id}/claim', 'post']
    ];

    for (const [route, method] of requiredRoutes) {
      expect(spec.paths?.[route]?.[method], `Missing ${method.toUpperCase()} ${route}`).toBeDefined();
    }
  });

  it('requires Idempotency-Key header on POST /jobs/notify-next', () => {
    const spec = loadSpec();
    const op = spec.paths['/jobs/notify-next'].post;
    const params = (op.parameters || []).map((p) => resolveRef(spec, p));
    const idemHeader = params.find(
      (p) => p.in === 'header' && p.name === 'Idempotency-Key' && p.required === true
    );
    expect(idemHeader).toBeDefined();
  });

  it('provides examples on every operation requestBody and response', () => {
    const spec = loadSpec();
    for (const [route, pathItem] of Object.entries(spec.paths)) {
      for (const method of HTTP_METHODS) {
        const op = pathItem[method];
        if (!op) continue;

        if (op.requestBody?.content) {
          for (const [mediaType, mediaObj] of Object.entries(op.requestBody.content)) {
            const hasExamples = Boolean(mediaObj.example || mediaObj.examples);
            expect(
              hasExamples,
              `${method.toUpperCase()} ${route} requestBody (${mediaType}) missing example(s)`
            ).toBe(true);
          }
        }

        for (const [statusCode, responseObj] of Object.entries(op.responses || {})) {
          if (!responseObj.content) continue;
          for (const [mediaType, mediaObj] of Object.entries(responseObj.content)) {
            const hasExamples = Boolean(mediaObj.example || mediaObj.examples);
            expect(
              hasExamples,
              `${method.toUpperCase()} ${route} response ${statusCode} (${mediaType}) missing example(s)`
            ).toBe(true);
          }
        }
      }
    }
  });

  it('uses one shared RFC 7807 ProblemDetails schema for every 4xx/5xx error response', () => {
    const spec = loadSpec();
    const problemSchema = spec.components?.schemas?.ProblemDetails;
    expect(problemSchema).toBeDefined();
    expect(problemSchema.required).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'detail'])
    );

    const observedErrorCodes = new Set();

    for (const [route, pathItem] of Object.entries(spec.paths)) {
      for (const method of HTTP_METHODS) {
        const op = pathItem[method];
        if (!op) continue;

        for (const [statusCode, rawResponseObj] of Object.entries(op.responses || {})) {
          const responseObj = resolveRef(spec, rawResponseObj);
          if (!/^[45]\d\d$/.test(statusCode)) continue;
          observedErrorCodes.add(statusCode);
          const problemMedia = responseObj.content?.['application/problem+json'];
          expect(
            problemMedia,
            `${method.toUpperCase()} ${route} ${statusCode} must use application/problem+json`
          ).toBeDefined();
          expect(
            problemMedia.schema?.$ref,
            `${method.toUpperCase()} ${route} ${statusCode} must reference #/components/schemas/ProblemDetails`
          ).toBe('#/components/schemas/ProblemDetails');
        }
      }
    }

    for (const requiredCode of ['400', '404', '409', '422', '429', '503']) {
      expect(observedErrorCodes.has(requiredCode), `Missing documented ${requiredCode} error`).toBe(true);
    }
  });

  it('documents empty state response examples for every list endpoint', () => {
    const spec = loadSpec();
    const listEndpoints = ['/sessions', '/sessions/{id}/waitlist'];

    for (const route of listEndpoints) {
      const okMedia = spec.paths[route]?.get?.responses?.['200']?.content?.['application/json'];
      expect(okMedia, `GET ${route} 200 application/json missing`).toBeDefined();
      const emptyExample = okMedia.examples?.empty?.value;
      expect(emptyExample, `GET ${route} must document examples.empty`).toBeDefined();
      expect(Array.isArray(emptyExample.items)).toBe(true);
      expect(emptyExample.items).toHaveLength(0);
      expect(emptyExample.pagination?.totalItems).toBe(0);
    }
  });
});
