import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENDPOINTS, TAG_GROUPS } from './spec';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '../..');

function specPathToRouteFile(specPath: string): string {
  // Normalise `:param` (used in older intelligence paths) and `[param]` to Next App Router paths.
  const segments = specPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => (seg.startsWith(':') ? `[${seg.slice(1)}]` : seg));
  return path.join(webRoot, 'app', ...segments, 'route.ts');
}

test('API spec integrity: all endpoint tags exist in TAG_GROUPS and (method, path) pairs are unique', () => {
  const validTags = new Set(TAG_GROUPS.map((g) => g.tag));
  const seenKeys = new Set<string>();

  for (const endpoint of ENDPOINTS) {
    assert.ok(endpoint.tags.length > 0, `${endpoint.method} ${endpoint.path} must declare at least one tag`);
    for (const tag of endpoint.tags) {
      assert.equal(
        validTags.has(tag),
        true,
        `Tag "${tag}" on ${endpoint.method} ${endpoint.path} is missing from TAG_GROUPS (hidden on /api-docs)`,
      );
    }

    const key = `${endpoint.method} ${endpoint.path}`;
    assert.equal(seenKeys.has(key), false, `Duplicate endpoint spec entry: ${key}`);
    seenKeys.add(key);
  }
});

test('API spec coverage: all PRD-17..PRD-28 endpoints are documented and backed by Next.js route handlers', () => {
  const requiredEntries: Array<[string, string]> = [
    ['GET', '/api/health'],
    ['POST', '/api/documents/upload-url'],
    ['POST', '/api/portal/documents/upload-url'],
    ['POST', '/api/portal/fact-find/extract'],
    ['POST', '/api/intelligence/rates/refresh'],
    ['GET', '/api/clients/[id]/surveys'],
    ['GET', '/api/cases/[id]/survey'],
    ['GET', '/api/protection'],
    ['POST', '/api/protection'],
    ['GET', '/api/protection/[id]'],
    ['PATCH', '/api/protection/[id]'],
    ['DELETE', '/api/protection/[id]'],
    ['GET', '/api/cases/[id]/fees'],
    ['POST', '/api/cases/[id]/fees'],
    ['PATCH', '/api/cases/[id]/fees/[feeId]'],
    ['DELETE', '/api/cases/[id]/fees/[feeId]'],
    ['GET', '/api/fees/summary'],
    ['GET', '/api/rate-ends'],
    ['GET', '/api/existing-mortgages'],
    ['POST', '/api/existing-mortgages'],
    ['GET', '/api/existing-mortgages/[id]'],
    ['PATCH', '/api/existing-mortgages/[id]'],
    ['DELETE', '/api/existing-mortgages/[id]'],
    ['GET', '/api/settings/rate-end-alerts'],
    ['PATCH', '/api/settings/rate-end-alerts'],
    ['GET', '/api/cron/rate-end-alerts'],
    ['POST', '/api/cron/rate-end-alerts'],
    ['POST', '/api/cases/[id]/client-documents'],
    ['POST', '/api/cases/[id]/illustrations'],
  ];

  const docSet = new Set(ENDPOINTS.map((e) => `${e.method} ${e.path}`));
  for (const [method, endpointPath] of requiredEntries) {
    assert.equal(
      docSet.has(`${method} ${endpointPath}`),
      true,
      `Missing OpenAPI entry in spec.ts for ${method} ${endpointPath}`,
    );

    const routeFile = specPathToRouteFile(endpointPath);
    assert.equal(
      fs.existsSync(routeFile),
      true,
      `Missing Next.js route file on disk for ${endpointPath}: ${routeFile}`,
    );
  }
});
