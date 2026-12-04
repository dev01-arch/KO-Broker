import type { ProtectionStatus, ProtectionType } from '@ko/types';

export const INSURER_OPTIONS = [
  'Aviva',
  'Legal & General',
  'Scottish Widows',
  'Royal London',
  'Zurich',
  'LV=',
  'Vitality',
  'AIG',
  'MetLife',
  'Other',
] as const;

/** Fact-find insurance code (`FF_INS`) to `ProtectionType` enum mapping (`PRD-21 B21-7`). */
export const FF_INS_TO_PROTECTION_TYPE: Partial<Record<string, ProtectionType>> = {
  LIFE: 'LIFE',
  CRITICAL: 'CRITICAL_ILLNESS',
  CRITICAL_ILLNESS: 'CRITICAL_ILLNESS',
  LIFE_CI: 'LIFE_AND_CI',
  LIFE_AND_CI: 'LIFE_AND_CI',
  INCOME_PROTECTION: 'INCOME_PROTECTION',
};

export const PROTECTION_TYPE_OPTIONS: ReadonlyArray<{
  value: ProtectionType;
  label: string;
}> = [
  { value: 'LIFE', label: 'Life insurance' },
  { value: 'INCOME_PROTECTION', label: 'Income protection (IPI)' },
  { value: 'CRITICAL_ILLNESS', label: 'Critical illness cover (CIC)' },
  { value: 'LIFE_AND_CI', label: 'Life & CI combined' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const PROTECTION_STATUS_LABELS: Record<ProtectionStatus, string> = {
  QUOTED: 'Quoted',
  APPLIED: 'Applied',
  IN_FORCE: 'In force',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
};
