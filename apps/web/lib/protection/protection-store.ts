/**
 * PRD-21 FE helpers — Protection policies (local until BE /api/protection lands).
 * Does not touch Client.insurerName or case-type enums.
 */

export const PROTECTION_STORAGE_KEY = 'ko-prd21-protection-policies';

export const PROTECTION_TYPE_LABELS = {
  LIFE: 'Life insurance',
  INCOME_PROTECTION: 'Income protection (IPI)',
  CRITICAL_ILLNESS: 'Critical illness cover (CIC)',
  LIFE_AND_CI: 'Life & CI',
  OTHER: 'Other',
} as const;

export type ProtectionType = keyof typeof PROTECTION_TYPE_LABELS;

export const PROTECTION_STATUS_LABELS = {
  QUOTED: 'Quoted',
  APPLIED: 'Applied',
  IN_FORCE: 'In force',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
} as const;

export type ProtectionStatus = keyof typeof PROTECTION_STATUS_LABELS;

export type ProtectionPolicyDraft = {
  id: string;
  clientId: string;
  clientName: string;
  caseId?: string | null;
  caseRef?: string | null;
  type: ProtectionType;
  otherTypeName?: string;
  provider?: string;
  policyNumber?: string;
  coverAmount?: number | null;
  monthlyPremium?: number | null;
  termYears?: number | null;
  status: ProtectionStatus;
  businessDoneAt?: string | null; // YYYY-MM-DD
  assignedMemberId?: string | null;
  adviserName?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

function canUseStorage() {
  return typeof window !== 'undefined' && !!window.localStorage;
}

export function readProtectionPolicies(): ProtectionPolicyDraft[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(PROTECTION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProtectionPolicyDraft[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeProtectionPolicies(policies: ProtectionPolicyDraft[]) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(PROTECTION_STORAGE_KEY, JSON.stringify(policies));
  } catch {
    // Private mode / quota — in-memory UI still works for the session.
  }
}

export function upsertProtectionPolicy(policy: ProtectionPolicyDraft) {
  const all = readProtectionPolicies();
  const idx = all.findIndex((p) => p.id === policy.id);
  if (idx >= 0) all[idx] = policy;
  else all.unshift(policy);
  writeProtectionPolicies(all);
  return policy;
}

export function deleteProtectionPolicy(id: string) {
  writeProtectionPolicies(readProtectionPolicies().filter((p) => p.id !== id));
}

export function policiesForClient(clientId: string): ProtectionPolicyDraft[] {
  if (!clientId) return [];
  return readProtectionPolicies().filter((p) => p.clientId === clientId);
}

export function policiesForCase(caseId: string): ProtectionPolicyDraft[] {
  if (!caseId) return [];
  return readProtectionPolicies().filter((p) => p.caseId === caseId);
}

export function protectionTypeDisplay(policy: Pick<ProtectionPolicyDraft, 'type' | 'otherTypeName'>) {
  if (policy.type === 'OTHER' && policy.otherTypeName?.trim()) return policy.otherTypeName.trim();
  return PROTECTION_TYPE_LABELS[policy.type] ?? policy.type;
}

export function formatProtectionMoney(amount: number | null | undefined, decimals = false) {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  return (
    '£' +
    Number(amount).toLocaleString('en-GB', {
      minimumFractionDigits: decimals ? 2 : 0,
      maximumFractionDigits: decimals ? 2 : 0,
    })
  );
}
