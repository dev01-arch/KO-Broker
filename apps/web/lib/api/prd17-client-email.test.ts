/**
 * PRD-17 client optional email schema, handler integration & audit tests.
 * Run: pnpm --filter @ko/db exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/api/prd17-client-email.test.ts
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clientEmailRule,
  CreateClientSchema,
  UpdateClientSchema,
} from '@ko/types';
import { patchClientForOrg, type UpdateClientDeps } from './clients-data.ts';
import {
  inviteClientToPortal,
  mapPortalInviteError,
  type InviteClientDeps,
} from './portal-data.ts';

describe('PRD-17 clientEmailRule', () => {
  it('accepts empty string and trims whitespace to empty string', () => {
    assert.deepEqual(clientEmailRule.safeParse(''), { success: true, data: '' });
    assert.deepEqual(clientEmailRule.safeParse('   '), { success: true, data: '' });
  });

  it('accepts and trims valid email addresses', () => {
    const parsed = clientEmailRule.safeParse('  alice@example.com  ');
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data, 'alice@example.com');
    }
  });

  it('rejects malformed non-empty email addresses', () => {
    const parsed = clientEmailRule.safeParse('not-an-email');
    assert.equal(parsed.success, false);
    if (!parsed.success) {
      assert.equal(
        parsed.error.issues[0]?.message,
        'Enter a valid email, or leave it blank',
      );
    }
  });
});

describe('PRD-17 CreateClientSchema & UpdateClientSchema', () => {
  it('allows creating an individual client with omitted or blank email', () => {
    const omitted = CreateClientSchema.safeParse({
      clientType: 'INDIVIDUAL',
      firstName: 'Joash',
      lastName: 'Broker',
      employmentStatus: 'EMPLOYED',
      isReferred: false,
    });
    assert.equal(omitted.success, true);
    if (omitted.success) assert.equal(omitted.data.email, '');

    const blank = CreateClientSchema.safeParse({
      clientType: 'INDIVIDUAL',
      firstName: 'Joash',
      lastName: 'Broker',
      employmentStatus: 'EMPLOYED',
      isReferred: false,
      email: '   ',
    });
    assert.equal(blank.success, true);
    if (blank.success) assert.equal(blank.data.email, '');
  });

  it('allows updating status with blank email and clears email to empty string', () => {
    const parsed = UpdateClientSchema.safeParse({
      status: 'INACTIVE',
      email: '',
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.status, 'INACTIVE');
      assert.equal(parsed.data.email, '');
    }
  });

  it('keeps email undefined on status-only updates so existing email is preserved', () => {
    const parsed = UpdateClientSchema.safeParse({ status: 'ACTIVE' });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.email, undefined);
    }
  });

  it('rejects malformed non-empty email on update', () => {
    const parsed = UpdateClientSchema.safeParse({
      status: 'ACTIVE',
      email: 'abc',
    });
    assert.equal(parsed.success, false);
  });
});

describe('PRD-17 patchClientForOrg handler integration (BR-2, BR-4)', () => {
  it('clears email to "" on PATCH { status: INACTIVE, email: "" } and writes CLIENT_UPDATED audit diff', async () => {
    const stored = {
      id: 'client-1',
      orgId: 'org-A',
      firstName: 'Anita',
      lastName: 'Patel',
      email: 'anita@example.com',
      status: 'ACTIVE',
      updatedAt: new Date('2026-12-01T10:00:00Z'),
    };
    const auditCalls: Array<Record<string, unknown>> = [];

    const deps: UpdateClientDeps = {
      findClient: async (orgId, id) =>
        orgId === stored.orgId && id === stored.id ? { ...stored } : null,
      findActiveMember: async () => null,
      updateClient: async (_id, data) => {
        Object.assign(stored, {
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.email !== undefined ? { email: data.email } : {}),
          updatedAt: data.updatedAt,
        });
        return { ...stored };
      },
      writeAuditLog: async (event) => {
        auditCalls.push(event as unknown as Record<string, unknown>);
      },
    };

    const parsed = UpdateClientSchema.parse({ status: 'INACTIVE', email: '   ' });
    const result = await patchClientForOrg('org-A', 'client-1', parsed, { userId: 'user-1' }, deps);

    assert.ok('client' in result);
    assert.equal(result.client.email, '');
    assert.equal(result.client.status, 'INACTIVE');
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0]?.action, 'CLIENT_UPDATED');
    assert.equal(auditCalls[0]?.orgId, 'org-A');
    assert.equal(auditCalls[0]?.entityType, 'Client');
    assert.equal(auditCalls[0]?.entityId, 'client-1');
    const diffStr = JSON.stringify(auditCalls[0]?.diff);
    assert.match(diffStr, /"email"/);
    assert.match(diffStr, /"status"/);
  });

  it('preserves existing email on status-only update and enforces orgId isolation', async () => {
    const stored = {
      id: 'client-2',
      orgId: 'org-A',
      email: 'Keep@Example.com',
      status: 'PROSPECT',
      updatedAt: new Date('2026-12-01T10:00:00Z'),
    };
    let updateCalled = false;
    let auditCalled = false;

    const deps: UpdateClientDeps = {
      findClient: async (orgId, id) =>
        orgId === stored.orgId && id === stored.id ? { ...stored } : null,
      findActiveMember: async () => null,
      updateClient: async (_id, data) => {
        updateCalled = true;
        return { ...stored, ...data, email: data.email ?? stored.email };
      },
      writeAuditLog: async () => {
        auditCalled = true;
      },
    };

    const crossOrg = await patchClientForOrg(
      'org-B',
      'client-2',
      UpdateClientSchema.parse({ status: 'ACTIVE' }),
      { userId: 'user-2' },
      deps,
    );
    assert.deepEqual(crossOrg, { error: 'NOT_FOUND', message: 'Client not found' });
    assert.equal(updateCalled, false);
    assert.equal(auditCalled, false);

    const sameOrg = await patchClientForOrg(
      'org-A',
      'client-2',
      UpdateClientSchema.parse({ status: 'ACTIVE' }),
      { userId: 'user-1' },
      deps,
    );
    assert.ok('client' in sameOrg);
    assert.equal(sameOrg.client.email, 'Keep@Example.com');
    assert.equal(sameOrg.client.status, 'ACTIVE');
    assert.equal(auditCalled, true);
  });
});

describe('PRD-17 portal invite NO_EMAIL handling (BR-3)', () => {
  it('returns NO_EMAIL (HTTP 422) without enabling portal or sending email when client email is blank', async () => {
    let portalEnabledCalled = false;
    let emailSentCalled = false;

    const deps: InviteClientDeps = {
      findCase: async (orgId, caseId) =>
        orgId === 'org-A' && caseId === 'case-1'
          ? {
              id: 'case-1',
              referenceNumber: 'KOF-2026-0001',
              clientId: 'client-1',
              assignedAdviserId: 'adv-1',
              client: {
                id: 'client-1',
                firstName: 'Anita',
                lastName: 'Patel',
                email: '   ',
                phone: null,
                employmentStatus: 'EMPLOYED',
                annualIncome: 55000,
              },
              adviser: { firstName: 'Jane', lastName: 'Smith' },
            }
          : null,
      enablePortal: async () => {
        portalEnabledCalled = true;
      },
      sendInviteEmail: async () => {
        emailSentCalled = true;
        return { ok: true };
      },
    };

    const result = await inviteClientToPortal('org-A', 'case-1', 'adv-1', deps);
    assert.equal('error' in result, true);
    if ('error' in result) {
      assert.equal(result.error, 'NO_EMAIL');
      const mapped = mapPortalInviteError(result);
      assert.equal(mapped.status, 422);
      assert.equal(mapped.body.error.code, 'NO_EMAIL');
    }
    assert.equal(portalEnabledCalled, false);
    assert.equal(emailSentCalled, false);
  });
});
