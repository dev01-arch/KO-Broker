'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useAuth, useUser } from '@clerk/nextjs';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, Briefcase, Building2, Calculator as CalculatorIcon, FileText, Loader2, LogOut, Settings, Shield, ShieldCheck, TrendingUp, Upload, type LucideIcon } from 'lucide-react';
import MortgageCalculators from '@/components/marketing/demo-calculator/MortgageCalculators';
import {
  IntegrationsSettingsPanel,
  type SettingsSection,
} from '@/components/dashboard/integrations-settings-panel';
import { ImportClientsModal } from '@/components/dashboard/clients/import-clients-modal';
import { EditClientModal } from '@/components/dashboard/clients/edit-client-modal';
import { ClientFeedbackModal } from '@/components/dashboard/clients/client-feedback-modal';
import { MortgageIntelligencePanel } from '@/components/dashboard/intelligence/mortgage-intelligence-panel';
import { clientsQueryKey, useClients, useCreateClient } from '@/hooks/use-clients';
import { advisersQueryKey, useAdvisers } from '@/hooks/use-settings';
import {
  useDashboardBootstrap,
  useDashboardPipeline,
  LIVE_CLIENTS_QUERY,
  LIVE_CASES_QUERY,
  dashboardBootstrapQueryKey,
} from '@/hooks/use-dashboard-bootstrap';
import { usePortalInvite } from '@/hooks/use-portal-invite';
import { casesQueryKey, useCases, useCreateCase } from '@/hooks/use-cases';
import { useAdviserVisibility, useIsAdmin, useOrgProfile, usePlanFeature } from '@/hooks/use-org';
import { useUploadDocument } from '@/hooks/use-documents';
import { useMarkMessageRead, useMessages, applyMessagesReadToCache } from '@/hooks/use-messages';
import { getCachedSessionToken } from '@/lib/api/session-token';
import { clearAuthenticated, getSessionUsername } from '@/lib/auth/demo-session';
import {
  aiApi,
  casesApi,
  clientsApi,
  lendersApi,
  complianceApi,
  feesApi,
  protectionApi,
  rateEndsApi,
  reportsApi,
  documentsApi,
  formatApiError,
  getApiErrorFieldMap,
  getApiErrorDetails,
  isApiErrorCode,
  API_ERROR_CODES,
  messagesApi,
  normalizeAiReportSections,
  type AiReport,
  type Case,
  type CaseFeeRecordView,
  type CaseSummary,
  type CaseStage,
  type ClientSummary,
  type CreateCaseInput,
  type CreateClientInput,
  type ExistingMortgageView,
  type ExistingProductInput,
  type FeeBasis,
  type FeeStatus,
  type ProtectionPolicy,
  type ProtectionStatus,
  type ProtectionType,
  type AdviserRecord,
  type DocumentType,
  type MessageRecord,
  type MessageChannel,
  type MessageDeliveryMeta,
  type ReportTemplate,
  type TimelineEntry,
  type ProductConsidered,
  type UpsertFactFindInput,
  type ApiSuccessResponse,
  type CaseComplianceSnapshot,
  type ComplianceOverviewPayload,
  type DashboardBootstrapPayload,
} from '@/lib/api/client';
import { formatClientName, formatClientInitials } from '@/lib/api/client-display';
import {
  applyCreatedCaseToCache,
  applyCreatedClientToCache,
  applyImportedClientsToCache,
  applyUpdatedClientToCache,
  applyDeletedClientsToCache,
  applyUpdatedCaseToCache,
  softInvalidateDashboardLists,
} from '@/lib/api/query-cache';
import {
  readDashboardBootstrapSnapshot,
  writeDashboardBootstrapSnapshot,
} from '@/lib/api/dashboard-cache';
import { searchLenders, type LenderSearchHit } from '@/lib/lenders/directory';
import { mountLenderSelect } from '@/lib/lenders/mount-lender-select';
import {
  appendNoteThread,
  dateInputToIso,
  formatPropertySummary,
  isoToDateInput,
  parseNoteThread,
  type CaseOpsDraft,
} from '@/lib/cases/overview-ops';
import {
  computeRateDelta,
  formatGbp,
  formatRatePct,
  type ExistingProductDraft,
} from '@/lib/cases/product-transfer-demo';
import { radarCaseIds } from '@/lib/cases/prd16-store';
import {
  applyOverride,
  discardedReportLines,
  expectedComparisonsForProfiles,
  loadStoredProfile,
  screenLendersForProfile,
  storeProfile,
  type CaseProfileParams,
  type CaseProfileTag,
  type LenderScreeningRow,
} from '@/lib/cases/prd20-lender-screening';

/** Persist current bootstrap-shaped lists so the iframe can paint instantly next load. */
function persistLiveListsSnapshot(
  clients: ClientSummary[],
  cases: CaseSummary[],
  advisers: AdviserRecord[],
) {
  writeDashboardBootstrapSnapshot({
    org: null,
    clients,
    cases,
    advisers,
  });
}

// ── Inline upload modal used by the live demo iframe ─────────────────────────

const DOC_TYPE_OPTIONS: { value: DocumentType; label: string }[] = [
  { value: 'ID', label: 'Identity' },
  { value: 'INCOME', label: 'Income' },
  { value: 'FINANCIAL', label: 'Financial' },
  { value: 'LENDER', label: 'Lender' },
  { value: 'COMPLIANCE', label: 'Compliance' },
  { value: 'OTHER', label: 'Other' },
];

function uploadFileKey(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function IframeUploadModal({
  caseId,
  onClose,
  onUploaded,
}: {
  caseId: string | null;
  onClose: () => void;
  onUploaded: (doc: { id: string; name: string; documentType: DocumentType; caseId?: string }) => void | Promise<void>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [docType, setDocType] = useState<DocumentType>('OTHER');
  const [satisfies, setSatisfies] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadIndex, setUploadIndex] = useState(0);
  const { mutateAsync: upload, isPending } = useUploadDocument();

  function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    setSelectedFiles((current) => {
      const seen = new Set(current.map(uploadFileKey));
      const next = [...current];
      for (const file of incoming) {
        const key = uploadFileKey(file);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(file);
      }
      return next;
    });
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeFile(key: string) {
    setSelectedFiles((current) => current.filter((file) => uploadFileKey(file) !== key));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedFiles.length === 0) { setError('Please select a file.'); return; }
    if (!caseId) { setError('No case selected.'); return; }
    setError(null);
    const doneKeys = new Set<string>();
    try {
      for (let index = 0; index < selectedFiles.length; index += 1) {
        const selectedFile = selectedFiles[index];
        setUploadIndex(index + 1);
        let name = selectedFile.name;
        let documentType = docType;
        if (satisfies === 'identity') {
          documentType = 'ID';
          if (!/passport|driving|identity/i.test(name)) name = `Identity ${name}`;
        } else if (satisfies) {
          name = `${satisfies} - ${name}`;
          if (documentType === 'OTHER') documentType = 'COMPLIANCE';
        }
        const result = await upload({ file: selectedFile, name, documentType, caseId });
        doneKeys.add(uploadFileKey(selectedFile));
        await onUploaded({ id: result.data.id, name: result.data.name, documentType: result.data.documentType as DocumentType, caseId: result.data.caseId ?? caseId ?? undefined });
      }
      onClose();
    } catch (err) {
      const done = doneKeys.size
        ? `Uploaded ${doneKeys.size} file${doneKeys.size === 1 ? '' : 's'}. `
        : '';
      setError(done + formatApiError(err, { fallback: 'Upload failed. Please try again.' }));
      if (doneKeys.size) {
        setSelectedFiles((current) => current.filter((file) => !doneKeys.has(uploadFileKey(file))));
      }
    }
  }

  const fileCountLabel = selectedFiles.length === 1 ? '1 file selected' : `${selectedFiles.length} files selected`;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
          <h2 className="text-sm font-bold text-gray-900">Upload documents</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="space-y-4 px-6 py-5">
            <div
              onClick={() => { if (!isPending) fileInputRef.current?.click(); }}
              onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragLeave={(event) => { event.preventDefault(); setDragOver(false); }}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                if (!isPending) addFiles(event.dataTransfer.files);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 transition-colors ${dragOver || selectedFiles.length ? 'border-teal-400 bg-teal-50' : 'border-gray-200 bg-gray-50 hover:border-teal-300'}`}
            >
              {selectedFiles.length ? (
                <>
                  <FileText className="h-8 w-8 text-teal-500" />
                  <p className="text-sm font-medium text-gray-800 text-center">{fileCountLabel}</p>
                  <ul className="max-h-36 w-full space-y-1 overflow-y-auto text-left">
                    {selectedFiles.map((file) => {
                      const key = uploadFileKey(file);
                      return (
                        <li key={key} className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1 text-xs text-gray-600">
                          <span className="truncate">{file.name}</span>
                          <button
                            type="button"
                            onClick={(event) => { event.stopPropagation(); removeFile(key); }}
                            className="shrink-0 text-gray-400 hover:text-red-500"
                          >
                            Remove
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-xs text-gray-400">Add more files, or drop them here.</p>
                </>
              ) : (
                <>
                  <Upload className="h-8 w-8 text-gray-400" />
                  <p className="text-sm font-medium text-gray-700">Click to choose files, or drop them here</p>
                  <p className="text-xs text-gray-400">PDF, images, Word, Excel — up to 50 MB each. Select or drop as many as you need.</p>
                </>
              )}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="sr-only"
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => addFiles(event.target.files ?? [])}
                accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1.5">
                {selectedFiles.length > 1 ? 'These files satisfy' : 'This file satisfies'}
              </label>
              <select value={satisfies} onChange={(e) => setSatisfies(e.target.value)} className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none">
                <option value="">No specific checklist item</option>
                <option value="Initial Disclosure Document">Initial disclosure</option>
                <option value="Customer Privacy Notice">Privacy notice</option>
                <option value="Terms of Business">Terms of business</option>
                <option value="ESIS">ESIS</option>
                <option value="Survey response">Survey response</option>
                <option value="identity">Identity document</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1.5">Document type</label>
              <select value={docType} onChange={e => setDocType(e.target.value as DocumentType)} className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none">
                {DOC_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>}
          </div>
          <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4">
            <button type="button" onClick={onClose} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50">Cancel</button>
            <button type="submit" disabled={selectedFiles.length === 0 || isPending} className="flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-white hover:bg-teal-600 disabled:opacity-50">
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {isPending
                ? `Uploading ${uploadIndex} of ${selectedFiles.length}`
                : selectedFiles.length > 1
                  ? `Upload ${selectedFiles.length} files`
                  : 'Upload'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const LIVE_CLIENTS_QUERY_DEMO = { page: 1, perPage: 100 } as const;
const LIVE_CASES_QUERY_DEMO = { page: 1, perPage: 100 } as const;

type DemoTab = 'overview' | 'clients' | 'cases' | 'protection' | 'messages' | 'ai' | 'compliance' | 'intelligence' | 'calculator' | 'settings';

const DEMO_TABS: readonly DemoTab[] = [
  'overview',
  'clients',
  'cases',
  'protection',
  'messages',
  'ai',
  'compliance',
  'intelligence',
  'calculator',
  'settings',
] as const;

/** Map `?tab=` (and iframe aliases) → parent DemoTab. */
function demoTabFromParam(raw: string | null | undefined): DemoTab | null {
  if (!raw) return null;
  if (raw === 'calculators') return 'calculator';
  if ((DEMO_TABS as readonly string[]).includes(raw)) return raw as DemoTab;
  return null;
}

function demoTabToParam(tab: DemoTab): string | null {
  if (tab === 'overview') return null;
  return tab;
}

/** Iframe query `tab` value for the HTML prototype. */
function demoTabToIframeParam(tab: DemoTab): string {
  if (tab === 'calculator') return 'calculators';
  if (tab === 'settings' || tab === 'intelligence') return 'overview';
  return tab;
}

function resolveDemoTabFromSearch(sp: { get: (key: string) => string | null }): DemoTab {
  const billing = sp.get('billing');
  if (billing === 'success' || billing === 'cancel') return 'settings';
  return demoTabFromParam(sp.get('tab')) ?? 'overview';
}

/** Prefer the address bar — Next soft-nav can lag behind optimistic tab switches. */
function readLocationSearchParams(
  fallback: { toString: () => string },
): URLSearchParams {
  if (typeof window !== 'undefined') {
    return new URLSearchParams(window.location.search);
  }
  return new URLSearchParams(fallback.toString());
}

function locationHref(pathname: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

type NavItem =
  | { id: DemoTab; label: string; iconUrl: string; badge?: string }
  | { id: DemoTab; label: string; icon: LucideIcon; badge?: string };

const navItems: NavItem[] = [
  { id: 'overview', label: 'Overview', iconUrl: '/assets/dashboard_customize.svg' },
  { id: 'clients', label: 'Clients', iconUrl: '/assets/people.svg' },
  { id: 'cases', label: 'Cases', iconUrl: '/assets/cases.svg' },
  { id: 'protection', label: 'Protection', icon: Shield, badge: 'NEW' },
  { id: 'messages', label: 'Messages', iconUrl: '/assets/chat.svg' },
  { id: 'ai', label: 'Reports', iconUrl: '/assets/smart_toy.svg' },
  { id: 'intelligence', label: 'Mortgage Intel', icon: TrendingUp, badge: 'NEW' },
  { id: 'compliance', label: 'Compliance', icon: ShieldCheck },
  { id: 'calculator', label: 'Calculator', icon: CalculatorIcon },
  { id: 'settings', label: 'Settings', icon: Settings },
];

// Desktop sidebar — Settings lives in the profile menu, not the nav list.
const sidebarNavItems = navItems.filter((item) => item.id !== 'settings');

// Bottom nav shows 5 primary tabs on mobile; AI Reports + Calculator live under Settings.
const MOBILE_NAV_IDS: DemoTab[] = ['overview', 'clients', 'cases', 'messages', 'settings'];
const mobileNavItems = navItems.filter((item) => MOBILE_NAV_IDS.includes(item.id));
// Teal filter (#00B8D9) applied to black SVG icon images on active state.
const MOBILE_ICON_ACTIVE_FILTER =
  'invert(55%) sepia(94%) saturate(400%) hue-rotate(155deg) brightness(100%) contrast(100%)';

function isEmbeddedPanelTab(tab: DemoTab): tab is 'calculator' | 'settings' | 'intelligence' {
  return tab === 'calculator' || tab === 'settings' || tab === 'intelligence';
}

function readReportRange(data: { from?: unknown; to?: unknown; asOf?: unknown }) {
  const from = typeof data.from === 'string' && data.from ? data.from : undefined;
  const to =
    typeof data.to === 'string' && data.to
      ? data.to
      : typeof data.asOf === 'string' && data.asOf
        ? data.asOf
        : undefined;
  return { from, to };
}

function timeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function resolveClerkDisplayName(clerkUser: ReturnType<typeof useUser>['user']): string | null {
  if (!clerkUser) return null;
  if (clerkUser.fullName) return clerkUser.fullName;
  const first = clerkUser.firstName;
  const last = clerkUser.lastName;
  if (first && last) return `${first} ${last}`;
  if (first) return first;
  const email = clerkUser.primaryEmailAddress?.emailAddress;
  if (email) return email.split('@')[0] ?? null;
  return null;
}


function applyGreetingToIframe(doc: Document, displayName: string) {
  const greetEl = doc.querySelector('.dash-greet-name');
  if (greetEl) {
    greetEl.textContent = `${timeGreeting()}, ${displayName}`;
  }
}

const DEMO_NOTIFICATIONS = [
  { id: 'demo-1', initials: 'SM', name: 'Sarah Mitchell', preview: 'Uploaded 2 new documents to KOC-0001-A', time: '2m ago', color: '#CE652D' },
  { id: 'demo-2', initials: 'JJ', name: 'James John', preview: 'Requested a call-back for KOC-0012', time: '14m ago', color: '#2D9D7A' },
  { id: 'demo-3', initials: 'S', name: 'System', preview: 'Lender criteria updated — 3 products affected', time: '1h ago', color: '#00B8D9' },
  { id: 'demo-4', initials: 'JJ', name: 'Jane Joe', preview: 'Signed the suitability letter', time: '2h ago', color: '#857ABE' },
  { id: 'demo-5', initials: 'AS', name: 'Amon Stone', preview: 'New enquiry submitted via portal', time: '3h ago', color: '#E04B4B' },
] as const;

const NOTIF_AVATAR_COLORS = ['#CE652D', '#2D9D7A', '#00B8D9', '#857ABE', '#E04B4B', '#0F6E56'] as const;

type NotificationItem = {
  id: string;
  initials: string;
  name: string;
  preview: string;
  time: string;
  color: string;
  caseId?: string;
};

type MessageWithContext = MessageRecord & {
  client?: {
    id?: string;
    firstName?: string;
    lastName?: string;
    companyName?: string | null;
    clientType?: ClientSummary['clientType'];
  } | null;
  case?: { id?: string; referenceNumber?: string } | null;
};

function formatNotifRelativeTime(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime();
  const mins = Math.round(diff / 60000);
  const hours = Math.round(diff / 3600000);
  const days = Math.round(diff / 86400000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  });
}

type LiveDemoPageProps = {
  /** Logo link target — `/` on marketing demo, `/dashboard` when signed in. */
  homeHref?: string;
};

const clientDeleteInflight = new Map<string, Promise<void>>();

function deleteClientShared(token: string, clientId: string) {
  const existing = clientDeleteInflight.get(clientId);
  if (existing) return existing;
  const task = clientsApi
    .delete(token, clientId)
    .then(() => undefined)
    .finally(() => {
      if (clientDeleteInflight.get(clientId) === task) clientDeleteInflight.delete(clientId);
    });
  clientDeleteInflight.set(clientId, task);
  return task;
}

export function LiveDemoPage({ homeHref = '/' }: LiveDemoPageProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, isLoaded: clerkLoaded } = useUser();
  const { getToken, signOut, isLoaded: authLoaded, isSignedIn } = useAuth();
  const [demoUsername, setDemoUsername] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DemoTab>(() => resolveDemoTabFromSearch(searchParams));
  /** First iframe paint uses this so reload restores the URL tab without remounting on every switch. */
  const initialIframeTabRef = useRef<string>(
    (() => {
      const raw = searchParams.get('tab');
      if (raw === 'calculators') return 'calculators';
      return demoTabToIframeParam(resolveDemoTabFromSearch(searchParams));
    })(),
  );
  /** Skip the first ko:switch-tab after load — iframe already opened on the URL tab. */
  const skipNextIframeTabSyncRef = useRef(true);
  /**
   * Tab we just wrote to the address bar via history API.
   * Ignores stale Next `useSearchParams` until the router catches up (or the user goes back).
   */
  const pendingTabUrlRef = useRef<DemoTab | null>(null);
  /** Once opened, keep Settings/Calculator/Intelligence mounted (hidden) so return visits don't remount. */
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{
    section: SettingsSection;
  } | null>(null);
  const [calculatorMounted, setCalculatorMounted] = useState(false);
  const [intelligenceMounted, setIntelligenceMounted] = useState(false);
  const isDashboard = homeHref === '/dashboard';
  const isClerkUser = Boolean(user);
  const [frameHeight, setFrameHeight] = useState<number>(1200);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [factFindOpen, setFactFindOpen] = useState(false);
  /** Protection drawer (and similar) — lock iframe to visible viewport so fixed drawers aren't clipped by the parent sidebar/scroll shell. */
  const [protectionDrawerOpen, setProtectionDrawerOpen] = useState(false);
  const iframeViewportLocked = factFindOpen || protectionDrawerOpen;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const factFindLenderSelectRef = useRef<ReturnType<typeof mountLenderSelect> | null>(null);
  const overviewLenderSelectRef = useRef<ReturnType<typeof mountLenderSelect> | null>(null);
  const overviewLenderSaveTimerRef = useRef<number | null>(null);
  const [uploadModal, setUploadModal] = useState<{ caseId: string } | null>(null);
  const [importClientsOpen, setImportClientsOpen] = useState(false);
  const [editClientId, setEditClientId] = useState<string | null>(null);
  const [feedbackClientId, setFeedbackClientId] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [demoUnreadNotifIds, setDemoUnreadNotifIds] = useState<string[]>(() =>
    DEMO_NOTIFICATIONS.map((n) => n.id),
  );
  const [markingAllNotifs, setMarkingAllNotifs] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notifOpen && !profileOpen) return;
    function handleOutside(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notifOpen, profileOpen]);
  // Stable ref so onLoad/click closures always call the current getToken.
  const getTokenRef = useRef(getToken);
  useEffect(() => { getTokenRef.current = getToken; }, [getToken]);
  const viewStageRef = useRef<(caseId: string, stage: string) => void>(() => {});
  const openResearchStageRef = useRef<(caseId: string, stage?: string) => Promise<void>>(
    async () => {},
  );

  async function searchLendersForSelect(query: string): Promise<LenderSearchHit[]> {
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return searchLenders(query);
      const res = await lendersApi.search(token, query);
      const rows = res.data ?? [];
      if (!rows.length) return searchLenders(query);
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        isOther: row.source === 'OTHER' || /^other$/i.test(row.name),
      }));
    } catch {
      return searchLenders(query);
    }
  }
  // Track the currently open case so async click handlers can reference it.
  const activeCaseIdRef = useRef<string>('');
  const liveCaseFeesRef = useRef<Record<string, CaseFeeRecordView[]>>({});

  function draftToExistingProductInput(draft: ExistingProductDraft): ExistingProductInput {
    const ercNum = draft.erc ? Number(String(draft.erc).replace(/[^0-9.]/g, '')) : NaN;
    return {
      lenderName: draft.lender.trim(),
      ...(draft.productName?.trim() ? { productName: draft.productName.trim() } : {}),
      ...(draft.rateType?.trim() ? { rateType: draft.rateType.trim() } : {}),
      ...(draft.currentRate != null && Number.isFinite(Number(draft.currentRate))
        ? { currentRate: Number(draft.currentRate) }
        : {}),
      ...(draft.rateEndsAt ? { rateEndsAt: draft.rateEndsAt } : {}),
      ...(draft.monthlyPayment != null && Number.isFinite(Number(draft.monthlyPayment))
        ? { monthlyPayment: Number(draft.monthlyPayment) }
        : {}),
      ...(draft.outstandingBalance != null && Number.isFinite(Number(draft.outstandingBalance))
        ? { outstandingBalance: Number(draft.outstandingBalance) }
        : {}),
      ...(draft.remainingTermYears != null && Number(draft.remainingTermYears) > 0
        ? { remainingTermMonths: Math.round(Number(draft.remainingTermYears) * 12) }
        : {}),
      ...(Number.isFinite(ercNum) && ercNum > 0 ? { ercAmount: ercNum } : {}),
      ...(draft.ercEndsAt ? { ercEndsAt: draft.ercEndsAt } : {}),
      ...(draft.accountRef?.trim() ? { accountReference: draft.accountRef.trim() } : {}),
    };
  }

  function existingProductInputToDraft(
    raw: ExistingProductInput | Record<string, unknown> | null | undefined,
  ): ExistingProductDraft | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const lender =
      typeof obj.lenderName === 'string' && obj.lenderName.trim()
        ? obj.lenderName.trim()
        : typeof obj.lender === 'string'
          ? obj.lender.trim()
          : '';
    if (!lender && !obj.rateEndsAt) return null;
    const remMonths = typeof obj.remainingTermMonths === 'number' ? obj.remainingTermMonths : null;
    const remYears =
      typeof obj.remainingTermYears === 'number'
        ? obj.remainingTermYears
        : remMonths && remMonths > 0
          ? Math.max(1, Math.round(remMonths / 12))
          : null;
    const ercText =
      typeof obj.erc === 'string'
        ? obj.erc
        : obj.ercAmount != null
          ? `£${Number(obj.ercAmount).toLocaleString('en-GB')}`
          : obj.ercPct != null
            ? `${obj.ercPct}%`
            : '';
    return {
      lender,
      productName: typeof obj.productName === 'string' ? obj.productName : undefined,
      rateType: typeof obj.rateType === 'string' ? obj.rateType : undefined,
      currentRate: typeof obj.currentRate === 'number' ? obj.currentRate : null,
      rateEndsAt: typeof obj.rateEndsAt === 'string' ? obj.rateEndsAt.slice(0, 10) : undefined,
      monthlyPayment: typeof obj.monthlyPayment === 'number' ? obj.monthlyPayment : null,
      outstandingBalance:
        typeof obj.outstandingBalance === 'number' ? obj.outstandingBalance : null,
      remainingTermYears: remYears,
      erc: ercText || undefined,
      ercEndsAt: typeof obj.ercEndsAt === 'string' ? obj.ercEndsAt.slice(0, 10) : undefined,
      accountRef:
        typeof obj.accountReference === 'string'
          ? obj.accountReference
          : typeof obj.accountRef === 'string'
            ? obj.accountRef
            : undefined,
    };
  }

  function mapRateEndToProto(row: ExistingMortgageView) {
    const c = row.client;
    const fallbackClient = clientsDataRef.current.find((cl) => cl.id === row.clientId);
    const clientName = c
      ? formatClientName({
          clientType: (c.clientType as ClientSummary['clientType']) ?? 'INDIVIDUAL',
          companyName: c.companyName,
          firstName: c.firstName,
          lastName: c.lastName,
        })
      : fallbackClient
        ? formatClientName(fallbackClient)
        : 'Client';
    const rateTypeLabel =
      row.rateType === 'TRACKER'
        ? 'Tracker'
        : row.rateType === 'DISCOUNT'
          ? 'Discount'
          : row.rateType === 'FIXED'
            ? 'Fixed'
            : row.rateType;
    const adviserName = c?.assignedMember
      ? `${c.assignedMember.firstName} ${c.assignedMember.lastName}`.trim()
      : 'Unassigned';
    const sourceLabel =
      row.source === 'CASE_COMPLETION'
        ? 'Case completion'
        : row.source === 'FACT_FIND'
          ? 'Fact-Find'
          : 'Manual';
    const statusLabel =
      row.workflowStatus === 'DISMISSED'
        ? 'Dismissed'
        : row.workflowStatus === 'CONTACTED'
          ? 'Contacted'
          : 'Not contacted';
    return {
      id: row.id,
      clientId: row.clientId,
      clientName,
      lender: row.lenderName || row.lenderOtherName || 'Lender',
      rateType: rateTypeLabel,
      currentRatePct: row.currentRate ?? 0,
      rateEndsAt: row.rateEndsAt ? String(row.rateEndsAt).slice(0, 10) : '',
      balance: row.balance != null ? Number(row.balance) : 0,
      adviser: adviserName,
      source: sourceLabel,
      status: statusLabel,
      skipped: row.workflowStatus === 'DISMISSED',
    };
  }

  function mapProtectionPolicyToProto(p: ProtectionPolicy) {
    const clientObj = p.client;
    const fallbackClient = clientsDataRef.current.find((cl) => cl.id === p.clientId);
    const clientName = clientObj
      ? formatClientName({
          clientType: (clientObj.clientType as ClientSummary['clientType']) ?? 'INDIVIDUAL',
          companyName: clientObj.companyName,
          firstName: clientObj.firstName,
          lastName: clientObj.lastName,
        })
      : fallbackClient
        ? formatClientName(fallbackClient)
        : 'Client';
    return {
      id: p.id,
      clientId: p.clientId,
      clientName,
      caseId: p.caseId ?? null,
      caseRef: p.case?.referenceNumber ?? null,
      type: p.type,
      otherTypeName: p.otherTypeName ?? '',
      provider: p.provider ?? '',
      policyNumber: p.policyNumber ?? '',
      coverAmount: p.coverAmount,
      monthlyPremium: p.monthlyPremium,
      termYears: p.termYears,
      status: p.status,
      businessDoneAt: p.businessDoneAt ? String(p.businessDoneAt).slice(0, 10) : null,
      adviserName: p.assignedMember
        ? `${p.assignedMember.firstName} ${p.assignedMember.lastName}`.trim()
        : '—',
      notes: p.notes ?? '',
      createdAt: String(p.createdAt),
      updatedAt: String(p.updatedAt),
    };
  }

  async function refreshLiveFeatureStores(idoc?: Document | null) {
    if (!isPersonalDashboard) return;
    const doc = idoc ?? iframeRef.current?.contentDocument;
    const iwin = doc?.defaultView as
      | (Window & {
          koSetLiveFeesSummary?: (summary: unknown) => void;
          koSetLiveRateEnds?: (rows: unknown[]) => void;
          koSetLiveProtectionPolicies?: (rows: unknown[]) => void;
        })
      | null
      | undefined;
    if (!iwin) return;
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      const canFees = bootstrapData?.data.org?.role !== 'VIEWER';
      const [rateRes, protRes, feesRes] = await Promise.all([
        rateEndsApi.listWorklist(token, { page: 1, perPage: 100 }).catch(() => null),
        protectionApi.list(token, { perPage: 100 }).catch(() => null),
        canFees ? feesApi.summary(token).catch(() => null) : Promise.resolve(null),
      ]);
      if (rateRes?.data) {
        iwin.koSetLiveRateEnds?.(rateRes.data.map(mapRateEndToProto));
      }
      if (protRes?.data) {
        iwin.koSetLiveProtectionPolicies?.(protRes.data.map(mapProtectionPolicyToProto));
      }
      if (feesRes?.data) {
        iwin.koSetLiveFeesSummary?.(feesRes.data);
      }
    } catch {
      // Best-effort sync; UI renders clean empty defaults.
    }
  }
  // Cache opened case detail for cross-tab message sync.
  const caseDetailRef = useRef<
    Record<
      string,
      {
        referenceNumber?: string;
        type?: string;
        stage?: string;
        client?: { firstName?: string; lastName?: string };
        selectedLender?: string;
        selectedProduct?: string;
        selectedRate?: number;
        selectedFee?: number;
        adviserNotes?: string;
        comparisonNote?: string | null;
        loanAmount?: number;
        propertyValue?: number;
        termYears?: number;
        ltv?: number;
      }
    >
  >({});
  const hubMessagesRef = useRef<Record<string, MessageRecord[]>>({});
  /** In-flight optimistic sends — never dropped by list refresh / confirm races. */
  const pendingMessagesRef = useRef<Record<string, MessageRecord[]>>({});
  const messagesListGenRef = useRef(0);
  const hubMetaRef = useRef<Record<string, { name: string; caseRef: string; caseSub: string; stage: string; type: 'client' | 'system' }>>({});
  const clientsDataRef = useRef<ClientSummary[]>([]);
  const casesDataRef = useRef<CaseSummary[]>([]);
  const pipelineCasesRef = useRef<CaseSummary[]>([]);
  const advisersDataRef = useRef<AdviserRecord[]>([]);
  /** Newly created clients kept until bootstrap/list queries catch up (avoids sync wipe). */
  const pendingCreatedClientsRef = useRef<ClientSummary[]>([]);
  /** Clients removed this session, so a stale list cannot paint them again. */
  const deletedClientIdsRef = useRef(new Set<string>());
  const clientsLoadingRef = useRef(false);
  const casesLoadingRef = useRef(false);
  const unreadMessagesCountRef = useRef(0);
  const hasMessagesRef = useRef(true);
  const hasAiReportsRef = useRef(true);
  const showEmbeddedPanel = isEmbeddedPanelTab(activeTab);
  const queryClient = useQueryClient();

  const writeTabHref = useCallback(
    (href: string, tabKey: DemoTab, options?: { replace?: boolean }) => {
      const currentHref =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}`
          : locationHref(pathname, new URLSearchParams(searchParams.toString()));
      if (href === currentHref) return;

      pendingTabUrlRef.current = tabKey;
      // Same-route `router.push(?tab=)` soft-nav often stalls on this dashboard and
      // leaves the address bar stuck. History API updates immediately; popstate +
      // location reads keep React in sync without double history entries.
      if (typeof window === 'undefined') return;
      if (options?.replace) window.history.replaceState(window.history.state, '', href);
      else window.history.pushState(window.history.state, '', href);
    },
    [pathname, searchParams],
  );

  const selectTab = useCallback(
    (tab: DemoTab, options?: { replace?: boolean }) => {
      setActiveTab(tab);
      if (tab === 'settings') setSettingsMounted(true);
      if (tab === 'calculator') setCalculatorMounted(true);
      if (tab === 'intelligence') setIntelligenceMounted(true);

      const params = readLocationSearchParams(searchParams);
      const tabParam = demoTabToParam(tab);
      if (tabParam) params.set('tab', tabParam);
      else params.delete('tab');
      if (tab !== 'intelligence') params.delete('caseId');

      writeTabHref(locationHref(pathname, params), tab, options);
    },
    [pathname, searchParams, writeTabHref],
  );

  const openIntelligence = useCallback(
    (caseId?: string, options?: { replace?: boolean }) => {
      setActiveTab('intelligence');
      setIntelligenceMounted(true);
      const params = readLocationSearchParams(searchParams);
      params.set('tab', 'intelligence');
      if (caseId) params.set('caseId', caseId);
      else params.delete('caseId');
      writeTabHref(locationHref(pathname, params), 'intelligence', options);
    },
    [pathname, searchParams, writeTabHref],
  );

  const applyTabFromLocation = useCallback(() => {
    const sp = readLocationSearchParams(searchParams);
    const raw = sp.get('tab');
    const next = resolveDemoTabFromSearch(sp);
    if (pendingTabUrlRef.current !== null) {
      const pending = pendingTabUrlRef.current;
      if (next === pending) {
        pendingTabUrlRef.current = null;
      } else if (searchParams.get('tab') !== raw) {
        // Next soft-nav still on the old ?tab= — don't snap activeTab backward.
        return;
      } else {
        pendingTabUrlRef.current = null;
      }
    }
    setActiveTab((prev) => (prev === next ? prev : next));
    if (next === 'settings') setSettingsMounted(true);
    if (next === 'calculator') setCalculatorMounted(true);
    if (next === 'intelligence') setIntelligenceMounted(true);
  }, [searchParams]);

  // Keep tab state in sync with the URL (reload + browser back/forward).
  useEffect(() => {
    applyTabFromLocation();
  }, [applyTabFromLocation]);

  useEffect(() => {
    const onPopState = () => {
      pendingTabUrlRef.current = null;
      applyTabFromLocation();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyTabFromLocation]);

  useEffect(() => {
    if (activeTab === 'settings') setSettingsMounted(true);
    if (activeTab === 'calculator') setCalculatorMounted(true);
    if (activeTab === 'intelligence') setIntelligenceMounted(true);
  }, [activeTab]);

  // Idle-warm Settings after first paint so its API routes don't cold-compile with /dashboard.
  useEffect(() => {
    if (!(isDashboard && authLoaded && isSignedIn) || settingsMounted) return;
    let cancelled = false;
    const mount = () => {
      if (!cancelled) setSettingsMounted(true);
    };
    let idleId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      idleId = window.requestIdleCallback(mount, { timeout: 10000 });
    } else {
      timeoutId = setTimeout(mount, 5000);
    }
    return () => {
      cancelled = true;
      if (idleId !== undefined && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [isDashboard, authLoaded, isSignedIn, settingsMounted]);

  useEffect(() => {
    if (!isDashboard && clerkLoaded && isClerkUser) {
      router.replace('/dashboard');
    }
  }, [isDashboard, clerkLoaded, isClerkUser, router]);

  /** Signed-in app at /dashboard — real API data and personalised UI. */
  const isPersonalDashboard = isDashboard && authLoaded && isSignedIn;
  /** Marketing /demo — always mock "Alex" content, never live API. */
  const isMockDemo = !isDashboard;
  const profileInitial = useMemo(() => {
    const source = user?.firstName ?? user?.username ?? demoUsername ?? 'U';
    return source.charAt(0).toUpperCase() || 'U';
  }, [demoUsername, user?.firstName, user?.username]);
  const handleProfileLogout = useCallback(async () => {
    setProfileOpen(false);
    if (isClerkUser) {
      await signOut({ redirectUrl: '/' });
      return;
    }
    clearAuthenticated();
    router.push('/sign-in');
  }, [isClerkUser, router, signOut]);

  const { data: bootstrapData, isLoading: bootstrapLoading, isError: bootstrapError } =
    useDashboardBootstrap({
      enabled: isPersonalDashboard,
    });
  const { data: pipelineData } = useDashboardPipeline({
    enabled: isPersonalDashboard && !bootstrapData?.data.cases,
  });

  const { data: clientsData, isLoading: clientsLoading } = useClients(LIVE_CLIENTS_QUERY, {
    enabled: isPersonalDashboard && bootstrapError,
  });
  const { data: casesData, isLoading: casesLoading } = useCases(LIVE_CASES_QUERY, {
    enabled: isPersonalDashboard && bootstrapError,
  });
  const { data: advisersData } = useAdvisers({
    enabled: isPersonalDashboard && bootstrapError,
  });
  const { mutateAsync: createClient } = useCreateClient();
  const { mutateAsync: inviteToPortal } = usePortalInvite();
  const { mutateAsync: createCase } = useCreateCase();
  const hasMessages = usePlanFeature('messages');
  const hasAiReports = usePlanFeature('ai_reports');
  const isAdminFromOrg = useIsAdmin();
  const isAdmin = isAdminFromOrg || bootstrapData?.data.org?.role === 'ADMIN';
  const { data: orgProfile } = useOrgProfile();
  const { canViewAiSummaries } = useAdviserVisibility();
  const currentPlanLabel = useMemo(() => {
    if (isMockDemo) return 'Starter';
    const access = orgProfile?.billing?.access;
    if (access === 'trial') return 'Free trial';
    if (access === 'complimentary') return 'Complimentary';
    const plan = orgProfile?.plan ?? 'STARTER';
    if (plan === 'PROFESSIONAL') return 'Professional';
    if (plan === 'ENTERPRISE') return 'Enterprise';
    return 'Starter';
  }, [isMockDemo, orgProfile?.billing?.access, orgProfile?.plan]);
  const showPlanUpgrade = currentPlanLabel === 'Starter';
  const sidebarUserEmail = useMemo(() => {
    if (isMockDemo) return 'alex@koplatform.demo';
    return user?.primaryEmailAddress?.emailAddress ?? demoUsername ?? '';
  }, [demoUsername, isMockDemo, user?.primaryEmailAddress?.emailAddress]);
  const openBillingSettings = useCallback(() => {
    setActiveTab('settings');
    setSettingsMounted(true);
    setSettingsSectionRequest({ section: 'billing' });
    const params = readLocationSearchParams(searchParams);
    params.set('tab', 'settings');
    params.set('section', 'billing');
    writeTabHref(locationHref(pathname, params), 'settings');
  }, [pathname, searchParams, writeTabHref]);
  const canFetchUnreadNotifs = isPersonalDashboard && hasMessages;
  const clerkEmail = user?.primaryEmailAddress?.emailAddress?.toLowerCase() ?? '';
  const { data: unreadMessagesResponse } = useMessages(
    { unreadOnly: true, page: 1, perPage: 50 },
    { enabled: canFetchUnreadNotifs },
  );
  const { mutateAsync: markMessageRead, isPending: markingNotifsRead } = useMarkMessageRead();

  hasMessagesRef.current = hasMessages;
  hasAiReportsRef.current = hasAiReports && canViewAiSummaries;
  unreadMessagesCountRef.current = !hasMessages
    ? 0
    : (unreadMessagesResponse?.meta?.total ?? unreadMessagesResponse?.data?.length ?? 0);

  {
    const deletedIds = deletedClientIdsRef.current;
    const baseClients = (isPersonalDashboard
      ? (bootstrapData?.data.clients ?? clientsData?.data ?? [])
      : (clientsData?.data ?? [])
    ).filter((client) => !deletedIds.has(client.id));
    const pending = pendingCreatedClientsRef.current.filter((client) => !deletedIds.has(client.id));
    pendingCreatedClientsRef.current = pending;
    if (pending.length > 0) {
      const idsInBase = new Set(baseClients.map((c) => c.id));
      pendingCreatedClientsRef.current = pending.filter((c) => !idsInBase.has(c.id));
      const stillPending = pendingCreatedClientsRef.current;
      clientsDataRef.current =
        stillPending.length > 0
          ? [
              ...stillPending,
              ...baseClients.filter((c) => !stillPending.some((p) => p.id === c.id)),
            ]
          : baseClients;
    } else {
      clientsDataRef.current = baseClients;
    }
  }
  casesDataRef.current = (isPersonalDashboard
    ? (bootstrapData?.data.cases ?? casesData?.data ?? [])
    : (casesData?.data ?? [])
  ).filter((item) => !deletedClientIdsRef.current.has(item.clientId));
  if (pipelineData?.data) pipelineCasesRef.current = pipelineData.data;
  advisersDataRef.current = isPersonalDashboard
    ? (bootstrapData?.data.advisers ?? advisersData?.data ?? [])
    : (advisersData?.data ?? []);
  // Only treat as "loading" when we have nothing to show yet (cached data paints instantly).
  const hasLiveListData =
    clientsDataRef.current.length > 0 ||
    casesDataRef.current.length > 0 ||
    pipelineCasesRef.current.length > 0;
  clientsLoadingRef.current = isPersonalDashboard
    ? (bootstrapError ? clientsLoading : bootstrapLoading) && !hasLiveListData
    : clientsLoading && clientsDataRef.current.length === 0;
  casesLoadingRef.current = isPersonalDashboard
    ? (bootstrapError ? casesLoading : bootstrapLoading) && !hasLiveListData
    : casesLoading && casesDataRef.current.length === 0;

  const intelligenceCases = useMemo(
    () =>
      isPersonalDashboard
        ? (bootstrapData?.data.cases ?? casesData?.data ?? [])
        : (casesData?.data ?? []),
    [isPersonalDashboard, bootstrapData?.data.cases, casesData?.data],
  );
  const intelligenceCasesLoading = casesLoadingRef.current;

  const liveUnreadNotifMessages = useMemo(() => {
    const rows = (unreadMessagesResponse?.data ?? []) as MessageWithContext[];
    return rows.filter((m) => m.direction === 'INBOUND' || m.direction === 'SYSTEM');
  }, [unreadMessagesResponse?.data]);

  const notificationItems = useMemo((): NotificationItem[] => {
    if (!isPersonalDashboard) {
      return DEMO_NOTIFICATIONS.filter((n) => demoUnreadNotifIds.includes(n.id)).map((n) => ({
        ...n,
      }));
    }
    if (!hasMessages) return [];

    return liveUnreadNotifMessages.map((message, index) => {
      const caseFromRef = message.caseId
        ? casesDataRef.current.find((c) => c.id === message.caseId)
        : undefined;
      const clientFromRef = message.clientId
        ? clientsDataRef.current.find((c) => c.id === message.clientId)
        : caseFromRef?.client;

      const clientFields = message.client
        ? {
            firstName: message.client.firstName ?? '',
            lastName: message.client.lastName ?? '',
            companyName: message.client.companyName,
            clientType: message.client.clientType,
          }
        : clientFromRef
          ? {
              firstName: clientFromRef.firstName,
              lastName: clientFromRef.lastName,
              companyName: clientFromRef.companyName,
              clientType: clientFromRef.clientType,
            }
          : null;

      const name =
        message.direction === 'SYSTEM'
          ? 'System'
          : clientFields
            ? formatClientName(clientFields)
            : 'Client';
      const initials =
        message.direction === 'SYSTEM'
          ? 'S'
          : clientFields
            ? formatClientInitials(clientFields)
            : 'CL';
      const caseRef =
        message.case?.referenceNumber ?? caseFromRef?.referenceNumber;
      const bodyPreview = message.body.replace(/\s+/g, ' ').trim();
      const preview = caseRef
        ? `${bodyPreview.slice(0, 72)}${bodyPreview.length > 72 ? '…' : ''} · ${caseRef}`
        : bodyPreview.slice(0, 90) + (bodyPreview.length > 90 ? '…' : '');

      return {
        id: message.id,
        initials,
        name,
        preview: message.subject?.trim() || preview || 'New message',
        time: formatNotifRelativeTime(message.createdAt),
        color: NOTIF_AVATAR_COLORS[index % NOTIF_AVATAR_COLORS.length],
        caseId: message.caseId,
      };
    });
  }, [demoUnreadNotifIds, hasMessages, isPersonalDashboard, liveUnreadNotifMessages]);

  const notifUnread = notificationItems.length;

  const handleMarkAllNotifsRead = useCallback(async () => {
    if (!isPersonalDashboard) {
      setDemoUnreadNotifIds([]);
      return;
    }
    const ids = liveUnreadNotifMessages.map((message) => message.id);
    if (!ids.length) return;
    setMarkingAllNotifs(true);
    applyMessagesReadToCache(queryClient, ids);
    try {
      const token = await getCachedSessionToken(getToken);
      if (!token) return;
      await Promise.allSettled(ids.map((id) => messagesApi.markRead(token, id)));
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['messages'] });
      setMarkingAllNotifs(false);
    }
  }, [getToken, isPersonalDashboard, liveUnreadNotifMessages, queryClient]);

  const handleNotifItemClick = useCallback(
    async (item: NotificationItem) => {
      setNotifOpen(false);
      selectTab('messages');
      if (!isPersonalDashboard) {
        setDemoUnreadNotifIds((prev) => prev.filter((id) => id !== item.id));
        return;
      }
      if (!item.id.startsWith('demo-')) {
        try {
          await markMessageRead(item.id);
        } catch {
          // Cache rolls back via mutation onError; next poll will resync.
        }
      }
    },
    [isPersonalDashboard, markMessageRead, selectTab],
  );

  const postClientsSync = useCallback((clients?: ClientSummary[]) => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow) return;
    const deletedIds = deletedClientIdsRef.current;
    const list = (clients ?? clientsDataRef.current).filter((client) => !deletedIds.has(client.id));
    // Never clobber a sessionStorage/iframe paint with [] while bootstrap is still in flight.
    if (list.length === 0 && clientsLoadingRef.current && deletedIds.size === 0) return;
    iframeWindow.postMessage(
      { type: 'ko:clients-sync', clients: list },
      window.location.origin,
    );
  }, []);

  const postCasesSync = useCallback((cases?: CaseSummary[]) => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow) return;
    const list = cases ?? casesDataRef.current;
    if (list.length === 0 && casesLoadingRef.current) return;
    iframeWindow.postMessage(
      { type: 'ko:cases-sync', cases: list },
      window.location.origin,
    );
  }, []);

  const postAdvisersSync = useCallback((advisers?: AdviserRecord[]) => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow) return;
    const source = advisers ?? advisersDataRef.current;
    // Non-admins only see themselves in Add Client / adviser filters.
    const scoped = isAdmin
      ? source
      : source.filter((a) => a.email.toLowerCase() === clerkEmail);
    const self = scoped[0];
    const selfMemberId = self?.memberId ?? self?.id ?? '';
    const orgRole = bootstrapData?.data.org?.role;
    // PRD-18 FR-6: VIEWER sees milestone dates read-only; others who can open the case may edit.
    const canEditCases = orgRole !== 'VIEWER';
    // PRD-22 FR-6: hide fees chip / pinned Commission / Fees Pipeline for VIEWER (no grey placeholder).
    const canViewFees = orgRole !== 'VIEWER';
    iframeWindow.postMessage(
      {
        type: 'ko:advisers-sync',
        advisers: scoped.map((a) => ({
          ...a,
          // Prefer OrganisationMember id for assignedMemberId payloads.
          id: a.memberId ?? a.id,
          memberId: a.memberId ?? a.id,
        })),
        lockToSelf: !isAdmin,
        isAdmin,
        selfMemberId,
        orgRole: orgRole ?? null,
        canEditCases,
        canViewFees,
      },
      window.location.origin,
    );
    // Direct DOM: the iframe starts with Import hidden, and a postMessage can
    // arrive before koSetClientsImportVisible exists (or a cached HTML file).
    const importBtn = iframeRef.current?.contentDocument?.getElementById('cl-btn-import');
    if (importBtn) {
      importBtn.hidden = !isAdmin;
      importBtn.classList.toggle('hidden', !isAdmin);
    }
  }, [clerkEmail, isAdmin, bootstrapData?.data.org?.role]);

  const syncLiveDataToIframe = useCallback(() => {
    postClientsSync();
    postCasesSync();
    postAdvisersSync();
  }, [postClientsSync, postCasesSync, postAdvisersSync]);

  const overviewCasesNow = () =>
    casesDataRef.current.length > 0 ? casesDataRef.current : pipelineCasesRef.current;

  const renderPersonalOverviewSections = useCallback((idoc: Document) => {
    if (!isPersonalDashboard) return;
    const root = idoc.querySelector<HTMLElement>('#tab-overview .ov-overview-sections');
    if (!root) return;

    const cases = overviewCasesNow();
    const stillLoading = clientsLoadingRef.current || casesLoadingRef.current;
    if (cases.length === 0 && clientsDataRef.current.length === 0 && stillLoading) {
      const iwin = idoc.defaultView as Window & {
        koRenderLiveOverviewPipeline?: (cases: unknown[], options?: { loading?: boolean }) => void;
      };
      iwin?.koRenderLiveOverviewPipeline?.([], { loading: true });
      return;
    }

    if (cases.length === 0 && clientsDataRef.current.length === 0) {
      root.querySelectorAll('.ko-ov-live-block').forEach((el) => el.remove());
      return;
    }

    root.querySelectorAll('.ko-ov-live-block').forEach((el) => el.remove());
    type StageKey = 'lead' | 'factfind' | 'research' | 'application' | 'completion';
    const stageMap: Record<string, StageKey> = {
      ENQUIRY: 'lead',
      FACT_FIND: 'factfind',
      RESEARCH: 'research',
      DIP: 'application',
      OFFER: 'completion',
      COMPLETION: 'completion',
    };
    const stageLabel: Record<StageKey, string> = {
      lead: 'Enquiry',
      factfind: 'Fact-Find',
      research: 'Research',
      application: 'Application',
      completion: 'Offer',
    };
    const stageTone: Record<StageKey, string> = {
      lead: 'lead',
      factfind: 'factfind',
      research: 'research',
      application: 'application',
      completion: 'completion',
    };
    const byStage: Record<StageKey, CaseSummary[]> = {
      lead: [], factfind: [], research: [], application: [], completion: [],
    };
    cases.forEach((c) => {
      const mapped = stageMap[c.stage] ?? 'lead';
      byStage[mapped].push(c);
    });
    const fmtMoney = (n: number) => `£${n.toLocaleString('en-GB')}`;
    const stageValue = (items: CaseSummary[]) => fmtMoney(items.reduce((sum, c) => sum + (c.loanAmount ?? 0), 0));

    const pipelineBlock = idoc.createElement('div');
    pipelineBlock.className = 'ov-glass-block ko-ov-live-block';
    pipelineBlock.innerHTML = `<div class="ov-pipeline-head">
      <div class="ov-pipeline-head-text">
        <h3 class="ov-pipeline-title">Pipeline at a glance</h3>
        <p class="ov-pipeline-sub">Volume and value by stage</p>
      </div>
      <button type="button" class="ov-pipeline-action" onclick="showTab('cases')" aria-label="View cases">
        <span>View Cases</span>
        <span class="ov-pipeline-action-icon" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></span>
      </button>
    </div>`;
    const kanbanSection = idoc.createElement('div');
    kanbanSection.className = 'ov-kanban-section';
    const board = idoc.createElement('div');
    board.className = 'kanban ov-pb-board';
    const summaryRow = idoc.createElement('div');
    summaryRow.className = 'ov-pb-summary-row';
    const kanbanRow = idoc.createElement('div');
    kanbanRow.className = 'ov-pb-kanban-row';

    (Object.keys(byStage) as StageKey[]).forEach((stage) => {
      const items = byStage[stage];
      const summary = idoc.createElement('div');
      summary.className = 'ov-pb-summary-card';
      summary.innerHTML = `<h4 class="ov-pb-tab ov-pb-tab--${stageTone[stage]}">${stageLabel[stage]}</h4>
        <div class="ov-pb-stats"><div class="ov-stage-count">${items.length}</div><div class="ov-pb-val ov-pb-val--${stageTone[stage]}">${stageValue(items)}</div></div>`;
      summaryRow.appendChild(summary);

      const col = idoc.createElement('div');
      col.className = `ov-pb-kanban-col ov-pb-kanban-col--${stageTone[stage]}`;
      const cardsWrap = idoc.createElement('div');
      cardsWrap.className = 'ov-pb-cards';
      if (!items.length) {
        cardsWrap.innerHTML = `<div class="kb-card ov-kbcard" style="cursor:default;opacity:.86"><div><div class="kb-card-name">No cases yet</div><div class="kb-cc-ref">Create a case to populate this stage</div></div></div>`;
      } else {
        cardsWrap.innerHTML = items.slice(0, 3).map((c) => {
          const clientName = `${c.client.firstName} ${c.client.lastName}`;
          const amount = fmtMoney(c.loanAmount ?? 0);
          const initials = `${c.client.firstName[0] ?? ''}${c.client.lastName[0] ?? ''}`.toUpperCase();
          return `<div class="kb-card ov-kbcard" onclick="openLiveCase('${c.id}')">
            <div class="kb-cc-top"><div class="kb-cc-avatar">${initials}</div></div>
            <div><div class="kb-card-name">${clientName}</div><div class="kb-cc-ref">${c.referenceNumber}</div></div>
            <div class="kb-cc-tags"><span class="kb-cc-tag">${c.type.replace(/_/g, ' ')}</span><span class="kb-cc-tag">LTV ${c.ltv}%</span></div>
            <div class="kb-cc-amt kb-cc-amt--${stageTone[stage]}">${amount}</div>
          </div>`;
        }).join('');
      }
      col.appendChild(cardsWrap);
      kanbanRow.appendChild(col);
    });

    board.appendChild(summaryRow);
    board.appendChild(kanbanRow);
    kanbanSection.appendChild(board);
    pipelineBlock.appendChild(kanbanSection);
    root.appendChild(pipelineBlock);

    const bottom = idoc.createElement('div');
    bottom.className = 'ov-bottom-row ko-ov-live-block';
    const recent = cases
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 3);
    bottom.innerHTML = `<div class="ov-activity-panel">
      <h3 class="ov-activity-title">Recent activity</h3>
      <div class="ov-activity-list">
        ${recent.length ? recent.map((c, idx) => `<div class="ov-activity-card" onclick="openLiveCase('${c.id}')">
          <div class="ov-activity-left">
            <span class="ov-activity-dot ${idx % 3 === 0 ? 'ov-activity-dot--blue' : idx % 3 === 1 ? 'ov-activity-dot--orange' : 'ov-activity-dot--green'}" aria-hidden="true"></span>
            <div class="ov-activity-copy">
              <p class="ov-activity-name">${c.client.firstName} ${c.client.lastName}</p>
              <p class="ov-activity-ref">${c.referenceNumber}</p>
            </div>
          </div>
          <span class="ov-activity-amt">${fmtMoney(c.loanAmount ?? 0)}</span>
        </div>`).join('') : `<div class="ov-activity-card" style="cursor:default"><div class="ov-activity-left"><div class="ov-activity-copy"><p class="ov-activity-name">No recent case activity</p><p class="ov-activity-ref">Create or update a case to see activity here.</p></div></div><span class="ov-activity-amt">—</span></div>`}
      </div>
    </div>
    <div class="ov-activity-panel">
      <h3 class="ov-activity-title">Quick actions</h3>
      <div class="ov-activity-list">
        <div class="ov-activity-card" onclick="showTab('clients')"><div class="ov-activity-left"><div class="ov-activity-copy"><p class="ov-activity-name">Add or manage clients</p><p class="ov-activity-ref">Keep your CRM current</p></div></div><span class="ov-activity-amt">↗</span></div>
        <div class="ov-activity-card" onclick="showTab('cases')"><div class="ov-activity-left"><div class="ov-activity-copy"><p class="ov-activity-name">Open your case pipeline</p><p class="ov-activity-ref">Track stages and values</p></div></div><span class="ov-activity-amt">↗</span></div>
        <div class="ov-activity-card" onclick="showTab('messages')"><div class="ov-activity-left"><div class="ov-activity-copy"><p class="ov-activity-name">Review client messages</p><p class="ov-activity-ref">Unread and action-required items</p></div></div><span class="ov-activity-amt">↗</span></div>
      </div>
    </div>`;
    root.appendChild(bottom);

    const iwin = idoc.defaultView as Window & { koRefreshOverviewMobilePipeline?: () => void };
    iwin?.koRefreshOverviewMobilePipeline?.();
  }, [isPersonalDashboard]);

  const postOverviewStats = useCallback(() => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow) return;

    const clientCount = clientsDataRef.current.length;
    const overviewCases = overviewCasesNow();
    const caseCount = overviewCases.length;
    const stillLoading = clientsLoadingRef.current || casesLoadingRef.current;
    const isEmpty = clientCount === 0 && caseCount === 0;

    if (stillLoading && isEmpty) {
      const idoc = iframeRef.current?.contentDocument;
      if (idoc) renderPersonalOverviewSections(idoc);
      return;
    }

    const pipelineValue = overviewCases.reduce(
      (sum, c) => sum + (Number(c.loanAmount) || 0),
      0,
    );

    iframeWindow.postMessage(
      { type: 'ko:overview-empty', empty: isEmpty },
      window.location.origin,
    );

    if (!isEmpty) {
      iframeWindow.postMessage(
        {
          type: 'ko:overview-stats',
          stats: {
            clients: clientCount,
            cases: caseCount,
            pipelineValue: `£${pipelineValue.toLocaleString('en-GB')}`,
            unreadMessages: unreadMessagesCountRef.current,
          },
        },
        window.location.origin,
      );
    }
    const idoc = iframeRef.current?.contentDocument;
    if (idoc) renderPersonalOverviewSections(idoc);
    if (idoc) paintRadarCards(idoc);
  }, [renderPersonalOverviewSections]);

  // Start iframe as soon as Clerk auth is ready (don't wait for full user profile hydration).
  const overviewReady = !isDashboard || (authLoaded && isSignedIn);

  const displayName = useMemo(() => {
    if (isMockDemo) return 'Alex';
    return resolveClerkDisplayName(user) ?? 'there';
  }, [isMockDemo, user]);

  const preparePersonalDashboardIframe = useCallback(
    (idoc: Document) => {
      if (!isPersonalDashboard) return;
      const overview = idoc.getElementById('tab-overview');
      overview?.classList.add('ov-personal-mode');

      const snapshot = readDashboardBootstrapSnapshot();
      // Prefer live React Query / placeholder refs; fall back to session snapshot.
      if (clientsDataRef.current.length === 0 && snapshot?.clients?.length) {
        clientsDataRef.current = snapshot.clients;
      }
      if (casesDataRef.current.length === 0 && snapshot?.cases?.length) {
        casesDataRef.current = snapshot.cases;
      }
      if (advisersDataRef.current.length === 0 && snapshot?.advisers?.length) {
        advisersDataRef.current = snapshot.advisers;
      }

      const clients = clientsDataRef.current;
      const cases = casesDataRef.current;
      const hasData = clients.length > 0 || cases.length > 0;

      if (hasData) {
        // Instant paint — do not force empty/loading state.
        overview?.classList.remove('ov-empty-mode');
        const pipelineValue = cases.reduce(
          (sum, c) => sum + (Number(c.loanAmount) || 0),
          0,
        );
        const iwin = idoc.defaultView as Window & {
          koSetOverviewEmpty?: (empty: boolean) => void;
          koSetOverviewStats?: (stats: Record<string, unknown>) => void;
          koRenderLiveOverviewPipeline?: (cases: unknown[]) => void;
          koRenderCases?: (cases: unknown[]) => void;
          koRenderClientsTable?: (clients: unknown[]) => void;
        };
        iwin.koSetOverviewEmpty?.(false);
        iwin.koSetOverviewStats?.({
          clients: clients.length,
          cases: cases.length,
          pipelineValue: `£${pipelineValue.toLocaleString('en-GB')}`,
          unreadMessages: unreadMessagesCountRef.current,
        });
        iwin.koRenderLiveOverviewPipeline?.(cases);
        iwin.koRenderCases?.(cases);
        iwin.koRenderClientsTable?.(clients);
      } else if (clientsLoadingRef.current || casesLoadingRef.current) {
        const iwin = idoc.defaultView as Window & {
          koRenderLiveOverviewPipeline?: (cases: unknown[], options?: { loading?: boolean }) => void;
        };
        const earlyCases = overviewCasesNow();
        iwin.koRenderLiveOverviewPipeline?.(earlyCases, {
          loading: earlyCases.length === 0,
        });
      } else if (!clientsLoadingRef.current && !casesLoadingRef.current) {
        // Confirmed empty org — show zeros. While loading, leave iframe self-hydrate alone.
        overview?.classList.add('ov-empty-mode');
        const emptyVals = idoc.querySelectorAll('#tab-overview [data-ov-kpi-val]');
        emptyVals.forEach((el, index) => {
          el.textContent = index === 2 ? '£0' : '0';
        });
      }

      if (displayName) applyGreetingToIframe(idoc, displayName);
      // Strip prototype demo AI rows immediately so advisers never see mock clients.
      const tbody = idoc.getElementById('ai-rpt-table-body');
      if (tbody) {
        tbody.innerHTML =
          '<tr class="ai-rpt-empty-row"><td colspan="6">Loading reports…</td></tr>';
      }
      const subtitle = idoc.getElementById('ai-rpt-subtitle');
      const statTotal = idoc.getElementById('ai-rpt-stat-total');
      const statFlags = idoc.getElementById('ai-rpt-stat-flags');
      if (subtitle) subtitle.textContent = '0 of 0 clients';
      if (statTotal) statTotal.textContent = '0';
      if (statFlags) statFlags.textContent = '0';
      clearMessagesHubDemo(idoc);
      const iwinComp = idoc.defaultView as Window & {
        koRenderComplianceOverview?: (data: ComplianceOverviewPayload | null) => void;
      };
      iwinComp.koRenderComplianceOverview?.(null);
      paintRadarCards(idoc);
    },
    [displayName, isPersonalDashboard],
  );

  const iframeSrc = useMemo(() => {
    if (!overviewReady) return null;
    const params = new URLSearchParams({ embedded: '1' });
    // Personal dashboard: live API + personalised header (no mock Alex).
    // Greeting is applied via postMessage / applyGreetingToIframe so src stays stable
    // across Clerk hydration and tab switches (avoids full iframe reloads).
    if (isPersonalDashboard) {
      params.set('liveData', '1');
      params.set('personal', '1');
      params.set('tab', initialIframeTabRef.current);
      // Iframe hydrates from sessionStorage / parent sync — avoid locking into empty shell.
      // Do not depend on activeTab — Settings/Calculator must not rebuild this URL.
    } else {
      params.set('tab', demoTabToIframeParam(activeTab));
      if (isMockDemo) params.set('userName', 'Alex');
    }
    // Bust CDN/browser cache of the static prototype after live-bridge HTML changes.
    params.set('v', 'prd-live-wired-2');
    return `/live-demo-prototype-v2a.html?${params}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- personal src intentionally ignores activeTab
  }, [isPersonalDashboard ? 'overview' : activeTab, overviewReady, isPersonalDashboard, isMockDemo]);

  const postPersonalGreeting = useCallback(() => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow || !isPersonalDashboard || !displayName) return;
    iframeWindow.postMessage(
      { type: 'ko:user-greeting', name: displayName },
      window.location.origin,
    );
    const doc = iframeRef.current?.contentWindow?.document;
    if (doc) applyGreetingToIframe(doc, displayName);
  }, [isPersonalDashboard, displayName]);

  useEffect(() => {
    setDemoUsername(getSessionUsername());
  }, []);

  // Only reset load state when the iframe document URL changes — not when
  // switching to/from Settings/Calculator (iframe stays mounted and hidden).
  useEffect(() => {
    setIframeLoaded(false);
  }, [iframeSrc]);

  // Fallback: if onLoad never fires (hydration edge-case, browser quirk, strict-mode remount),
  // force the iframe visible after 6 s so the demo is never permanently stuck loading.
  useEffect(() => {
    if (iframeLoaded || !iframeSrc || showEmbeddedPanel) return;
    const timer = window.setTimeout(() => setIframeLoaded(true), 6000);
    return () => window.clearTimeout(timer);
  }, [iframeLoaded, iframeSrc, showEmbeddedPanel]);

  useEffect(() => {
    if (showEmbeddedPanel || !iframeLoaded) return;

    const sizeViewportLockedFrame = () => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      window.scrollTo(0, 0);
      const top = Math.max(0, Math.round(iframe.getBoundingClientRect().top));
      const next = Math.max(window.innerHeight - top, 480);
      setFrameHeight((prev) => (next !== prev ? next : prev));
    };

    const syncHeight = () => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      if (iframeViewportLocked) {
        sizeViewportLockedFrame();
        return;
      }
      try {
        const doc = iframe.contentWindow?.document;
        if (!doc) return;
        const bodyHeight = doc.body?.scrollHeight ?? 0;
        const htmlHeight = doc.documentElement?.scrollHeight ?? 0;
        const next = Math.max(bodyHeight, htmlHeight, 1000);
        setFrameHeight((prev) => (next > 0 && next !== prev ? next : prev));
      } catch {
        // same-origin expected; keep fallback on error
      }
    };

    syncHeight();
    const timer = window.setInterval(syncHeight, 400);
    window.addEventListener('resize', syncHeight);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', syncHeight);
    };
  }, [activeTab, iframeLoaded, showEmbeddedPanel, iframeViewportLocked]);

  useEffect(() => {
    if (!iframeViewportLocked) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [iframeViewportLocked]);

  // Personal dashboard: always greet the signed-in user (not mock Alex).
  useEffect(() => {
    if (!iframeLoaded || showEmbeddedPanel || !isPersonalDashboard || !displayName) return;
    postPersonalGreeting();
  }, [iframeLoaded, displayName, showEmbeddedPanel, isPersonalDashboard, postPersonalGreeting]);

  // Intentionally no "loading…" KPI blanking — cached/snapshot data should stay visible.

  const casePrefetchDoneRef = useRef(false);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    syncLiveDataToIframe();
    postOverviewStats();
    persistLiveListsSnapshot(
      clientsDataRef.current,
      casesDataRef.current,
      advisersDataRef.current,
    );

    // One-shot warm of recent case details (skip if already cached).
    // Idle + parallel so opening a case does not wait on a 2.5s queue.
    if (casePrefetchDoneRef.current) return;
    const cases = casesDataRef.current.slice(0, 4);
    if (cases.length === 0) return;
    casePrefetchDoneRef.current = true;

    const warmCases = () => {
      void (async () => {
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) {
            casePrefetchDoneRef.current = false;
            return;
          }
          await Promise.all(
            cases.map(async (c) => {
              if (queryClient.getQueryData(['cases', c.id])) return;
              try {
                const result = await casesApi.get(token, c.id);
                queryClient.setQueryData(['cases', c.id], result);
              } catch {
                // best-effort warm
              }
            }),
          );
          await Promise.all(
            cases.slice(0, 3).map(async (c) => {
              const tlKey = ['cases', c.id, 'timeline'] as const;
              if (queryClient.getQueryData(tlKey)) return;
              const tl = await casesApi.timeline(token, c.id).catch(() => null);
              if (tl) queryClient.setQueryData(tlKey, tl);
            }),
          );
          if (hasMessagesRef.current) {
            await Promise.all(
              cases.slice(0, 2).map(async (c) => {
                const key = ['messages', 1, 100, c.id, '', false] as const;
                if (queryClient.getQueryData(key)) return;
                try {
                  const msgs = await messagesApi.list(token, { caseId: c.id, perPage: 100 });
                  queryClient.setQueryData(key, msgs);
                } catch {
                  // best-effort warm
                }
              }),
            );
          }
        } catch {
          casePrefetchDoneRef.current = false;
        }
      })();
    };

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(warmCases, { timeout: 1500 });
    } else {
      window.setTimeout(warmCases, 400);
    }
  }, [
    iframeLoaded,
    isPersonalDashboard,
    bootstrapLoading,
    clientsLoading,
    casesLoading,
    bootstrapData,
    pipelineData,
    clientsData,
    casesData,
    advisersData,
    syncLiveDataToIframe,
    postOverviewStats,
    getToken,
    queryClient,
  ]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    postClientsSync();
    postOverviewStats();
  }, [iframeLoaded, isPersonalDashboard, clientsData, clientsLoading, postClientsSync, postOverviewStats]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    postCasesSync();
    postOverviewStats();
  }, [iframeLoaded, isPersonalDashboard, casesData, casesLoading, postCasesSync, postOverviewStats]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    postAdvisersSync();
  }, [iframeLoaded, isPersonalDashboard, advisersData, bootstrapData, isAdmin, clerkEmail, postAdvisersSync]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    const idoc = iframeRef.current?.contentDocument;
    if (idoc) void refreshComplianceFromApi(idoc);
  }, [iframeLoaded, isPersonalDashboard]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard) return;
    postOverviewStats();
  }, [
    iframeLoaded,
    isPersonalDashboard,
    hasMessages,
    unreadMessagesResponse,
    postOverviewStats,
  ]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard || !hasMessages) return;

    const refreshOpenSurfaces = () => {
      const idoc = iframeRef.current?.contentDocument;
      if (!idoc || showEmbeddedPanel) return;

      if (activeTab === 'messages') {
        void refreshMessagesHubFromApi(idoc);
      }

      const caseId = activeCaseIdRef.current;
      if (!caseId) return;
      // Only refresh if the case messages panel is in the DOM (case is open).
      if (!idoc.querySelector(`#caseview-msgs-${caseId}`)) return;

      void (async () => {
        try {
          const token = await getCachedSessionToken(() => getTokenRef.current());
          if (!token) return;
          const gen = ++messagesListGenRef.current;
          const fresh = await messagesApi.list(token, { caseId, perPage: 100 });
          if (gen !== messagesListGenRef.current) return;
          if (activeCaseIdRef.current !== caseId) return;
          const threadKey = threadKeyForCase(caseId);
          hubMessagesRef.current[threadKey] = mergeThreadMessages(threadKey, fresh.data);
          renderMessagesThread(idoc, caseId);
          if (activeTab === 'messages') {
            const openInput = idoc.querySelector<HTMLInputElement>(
              '.msg-hub-composer-input[data-thread-key]',
            );
            const openKey = openInput?.getAttribute('data-thread-key');
            if (openKey === threadKey) {
              renderHubThreadPanel(idoc, openKey);
            }
          }
        } catch {
          // Poll is best-effort.
        }
      })();
    };

    const first = window.setTimeout(refreshOpenSurfaces, 1500);
    const interval = window.setInterval(refreshOpenSurfaces, 8000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [iframeLoaded, isPersonalDashboard, hasMessages, activeTab, showEmbeddedPanel]);

  useEffect(() => {
    if (!iframeLoaded || !isPersonalDashboard || showEmbeddedPanel) return;
    if (activeTab === 'clients' || activeTab === 'cases') {
      syncLiveDataToIframe();
    }
    if (activeTab === 'messages') {
      const idoc = iframeRef.current?.contentDocument;
      if (idoc) {
        if (hasMessages) void refreshMessagesHubFromApi(idoc);
        else renderMessagesHubPlanLocked(idoc);
      }
    }
    if (activeTab === 'ai') {
      const idoc = iframeRef.current?.contentDocument;
      if (idoc) void refreshAiHubFromApi(idoc);
    }
    if (activeTab === 'compliance') {
      const idoc = iframeRef.current?.contentDocument;
      if (idoc) void refreshComplianceFromApi(idoc);
    }
    if (skipNextIframeTabSyncRef.current) {
      skipNextIframeTabSyncRef.current = false;
      const painted = initialIframeTabRef.current;
      // Only skip when the iframe already painted the same tab as the URL.
      // If the user switched tabs before load finished, still sync.
      if (painted === demoTabToIframeParam(activeTab)) {
        return;
      }
    }
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'ko:switch-tab', tab: activeTab },
      window.location.origin,
    );
  }, [activeTab, iframeLoaded, isPersonalDashboard, showEmbeddedPanel, syncLiveDataToIframe, hasMessages, hasAiReports]);

  useEffect(() => {
    if (!isDashboard || !isClerkUser) return;

    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;

      const iframe = iframeRef.current;
      const iframeWindow = iframe?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) return;

      const data = event.data as {
        type?: string;
        requestId?: number;
        caseId?: string;
        template?: string;
        stage?: string;
        itemId?: string;
        clientId?: string;
        clientIds?: string[];
        applicantMode?: 'single' | 'joint';
        /** PRD-26: autofill target for dual-applicant extract. */
        applicant?: 'CLIENT1' | 'CLIENT2' | 'JOINT';
        path?: string;
        tab?: string;
        asOf?: string;
        field?: string;
        value?: unknown;
        payload?: CreateClientInput | CreateCaseInput | Record<string, unknown>;
        file?: {
          name: string;
          mimeType: string;
          base64: string;
          documentCategory?: string;
        };
      };

      if (data?.type === 'ko:navigate' && typeof data.path === 'string') {
        if (data.path.includes('settings')) {
          selectTab('settings');
          return;
        }
        router.push(data.path);
        return;
      }

      if (data?.type === 'ko:tab-change' && typeof data.tab === 'string') {
        const raw = data.tab;
        const tab = demoTabFromParam(raw === 'calculators' ? 'calculator' : raw);
        if (tab) selectTab(tab);
        return;
      }

      if (data?.type === 'ko:open-intelligence' && typeof data.caseId === 'string') {
        openIntelligence(data.caseId);
        return;
      }

      if (data?.type === 'ko:fact-find-open') {
        setFactFindOpen(true);
        window.scrollTo(0, 0);
        const iframeEl = iframeRef.current;
        if (iframeEl) {
          const top = Math.max(0, Math.round(iframeEl.getBoundingClientRect().top));
          setFrameHeight(Math.max(window.innerHeight - top, 480));
        }
        return;
      }

      if (data?.type === 'ko:fact-find-close') {
        factFindLenderSelectRef.current?.destroy();
        factFindLenderSelectRef.current = null;
        setFactFindOpen(false);
        return;
      }

      if (data?.type === 'ko:protection-drawer-open') {
        setProtectionDrawerOpen(true);
        window.scrollTo(0, 0);
        const iframeEl = iframeRef.current;
        if (iframeEl) {
          const top = Math.max(0, Math.round(iframeEl.getBoundingClientRect().top));
          setFrameHeight(Math.max(window.innerHeight - top, 480));
        }
        return;
      }

      if (data?.type === 'ko:protection-drawer-close') {
        setProtectionDrawerOpen(false);
        return;
      }

      if (data?.type === 'ko:fact-find-card') {
        const idoc = iframeRef.current?.contentDocument;
        const host = idoc?.querySelector<HTMLElement>('[data-ko-ff-lender-host]');
        factFindLenderSelectRef.current?.destroy();
        factFindLenderSelectRef.current = null;
        if (!host) return;
        const iwin = iframeRef.current?.contentWindow as Window & {
          ffUpd?: (path: string, value: string) => void;
        };
        factFindLenderSelectRef.current = mountLenderSelect(host, {
          nameAttr: 'data-path="existingMortgageLender"',
          hiddenClass: 'ff-box-input',
          placeholder: 'Search lenders…',
          initialValue: host.getAttribute('data-initial') ?? '',
          searchFn: searchLendersForSelect,
          onChange: (value) => {
            iwin?.ffUpd?.('existingMortgageLender', value);
          },
        });
        return;
      }

      if (data?.type === 'ko:request-clients-sync') {
        postClientsSync();
        return;
      }

      if (data?.type === 'ko:request-cases-sync') {
        postCasesSync();
        return;
      }

      if (data?.type === 'ko:request-advisers-sync') {
        postAdvisersSync();
        return;
      }

      if (data?.type === 'ko:request-compliance-sync') {
        const idoc = iframeRef.current?.contentDocument;
        if (idoc) void refreshComplianceFromApi(idoc);
        return;
      }

      if (
        data?.type === 'ko:complete-compliance-item' &&
        typeof data.caseId === 'string' &&
        typeof data.itemId === 'string'
      ) {
        const itemId = data.itemId;
        const caseId = data.caseId;
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) return;
          const updated = await complianceApi.completeItem(token, { caseId, itemId });
          queryClient.setQueryData(['compliance', 'case', caseId], updated);
          iframeWindow.postMessage(
            { type: 'ko:case-compliance', caseId, snapshot: updated.data },
            window.location.origin,
          );
          const idoc = iframeRef.current?.contentDocument;
          if (idoc) void refreshComplianceFromApi(idoc);
        } catch (err) {
          window.alert(
            formatApiError(err, { fallback: 'Could not update the compliance checklist item.' }),
          );
        }
        return;
      }

      if (data?.type === 'ko:open-research' && typeof data.caseId === 'string') {
        await openResearchStageRef.current(data.caseId, 'RESEARCH');
        return;
      }

      if (
        data?.type === 'ko:open-stage' &&
        typeof data.caseId === 'string' &&
        (data.stage === 'RESEARCH' || data.stage === 'DIP' || data.stage === 'OFFER')
      ) {
        await openResearchStageRef.current(data.caseId, data.stage);
        return;
      }

      if (data?.type === 'ko:view-stage' && typeof data.caseId === 'string' && typeof data.stage === 'string') {
        viewStageRef.current(data.caseId, data.stage);
        return;
      }

      if (data?.type === 'ko:survey-report') {
        const replySurvey = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:survey-report-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const result = await reportsApi.survey(token, readReportRange(data));
          replySurvey({ success: true, report: result.data });
        } catch (err) {
          replySurvey({
            success: false,
            error: formatApiError(err, { fallback: 'Could not generate the survey report.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:vulnerability-report') {
        const replyReport = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:vulnerability-report-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const result = await reportsApi.vulnerability(token, readReportRange(data));
          replyReport({ success: true, report: result.data });
        } catch (err) {
          replyReport({
            success: false,
            error: formatApiError(err, { fallback: 'Could not generate the vulnerability report.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:open-case' && typeof data.caseId === 'string') {
        const openedCaseId = data.caseId;
        activeCaseIdRef.current = openedCaseId;

        const paintCaseExtras = (
          caseRow: Case | CaseSummary,
          extras: {
            docs?: Array<{
              id: string;
              name: string;
              documentType: string;
              mimeType?: string;
              sizeBytes?: number;
              uploadedBy?: string;
              createdAt: string;
            }>;
            timeline?: TimelineEntry[];
            messages?: MessageRecord[];
            report?: AiReport | null;
            paintDocs?: boolean;
            paintTimeline?: boolean;
            paintMessages?: boolean;
            paintAi?: boolean;
            paintCompliance?: boolean;
          },
        ) => {
          if (activeCaseIdRef.current !== openedCaseId) return;
          const idoc = iframeRef.current?.contentDocument;
          if (!idoc) return;

          if (extras.paintCompliance !== false) {
            updateCompliancePanel(idoc, openedCaseId, caseRow.stage);
          }
          if (extras.paintDocs && extras.docs) {
            renderDocsTable(idoc, extras.docs, openedCaseId);
          }
          if (extras.paintTimeline && extras.timeline) {
            renderTimelineTrack(idoc, extras.timeline);
          }
          if (extras.paintMessages) {
            if (hasMessagesRef.current) {
              renderMessagesThread(idoc, openedCaseId, extras.messages ?? []);
            } else {
              renderMessagesPlanLocked(idoc, openedCaseId);
            }
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const iwin = iframeRef.current?.contentWindow as any;
          if (iwin) {
            hookAiReportHandlers(iwin);
            hookLiveFeatureHandlers(iwin);
          }

          if (extras.paintAi) {
            if (!hasAiReportsRef.current) {
              renderAiReportPlanLocked(idoc, openedCaseId);
            } else if (extras.report) {
              renderAiReportBody(idoc, openedCaseId, extras.report);
            } else {
              const state = iwin?.caseAiReportState?.[openedCaseId];
              if (state) {
                state.checklist = [true, true, true];
                state.template = CASE_TYPE_TO_PROTO_TPL[caseRow.type] ?? 'remortgage';
                state.phase = 'ready';
                iwin?.refreshCaseReportUI?.(openedCaseId);
              }
            }
          }
        };

        const postCaseDetail = (caseRow: Case | CaseSummary) => {
          const factFind = 'factFind' in caseRow ? caseRow.factFind : null;
          const propertyDetails =
            factFind && typeof factFind.propertyDetails === 'object' && factFind.propertyDetails
              ? (factFind.propertyDetails as { postcode?: string; addressLine1?: string; line1?: string })
              : undefined;
          const currentAddress =
            factFind &&
            typeof factFind.personalDetails === 'object' &&
            factFind.personalDetails &&
            typeof (factFind.personalDetails as { currentAddress?: unknown }).currentAddress === 'object'
              ? ((factFind.personalDetails as { currentAddress?: { postcode?: string; line1?: string; addressLine1?: string } })
                  .currentAddress ?? undefined)
              : undefined;
          iframeWindow.postMessage(
            {
              type: 'ko:case-detail',
              case: {
                ...caseRow,
                ...('existingProduct' in caseRow && caseRow.existingProduct
                  ? { existingProduct: existingProductInputToDraft(caseRow.existingProduct) }
                  : {}),
                propertyAddress: {
                  postcode:
                    ('property' in caseRow ? caseRow.property?.postcode : '') ||
                    propertyDetails?.postcode ||
                    currentAddress?.postcode ||
                    '',
                  addressLine1:
                    propertyDetails?.addressLine1 ||
                    propertyDetails?.line1 ||
                    currentAddress?.line1 ||
                    currentAddress?.addressLine1 ||
                    '',
                },
              },
            },
            window.location.origin,
          );
          caseDetailRef.current[openedCaseId] = {
            referenceNumber: caseRow.referenceNumber,
            type: caseRow.type,
            stage: caseRow.stage,
            client: {
              firstName: caseRow.client?.firstName,
              lastName: caseRow.client?.lastName,
            },
            selectedLender: caseRow.selectedLender,
            selectedProduct: caseRow.selectedProduct,
            selectedRate: 'selectedRate' in caseRow ? caseRow.selectedRate : undefined,
            selectedFee: 'selectedFee' in caseRow ? caseRow.selectedFee : undefined,
            adviserNotes: 'adviserNotes' in caseRow ? caseRow.adviserNotes : undefined,
            loanAmount: caseRow.loanAmount,
            propertyValue: caseRow.propertyValue,
            termYears: caseRow.termYears,
            ltv: caseRow.ltv,
          };
          // Paint stage/progress rail immediately from list/cache — don't wait on extras.
          const idoc = iframeRef.current?.contentDocument;
          if (idoc) {
            window.setTimeout(() => {
              if (activeCaseIdRef.current !== openedCaseId) return;
              updateCompliancePanel(idoc, openedCaseId, caseRow.stage);
            }, 0);
          }
        };

        try {
          // Start shell from cache before awaiting Clerk token when possible.
          const cachedDetail = queryClient.getQueryData<ApiSuccessResponse<Case>>([
            'cases',
            openedCaseId,
          ]);
          const listHit = casesDataRef.current.find((c) => c.id === openedCaseId);
          const clientHit = listHit
            ? clientsDataRef.current.find((c) => c.id === listHit.clientId)
            : undefined;

          if (cachedDetail?.data) {
            postCaseDetail(cachedDetail.data);
          } else if (listHit) {
            postCaseDetail({
              ...listHit,
              client: {
                ...listHit.client,
                email: clientHit?.email ?? listHit.client.email,
                ...(clientHit
                  ? {
                      employmentStatus: clientHit.employmentStatus,
                    }
                  : {}),
              },
            } as CaseSummary);
          }

          // Instant messages/docs/timeline from cache while network catches up.
          const shellRow = cachedDetail?.data ?? listHit;
          if (shellRow) {
            const cachedMsgs =
              hubMessagesRef.current[`case-${openedCaseId}`] ??
              queryClient.getQueryData<ApiSuccessResponse<MessageRecord[]>>([
                'messages',
                1,
                100,
                openedCaseId,
                '',
                false,
              ])?.data;
            if (cachedMsgs?.length) {
              paintCaseExtras(shellRow, {
                messages: cachedMsgs,
                paintMessages: true,
                paintCompliance: false,
              });
            }
            const cachedTl = queryClient.getQueryData<ApiSuccessResponse<TimelineEntry[]>>([
              'cases',
              openedCaseId,
              'timeline',
            ])?.data;
            if (cachedTl?.length) {
              paintCaseExtras(shellRow, {
                timeline: cachedTl,
                paintTimeline: true,
                paintCompliance: false,
              });
            } else {
              const createdAt =
                'createdAt' in shellRow && typeof shellRow.createdAt === 'string'
                  ? shellRow.createdAt
                  : shellRow.updatedAt;
              if (createdAt) {
                // Provisional "Case created" so Overview isn't stuck on a blank stub.
                paintCaseExtras(shellRow, {
                  timeline: [
                    {
                      id: `local-created-${openedCaseId}`,
                      entityType: 'Case',
                      entityId: openedCaseId,
                      action: 'CASE_CREATED',
                      createdAt,
                    },
                  ],
                  paintTimeline: true,
                  paintCompliance: false,
                });
              }
            }
          }

          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');

          // Fetch full case + secondary panels in parallel; paint each as it arrives.
          const casePromise = casesApi.get(token, openedCaseId).then((result) => {
            queryClient.setQueryData(['cases', openedCaseId], result);
            return result;
          });

          const docsPromise = documentsApi
            .list(token, { caseId: openedCaseId, page: 1, perPage: 100 })
            .catch(() => null);
          const tlPromise = casesApi.timeline(token, openedCaseId).then((result) => {
            queryClient.setQueryData(['cases', openedCaseId, 'timeline'], result);
            return result;
          }).catch(() => null);
          const aiPromise = hasAiReportsRef.current
            ? aiApi.listReports(token, { caseId: openedCaseId, perPage: 1 }).catch(() => null)
            : Promise.resolve(null);
          const msgsPromise = hasMessagesRef.current
            ? messagesApi.list(token, { caseId: openedCaseId, perPage: 100 }).catch(() => null)
            : Promise.resolve(null);
          const compliancePromise = complianceApi
            .getCaseChecklist(token, openedCaseId)
            .then((result) => {
              queryClient.setQueryData(['compliance', 'case', openedCaseId], result);
              return result;
            })
            .catch(() => null);
          const feesPromise =
            bootstrapData?.data.org?.role !== 'VIEWER'
              ? feesApi.listForCase(token, openedCaseId).catch(() => null)
              : Promise.resolve(null);

          void feesPromise.then((feesRes) => {
            if (!feesRes?.data) return;
            liveCaseFeesRef.current[openedCaseId] = feesRes.data.fees;
            const iwinFees = iframeRef.current?.contentWindow as
              | (Window & { koSetLiveCaseFees?: (cid: string, payload: unknown) => void })
              | null
              | undefined;
            iwinFees?.koSetLiveCaseFees?.(openedCaseId, feesRes.data);
          });

          void docsPromise.then((docsResult) => {
            if (activeCaseIdRef.current !== openedCaseId || !docsResult) return;
            const row =
              queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', openedCaseId])?.data ??
              listHit;
            if (!row) return;
            paintCaseExtras(row, {
              docs: docsResult.data ?? [],
              paintDocs: true,
              paintCompliance: false,
            });
          });

          void tlPromise.then((tlResult) => {
            if (activeCaseIdRef.current !== openedCaseId || !tlResult) return;
            const row =
              queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', openedCaseId])?.data ??
              listHit;
            if (!row) return;
            paintCaseExtras(row, {
              timeline: tlResult.data ?? [],
              paintTimeline: true,
              paintCompliance: false,
            });
          });

          void msgsPromise.then((msgsResult) => {
            if (activeCaseIdRef.current !== openedCaseId) return;
            const row =
              queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', openedCaseId])?.data ??
              listHit;
            if (!row) return;
            paintCaseExtras(row, {
              messages: msgsResult?.data ?? [],
              paintMessages: true,
              paintCompliance: false,
            });
          });

          void aiPromise.then((aiResult) => {
            if (activeCaseIdRef.current !== openedCaseId) return;
            const row =
              queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', openedCaseId])?.data ??
              listHit;
            if (!row) return;
            paintCaseExtras(row, {
              report: aiResult?.data?.[0] ?? null,
              paintAi: true,
              paintCompliance: false,
            });
          });

          void compliancePromise.then((compResult) => {
            if (activeCaseIdRef.current !== openedCaseId || !compResult) return;
            iframeWindow.postMessage(
              { type: 'ko:case-compliance', caseId: openedCaseId, snapshot: compResult.data },
              window.location.origin,
            );
          });

          const caseResult = await casePromise;
          if (activeCaseIdRef.current !== openedCaseId) return;

          if (
            caseResult.data.stage === 'RESEARCH' &&
            (listHit?.stage === 'FACT_FIND' || listHit?.stage === 'ENQUIRY')
          ) {
            applyUpdatedCaseToCache(queryClient, caseResult.data as CaseSummary);
            const bootstrap = queryClient.getQueryData<{
              data: { cases: CaseSummary[] };
            }>(dashboardBootstrapQueryKey);
            if (bootstrap?.data.cases) {
              casesDataRef.current = bootstrap.data.cases;
              syncLiveDataToIframe();
            }
          }

          const cachedCompliance = queryClient.getQueryData<
            ApiSuccessResponse<CaseComplianceSnapshot>
          >(['compliance', 'case', openedCaseId]);
          // Refresh with full detail (soft-updates if already open) + correct progress.
          postCaseDetail({
            ...caseResult.data,
            ...(cachedCompliance?.data ? { compliancePhases: cachedCompliance.data.phases } : {}),
          } as Case);
        } catch (err) {
          iframeWindow.postMessage(
            {
              type: 'ko:open-case-error',
              caseId: openedCaseId,
              error: formatApiError(err, { fallback: 'Failed to load case' }),
            },
            window.location.origin,
          );
        }
        return;
      }

      if (data?.type === 'ko:create-case' && data.requestId != null && data.payload) {
        const replyCase = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:create-case-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };

        try {
          const extra = data.payload as CreateCaseInput & {
            postcode?: string;
            addressLine1?: string;
            applicantMode?: 'single' | 'joint';
            existingProduct?: ExistingProductDraft | null;
          };
          const liveExistingProduct =
            extra.type === 'PRODUCT_TRANSFER' && extra.existingProduct?.lender
              ? draftToExistingProductInput(extra.existingProduct)
              : undefined;
          const result = await createCase({
            clientId: extra.clientId,
            type: extra.type,
            propertyValue: extra.propertyValue,
            loanAmount: extra.loanAmount,
            termYears: extra.termYears,
            ...(extra.postcode ? { postcode: extra.postcode } : {}),
            ...(liveExistingProduct ? { existingProduct: liveExistingProduct } : {}),
          });
          const created = result.data;
          if (liveExistingProduct) {
            const idoc = iframeRef.current?.contentDocument;
            if (idoc) void refreshLiveFeatureStores(idoc);
          }
          if (extra.postcode || extra.applicantMode) {
            void (async () => {
              try {
                const token = await getCachedSessionToken(getToken);
                if (!token) return;
                if (extra.postcode && created.clientId) {
                  const prop = await clientsApi
                    .createProperty(token, created.clientId, {
                      postcode: extra.postcode,
                      ...(extra.addressLine1 ? { address: { line1: extra.addressLine1 } } : {}),
                    })
                    .catch(() => null);
                  if (prop?.data?.id) {
                    await casesApi.update(token, created.id, { propertyId: prop.data.id }).catch(() => null);
                  }
                }
                await casesApi.upsertFactFind(token, created.id, {
                  ...(extra.postcode
                    ? {
                        propertyDetails: {
                          postcode: extra.postcode,
                          addressLine1: extra.addressLine1,
                        },
                        personalDetails: {
                          currentAddress: {
                            postcode: extra.postcode,
                            line1: extra.addressLine1,
                          },
                        },
                      }
                    : {}),
                  ...(extra.applicantMode ? { applicantMode: extra.applicantMode } : {}),
                });
              } catch {
                // Property stays on this device for Intel even if fact-find write fails.
              }
            })();
          }
          // Mutation already patched caches; refresh refs immediately for iframe sync.
          applyCreatedCaseToCache(queryClient, created);
          const nextCases = [
            created,
            ...casesDataRef.current.filter((c) => c.id !== created.id),
          ];
          casesDataRef.current = nextCases;
          // Show success immediately — sync lists in the background.
          replyCase({
            success: true,
            case: created,
            clientName: formatClientName(created.client),
            disclosure: result.meta?.disclosure ?? null,
          });
          selectTab('cases');
          postCasesSync(nextCases);
          postClientsSync();
          const idoc = iframeRef.current?.contentDocument;
          if (idoc) void refreshComplianceFromApi(idoc);
        } catch (err) {
          replyCase({ success: false, error: formatApiError(err, { fallback: 'Could not create case. Please try again.' }) });
        }
        return;
      }

      if (data?.type === 'ko:generate-illustration' && data.requestId != null && data.caseId && (data.template === 'esis' || data.template === 'research')) {
        const replyIllustration = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            {
              type: 'ko:generate-illustration-result',
              requestId: data.requestId,
              caseId: data.caseId,
              template: data.template,
              ...body,
            },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const result = await casesApi.generateIllustration(token, String(data.caseId), data.template);
          const checklist = await complianceApi.getCaseChecklist(token, String(data.caseId)).catch(() => null);
          if (checklist?.data) {
            iframeWindow.postMessage(
              { type: 'ko:case-compliance', caseId: String(data.caseId), snapshot: checklist.data },
              window.location.origin,
            );
          }
          replyIllustration({ success: true, documentName: result.data.documentName });
        } catch (err) {
          replyIllustration({
            success: false,
            error: formatApiError(err, { fallback: 'Could not generate that document.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:save-aml' && data.caseId && data.payload && typeof data.payload === 'object') {
        const evidence = data.payload as { idSeen?: boolean; nameMatches?: boolean; addressMatches?: boolean };
        const replyAml = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:save-aml-result', caseId: data.caseId, ...body },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          await casesApi.saveAmlEvidence(token, String(data.caseId), {
            idSeen: evidence.idSeen === true,
            nameMatches: evidence.nameMatches === true,
            addressMatches: evidence.addressMatches === true,
          });
          replyAml({ success: true });
        } catch (err) {
          replyAml({ success: false, error: formatApiError(err, { fallback: 'Could not save the identity check.' }) });
        }
        return;
      }

      // PRD-18: Application / Offer milestone date inputs → PATCH /api/cases/[id]
      if (data?.type === 'ko:save-case-dates' && data.caseId && typeof data.field === 'string') {
        const allowedFields = [
          'aipAt',
          'submittedAt',
          'offerIssuedAt',
          'offerExpiresAt',
          'initialRateEndsAt',
        ] as const;
        type DateField = (typeof allowedFields)[number];
        const field = data.field as DateField;
        const replyDates = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            {
              type: 'ko:save-case-dates-result',
              requestId: data.requestId,
              caseId: data.caseId,
              field,
              ...body,
            },
            window.location.origin,
          );
        };
        if (!allowedFields.includes(field)) {
          replyDates({ success: false, error: 'Unknown date field.' });
          return;
        }
        if (bootstrapData?.data.org?.role === 'VIEWER') {
          replyDates({ success: false, error: 'Viewers cannot edit case dates.' });
          return;
        }
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const raw = data.value == null ? '' : String(data.value);
          const iso = raw.trim() ? dateInputToIso(raw.trim()) : null;
          const updated = await casesApi.update(token, String(data.caseId), {
            [field]: iso,
          });
          const savedVal = isoToDateInput(updated.data[field]);
          applyUpdatedCaseToCache(queryClient, updated.data);
          pushOpenCaseDetail(updated.data);
          void queryClient.invalidateQueries({ queryKey: dashboardBootstrapQueryKey });
          const idoc = iframeRef.current?.contentDocument;
          if (idoc) paintRadarCards(idoc);
          replyDates({
            success: true,
            value: savedVal || null,
            case: updated.data,
          });
        } catch (err) {
          replyDates({
            success: false,
            error: formatApiError(err, { fallback: 'Could not save that date.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:send-client-document' && data.requestId != null && data.caseId && data.template) {
        const replySend = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            {
              type: 'ko:send-client-document-result',
              requestId: data.requestId,
              caseId: data.caseId,
              template: data.template,
              ...body,
            },
            window.location.origin,
          );
        };

        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const result = await casesApi.sendClientDocument(token, String(data.caseId), String(data.template));
          const checklist = await complianceApi.getCaseChecklist(token, String(data.caseId)).catch(() => null);
          if (checklist?.data) {
            iframeWindow.postMessage(
              { type: 'ko:case-compliance', caseId: String(data.caseId), snapshot: checklist.data },
              window.location.origin,
            );
          }
          replySend({ success: true, documentName: result.data.documentName });
        } catch (err) {
          replySend({
            success: false,
            error: formatApiError(err, { fallback: 'Could not send that document.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:set-case-applicants' && data.caseId && (data.applicantMode === 'single' || data.applicantMode === 'joint')) {
        const replyApplicants = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            {
              type: 'ko:set-case-applicants-result',
              caseId: data.caseId,
              applicantMode: data.applicantMode,
              ...body,
            },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          await casesApi.upsertFactFind(token, String(data.caseId), {
            applicantMode: data.applicantMode,
          });
          void queryClient.invalidateQueries({ queryKey: casesQueryKey(LIVE_CASES_QUERY) });
          replyApplicants({ success: true });
        } catch (err) {
          replyApplicants({
            success: false,
            error: formatApiError(err, { fallback: 'Could not update whether this case is joint or single.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:portal-invite' && data.requestId != null && data.caseId) {
        const replyInvite = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:portal-invite-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };

        try {
          const result = await inviteToPortal(String(data.caseId));
          replyInvite({ success: true, message: result.message });
        } catch (err) {
          replyInvite({
            success: false,
            error: formatApiError(err, { fallback: 'Could not send portal invite.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:delete-clients' && data.requestId != null) {
        const ids = Array.isArray(data.clientIds) ? data.clientIds : [];
        const replyDelete = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:delete-clients-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };

        if (ids.length === 0) {
          replyDelete({ success: false, error: 'No clients selected.' });
          return;
        }

        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');

          const results = await Promise.allSettled(
            ids.map(async (clientId) => deleteClientShared(token, clientId)),
          );
          const deletedCount = results.filter((result) => result.status === 'fulfilled').length;
          if (deletedCount === 0) {
            const failed = results.find((result) => result.status === 'rejected');
            replyDelete({
              success: false,
              error: formatApiError(failed && failed.status === 'rejected' ? failed.reason : null, {
                fallback: 'Could not delete selected clients.',
              }),
            });
            return;
          }

          const removedIds = ids.filter((_, i) => results[i]?.status === 'fulfilled');
          for (const id of removedIds) deletedClientIdsRef.current.add(id);
          pendingCreatedClientsRef.current = pendingCreatedClientsRef.current.filter(
            (client) => !deletedClientIdsRef.current.has(client.id),
          );
          applyDeletedClientsToCache(queryClient, removedIds);
          softInvalidateDashboardLists(queryClient);
          const bootstrap = queryClient.getQueryData<{
            data: { clients: ClientSummary[]; cases: CaseSummary[] };
          }>(dashboardBootstrapQueryKey);
          const freshClients = queryClient.getQueryData<{ data: ClientSummary[] }>(
            clientsQueryKey(LIVE_CLIENTS_QUERY),
          );
          const freshCases = queryClient.getQueryData<{ data: CaseSummary[] }>(
            casesQueryKey(LIVE_CASES_QUERY),
          );
          clientsDataRef.current = (bootstrap?.data.clients ?? freshClients?.data ?? []).filter(
            (client) => !deletedClientIdsRef.current.has(client.id),
          );
          casesDataRef.current = (bootstrap?.data.cases ?? freshCases?.data ?? []).filter(
            (item) => !deletedClientIdsRef.current.has(item.clientId),
          );
          syncLiveDataToIframe();
          replyDelete({ success: true, deletedCount, clientIds: removedIds });
        } catch (err) {
          replyDelete({
            success: false,
            error: formatApiError(err, { fallback: 'Could not delete selected clients.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:fact-find-save' && data.requestId != null && data.caseId && data.payload) {
        const replyFactFind = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:fact-find-save-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };

        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const { expandFactFindUpsertPayload } = await import('@/lib/fact-find/serializeFactFindForm');
          const payload = expandFactFindUpsertPayload(
            data.payload as UpsertFactFindInput,
          ) as UpsertFactFindInput;
          const incoming = data.payload as UpsertFactFindInput & { isAmend?: boolean };
          if (incoming.isAmend) payload.isAmend = true;
          const saved = await casesApi.upsertFactFind(token, data.caseId, payload);
          replyFactFind({
            success: true,
            factFind: saved.data.factFind,
            client: saved.data.client,
            completed:
              Boolean(saved.data.factFind?.completedAt) || Boolean(payload.markComplete),
          });

          void queryClient.invalidateQueries({ queryKey: casesQueryKey(LIVE_CASES_QUERY) });

          const openId = String(data.caseId);
          const snap = caseDetailRef.current[openId];
          if (snap?.selectedLender || snap?.selectedProduct) {
            try {
              const fresh = await casesApi.get(token, openId);
              applyUpdatedCaseToCache(queryClient, fresh.data);
              const idoc = iframeRef.current?.contentDocument;
              if (idoc) paintStaleBanner(idoc, openId, fresh.data);
            } catch {
              // Best-effort stale banner refresh.
            }
          }

          // After final submit, refresh case detail so the rail opens on Research.
          if (payload.markComplete) {
            try {
              const updated = await casesApi.get(token, data.caseId as string);
              applyUpdatedCaseToCache(queryClient, updated.data);
              softInvalidateDashboardLists(queryClient);
              const bootstrap = queryClient.getQueryData<{
                data: { cases: CaseSummary[] };
              }>(dashboardBootstrapQueryKey);
              if (bootstrap?.data.cases) {
                casesDataRef.current = bootstrap.data.cases;
                syncLiveDataToIframe();
              }
              iframeWindow.postMessage(
                { type: 'ko:case-detail', case: updated.data },
                window.location.origin,
              );
              window.setTimeout(() => {
                const idoc = iframeRef.current?.contentDocument;
                if (idoc) updateCompliancePanel(idoc, data.caseId as string, updated.data.stage);
              }, 80);
            } catch {
              // Non-critical — panel refreshes on next case open.
            }
          }
        } catch (err) {
          replyFactFind({
            success: false,
            error: formatApiError(err, { fallback: 'Could not save fact-find.' }),
          });
        }
        return;
      }

      if (data?.type === 'ko:fact-find-autofill' && data.requestId != null && data.file) {
        const replyAutofill = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:fact-find-autofill-result', requestId: data.requestId, ...body },
            window.location.origin,
          );
        };

        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');

          const filePayload = data.file as {
            name: string;
            mimeType: string;
            base64: string;
            documentCategory?: string;
          };
          const binary = atob(filePayload.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          // Some photo uploads arrive with empty MIME; infer from extension so
          // image/png|jpeg still reach the extractor (PDFs unchanged).
          const ext = filePayload.name.split('.').pop()?.toLowerCase() ?? '';
          const inferredMime =
            !filePayload.mimeType || filePayload.mimeType === 'application/octet-stream'
              ? ext === 'pdf'
                ? 'application/pdf'
                : ext === 'png'
                  ? 'image/png'
                  : ext === 'jpg' || ext === 'jpeg'
                    ? 'image/jpeg'
                    : filePayload.mimeType
              : filePayload.mimeType;
          const file = new File([bytes], filePayload.name, { type: inferredMime || filePayload.mimeType });

          // PRD-26 FR-2: pass applicant target through to extract API (defaults CLIENT1).
          const applicantRaw = data.applicant;
          const applicant =
            applicantRaw === 'CLIENT1' || applicantRaw === 'CLIENT2' || applicantRaw === 'JOINT'
              ? applicantRaw
              : undefined;

          const result = await aiApi.extractFactFind(token, {
            file,
            caseId: typeof data.caseId === 'string' ? data.caseId : undefined,
            documentCategory: filePayload.documentCategory,
            ...(applicant ? { applicant } : {}),
          });

          replyAutofill({
            success: true,
            extracted: result.data.extracted,
            fieldsFound: result.data.fieldsFound,
            applicant: result.data.applicant ?? applicant ?? 'CLIENT1',
            nameMatch: result.data.nameMatch ?? null,
          });
        } catch (err) {
          replyAutofill({
            success: false,
            error: formatApiError(err, {
              fallback: 'Document auto-fill unavailable. Please continue manually.',
            }),
          });
        }
        return;
      }

      if (data?.type === 'ko:import-clients') {
        if (isAdmin) setImportClientsOpen(true);
        return;
      }

      if (data?.type === 'ko:edit-client' && typeof data.clientId === 'string') {
        if (isAdmin) setEditClientId(data.clientId);
        return;
      }

      if (data?.type === 'ko:view-client-feedback' && typeof data.clientId === 'string') {
        setFeedbackClientId(data.clientId);
        return;
      }

      if (data?.type === 'ko:case-survey' && data.requestId != null && typeof data.caseId === 'string') {
        const replySurvey = (body: Record<string, unknown>) => {
          iframeWindow.postMessage(
            { type: 'ko:case-survey-result', requestId: data.requestId, caseId: data.caseId, ...body },
            window.location.origin,
          );
        };
        try {
          const token = await getCachedSessionToken(getToken);
          if (!token) throw new Error('Not authenticated');
          const result = await casesApi.getSurvey(token, String(data.caseId));
          replySurvey({ success: true, survey: result.data.survey });
        } catch (err) {
          replySurvey({
            success: false,
            error: formatApiError(err, { fallback: 'Could not load survey status.' }),
          });
        }
        return;
      }

      if (data?.type !== 'ko:create-client' || data.requestId == null || !data.payload) return;

      const reply = (body: Record<string, unknown>) => {
        iframeWindow.postMessage(
          { type: 'ko:create-client-result', requestId: data.requestId, ...body },
          window.location.origin,
        );
      };

      try {
        const payload = data.payload as CreateClientInput;
        const result = await createClient(payload);
        const created = result.data;
        const assignedId = payload.assignedMemberId;
        const adviser = assignedId
          ? advisersDataRef.current.find(
              (a) => a.id === assignedId || a.memberId === assignedId,
            )
          : undefined;
        const fullClient: ClientSummary = {
          id: created.id,
          referenceNumber: created.referenceNumber,
          clientType: payload.clientType ?? 'INDIVIDUAL',
          companyName: payload.companyName,
          firstName: created.firstName,
          lastName: created.lastName,
          email: created.email,
          employmentStatus: payload.employmentStatus ?? 'EMPLOYED',
          annualIncome: payload.annualIncome,
          isReferred: payload.isReferred ?? false,
          referredToCompany: payload.referredToCompany,
          insurerName: payload.insurerName,
          status: 'PROSPECT',
          isVulnerable: false,
          assignedMember: adviser
            ? {
                id: adviser.memberId ?? adviser.id,
                firstName: adviser.firstName ?? '',
                lastName: adviser.lastName ?? '',
              }
            : null,
          _count: { cases: 0, messages: 0 },
        };
        // Ensure bootstrap + lists include the new client before iframe sync.
        applyCreatedClientToCache(queryClient, fullClient);
        pendingCreatedClientsRef.current = [
          fullClient,
          ...pendingCreatedClientsRef.current.filter((c) => c.id !== fullClient.id),
        ];
        const nextClients = [
          fullClient,
          ...clientsDataRef.current.filter((c) => c.id !== fullClient.id),
        ];
        clientsDataRef.current = nextClients;
        persistLiveListsSnapshot(
          nextClients,
          casesDataRef.current,
          advisersDataRef.current,
        );
        selectTab('clients');
        // Explicit list — same pattern as case create sync, avoids stale-ref races.
        postClientsSync(nextClients);
        postAdvisersSync();
        reply({
          success: true,
          client: fullClient,
          welcomeEmail: undefined,
        });
      } catch (err) {
        const fields = getApiErrorFieldMap(err);
        reply({
          success: false,
          error: formatApiError(err, { fallback: 'Something went wrong. Please try again.' }),
          fields,
        });
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isDashboard, isClerkUser, isAdmin, createClient, createCase, inviteToPortal, getToken, syncLiveDataToIframe, postClientsSync, postCasesSync, postAdvisersSync, queryClient, router, selectTab, openIntelligence, writeTabHref, pathname, searchParams, bootstrapData?.data.org?.role]);

  // ── Directly update the iframe's documents table ────────────────────────────
  // Works because the iframe is same-origin, so the parent can touch its DOM.
  function renderDocsTable(idoc: Document, docs: { id: string; name: string; documentType: string; mimeType?: string; sizeBytes?: number; uploadedBy?: string; createdAt: string }[], caseId: string) {
    const tbody = idoc.getElementById('cd-docs-table-body');
    if (!tbody) return;
    if (!docs.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="padding:24px;text-align:center;color:#a1a1aa;font-size:13px">No documents uploaded yet</td></tr>';
      wireDocsToolbarActions(idoc, caseId, docs);
      return;
    }
    tbody.innerHTML = docs.map(doc => {
      const raw = doc.mimeType ?? '';
      const ext = raw.includes('pdf') ? 'pdf'
        : raw.includes('png') ? 'png'
        : (raw.includes('jpeg') || raw.includes('jpg')) ? 'jpg'
        : (raw.includes('word') || raw.includes('docx')) ? 'doc'
        : (raw.includes('excel') || raw.includes('xlsx')) ? 'xls'
        : (raw.split('/')[1]?.split(';')[0] || 'file');
      const date = doc.createdAt ? new Date(doc.createdAt).toLocaleDateString('en-GB') : '—';
      const esc = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      return `<tr class="cd-docs-row" data-cd-doc-row data-doc-id="${esc(doc.id)}" data-doc-type="${esc(doc.documentType)}" data-doc-ext="${esc(ext)}" data-doc-name="${esc(doc.name)}" data-doc-uploaded-by="${esc(doc.uploadedBy ?? '—')}" data-doc-date="${esc(date)}">
        <td class="cd-docs-col-check"><input type="checkbox" class="cd-docs-checkbox cd-docs-row-cb" aria-label="Select ${esc(doc.name)}"></td>
        <td><div class="cd-doc-name">${esc(doc.name)}</div><div class="cd-doc-email">${esc(doc.documentType)}</div></td>
        <td class="cd-doc-cell-muted">${esc(doc.documentType)}</td>
        <td><span class="cd-file-pill cd-file-pill--${esc(ext)}">${esc(ext)}</span></td>
        <td class="cd-doc-cell-muted">${esc(doc.uploadedBy ?? '—')}</td>
        <td class="cd-doc-cell-muted">${date}</td>
        <td><span class="cd-doc-status cd-doc-status--active"><span class="cd-doc-status-dot"></span>Active</span></td>
        <td><button type="button" class="ko-acc-btn ko-acc-btn--ghost" data-ko-request-doc="${esc(doc.documentType)}" style="padding:4px 8px;font-size:11px">Request</button></td>
      </tr>`;
    }).join('');
    wireDocsToolbarActions(idoc, caseId, docs);
  }

  function wireDocsToolbarActions(
    idoc: Document,
    caseId: string,
    docs: { id: string; name: string; documentType: string; mimeType?: string; sizeBytes?: number; uploadedBy?: string; createdAt: string }[],
  ) {
    const root = idoc.getElementById('tab-case-detail');
    if (!root) return;
    const search = root.querySelector<HTMLInputElement>('#cd-docs-search');
    const selectAll = root.querySelector<HTMLInputElement>('#cd-docs-select-all');
    const toolbarButtons = root.querySelectorAll<HTMLButtonElement>('.cd-docs-actions .cd-docs-tool-btn');
    if (!search || !selectAll || toolbarButtons.length < 3) return;
    const [deleteBtn, filterBtn, exportBtn] = Array.from(toolbarButtons);

    let filterType = (root.getAttribute('data-ko-doc-filter') || 'ALL').toUpperCase();

    const closeDocsModal = () => {
      idoc.querySelectorAll('.ko-docs-modal-overlay').forEach((el) => el.remove());
    };

    const openInfoModal = (title: string, message: string) => {
      closeDocsModal();
      const overlay = idoc.createElement('div');
      overlay.className = 'ko-docs-modal-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
      overlay.innerHTML = `<div style="width:min(460px,100%);background:#fff;border-radius:14px;padding:20px 20px 16px;box-shadow:0 20px 40px rgba(0,0,0,.25);font-family:'DM Sans',sans-serif">
        <h3 style="margin:0 0 8px;font-size:18px;font-weight:700;color:#18181b">${title}</h3>
        <p style="margin:0 0 16px;font-size:14px;color:#52525b;line-height:1.5">${message}</p>
        <div style="display:flex;justify-content:flex-end"><button type="button" data-ko-close style="padding:9px 16px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;font-size:13px;cursor:pointer">Close</button></div>
      </div>`;
      idoc.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target === overlay || target.closest('[data-ko-close]')) closeDocsModal();
      });
    };

    const openConfirmDeleteModal = (count: number, onConfirm: () => void) => {
      closeDocsModal();
      const overlay = idoc.createElement('div');
      overlay.className = 'ko-docs-modal-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
      overlay.innerHTML = `<div style="width:min(460px,100%);background:#fff;border-radius:14px;padding:20px 20px 16px;box-shadow:0 20px 40px rgba(0,0,0,.25);font-family:'DM Sans',sans-serif">
        <h3 style="margin:0 0 8px;font-size:18px;font-weight:700;color:#18181b">Delete documents</h3>
        <p style="margin:0 0 16px;font-size:14px;color:#52525b;line-height:1.5">Delete ${count} selected document${count > 1 ? 's' : ''}? This action cannot be undone.</p>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" data-ko-cancel style="padding:9px 16px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;font-size:13px;cursor:pointer">Cancel</button>
          <button type="button" data-ko-confirm style="padding:9px 16px;border:none;border-radius:10px;background:#e11d48;color:#fff;font-size:13px;cursor:pointer">Delete</button>
        </div>
      </div>`;
      idoc.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target === overlay || target.closest('[data-ko-cancel]')) closeDocsModal();
        if (target.closest('[data-ko-confirm]')) {
          closeDocsModal();
          onConfirm();
        }
      });
    };

    const closeDocsFilterPanel = () => {
      idoc.getElementById('ko-doc-filter-panel')?.remove();
    };

    const openDocsFilterPanel = (types: string[]) => {
      closeDocsFilterPanel();
      const rect = filterBtn.getBoundingClientRect();
      const panel = idoc.createElement('div');
      panel.id = 'ko-doc-filter-panel';
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-label', 'Filter documents');
      panel.style.cssText = `position:fixed;top:${Math.round(rect.bottom + 8)}px;left:${Math.round(rect.right - 280)}px;z-index:9999;width:280px;padding:16px;border:1px solid #e4e4e7;border-radius:12px;background:#fff;box-shadow:0 8px 24px rgba(0,0,0,0.1);display:flex;flex-direction:column;gap:14px;font-family:'DM Sans',sans-serif`;
      panel.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between">
        <span style="font-family:'Syne',sans-serif;font-size:14px;font-weight:700;color:#18181b">Filters</span>
        <button type="button" id="ko-doc-filter-clear" style="border:none;background:none;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:500;color:#0F6E56;cursor:pointer;padding:0">Clear all</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <label for="ko-doc-filter-type" style="font-family:'DM Sans',sans-serif;font-size:11px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.04em">Type</label>
        <select id="ko-doc-filter-type" style="width:100%;padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-family:'DM Sans',sans-serif;font-size:13px;color:#18181b;background:#fff;outline:none;cursor:pointer">
          ${types.map((t) => `<option value="${t}" ${t === filterType ? 'selected' : ''}>${t === 'ALL' ? 'All types' : t}</option>`).join('')}
        </select>
      </div>
      <button type="button" id="ko-doc-filter-apply" style="width:100%;padding:9px 14px;border:none;border-radius:8px;background:#0F6E56;color:#fff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;cursor:pointer">Apply filters</button>`;
      idoc.body.appendChild(panel);

      const clearBtn = panel.querySelector<HTMLButtonElement>('#ko-doc-filter-clear');
      const applyBtn = panel.querySelector<HTMLButtonElement>('#ko-doc-filter-apply');
      const typeSelect = panel.querySelector<HTMLSelectElement>('#ko-doc-filter-type');
      if (clearBtn && typeSelect) {
        clearBtn.onclick = () => {
          typeSelect.value = 'ALL';
          filterType = 'ALL';
          root.setAttribute('data-ko-doc-filter', filterType);
          applyFilters();
        };
      }
      if (applyBtn && typeSelect) {
        applyBtn.onclick = () => {
          filterType = (typeSelect.value || 'ALL').toUpperCase();
          root.setAttribute('data-ko-doc-filter', filterType);
          applyFilters();
          closeDocsFilterPanel();
        };
      }

      const onOutside = (ev: MouseEvent) => {
        const target = ev.target as HTMLElement | null;
        if (!target) return;
        if (panel.contains(target) || filterBtn.contains(target)) return;
        closeDocsFilterPanel();
        idoc.removeEventListener('mousedown', onOutside, true);
      };
      idoc.addEventListener('mousedown', onOutside, true);
    };

    const applyFilters = () => {
      const q = search.value.trim().toLowerCase();
      root.querySelectorAll<HTMLTableRowElement>('[data-cd-doc-row]').forEach((tr) => {
        const text = (tr.textContent || '').toLowerCase();
        const type = (tr.getAttribute('data-doc-type') || '').toUpperCase();
        const typeMatch = filterType === 'ALL' || type === filterType;
        const qMatch = !q || text.includes(q);
        tr.style.display = typeMatch && qMatch ? '' : 'none';
        const cb = tr.querySelector<HTMLInputElement>('.cd-docs-row-cb');
        if (cb && tr.style.display === 'none') cb.checked = false;
      });
      const visibleCbs = Array.from(root.querySelectorAll<HTMLInputElement>('.cd-docs-row-cb'))
        .filter((cb) => cb.closest('tr')?.style.display !== 'none');
      const selected = visibleCbs.filter((cb) => cb.checked).length;
      selectAll.checked = visibleCbs.length > 0 && selected === visibleCbs.length;
      selectAll.indeterminate = selected > 0 && selected < visibleCbs.length;
      filterBtn.textContent = filterType === 'ALL' ? 'Filters' : `Filters: ${filterType}`;
    };

    search.oninput = applyFilters;
    selectAll.onchange = () => {
      root.querySelectorAll<HTMLInputElement>('.cd-docs-row-cb').forEach((cb) => {
        const tr = cb.closest('tr');
        if (tr && tr.style.display !== 'none') {
          cb.checked = selectAll.checked;
          tr.classList.toggle('cd-docs-row-selected', cb.checked);
        }
      });
      applyFilters();
    };
    root.querySelectorAll<HTMLInputElement>('.cd-docs-row-cb').forEach((cb) => {
      cb.onchange = () => {
        cb.closest('tr')?.classList.toggle('cd-docs-row-selected', cb.checked);
        applyFilters();
      };
    });

    deleteBtn.onclick = async () => {
      const selectedIds = Array.from(root.querySelectorAll<HTMLInputElement>('.cd-docs-row-cb:checked'))
        .map((cb) => cb.closest('tr')?.getAttribute('data-doc-id') || '')
        .filter(Boolean);
      if (!selectedIds.length) {
        openInfoModal('No documents selected', 'Select at least one document to delete.');
        return;
      }
      openConfirmDeleteModal(selectedIds.length, async () => {
        deleteBtn.disabled = true;
        try {
          const token = await getCachedSessionToken(() => getTokenRef.current());
          if (!token) return;
          await Promise.all(selectedIds.map((id) => documentsApi.delete(token, id)));
          const fresh = await documentsApi.list(token, { caseId, page: 1, perPage: 100 });
          renderDocsTable(idoc, fresh.data, caseId);
        } catch (err) {
          openInfoModal('Delete failed', formatApiError(err, { fallback: 'Could not delete selected documents. Please try again.' }));
        } finally {
          deleteBtn.disabled = false;
        }
      });
    };

    filterBtn.onclick = () => {
      const types = ['ALL', ...Array.from(new Set(docs.map((d) => d.documentType.toUpperCase())))];
      const opened = Boolean(idoc.getElementById('ko-doc-filter-panel'));
      if (opened) {
        closeDocsFilterPanel();
        return;
      }
      openDocsFilterPanel(types);
    };

    exportBtn.onclick = () => {
      const visibleRows = Array.from(root.querySelectorAll<HTMLTableRowElement>('[data-cd-doc-row]'))
        .filter((tr) => tr.style.display !== 'none');
      if (!visibleRows.length) {
        window.alert('No documents to export for current filter.');
        return;
      }
      const csvRows = [
        ['Document', 'Type', 'File Type', 'Uploaded By', 'Date', 'Status'],
        ...visibleRows.map((tr) => [
          tr.getAttribute('data-doc-name') || '',
          tr.getAttribute('data-doc-type') || '',
          tr.getAttribute('data-doc-ext') || '',
          tr.getAttribute('data-doc-uploaded-by') || '',
          tr.getAttribute('data-doc-date') || '',
          'Active',
        ]),
      ];
      const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
      const csv = csvRows.map((row) => row.map((v) => esc(String(v))).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = idoc.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `documents-${caseId}-${stamp}.csv`;
      idoc.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    applyFilters();
    root.querySelectorAll<HTMLButtonElement>('[data-ko-request-doc]').forEach((btn) => {
      btn.onclick = () => {
        const type = btn.getAttribute('data-ko-request-doc') || 'INCOME';
        void requestFromClient(caseId, `${type.toLowerCase()} documents`, type);
      };
    });
    if (!root.querySelector('[data-ko-request-payslips]')) {
      const toolbar = root.querySelector('.cd-docs-actions');
      if (toolbar) {
        const reqBtn = idoc.createElement('button');
        reqBtn.type = 'button';
        reqBtn.className = 'cd-docs-tool-btn';
        reqBtn.setAttribute('data-ko-request-payslips', '1');
        reqBtn.textContent = 'Request from client';
        reqBtn.onclick = () => {
          void requestFromClient(caseId, "3 months' payslips", 'INCOME');
        };
        toolbar.appendChild(reqBtn);
      }
    }
  }

  // ── Render real audit-log entries into the Overview timeline track ───────────
  // Mirrors the prototype's exact DOM structure and visual style:
  //   "down" (even i) → meta ABOVE axis, label BELOW  (like "3 weeks ago" / "Remortgage enquiry")
  //   "up"   (odd i)  → label ABOVE axis, meta BELOW  (like "Fact-find completed" / "2 weeks ago")
  const TL_COLORS: Record<string, { color: string; dot: 'solid' | 'hollow' }> = {
    CASE_CREATED:          { color: 'var(--c-enquiry-dot, #3B82F6)', dot: 'solid'  },
    CASE_UPDATED:          { color: 'var(--teal-500, #14B8A6)',       dot: 'hollow' },
    CASE_STAGE_CHANGED:    { color: 'var(--teal-500, #1D9E75)',       dot: 'solid'  },
    DOCUMENT_UPLOADED:     { color: 'var(--teal-500, #1D9E75)',       dot: 'hollow' },
    FACT_FIND_SUBMITTED:   { color: 'var(--c-factfind-dot,#CE652D)', dot: 'solid'  },
    FACT_FIND_COMPLETED:   { color: 'var(--c-factfind-dot,#CE652D)', dot: 'solid'  },
    COMPLIANCE_ADVANCE:    { color: 'var(--c-dip-dot, #A552E4)',      dot: 'solid'  },
    AI_REPORT_GENERATED:   { color: '#EF9F27',                         dot: 'solid'  },
    AI_REPORT_APPROVED:    { color: 'var(--teal-500, #1D9E75)',       dot: 'solid'  },
    MESSAGE_SENT:          { color: 'var(--red, #EF4444)',            dot: 'hollow' },
    NOTE_ADDED:            { color: 'var(--amber, #F59E0B)',           dot: 'hollow' },
  };

  // Human-readable label from an audit log entry — matches mock label style.
  function tlLabel(e: TimelineEntry): string {
    if (e.action === 'CASE_CREATED')       return 'Case created';
    if (e.action === 'DOCUMENT_UPLOADED')  return 'Document uploaded';
    if (e.action === 'AI_REPORT_GENERATED') return 'AI suitability report generated';
    if (e.action === 'AI_REPORT_APPROVED') return 'Suitability report approved';
    if (e.action === 'MESSAGE_SENT')       return 'Client message sent';
    if (e.action === 'FACT_FIND_SUBMITTED') return 'Fact-find submitted';
    if (e.action === 'FACT_FIND_COMPLETED') return 'Fact-find completed';
    if (e.action === 'COMPLIANCE_ADVANCE') return 'Stage advanced';
    if (e.action === 'CASE_STAGE_CHANGED') {
      const d = e.diff as { stage?: { before?: string; after?: string } } | undefined;
      if (d?.stage?.after) {
        const label: Record<string, string> = {
          FACT_FIND: 'Fact-find & research started', RESEARCH: 'Research completed',
          DIP: 'Application submitted', OFFER: 'Offer received', COMPLETION: 'Completion',
        };
        return label[d.stage.after] ?? `Stage → ${d.stage.after.replace(/_/g, ' ')}`;
      }
    }
    // Fallback: SNAKE_CASE → Title Case
    return e.action.split('_').map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  }

  // Relative-time label matching the mock's "3 weeks ago" / "Today 09:41" style.
  function tlTime(isoDate: string): string {
    const diff = Date.now() - new Date(isoDate).getTime();
    const mins  = Math.round(diff / 60000);
    const hours = Math.round(diff / 3600000);
    const days  = Math.round(diff / 86400000);
    const weeks = Math.round(diff / 604800000);
    if (mins  < 2)    return 'Just now';
    if (mins  < 60)   return `${mins} mins ago`;
    if (hours < 24)   return `${hours} hr${hours > 1 ? 's' : ''} ago`;
    if (days  === 1)  return 'Yesterday';
    if (days  < 7)    return `${days} days ago`;
    if (weeks === 1)  return '1 week ago';
    if (weeks < 5)    return `${weeks} weeks ago`;
    // Fall back to absolute for older entries
    return new Date(isoDate).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
    });
  }

  function renderTimelineTrack(idoc: Document, entries: TimelineEntry[]) {
    const track = idoc.querySelector<HTMLElement>('.cd-timeline-events');
    if (!track || !entries.length) return;

    // Show the most recent 6 entries — matches the fixed-height (200px) track.
    const visible = entries.slice(-6);

    track.innerHTML = visible.map((entry, i) => {
      const { color, dot: dotStyle } = TL_COLORS[entry.action] ?? { color: '#a1a1aa', dot: 'solid' };
      const dotCls  = dotStyle === 'hollow' ? 'cd-tl-dot--hollow' : 'cd-tl-dot--solid';
      const title   = tlLabel(entry);
      const timeStr = tlTime(entry.createdAt);
      const notify  = entry.notificationSent
        ? ` · <span class="cd-tl-notify">notification sent</span>` : '';
      // metaAbove is used for "down" events; metaBelow for "up" events.
      // Exactly mirrors the prototype: time (+ notification badge if sent).
      const meta = timeStr + notify;
      const layout = i % 2 === 1 ? 'up' : 'down';

      if (layout === 'up') {
        // title ABOVE axis (label-anchor), meta BELOW (prototype uses empty/small text here).
        return `<div class="cd-tl-event cd-tl-event--up">
  <div class="cd-tl-dot ${dotCls}" style="--tl-dot-color:${color}"></div>
  <div class="cd-tl-stem" aria-hidden="true"></div>
  <div class="cd-tl-label-anchor"><p class="cd-tl-label">${title}</p></div>
  <div class="cd-tl-meta">${meta || '&nbsp;'}</div>
</div>`;
      }
      // title BELOW axis (label-anchor), meta ABOVE (same slot as the prototype's metaAbove).
      return `<div class="cd-tl-event cd-tl-event--down">
  <div class="cd-tl-dot ${dotCls}" style="--tl-dot-color:${color}"></div>
  <div class="cd-tl-meta">${meta || '&nbsp;'}</div>
  <div class="cd-tl-stem" aria-hidden="true"></div>
  <div class="cd-tl-label-anchor"><p class="cd-tl-label">${title}</p></div>
</div>`;
    }).join('');
  }

  // ── Message helpers (group multi-channel deliveries into one bubble) ─────────
  function groupMessagesForDisplay(messages: MessageRecord[]) {
    const sorted = [...messages].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    type Group = {
      id: string;
      body: string;
      createdAt: string;
      direction: MessageRecord['direction'];
      isRead: boolean;
      channels: MessageChannel[];
      subject?: string;
    };
    const groups: Group[] = [];
    const indexByKey = new Map<string, number>();
    for (const message of sorted) {
      const key = message.threadId ?? message.id;
      const existing = indexByKey.get(key);
      if (existing === undefined) {
        indexByKey.set(key, groups.length);
        groups.push({
          id: message.id,
          body: message.body,
          createdAt: message.createdAt,
          direction: message.direction,
          isRead: message.isRead,
          channels: [message.channel],
          subject: message.subject,
        });
      } else {
        const group = groups[existing];
        if (!group.channels.includes(message.channel)) group.channels.push(message.channel);
        group.isRead = group.isRead && message.isRead;
        group.createdAt = message.createdAt;
        // Prefer confirmed (non-optimistic) id when merging.
        if (isOptimisticMessageId(group.id) && !isOptimisticMessageId(message.id)) {
          group.id = message.id;
        }
      }
    }
    return groups;
  }

  function isOptimisticMessageId(id: string) {
    return id.startsWith('optimistic-');
  }

  function threadKeyForCase(caseId: string) {
    return `case-${caseId}`;
  }

  /** Merge server/live rows with in-flight optimistic sends (never drop pending). */
  function mergeThreadMessages(threadKey: string, base: MessageRecord[]): MessageRecord[] {
    const pending = pendingMessagesRef.current[threadKey] ?? [];
    const byId = new Map<string, MessageRecord>();
    for (const m of base) {
      if (!isOptimisticMessageId(m.id)) byId.set(m.id, m);
    }
    for (const p of pending) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  }

  function addOptimisticMessage(threadKey: string, msg: MessageRecord) {
    pendingMessagesRef.current[threadKey] = [
      ...(pendingMessagesRef.current[threadKey] ?? []),
      msg,
    ];
    const existing = hubMessagesRef.current[threadKey] ?? [];
    hubMessagesRef.current[threadKey] = mergeThreadMessages(threadKey, [...existing, msg]);
  }

  function confirmOptimisticMessage(threadKey: string, pendingId: string, confirmed: MessageRecord) {
    pendingMessagesRef.current[threadKey] = (pendingMessagesRef.current[threadKey] ?? []).filter(
      (m) => m.id !== pendingId,
    );
    const live = hubMessagesRef.current[threadKey] ?? [];
    hubMessagesRef.current[threadKey] = mergeThreadMessages(threadKey, [
      ...live.filter((m) => m.id !== pendingId && m.id !== confirmed.id),
      confirmed,
    ]);
  }

  function dropOptimisticMessage(threadKey: string, pendingId: string) {
    pendingMessagesRef.current[threadKey] = (pendingMessagesRef.current[threadKey] ?? []).filter(
      (m) => m.id !== pendingId,
    );
    const live = hubMessagesRef.current[threadKey] ?? [];
    hubMessagesRef.current[threadKey] = mergeThreadMessages(
      threadKey,
      live.filter((m) => m.id !== pendingId),
    );
  }

  function notifyDeliveryIssues(meta: unknown) {
    if (!meta || typeof meta !== 'object') return;
    const delivery = (meta as { delivery?: MessageDeliveryMeta }).delivery;
    if (!delivery?.errors?.length) return;
    window.alert(`Message saved, but some deliveries failed:\n\n${delivery.errors.join('\n')}`);
  }

  function hubComposerHtml(threadKey: string, name: string): string {
    return `<div class="msg-hub-composer">
      <input type="text" class="msg-hub-composer-input" data-thread-key="${threadKey}" placeholder="Reply to ${name}...">
      <button type="button" class="msg-hub-composer-send" data-thread-key="${threadKey}">Send reply</button>
    </div>`;
  }

  // ── Render real messages into the Messages tab ───────────────────────────────
  // Mirrors the prototype's .cd-msg-feed bubble structure exactly.
  function renderMessagesThread(idoc: Document, caseId: string, messages?: MessageRecord[]) {
    const feed = idoc.querySelector<HTMLElement>(`#caseview-msgs-${caseId} .cd-msg-feed`);
    if (!feed) return;

    if (!hasMessagesRef.current) {
      renderMessagesPlanLocked(idoc, caseId);
      return;
    }

    const panel = idoc.querySelector(`#caseview-msgs-${caseId}`);
    const composer = panel?.querySelector<HTMLElement>('.cd-msg-composer');
    if (composer) composer.style.display = '';

    const threadKey = threadKeyForCase(caseId);
    const merged = mergeThreadMessages(
      threadKey,
      messages ?? hubMessagesRef.current[threadKey] ?? [],
    );
    hubMessagesRef.current[threadKey] = merged;

    if (!merged.length) {
      feed.innerHTML = `<div style="flex:1;display:flex;align-items:center;justify-content:center;color:#a1a1aa;font-size:13px;font-family:'DM Sans',sans-serif">No messages yet. Start the conversation below.</div>`;
    } else {
      const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      let lastDate = '';
      feed.innerHTML = groupMessagesForDisplay(merged).map((group) => {
        const d = new Date(group.createdAt);
        const dateLabel = d.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'numeric',
          year: 'numeric',
        });
        const timeLabel = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const dateSep = dateLabel !== lastDate ? `<div class="cd-msg-date">${dateLabel}</div>` : '';
        lastDate = dateLabel;
        const tickSvg =
          group.isRead && !isOptimisticMessageId(group.id)
            ? `<span class="cd-msg-ticks cd-msg-ticks--blue">✓✓</span>`
            : `<span class="cd-msg-ticks cd-msg-ticks--gray">✓</span>`;
        if (group.direction === 'OUTBOUND') {
          return `${dateSep}<div class="cd-msg-row cd-msg-row--out">
  <div class="cd-msg-bubble cd-msg-bubble--out">
    <p class="cd-msg-bubble-text">${escHtml(group.body)}</p>
    <div class="cd-msg-bubble-meta"><span>${timeLabel}</span>${tickSvg}</div>
  </div>
  ${group.isRead && !isOptimisticMessageId(group.id) ? '<span class="cd-msg-sent">✓✓ Sent</span>' : ''}
</div>`;
        }
        return `${dateSep}<div class="cd-msg-row cd-msg-row--in">
  <div class="cd-msg-bubble cd-msg-bubble--in">
    <p class="cd-msg-bubble-text">${escHtml(group.body)}</p>
    <div class="cd-msg-bubble-meta"><span>${timeLabel}</span></div>
  </div>
</div>`;
      }).join('');
    }
    feed.scrollTop = feed.scrollHeight;
    wireMessageComposer(idoc, caseId);
  }

  // Attach send handlers to the composer inside a specific case's Messages tab.
  // Clones the send button to strip old listeners before adding the API call.
  function wireMessageComposer(idoc: Document, caseId: string) {
    const panel = idoc.querySelector(`#caseview-msgs-${caseId}`);
    if (!panel) return;
    if (!hasMessagesRef.current) {
      renderMessagesPlanLocked(idoc, caseId);
      return;
    }
    const input = panel.querySelector<HTMLInputElement>('.cd-msg-composer-input');
    const sendBtn = panel.querySelector<HTMLButtonElement>('.cd-msg-composer-btn--send');
    if (!input || !sendBtn) return;

    // Clone send button to remove any pre-existing listeners.
    const freshBtn = sendBtn.cloneNode(true) as HTMLButtonElement;
    sendBtn.parentNode?.replaceChild(freshBtn, sendBtn);
    // Mark wired so the document click handler does not double-send.
    freshBtn.setAttribute('data-ko-wired', '1');

    const doSend = async () => {
      const body = input.value.trim();
      if (!body) return;
      input.value = '';
      const threadKey = threadKeyForCase(caseId);
      const pendingId = `optimistic-${crypto.randomUUID()}`;
      const optimistic = {
        id: pendingId,
        orgId: '',
        body,
        channel: 'IN_APP' as const,
        direction: 'OUTBOUND' as const,
        sourceType: 'CASE_UPDATE' as const,
        isRead: false,
        createdAt: new Date().toISOString(),
        caseId,
      } satisfies MessageRecord;
      addOptimisticMessage(threadKey, optimistic);
      renderMessagesThread(idoc, caseId);
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) {
          dropOptimisticMessage(threadKey, pendingId);
          renderMessagesThread(idoc, caseId);
          return;
        }
        const result = await messagesApi.send(token, { body, caseId, sourceType: 'CASE_UPDATE' });
        notifyDeliveryIssues(result.meta);
        if (result.data) {
          confirmOptimisticMessage(threadKey, pendingId, result.data);
        } else {
          dropOptimisticMessage(threadKey, pendingId);
        }
        renderMessagesThread(idoc, caseId);
        void refreshMessagesHubFromApi(idoc);
      } catch {
        dropOptimisticMessage(threadKey, pendingId);
        renderMessagesThread(idoc, caseId);
      } finally {
        input.focus();
      }
    };

    freshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void doSend();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void doSend();
      }
    });
  }

  function renderHubThreadPanel(idoc: Document, threadKey: string) {
    const panel = idoc.getElementById('msg-hub-thread');
    if (!panel) return;
    const msgs = mergeThreadMessages(threadKey, hubMessagesRef.current[threadKey] ?? []);
    hubMessagesRef.current[threadKey] = msgs;
    const meta = hubMetaRef.current[threadKey];
    if (!meta) return;
    const bubbles = groupMessagesForDisplay(msgs).map((group) => {
      const tm = new Date(group.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      if (group.direction === 'OUTBOUND') {
        return `<div class="msg-hub-bbl-row msg-hub-bbl-row--out"><div class="msg-hub-bbl-col"><div class="msg-hub-bbl msg-hub-bbl--out">${group.body}</div><div class="msg-hub-bbl-time msg-hub-bbl-time--out">${tm}</div></div><div class="msg-hub-bbl-av" style="background:#0F6E56">AD</div></div>`;
      }
      return `<div class="msg-hub-bbl-row msg-hub-bbl-row--in"><div class="msg-hub-bbl-av" style="background:#1D9E75">CL</div><div class="msg-hub-bbl-col"><div class="msg-hub-bbl msg-hub-bbl--in">${group.body}</div><div class="msg-hub-bbl-time msg-hub-bbl-time--in">${tm}</div></div></div>`;
    }).join('');
    panel.style.display = 'flex';
    panel.style.flexDirection = 'column';
    panel.style.height = '100%';
    panel.style.minHeight = '0';
    panel.style.overflow = 'hidden';
    panel.innerHTML = `<div class="msg-hub-thread-hd">
      <button type="button" class="msg-hub-thread-back" aria-label="Back to messages"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
      <div class="msg-hub-thread-hd-av" style="background:#0F6E56">${meta.name.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}</div>
      <div style="flex:1;min-width:0">
        <div class="msg-hub-thread-name">${meta.name}</div>
        <div class="msg-hub-thread-tags">
          <span class="msg-hub-thread-tag msg-hub-thread-tag--client">${meta.type}</span>
          <span class="msg-hub-thread-tag msg-hub-thread-tag--ref">· ${meta.caseRef}</span>
          <span class="msg-hub-thread-tag msg-hub-thread-tag--ref">· ${meta.caseSub}</span>
        </div>
      </div>
      <button type="button" class="msg-hub-thread-close" title="Close">✕</button>
    </div>
    <div class="msg-hub-thread-feed" id="msg-hub-feed">${bubbles}</div>
    ${hubComposerHtml(threadKey, meta.name)}`;
    const feed = panel.querySelector<HTMLElement>('#msg-hub-feed');
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  function messagesPlanLockedHtml(): string {
    return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px 20px;text-align:center;color:#71717a;font-size:13px;font-family:'DM Sans',sans-serif;min-height:180px">
      <div style="font-size:28px;line-height:1">🔒</div>
      <p style="margin:0;font-weight:600;color:#18181b">Messages require Professional</p>
      <p style="margin:0;max-width:280px">Upgrade to Professional to send in-app, email, and SMS messages from case threads.</p>
    </div>`;
  }

  function renderMessagesPlanLocked(idoc: Document, caseId: string) {
    const panel = idoc.querySelector(`#caseview-msgs-${caseId}`);
    const feed = panel?.querySelector<HTMLElement>('.cd-msg-feed');
    if (feed) feed.innerHTML = messagesPlanLockedHtml();
    const composer = panel?.querySelector<HTMLElement>('.cd-msg-composer');
    if (composer) composer.style.display = 'none';
  }

  function clearMessagesHubDemo(idoc: Document, message?: string) {
    if (!hasMessagesRef.current) {
      renderMessagesHubPlanLocked(idoc);
      return;
    }
    const tbody = idoc.querySelector<HTMLTableSectionElement>('#tab-messages .msg-hub-tbl tbody');
    if (tbody && !tbody.querySelector('.ko-msg-hub-row')) {
      tbody.innerHTML = `<tr class="msg-hub-loading-row"><td colspan="6" style="padding:48px 24px;text-align:center;color:#71717a;font-size:13px;font-family:'DM Sans',sans-serif">${
        message ?? 'Loading messages…'
      }</td></tr>`;
    }
    const statVals = idoc.querySelectorAll<HTMLElement>('#tab-messages .msg-hub-stats .msg-stat-card .msg-stat-val');
    statVals.forEach((el, index) => {
      el.textContent = index === 3 ? '—' : '0';
    });
    const footer = idoc.querySelector('#tab-messages .msg-hub-footer');
    if (footer) footer.innerHTML = '<span>Loading messages…</span>';
    const thread = idoc.getElementById('msg-hub-thread');
    if (thread) {
      thread.style.display = 'none';
      thread.innerHTML = '';
    }
    hubMessagesRef.current = {};
    hubMetaRef.current = {};
  }

  function renderMessagesHubPlanLocked(idoc: Document) {
    const tbody = idoc.querySelector<HTMLTableSectionElement>('#tab-messages .msg-hub-tbl tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="6" style="padding:48px 24px;text-align:center;color:#71717a;font-size:13px;font-family:'DM Sans',sans-serif">${messagesPlanLockedHtml()}</td></tr>`;
    }
    const footer = idoc.querySelector('#tab-messages .msg-hub-footer');
    if (footer) footer.innerHTML = '<span>Messages unavailable on Starter plan</span>';
  }

  function formatMessageSendError(err: unknown): string {
    if (isApiErrorCode(err, API_ERROR_CODES.PLAN_LIMIT_EXCEEDED)) {
      return 'Messages require a Professional or Enterprise plan. Upgrade in Settings or contact your admin.';
    }
    return formatApiError(err, { fallback: 'Could not send message. Please try again.' });
  }

  async function refreshMessagesHubFromApi(idoc: Document) {
    if (!isPersonalDashboard) return;
    if (!hasMessagesRef.current) {
      renderMessagesHubPlanLocked(idoc);
      return;
    }
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      const all = await messagesApi.list(token, { page: 1, perPage: 100 });
      const gen = ++messagesListGenRef.current;
      const rowsByThread: Record<string, MessageRecord[]> = {};
      const metaByThread: Record<string, { name: string; caseRef: string; caseSub: string; stage: string; type: 'client' | 'system' }> = {};
      for (const m of all.data) {
        const key = m.caseId ? `case-${m.caseId}` : `client-${m.clientId ?? 'general'}`;
        if (!rowsByThread[key]) rowsByThread[key] = [];
        rowsByThread[key].push(m);
        if (!metaByThread[key]) {
          const c = m.caseId ? casesDataRef.current.find((k) => k.id === m.caseId) : undefined;
          const name = c?.client ? `${c.client.firstName} ${c.client.lastName}` : 'Client conversation';
          metaByThread[key] = {
            name,
            caseRef: c?.referenceNumber ?? '—',
            caseSub: c?.type?.replace(/_/g, ' ') ?? 'General',
            stage: c?.stage?.replace(/_/g, ' ') ?? 'Enquiry',
            type: 'client',
          };
        }
      }
      Object.values(rowsByThread).forEach((arr) =>
        arr.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
      );
      if (gen !== messagesListGenRef.current) return;

      // Merge — never wipe in-flight optimistic sends.
      const next: Record<string, MessageRecord[]> = {};
      const keys = new Set([
        ...Object.keys(rowsByThread),
        ...Object.keys(pendingMessagesRef.current),
        ...Object.keys(hubMessagesRef.current),
      ]);
      for (const key of keys) {
        next[key] = mergeThreadMessages(key, rowsByThread[key] ?? []);
      }
      hubMessagesRef.current = next;
      hubMetaRef.current = { ...hubMetaRef.current, ...metaByThread };
      const tbody = idoc.querySelector<HTMLTableSectionElement>('#tab-messages .msg-hub-tbl tbody');
      if (!tbody) return;
      const tableKeys = Object.keys(next)
        .filter((k) => (next[k]?.length ?? 0) > 0)
        .sort((a, b) => {
          const am = next[a][next[a].length - 1];
          const bm = next[b][next[b].length - 1];
          return new Date(bm.createdAt).getTime() - new Date(am.createdAt).getTime();
        });
      if (!tableKeys.length) {
        tbody.innerHTML =
          '<tr class="msg-hub-empty-row"><td colspan="6" style="padding:48px 24px;text-align:center;color:#71717a;font-size:13px;font-family:\'DM Sans\',sans-serif">No messages yet.</td></tr>';
        const footer = idoc.querySelector('#tab-messages .msg-hub-footer');
        if (footer) footer.innerHTML = '<span>0 messages</span>';
        const statVals = idoc.querySelectorAll<HTMLElement>('#tab-messages .msg-hub-stats .msg-stat-card .msg-stat-val');
        const statSubs = idoc.querySelectorAll<HTMLElement>('#tab-messages .msg-hub-stats .msg-stat-card .msg-stat-sub');
        if (statVals[0]) statVals[0].textContent = '0';
        if (statVals[1]) statVals[1].textContent = '0';
        if (statVals[2]) statVals[2].textContent = '0';
        if (statVals[3]) statVals[3].textContent = '—';
        if (statSubs[3]) statSubs[3].textContent = 'No reply pairs yet';
        return;
      }
      tbody.innerHTML = tableKeys.map((k) => {
        const msgs = next[k];
        const grouped = groupMessagesForDisplay(msgs);
        const last = grouped[grouped.length - 1];
        const meta = hubMetaRef.current[k] ?? metaByThread[k];
        if (!meta || !last) return '';
        const initials = meta.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'CL';
        const t = tlTime(last.createdAt);
        const typeLabel = meta.type === 'system' ? 'System' : 'Client';
        return `<tr class="msg-hub-row ko-msg-hub-row" data-thread-key="${k}">
        <td><div class="msg-contact"><div class="msg-contact-av" style="background:#0F6E56">${initials}</div><div><div class="msg-contact-name">${meta.name}</div><div class="msg-contact-adviser">Live API</div></div></div></td>
        <td><div class="msg-subject-line"><span class="msg-subject-dot ${last.isRead ? 'msg-subject-dot--read' : 'msg-subject-dot--unread'}"></span>${last.subject ?? 'Message update'}</div><div class="msg-subject-preview">${last.body}</div></td>
        <td><div class="msg-case-ref">${meta.caseRef}</div><div class="msg-case-type">${meta.caseSub}</div></td>
        <td><span class="msg-stage msg-stage--factfind">${meta.stage}</span></td>
        <td><div class="msg-type-cell">${typeLabel}</div></td>
        <td><div class="msg-time-val">${t}</div></td>
      </tr>`;
      }).join('');
      const footer = idoc.querySelector('#tab-messages .msg-hub-footer');
      if (footer) footer.innerHTML = `<span>${tableKeys.length} of ${tableKeys.length} messages</span><span class="msg-hub-footer-unread">${all.data.filter((m) => !m.isRead).length} unread</span>`;

      // Update the four Messages Hub KPI cards with live aggregates.
      const totalMessages = all.data.length;
      const unreadMessages = all.data.filter((m) => !m.isRead).length;
      const actionRequired = all.data.filter(
        (m) => !m.isRead && (m.direction === 'INBOUND' || m.direction === 'SYSTEM'),
      ).length;
      // Average response time: inbound -> next outbound in same thread.
      const responseMinutes: number[] = [];
      Object.values(next).forEach((thread) => {
        for (let i = 0; i < thread.length; i += 1) {
          const current = thread[i];
          if (current.direction !== 'INBOUND') continue;
          const inboundAt = new Date(current.createdAt).getTime();
          const nextOutbound = thread.slice(i + 1).find((m) => m.direction === 'OUTBOUND');
          if (!nextOutbound) continue;
          const outboundAt = new Date(nextOutbound.createdAt).getTime();
          if (outboundAt <= inboundAt) continue;
          responseMinutes.push(Math.round((outboundAt - inboundAt) / 60000));
        }
      });
    const avgMins = responseMinutes.length
      ? Math.round(responseMinutes.reduce((sum, n) => sum + n, 0) / responseMinutes.length)
      : 0;
    const avgResponseLabel = avgMins >= 60
      ? `${Math.round(avgMins / 60)}h`
      : `${avgMins}m`;

    const statVals = idoc.querySelectorAll<HTMLElement>('#tab-messages .msg-hub-stats .msg-stat-card .msg-stat-val');
    const statSubs = idoc.querySelectorAll<HTMLElement>('#tab-messages .msg-hub-stats .msg-stat-card .msg-stat-sub');
    if (statVals[0]) statVals[0].textContent = String(totalMessages);
    if (statVals[1]) statVals[1].textContent = String(unreadMessages);
    if (statVals[2]) statVals[2].textContent = String(actionRequired);
    if (statVals[3]) statVals[3].textContent = avgResponseLabel;
    if (statSubs[0]) statSubs[0].textContent = 'All time';
    if (statSubs[1]) statSubs[1].textContent = 'Requires attention';
    if (statSubs[2]) statSubs[2].textContent = 'Unread inbound/system';
    if (statSubs[3]) statSubs[3].textContent = responseMinutes.length ? 'Based on replies' : 'No reply pairs yet';
      // Keep open hub thread in sync with merged messages.
      const openInput = idoc.querySelector<HTMLInputElement>('.msg-hub-composer-input[data-thread-key]');
      const openKey = openInput?.getAttribute('data-thread-key');
      if (openKey) renderHubThreadPanel(idoc, openKey);
    } catch (err) {
      if (isApiErrorCode(err, API_ERROR_CODES.PLAN_LIMIT_EXCEEDED)) {
        renderMessagesHubPlanLocked(idoc);
      }
    }
  }

  function clearAiHubDemo(idoc: Document, message?: string) {
    const tbody = idoc.getElementById('ai-rpt-table-body');
    const subtitle = idoc.getElementById('ai-rpt-subtitle');
    const statTotal = idoc.getElementById('ai-rpt-stat-total');
    const statFlags = idoc.getElementById('ai-rpt-stat-flags');
    const clientTotal = clientsDataRef.current.length;
    if (tbody) {
      tbody.innerHTML = `<tr class="ai-rpt-empty-row"><td colspan="6">${
        message ??
        (hasAiReportsRef.current
          ? 'No AI reports yet — generate a report from a case to see it here.'
          : 'AI reports are not available on your plan or visibility settings.')
      }</td></tr>`;
    }
    if (subtitle) subtitle.textContent = `${clientTotal} of ${clientTotal} clients`;
    if (statTotal) statTotal.textContent = '0';
    if (statFlags) statFlags.textContent = '0';
  }

  async function refreshAiHubFromApi(idoc: Document) {
    if (!isPersonalDashboard) return;
    if (!hasAiReportsRef.current) {
      clearAiHubDemo(idoc);
      return;
    }
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      const res = await aiApi.listReports(token, { page: 1, perPage: 100 });
      const tbody = idoc.getElementById('ai-rpt-table-body');
      const subtitle = idoc.getElementById('ai-rpt-subtitle');
      const statTotal = idoc.getElementById('ai-rpt-stat-total');
      const statFlags = idoc.getElementById('ai-rpt-stat-flags');
      if (!tbody) return;

      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

      const templateLabels: Record<string, string> = {
        BTL: 'Buy-to-let',
        FTB: 'First-time buyer',
        REMORTGAGE: 'Remortgage',
        HOME_MOVER: 'Home mover',
        PRODUCT_TRANSFER: 'Product transfer',
        DIVORCE: 'Divorce/separation',
        SELF_EMPLOYED: 'Self-employed',
        VULNERABLE_OVERLAY: 'Vulnerable overlay',
      };

    const clientTotal = clientsDataRef.current.length;

    if (!res.data.length) {
      clearAiHubDemo(idoc);
      return;
    }

    let redFlagCount = 0;
    const rows = res.data.map((r) => {
      const caseItem = casesDataRef.current.find((k) => k.id === r.caseId);
      const clientName = caseItem?.client
        ? `${caseItem.client.firstName} ${caseItem.client.lastName}`
        : 'Client';
      const clientEmail = caseItem?.client?.email ?? '—';
      const caseRef = caseItem?.referenceNumber ?? r.caseId;
      const templateLabel = templateLabels[r.templateType] ?? r.templateType.replace(/_/g, ' ');
      const searchKey = `${clientName} ${clientEmail} ${caseRef} ${templateLabel}`.toLowerCase();

      const isFinished = r.status === 'APPROVED' || r.status === 'FINALISED';
      const isInactive = r.status === 'DRAFT' && !caseItem;
      const statusClass = isFinished ? 'finished' : isInactive ? 'inactive' : 'active';
      const statusLabel = isFinished ? 'Finished' : isInactive ? 'Inactive' : 'Active';

      let auditHtml: string;
      if (isFinished) {
        auditHtml = '<span class="ai-rpt-audit ai-rpt-audit--pass">✓ Pass</span>';
      } else if (r.status === 'DRAFT') {
        auditHtml = '<span class="ai-rpt-audit ai-rpt-audit--fail">× Fail</span>';
        redFlagCount += 1;
      } else if (r.status === 'ADVISER_REVIEW') {
        auditHtml =
          '<span class="ai-rpt-status ai-rpt-status--active"><span class="ai-rpt-status-dot"></span>Active</span>';
        redFlagCount += 1;
      } else {
        auditHtml =
          '<span class="ai-rpt-status ai-rpt-status--inactive"><span class="ai-rpt-status-dot"></span>Inactive</span>';
      }

      return `<tr data-ai-rpt-row data-template="${esc(r.templateType)}" data-search="${esc(searchKey)}">
        <td class="ai-rpt-col-check"><input type="checkbox" class="ai-rpt-checkbox ai-rpt-row-cb" aria-label="Select ${esc(clientName)}"></td>
        <td><div class="ai-rpt-client-name">${esc(clientName)}</div><div class="ai-rpt-client-email">${esc(clientEmail)}</div></td>
        <td class="ai-rpt-cell-muted">${esc(caseRef)}</td>
        <td class="ai-rpt-cell-muted">${esc(templateLabel)}</td>
        <td><span class="ai-rpt-status ai-rpt-status--${statusClass}"><span class="ai-rpt-status-dot"></span>${statusLabel}</span></td>
        <td>${auditHtml}</td>
      </tr>`;
    });

    tbody.innerHTML = rows.join('');
    if (subtitle) {
      const reportClients = new Set(
        res.data
          .map((r) => casesDataRef.current.find((c) => c.id === r.caseId)?.client?.email)
          .filter(Boolean),
      );
      const shown = reportClients.size || res.data.length;
      subtitle.textContent = `${shown} of ${clientTotal || shown} clients`;
    }
    if (statTotal) statTotal.textContent = String(res.data.length);
    if (statFlags) statFlags.textContent = String(redFlagCount);

    const iwin = idoc.defaultView as Window & { applyAiReportsFilters?: () => void };
    iwin?.applyAiReportsFilters?.();
    } catch (err) {
      // Adviser without canViewAiSummaries (or other access errors) — clear prototype demo rows.
      if (isApiErrorCode(err, API_ERROR_CODES.FORBIDDEN) || isApiErrorCode(err, API_ERROR_CODES.PLAN_LIMIT_EXCEEDED)) {
        clearAiHubDemo(idoc);
        return;
      }
      console.warn('[refreshAiHubFromApi]', err);
    }
  }

  async function refreshComplianceFromApi(idoc: Document) {
    if (!isPersonalDashboard) return;
    const iwin = idoc.defaultView as Window & {
      koRenderComplianceOverview?: (data: ComplianceOverviewPayload | null) => void;
    };
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      const res = await complianceApi.getOverview(token);
      queryClient.setQueryData(['compliance', 'overview'], res);
      iwin.koRenderComplianceOverview?.(res.data);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'ko:compliance-sync', overview: res.data },
        window.location.origin,
      );
    } catch (err) {
      console.warn('[refreshComplianceFromApi]', err);
      iwin.koRenderComplianceOverview?.(null);
    }
  }

  // ── Inject "Advance Stage" button into the compliance tab ────────────────────
  // Direct listener on the button (not delegated) avoids any iframe click-handler
  // interference and is simpler to reason about for async flows.
  const NEXT_STAGE: Partial<Record<CaseStage, { toStage: CaseStage; label: string }>> = {
    ENQUIRY:   { toStage: 'FACT_FIND',  label: 'Fact-Find' },
    FACT_FIND: { toStage: 'RESEARCH',   label: 'Research' },
    RESEARCH:  { toStage: 'DIP',        label: 'Application' },
    DIP:       { toStage: 'OFFER',      label: 'Offer' },
    OFFER:     { toStage: 'COMPLETION', label: 'Completion' },
  };

  function fieldHtml(id: string, label: string, type: string, value: string, extra = '') {
    return `<label class="ko-acc-field">${label}<input id="${id}" type="${type}" value="${value}" ${extra} /></label>`;
  }

  function paintOverviewLenderRow(idoc: Document, caseId: string, lender?: string | null) {
    const label = lender?.trim() || 'TBC';
    idoc.querySelectorAll(`#caseview-overview-${caseId} .cd-detail-row`).forEach((row) => {
      const lab = row.querySelector('.cd-detail-label');
      const val = row.querySelector('.cd-detail-val');
      if (lab?.textContent === 'Lender' && val) val.textContent = label;
    });
    // Keep the iframe's open-case cache in sync so a later soft-update doesn't revert to TBC.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const iwin = iframeRef.current?.contentWindow as any;
    if (iwin?.cases?.[caseId]) iwin.cases[caseId].lender = label;
    const listRow = casesDataRef.current.find((c) => c.id === caseId);
    if (listRow) listRow.selectedLender = lender?.trim() || undefined;
    if (caseDetailRef.current[caseId]) {
      caseDetailRef.current[caseId].selectedLender = lender?.trim() || undefined;
    }
  }

  function pushOpenCaseDetail(caseRow: Case | CaseSummary) {
    applyUpdatedCaseToCache(queryClient, caseRow);
    const normalized =
      'existingProduct' in caseRow && caseRow.existingProduct
        ? { ...caseRow, existingProduct: existingProductInputToDraft(caseRow.existingProduct) }
        : caseRow;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'ko:case-detail', case: normalized },
      window.location.origin,
    );
  }

  function paintStaleBanner(
    idoc: Document,
    caseId: string,
    caseRow?: { recommendationStaleAt?: string | null; recommendationStaleReason?: string | null },
  ) {
    const root = idoc.querySelector(`#caseview-overview-${caseId}`);
    if (!root) return;
    root.querySelectorAll('.ko-stale-banner').forEach((el) => el.remove());
    if (!caseRow?.recommendationStaleAt) return;
    const reason =
      caseRow.recommendationStaleReason || 'Facts changed since this product was selected.';
    const banner = idoc.createElement('div');
    banner.className = 'ko-stale-banner';
    banner.innerHTML = `<p>${reason}</p><button type="button" class="ko-acc-btn" data-ko-review-products>Review products</button>`;
    root.prepend(banner);
    banner.querySelector('[data-ko-review-products]')?.addEventListener('click', () => {
      const acc = idoc.querySelector<HTMLDetailsElement>(
        `#caseview-overview-${caseId} [data-ko-acc-products]`,
      );
      idoc.querySelector<HTMLElement>(`.cd-tab[onclick*="overview-${caseId}"]`)?.click();
      if (acc) {
        acc.hidden = false;
        acc.open = true;
        acc.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    const reportBody = idoc.getElementById(`cd-rpt-body-${caseId}`);
    if (reportBody) {
      reportBody.querySelectorAll('.ko-stale-banner').forEach((el) => el.remove());
      const copy = banner.cloneNode(true) as HTMLElement;
      copy.querySelector('[data-ko-review-products]')?.addEventListener('click', () => {
        banner.querySelector<HTMLButtonElement>('[data-ko-review-products]')?.click();
      });
      reportBody.prepend(copy);
    }
  }

  function paintRadarCards(idoc: Document) {
    const ids = casesDataRef.current.map((c) => c.id);
    const offers = radarCaseIds(ids, 'offers14', (id) => {
      const row = casesDataRef.current.find((c) => c.id === id);
      return {
        offerExpiresAt: row?.offerExpiresAt,
      };
    });
    const rates = radarCaseIds(ids, 'rates90', (id) => {
      const row = casesDataRef.current.find((c) => c.id === id);
      return {
        initialRateEndsAt: row?.initialRateEndsAt,
      };
    });
    const bootstrap = queryClient.getQueryData<ApiSuccessResponse<DashboardBootstrapPayload>>(
      dashboardBootstrapQueryKey,
    );
    const setVal = (kind: string, n: number) => {
      idoc.querySelectorAll(`[data-ko-radar-val="${kind}"]`).forEach((el) => {
        el.textContent = String(n);
      });
    };
    setVal('offers14', bootstrap?.data.offersEnding14d ?? offers.length);
    setVal('rates90', bootstrap?.data.ratesEnding90d ?? rates.length);
    const iwin = idoc.defaultView as Window & {
      __koRadarOffers?: string[];
      __koRadarRates?: string[];
      koApplyRadarFilter?: (caseIds: string[], kind: string) => void;
      renderClientRatesRadar?: () => void;
    };
    if (iwin) {
      iwin.__koRadarOffers = offers;
      iwin.__koRadarRates = rates;
      // PRD-24 dual radar (client book + pipeline) — rates90 still PRD-18 case dates.
      try {
        iwin.renderClientRatesRadar?.();
      } catch {
        // Prototype may still be loading the PRD-24 script.
      }
    }
    const pill = idoc.querySelector<HTMLElement>('[data-ko-pipeline-rate-pill]');
    if (pill) {
      const firstId = rates[0];
      const first = firstId ? casesDataRef.current.find((c) => c.id === firstId) : undefined;
      if (first) {
        const rawName = String(
          (first.client ? formatClientName(first.client) : '') || first.referenceNumber || firstId,
        );
        const short = rawName.replace(/^([A-Za-z]).*\s+([A-Za-z].*)$/, '$1. $2');
        const iso = String(first.initialRateEndsAt || '').slice(0, 10);
        let when = '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
          const [y, m, d] = iso.split('-').map(Number);
          when = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            timeZone: 'UTC',
          });
        }
        pill.hidden = false;
        pill.textContent = when ? `${short} · ${when}` : short;
      } else {
        pill.hidden = true;
        pill.textContent = '';
      }
    }
    idoc.querySelectorAll<HTMLElement>('[data-ko-radar]').forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.getAttribute('data-ko-radar') as 'offers14' | 'rates90' | null;
        if (!kind) return;
        const local = kind === 'offers14' ? offers : rates;
        void (async () => {
          let match = local;
          try {
            const token = await getCachedSessionToken(() => getTokenRef.current());
            if (token) {
              const listed = await casesApi.list(token, {
                perPage: 100,
                ...(kind === 'offers14'
                  ? { offerEndingWithinDays: 14 }
                  : { rateEndingWithinDays: 90 }),
              });
              match = (listed.data ?? []).map((c) => c.id);
            }
          } catch {
            // Local date drafts still filter Cases if the list endpoint is unavailable.
          }
          iwin?.koApplyRadarFilter?.(match, kind);
        })();
      };
    });
  }

  function paintOutstandingRequests(idoc: Document, caseId: string, apiLabels?: string[]) {
    const cached = queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', caseId]);
    const fromCase = cached?.data?.infoRequests?.map((item) => item.documentType || 'document') ?? [];
    const open = [...new Set([...(apiLabels ?? []), ...fromCase])].filter(Boolean);
    const hosts = [
      idoc.querySelector(`#caseview-compliance-${caseId} .cd-comp-card`),
      idoc.querySelector(`#caseview-docs-${caseId}`),
    ];
    hosts.forEach((host) => {
      if (!host) return;
      host.querySelectorAll('.ko-outstanding').forEach((el) => el.remove());
      if (!open.length) return;
      const box = idoc.createElement('div');
      box.className = 'ko-outstanding';
      box.textContent = `Outstanding client requests: ${open.join(', ')}`;
      host.appendChild(box);
    });
  }

  async function requestFromClient(caseId: string, label: string, documentType?: string) {
    const caseRow = casesDataRef.current.find((c) => c.id === caseId);
    const ref = caseRow?.referenceNumber ?? caseId;
    const body = `Please upload ${label} for ${ref}`;
    const allowed: DocumentType[] = ['ID', 'INCOME', 'FINANCIAL', 'LENDER', 'COMPLIANCE', 'OTHER'];
    const mapped =
      documentType && allowed.includes(documentType as DocumentType)
        ? (documentType as DocumentType)
        : 'OTHER';
    const idoc = iframeRef.current?.contentDocument;
    if (idoc) {
      const tabBtn = idoc.querySelector<HTMLElement>(`.cd-tab[onclick*="msgs-${caseId}"]`);
      tabBtn?.click();
      const input = idoc.querySelector<HTMLInputElement>(
        `#caseview-msgs-${caseId} .cd-msg-composer-input`,
      );
      if (input) input.value = body;
    }
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      await casesApi.createInfoRequest(token, caseId, { documentType: mapped, body });
      const fresh = await casesApi.get(token, caseId).catch(() => null);
      if (fresh?.data) queryClient.setQueryData(['cases', caseId], fresh);
      if (idoc) {
        paintOutstandingRequests(
          idoc,
          caseId,
          fresh?.data?.infoRequests?.map((item) => item.documentType || 'document'),
        );
      }
    } catch {
      try {
        if (!hasMessagesRef.current) return;
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        await messagesApi.send(token, { body, caseId, sourceType: 'CASE_UPDATE' });
      } catch {
        // Composer still has the text if send is blocked by plan.
      }
    }
  }

  function wireComplianceRequestButtons(idoc: Document, caseId: string) {
    idoc.querySelectorAll<HTMLButtonElement>('[data-ko-request-check]').forEach((btn) => {
      if (btn.dataset.koWired === '1') return;
      btn.dataset.koWired = '1';
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void requestFromClient(
          caseId,
          btn.getAttribute('data-ko-request-check') || 'supporting documents',
        );
      });
    });
    paintOutstandingRequests(idoc, caseId);
  }

  async function mountCaseOverviewPanels(idoc: Document, caseId: string) {
    const detailsHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-details-edit]`,
    );
    const propertyHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-property]`,
    );
    const datesHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-dates]`,
    );
    const accountHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-account]`,
    );
    const notesHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-notes]`,
    );
    if (!detailsHost && !notesHost) return;

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) return;
      const caseRes = await casesApi.get(token, caseId);
      const row = caseRes.data;
      caseDetailRef.current[caseId] = {
        ...caseDetailRef.current[caseId],
        adviserNotes: row.adviserNotes,
        loanAmount: row.loanAmount,
        propertyValue: row.propertyValue,
        termYears: row.termYears,
        ltv: row.ltv,
        selectedLender: row.selectedLender,
      };

      if (detailsHost) {
        overviewLenderSelectRef.current?.destroy();
        overviewLenderSelectRef.current = null;
        const loan = row.loanAmount != null ? String(row.loanAmount) : '';
        const value = row.propertyValue != null ? String(row.propertyValue) : '';
        const term = row.termYears != null ? String(row.termYears) : '';
        const ltv = row.ltv != null ? `${row.ltv}%` : '—';
        detailsHost.innerHTML = `
          <div class="ko-acc-grid">
            ${fieldHtml('ko-ov-loan', 'Loan amount (£)', 'number', esc(loan), 'min="0" step="1"')}
            ${fieldHtml('ko-ov-value', 'Property value (£)', 'number', esc(value), 'min="0" step="1"')}
            ${fieldHtml('ko-ov-term', 'Term (years)', 'number', esc(term), 'min="1" step="1"')}
            <label class="ko-acc-field">LTV<input value="${esc(ltv)}" readonly /></label>
            <label class="ko-acc-field" style="grid-column:1/-1;position:relative;z-index:2">Selected lender
              <div data-ko-overview-lender-host></div>
            </label>
          </div>
          <div class="ko-acc-actions">
            <button type="button" class="ko-acc-btn" data-ko-ov-save-details>Save details</button>
            <span data-ko-ov-details-status class="ko-acc-muted"></span>
          </div>`;
        const lenderHost = detailsHost.querySelector<HTMLElement>('[data-ko-overview-lender-host]');
        if (lenderHost) {
          const persistOverviewLender = (value: string, lenderId?: string, lenderOtherName?: string) => {
            if (overviewLenderSaveTimerRef.current != null) {
              window.clearTimeout(overviewLenderSaveTimerRef.current);
            }
            overviewLenderSaveTimerRef.current = window.setTimeout(async () => {
              if (!value) return;
              try {
                const t = await getCachedSessionToken(() => getTokenRef.current());
                if (!t) return;
                const updated = await casesApi.update(t, caseId, {
                  selectedLender: value,
                  ...(lenderId ? { lenderId } : {}),
                  ...(lenderOtherName ? { lenderOtherName } : {}),
                });
                paintOverviewLenderRow(idoc, caseId, updated.data.selectedLender || value);
                pushOpenCaseDetail(updated.data);
              } catch {
                // Header already shows the pick; Save details can retry persistence.
              }
            }, 250);
          };
          overviewLenderSelectRef.current = mountLenderSelect(lenderHost, {
            nameAttr: 'data-ko-ov="lender"',
            placeholder: 'Search lenders…',
            initialValue: row.selectedLender ?? '',
            searchFn: searchLendersForSelect,
            onChange: (value, selection) => {
              paintOverviewLenderRow(idoc, caseId, value);
              persistOverviewLender(value, selection?.lenderId, selection?.lenderOtherName);
            },
          });
        }
        detailsHost.querySelector('[data-ko-ov-save-details]')?.addEventListener('click', async () => {
          const status = detailsHost.querySelector<HTMLElement>('[data-ko-ov-details-status]');
          const loanRaw = detailsHost.querySelector<HTMLInputElement>('#ko-ov-loan')?.value ?? '';
          const valueRaw = detailsHost.querySelector<HTMLInputElement>('#ko-ov-value')?.value ?? '';
          const termRaw = detailsHost.querySelector<HTMLInputElement>('#ko-ov-term')?.value ?? '';
          const lender = overviewLenderSelectRef.current?.getValue() ?? '';
          if (overviewLenderSaveTimerRef.current != null) {
            window.clearTimeout(overviewLenderSaveTimerRef.current);
            overviewLenderSaveTimerRef.current = null;
          }
          if (status) status.textContent = 'Saving…';
          try {
            const t = await getCachedSessionToken(() => getTokenRef.current());
            if (!t) throw new Error('Not authenticated');
            const updated = await casesApi.update(t, caseId, {
              loanAmount: loanRaw ? Number(loanRaw) : undefined,
              propertyValue: valueRaw ? Number(valueRaw) : undefined,
              termYears: termRaw ? Number(termRaw) : undefined,
              ...(lender ? { selectedLender: lender } : {}),
            });
            if (caseDetailRef.current[caseId]) {
              caseDetailRef.current[caseId].selectedLender = lender || undefined;
            }
            paintOverviewLenderRow(idoc, caseId, lender || updated.data.selectedLender);
            try {
              const fresh = await casesApi.get(t, caseId);
              paintStaleBanner(idoc, caseId, fresh.data);
              pushOpenCaseDetail(fresh.data);
            } catch {
              paintStaleBanner(idoc, caseId);
              pushOpenCaseDetail(updated.data);
            }
            if (status) status.textContent = 'Saved.';
          } catch (err) {
            if (status) {
              status.textContent = formatApiError(err, { fallback: 'Could not save details.' });
            }
          }
        });
      }

      if (propertyHost) {
        let homes: Array<{ id: string; postcode: string; line1?: string }> = [];
        try {
          if (row.clientId) {
            const listed = await clientsApi.listProperties(token, row.clientId);
            if (listed.data?.length) {
              homes = listed.data.map((home) => ({
                id: home.id,
                postcode: home.postcode,
                line1:
                  home.address && typeof home.address === 'object' && 'line1' in home.address
                    ? String((home.address as { line1?: string }).line1 ?? '')
                    : undefined,
              }));
            }
          }
        } catch {
          homes = [];
        }
        const summary = formatPropertySummary(row.factFind);
        const postcode = row.property?.postcode || '';
        const line1 = summary.address !== 'Not recorded yet' ? summary.address : '';
        const list =
          homes.length === 0
            ? `<p class="ko-acc-muted">No property on this client yet.</p>`
            : `<ul style="margin:0 0 12px;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px">${homes
                .map(
                  (home) =>
                    `<li style="padding:10px 12px;border:1px solid #e4e4e7;border-radius:10px;background:#fff"><strong>${esc(home.postcode)}</strong>${home.line1 ? ` · ${esc(home.line1)}` : ''}</li>`,
                )
                .join('')}</ul>`;
        propertyHost.innerHTML = `
          ${list}
          <div class="ko-acc-grid">
            ${fieldHtml('ko-ov-postcode', 'Postcode', 'text', esc(postcode), 'autocomplete="postal-code" placeholder="SW1A 2AA"')}
            ${fieldHtml('ko-ov-line1', 'Address line', 'text', esc(line1), 'placeholder="Optional"')}
            <label class="ko-acc-field">Recorded type<input value="${esc(summary.type)}" readonly /></label>
            <label class="ko-acc-field">Recorded value<input value="${esc(summary.value)}" readonly /></label>
          </div>
          <div class="ko-acc-actions">
            <button type="button" class="ko-acc-btn" data-ko-ov-save-property>Save property</button>
            <span data-ko-ov-property-status class="ko-acc-muted"></span>
          </div>
          <p class="ko-acc-muted">No Properties list in nav. This home stays on the client and this case.</p>`;
        propertyHost.querySelector('[data-ko-ov-save-property]')?.addEventListener('click', async () => {
          const status = propertyHost.querySelector<HTMLElement>('[data-ko-ov-property-status]');
          const pc = propertyHost.querySelector<HTMLInputElement>('#ko-ov-postcode')?.value.trim() ?? '';
          const line = propertyHost.querySelector<HTMLInputElement>('#ko-ov-line1')?.value.trim() ?? '';
          if (!pc) {
            if (status) status.textContent = 'Postcode is required.';
            return;
          }
          if (status) status.textContent = 'Saving…';
          try {
            const t = await getCachedSessionToken(() => getTokenRef.current());
            if (!t) throw new Error('Not authenticated');
            if (row.clientId) {
              const created = await clientsApi.createProperty(t, row.clientId, {
                postcode: pc,
                address: line ? { line1: line } : undefined,
              });
              await casesApi.update(t, caseId, { propertyId: created.data.id });
            }
            if (!row.factFind?.completedAt) {
              await casesApi.upsertFactFind(t, caseId, {
                propertyDetails: { postcode: pc, addressLine1: line },
              });
            }
            if (status) status.textContent = 'Saved.';
          } catch (err) {
            if (status) {
              status.textContent = formatApiError(err, { fallback: 'Could not save property.' });
            }
          }
        });
      }

      const draft: CaseOpsDraft = {
        aipAt: isoToDateInput(row.aipAt),
        submittedAt: isoToDateInput(row.submittedAt),
        offerIssuedAt: isoToDateInput(row.offerIssuedAt),
        offerExpiresAt: isoToDateInput(row.offerExpiresAt),
        exchangeAt: isoToDateInput(row.exchangeAt),
        completionAt: isoToDateInput(row.completionAt),
        rateType: row.rateType ?? '',
        monthlyPayment: row.monthlyPayment != null ? String(row.monthlyPayment) : '',
        initialRateEndsAt: isoToDateInput(row.initialRateEndsAt),
        chargeType: row.chargeType ?? '',
        isOffset: row.isOffset ?? false,
      };
      const dateFields: Array<[keyof CaseOpsDraft, string, string]> = [
        ['aipAt', 'AIP', 'date'],
        ['submittedAt', 'Submitted', 'date'],
        ['offerIssuedAt', 'Offer issued', 'date'],
        ['offerExpiresAt', 'Offer end', 'date'],
        ['exchangeAt', 'Exchange', 'date'],
        ['completionAt', 'Completion', 'date'],
      ];
      if (datesHost) {
        datesHost.innerHTML = `
          <div class="ko-acc-grid">
            ${dateFields
              .map(
                ([key, label, type]) =>
                  fieldHtml(`ko-ov-${key}`, label, type, esc(String(draft[key] ?? '')), `data-ko-ops="${key}"`),
              )
              .join('')}
          </div>
          <div class="ko-acc-actions">
            <button type="button" class="ko-acc-btn" data-ko-ov-save-ops>Save dates</button>
            <span data-ko-ov-ops-status class="ko-acc-muted"></span>
          </div>`;
      }
      if (accountHost) {
        const rate = esc(String(draft.rateType ?? ''));
        accountHost.innerHTML = `
          <div class="ko-acc-grid">
            <label class="ko-acc-field">Rate type
              <select data-ko-ops="rateType">
                <option value="">Select…</option>
                <option value="Fixed"${rate === 'Fixed' ? ' selected' : ''}>Fixed</option>
                <option value="Tracker"${rate === 'Tracker' ? ' selected' : ''}>Tracker</option>
                <option value="Discount"${rate === 'Discount' ? ' selected' : ''}>Discount</option>
              </select>
            </label>
            ${fieldHtml('ko-ov-payment', 'Monthly payment (£)', 'number', esc(String(draft.monthlyPayment ?? '')), 'data-ko-ops="monthlyPayment" min="0" step="0.01"')}
            ${fieldHtml('ko-ov-rate-end', 'Initial rate ends', 'date', esc(String(draft.initialRateEndsAt ?? '')), 'data-ko-ops="initialRateEndsAt"')}
            ${fieldHtml('ko-ov-charge', 'Charge type', 'text', esc(String(draft.chargeType ?? '')), 'data-ko-ops="chargeType" placeholder="First / second"')}
            <label class="ko-acc-field" style="flex-direction:row;align-items:center;gap:8px;font-size:13px;font-weight:500;color:#52525b">
              <input type="checkbox" data-ko-ops="isOffset" ${draft.isOffset ? 'checked' : ''} /> Offset
            </label>
          </div>
          <div class="ko-acc-actions">
            <button type="button" class="ko-acc-btn" data-ko-ov-save-account>Save account</button>
            <span data-ko-ov-account-status class="ko-acc-muted"></span>
          </div>`;
      }

      const saveOps = (scope: HTMLElement | null, statusSel: string) => {
        if (!scope) return;
        scope.querySelector('button')?.addEventListener('click', () => {
          const current: CaseOpsDraft = { ...draft };
          scope.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-ko-ops]').forEach((el) => {
            const key = el.getAttribute('data-ko-ops') as keyof CaseOpsDraft;
            if (!key) return;
            if (el instanceof HTMLInputElement && el.type === 'checkbox') {
              current[key] = el.checked as never;
            } else {
              current[key] = el.value as never;
            }
          });
          Object.assign(draft, current);
          const status = scope.querySelector<HTMLElement>(statusSel);
          if (status) status.textContent = 'Saving…';
          void (async () => {
            try {
              const auth = await getCachedSessionToken(() => getTokenRef.current());
              if (!auth) throw new Error('Not authenticated');
              const updated = await casesApi.update(auth, caseId, {
                aipAt: dateInputToIso(current.aipAt ?? ''),
                submittedAt: dateInputToIso(current.submittedAt ?? ''),
                offerIssuedAt: dateInputToIso(current.offerIssuedAt ?? ''),
                offerExpiresAt: dateInputToIso(current.offerExpiresAt ?? ''),
                exchangeAt: dateInputToIso(current.exchangeAt ?? ''),
                completionAt: dateInputToIso(current.completionAt ?? ''),
                rateType: current.rateType?.trim() || null,
                monthlyPayment: current.monthlyPayment ? Number(current.monthlyPayment) : null,
                initialRateEndsAt: dateInputToIso(current.initialRateEndsAt ?? ''),
                chargeType: current.chargeType?.trim() || null,
                isOffset: Boolean(current.isOffset),
              });
              applyUpdatedCaseToCache(queryClient, updated.data);
              paintRadarCards(idoc);
              if (status) status.textContent = 'Saved.';
              void queryClient.invalidateQueries({ queryKey: dashboardBootstrapQueryKey });
            } catch (err) {
              if (status) {
                status.textContent = formatApiError(err, { fallback: 'Could not save.' });
              }
            }
          })();
        });
      };
      saveOps(datesHost, '[data-ko-ov-ops-status]');
      saveOps(accountHost, '[data-ko-ov-account-status]');

      if (notesHost) {
        const apiNotes = row.notes ?? [];
        const entries =
          apiNotes.length > 0
            ? apiNotes
                .slice()
                .reverse()
                .map((note) => ({
                  at: note.createdAt
                    ? new Date(note.createdAt).toLocaleString('en-GB')
                    : note.source,
                  body: note.body,
                  source: note.source,
                  tag: note.tag,
                }))
            : parseNoteThread(row.adviserNotes ?? '').map((entry) => ({
                ...entry,
                source: 'ADVISER',
                tag: undefined as string | undefined,
              }));
        const cards =
          entries.length === 0
            ? `<p class="ko-acc-muted">No notes yet. Add one so Research can advance.</p>`
            : entries
                .map((entry) => {
                  const badge =
                    entry.source === 'INTEL'
                      ? '<span class="ko-acc-muted">Mortgage Intel</span>'
                      : entry.tag === 'amend' || entry.source === 'SYSTEM'
                        ? '<span class="ko-acc-muted">System</span>'
                        : '';
                  return `<article class="ko-note-card">${badge}<p class="ko-note-meta">${esc(entry.at)}</p><p class="ko-note-body">${esc(entry.body)}</p></article>`;
                })
                .join('');
        notesHost.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:8px">${cards}</div>
          <label class="ko-acc-field">Add note
            <textarea data-ko-ov-note rows="3" placeholder="Timestamped. Does not overwrite earlier notes."></textarea>
          </label>
          <div class="ko-acc-actions">
            <button type="button" class="ko-acc-btn" data-ko-ov-add-note>Add note</button>
            <span data-ko-ov-note-status class="ko-acc-muted"></span>
          </div>`;
        notesHost.querySelector('[data-ko-ov-add-note]')?.addEventListener('click', async () => {
          const status = notesHost.querySelector<HTMLElement>('[data-ko-ov-note-status]');
          const body = notesHost.querySelector<HTMLTextAreaElement>('[data-ko-ov-note]')?.value ?? '';
          if (!body.trim()) {
            if (status) status.textContent = 'Write a note first.';
            return;
          }
          if (status) status.textContent = 'Saving…';
          try {
            const t = await getCachedSessionToken(() => getTokenRef.current());
            if (!t) throw new Error('Not authenticated');
            try {
              await casesApi.createNote(t, caseId, { body: body.trim() });
            } catch {
              // Fall through to adviserNotes so Research → DIP still unlocks.
            }
            const nextNotes = appendNoteThread(row.adviserNotes ?? '', body);
            await casesApi.update(t, caseId, { adviserNotes: nextNotes });
            if (caseDetailRef.current[caseId]) {
              caseDetailRef.current[caseId].adviserNotes = nextNotes;
            }
            row.adviserNotes = nextNotes;
            const list = notesHost.querySelector('div');
            const article = idoc.createElement('article');
            article.className = 'ko-note-card';
            const stamp = new Date().toLocaleString('en-GB');
            article.innerHTML = `<p class="ko-note-meta">${esc(stamp)}</p><p class="ko-note-body">${esc(body.trim())}</p>`;
            if (list) {
              const empty = list.querySelector('.ko-acc-muted');
              empty?.remove();
              list.prepend(article);
            }
            const ta = notesHost.querySelector<HTMLTextAreaElement>('[data-ko-ov-note]');
            if (ta) ta.value = '';
            if (status) status.textContent = 'Saved.';
            updateCompliancePanel(idoc, caseId, row.stage);
          } catch (err) {
            if (status) {
              status.textContent = formatApiError(err, { fallback: 'Could not save note.' });
            }
          }
        });
      }
      paintStaleBanner(idoc, caseId, row);
      paintOutstandingRequests(
        idoc,
        caseId,
        row.infoRequests?.map((item) => item.documentType || 'document'),
      );
    } catch {
      // Overview extras are additive; leave prototype rows in place if the case fetch fails.
    }
  }

  function updateCompliancePanel(idoc: Document, caseId: string, apiStage: string) {
    const compCard = idoc.querySelector<HTMLElement>('.cd-comp-card');
    if (!compCard) return;
    const bridge =
      compCard.querySelector<HTMLElement>('[data-comp-bridge]') ?? compCard;
    bridge
      .querySelectorAll('.ko-comp-advance-btn, .ko-comp-stage-info, .ko-products-panel')
      .forEach((el) => el.remove());
    // Also clear any leftovers previously appended directly on the card.
    if (bridge !== compCard) {
      compCard
        .querySelectorAll(':scope > .ko-comp-advance-btn, :scope > .ko-comp-stage-info, :scope > .ko-products-panel')
        .forEach((el) => el.remove());
    }

    // Force the compliance progress rail to reflect the real API stage.
    // The prototype defaults some API-loaded cases to enquiry; we correct the
    // dots/pills/connectors here after case HTML is rendered.
    const stageToIdx: Record<string, number> = {
      ENQUIRY: 0,
      FACT_FIND: 1,
      RESEARCH: 2,
      DIP: 3,
      OFFER: 4,
      COMPLETION: 4,
    };
    const idx = stageToIdx[apiStage] ?? 0;
    const themes = [
      { line: '#9ddbea', dot: '#066D80', bg: '#EAFCFF', border: '#7fc8dc', text: '#066D80', label: 'Enquiry' },
      { line: '#f3c8b4', dot: '#CE652D', bg: '#FFF9F5', border: '#efb89c', text: '#CE652D', label: 'Fact-Find' },
      { line: '#d9b8f2', dot: '#A552E4', bg: '#F5EEFA', border: '#cba6ea', text: '#A552E4', label: 'Research' },
      { line: '#efb3e8', dot: '#CE2DB0', bg: '#FFF1FD', border: '#e596d9', text: '#CE2DB0', label: 'Application' },
      { line: '#9fe2cf', dot: '#0F6E56', bg: '#EDFFFA', border: '#8fd7c2', text: '#0F6E56', label: 'Offer' },
    ];
    const gray = { line: '#e4e4e7', dot: '#d4d4d8', bg: '#f4f4f5', border: '#e4e4e7', text: '#a1a1aa' };
    // Progress stepper lives above tabs (`.cd-progress-rail`); fall back to card for older markup.
    const stepsRoot =
      idoc.querySelector<HTMLElement>('.cd-progress-rail') ??
      compCard;
    const steps = Array.from(stepsRoot.querySelectorAll<HTMLElement>('.cd-comp-step'));
    const viewKeys = ['enquiry', 'factfind', 'research', 'application', 'offer'];
    const viewKey = idoc.querySelector('[data-ko-stage-screen]')?.getAttribute('data-view') || viewKeys[idx] || 'enquiry';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const liveCase = (idoc.defaultView as any)?.cases?.[caseId];
    const liveProducts = Array.isArray(liveCase?.productsConsidered) ? liveCase.productsConsidered : [];
    // PRD-20: research tick requires a recommended product only; 3+ comparison is advisory.
    const researchReady =
      apiStage === 'RESEARCH' &&
      (liveProducts.some((product: { isSelected?: boolean }) => product?.isSelected) ||
        Boolean(liveCase?.selectedProduct));
    steps.forEach((stepEl, i) => {
      const isComplete = i < idx || (i === 2 && researchReady);
      const isCurrent = i === idx;
      const theme = themes[i] ?? gray;

      const dot = stepEl.querySelector<HTMLElement>('.cd-comp-dot');
      if (dot) {
        dot.classList.toggle('cd-comp-dot--pending', !isComplete);
        dot.classList.toggle('cd-comp-dot--done', isComplete);
        dot.style.setProperty('--dot-color', isComplete ? theme.dot : gray.dot);
        dot.textContent = isComplete ? '✓' : '';
      }

      const pill = stepEl.querySelector<HTMLElement>('.cd-comp-pill');
      if (pill) {
        pill.classList.toggle('cd-comp-pill--current', isCurrent);
        pill.classList.toggle('cd-comp-pill--pending', false);
        pill.classList.toggle('cd-comp-pill--viewing', viewKeys[i] === viewKey);
        pill.classList.remove('cd-comp-pill--open');
        pill.style.setProperty('--pill-bg', theme.bg);
        pill.style.setProperty('--pill-border', theme.border);
        pill.style.setProperty('--pill-color', theme.text);
        pill.setAttribute('data-ko-view-stage', viewKeys[i] ?? 'enquiry');
        pill.removeAttribute('data-ko-open-stage');
      }

      const conns = stepEl.querySelectorAll<HTMLElement>('.cd-comp-connector');
      const left = conns[0];
      const right = conns[1];
      if (left) left.style.background = i === 0 ? 'transparent' : (i <= idx ? themes[i - 1]?.line ?? gray.line : gray.line);
      if (right) right.style.background = i === steps.length - 1 ? 'transparent' : (i < idx ? themes[i]?.line ?? gray.line : gray.line);
    });
    const reqStage = compCard.querySelector<HTMLElement>('.cd-comp-req-stage');
    if (reqStage) {
      const t = themes[idx] ?? themes[0];
      reqStage.textContent = t.label;
      reqStage.style.color = t.text;
    }

    const next = NEXT_STAGE[apiStage as CaseStage];
    // Advance controls stay in the archived bridge so the Compliance phases UI is unchanged.
    const mountTarget =
      compCard.querySelector<HTMLElement>('[data-comp-bridge]') ?? compCard;
    const overviewHost = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-overview-products]`,
    );
    const productsAcc = idoc.querySelector<HTMLElement>(
      `#caseview-overview-${caseId} [data-ko-acc-products]`,
    );
    overviewHost?.querySelectorAll('.ko-products-panel').forEach((el) => el.remove());
    if (overviewHost) overviewHost.hidden = true;
    if (productsAcc) productsAcc.hidden = true;
    void mountCaseOverviewPanels(idoc, caseId);
    wireComplianceRequestButtons(idoc, caseId);

    const viewingResearch =
      idoc.querySelector('[data-ko-stage-screen]')?.getAttribute('data-view') === 'research';
    const ptResearchProducts = idoc.querySelector<HTMLElement>(
      '[data-ko-pt-research-acc] [data-ko-stage-products]',
    );
    const stageProducts = idoc.querySelector<HTMLElement>('[data-ko-stage-products]');
    // PRD-25: PT case screen always has Research — Product Transfer accordion with the editor.
    // Non-PT: Viewing Research mounts the editor on that stage screen and does not advance the case.
    const researchHost = ptResearchProducts || (viewingResearch ? stageProducts : null);
    if (researchHost) {
      if (overviewHost) overviewHost.hidden = true;
      if (productsAcc) productsAcc.hidden = true;
      void mountResearchProductsPanel(researchHost, caseId, 'RESEARCH').then(() => {
        appendAdvanceControls(mountTarget, caseId, apiStage, next);
        wireComplianceRequestButtons(idoc, caseId);
      });
      return;
    }

    if (apiStage === 'FACT_FIND' || apiStage === 'RESEARCH') {
      const productsHost = overviewHost ?? mountTarget;
      if (overviewHost) overviewHost.hidden = false;
      if (productsAcc) productsAcc.hidden = false;
      void mountResearchProductsPanel(productsHost, caseId, apiStage).then(() => {
        appendAdvanceControls(mountTarget, caseId, apiStage, next);
        wireComplianceRequestButtons(idoc, caseId);
      });
      return;
    }

    appendAdvanceControls(mountTarget, caseId, apiStage, next);
    wireComplianceRequestButtons(idoc, caseId);
  }

  async function performStageAdvance(
    caseId: string,
    next: { toStage: CaseStage; label: string },
    btn?: HTMLButtonElement,
    options?: { focusComplianceTab?: boolean },
  ) {
    const focusComplianceTab = options?.focusComplianceTab !== false;
    if (btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.style.opacity = '0.6';
      btn.textContent = 'Advancing…';
    }
    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) throw new Error('Not authenticated');

      // PRD-20: flush an unsaved comparison shortfall note before Research → Application.
      if (next.toStage === 'DIP') {
        const pendingNote = iframeRef.current?.contentDocument
          ?.querySelector<HTMLTextAreaElement>('[data-ko-comparison-note]')
          ?.value.trim();
        if (pendingNote && pendingNote !== (caseDetailRef.current[caseId]?.comparisonNote ?? '').trim()) {
          const saved = await casesApi.update(token, caseId, { comparisonNote: pendingNote });
          if (caseDetailRef.current[caseId]) {
            caseDetailRef.current[caseId].comparisonNote = saved.data.comparisonNote ?? null;
          }
          applyUpdatedCaseToCache(queryClient, saved.data);
        }
      }

      const advanced = await complianceApi.advanceStage(token, {
        caseId,
        targetStage: next.toStage,
      });
      applyUpdatedCaseToCache(queryClient, advanced.data);
      softInvalidateDashboardLists(queryClient);

      const bootstrap = queryClient.getQueryData<{
        data: { cases: CaseSummary[] };
      }>(dashboardBootstrapQueryKey);
      if (bootstrap?.data.cases) {
        casesDataRef.current = bootstrap.data.cases;
        syncLiveDataToIframe();
      }

      const idocNow = iframeRef.current?.contentDocument;
      if (idocNow) updateCompliancePanel(idocNow, caseId, advanced.data.stage);

      const [updated, freshTl, freshCompliance] = await Promise.all([
        casesApi.get(token, caseId).catch(() => ({ data: advanced.data })),
        casesApi.timeline(token, caseId).catch(() => null),
        complianceApi.getCaseChecklist(token, caseId).catch(() => null),
      ]);
      if (freshTl) {
        queryClient.setQueryData(['cases', caseId, 'timeline'], freshTl);
      }
      if (freshCompliance) {
        queryClient.setQueryData(['compliance', 'case', caseId], freshCompliance);
      }

      iframeRef.current?.contentWindow?.postMessage(
        {
          type: 'ko:case-detail',
          case: {
            ...updated.data,
            ...(freshCompliance?.data ? { compliancePhases: freshCompliance.data.phases } : {}),
          },
        },
        window.location.origin,
      );
      if (freshCompliance) {
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'ko:case-compliance', caseId, snapshot: freshCompliance.data },
          window.location.origin,
        );
      }
      const overviewDoc = iframeRef.current?.contentDocument;
      if (overviewDoc) void refreshComplianceFromApi(overviewDoc);
      window.setTimeout(() => {
        const freshIdoc = iframeRef.current?.contentDocument;
        if (!freshIdoc) return;
        updateCompliancePanel(freshIdoc, caseId, updated.data.stage);
        if (freshTl) renderTimelineTrack(freshIdoc, freshTl.data);
        if (!focusComplianceTab) return;
        const compTab = freshIdoc.querySelector<HTMLElement>(
          `.cd-tab[onclick*="compliance-${caseId}"]`,
        );
        compTab?.click();
      }, 80);
    } catch (err) {
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = '1';
        btn.textContent = `Advance to ${next.label} →`;
      }
      const details = getApiErrorDetails(err)?.filter(Boolean) ?? [];
      const summary = formatApiError(err, {
        fallback: 'Could not advance stage. Please check all compliance requirements are met.',
      });
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: 'ko:open-stage-result',
          success: false,
          caseId,
          targetLabel: next.label,
          summary,
          items: details,
        },
        window.location.origin,
      );
      if (!iframeRef.current?.contentWindow) window.alert([summary, ...details].filter(Boolean).join('\n\n'));
    }
  }
  viewStageRef.current = (caseId) => {
    const idoc = iframeRef.current?.contentDocument;
    if (!idoc) return;
    const apiStage = caseDetailRef.current[caseId]?.stage ?? 'ENQUIRY';
    updateCompliancePanel(idoc, caseId, apiStage);
  };
  openResearchStageRef.current = (caseId, stage = 'RESEARCH') => {
    const next =
      stage === 'DIP'
        ? { toStage: 'DIP' as const, label: 'Application' }
        : stage === 'OFFER'
          ? { toStage: 'OFFER' as const, label: 'Offer' }
          : stage === 'RESEARCH'
            ? { toStage: 'RESEARCH' as const, label: 'Research' }
            : null;
    if (!next) return Promise.resolve();
    return performStageAdvance(caseId, next, undefined, {
      focusComplianceTab: false,
    });
  };

  function appendAdvanceControls(
    mountTarget: HTMLElement,
    caseId: string,
    apiStage: string,
    next: { toStage: CaseStage; label: string } | undefined,
  ) {
    mountTarget.querySelectorAll('.ko-comp-advance-btn, .ko-comp-stage-info').forEach((el) => el.remove());

    const info = document.createElement('p');
    info.className = 'ko-comp-stage-info';
    info.style.cssText =
      "margin:16px 0 0;font-size:13px;color:#71717a;font-family:'DM Sans',sans-serif";
    info.textContent = next
      ? `Current stage: ${apiStage.replace(/_/g, ' ')}`
      : 'Case is at the final stage (Completion).';
    mountTarget.appendChild(info);
    if (!next) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ko-comp-advance-btn';
    btn.style.cssText =
      "margin-top:16px;padding:10px 24px;background:#1D9E75;color:#fff;border:none;border-radius:8px;font-family:'DM Sans',sans-serif;font-size:14px;font-weight:600;cursor:pointer;width:100%;box-shadow:0 4px 12px rgba(29,158,117,0.2);transition:opacity .15s";
    btn.textContent = `Advance to ${next.label} →`;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void performStageAdvance(caseId, next, btn);
    });

    mountTarget.appendChild(btn);
  }

  async function mountResearchProductsPanel(
    mountTarget: HTMLElement,
    caseId: string,
    apiStage: string,
  ) {
    mountTarget.querySelectorAll('.ko-products-panel').forEach((el) => el.remove());
    const panel = document.createElement('div');
    panel.className = 'ko-products-panel';
    const onOverview = Boolean(mountTarget.closest('[data-ko-overview-products]'));
    panel.style.cssText = onOverview
      ? "font-family:'DM Sans',sans-serif"
      : "margin-top:20px;padding-top:20px;border-top:1px solid #f4f4f5;font-family:'DM Sans',sans-serif";
    panel.innerHTML = `<p style="margin:0;font-size:13px;color:#71717a">Loading products…</p>`;
    mountTarget.appendChild(panel);

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    let lenderSelect: ReturnType<typeof mountLenderSelect> | null = null;

    // PRD-20 Phase 2 FE state (fixtures until screen-lenders API ships).
    const storedProfile = loadStoredProfile(caseId);
    let profileTags: CaseProfileTag[] = storedProfile?.tags?.length
      ? storedProfile.tags
      : [];
    let profileParams: CaseProfileParams = {
      incomeMultiple: storedProfile?.params?.incomeMultiple ?? 6,
      clientAge: storedProfile?.params?.clientAge ?? 52,
    };
    let screeningRows: LenderScreeningRow[] = screenLendersForProfile(
      profileTags.length ? profileTags : ['STANDARD'],
      profileParams,
    );

    const syncScreeningAdded = (products: ProductConsidered[]) => {
      const names = new Set(products.map((p) => p.lenderName.trim().toLowerCase()));
      screeningRows = screeningRows.map((row) => ({
        ...row,
        added: names.has(row.lender.trim().toLowerCase()) || row.added,
      }));
    };

    const refresh = async () => {
      lenderSelect?.destroy();
      lenderSelect = null;
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) throw new Error('Not authenticated');
        const [productsRes, caseRes] = await Promise.all([
          casesApi.listProducts(token, caseId),
          casesApi.get(token, caseId),
        ]);
        const products = productsRes.data ?? [];
        const notes = caseRes.data.adviserNotes ?? '';
        const hasNotes = notes.trim().length > 0 || (caseRes.data.notes?.length ?? 0) > 0;
        const selectedCount = products.filter((p) => p.isSelected).length;
        const comparisonNote = (caseRes.data.comparisonNote ?? '').trim();
        const isPt =
          caseRes.data.type === 'PRODUCT_TRANSFER' ||
          mountTarget.getAttribute('data-ko-pt-research') === '1';
        const existingProduct = existingProductInputToDraft(caseRes.data.existingProduct);
        // PRD-20: only a recommended product is mandatory; <3 comparison is advisory (+ note on advance).
        const ready = selectedCount >= 1 || Boolean(caseRes.data.selectedProduct?.trim());
        syncScreeningAdded(products);
        const comparisonTarget = isPt
          ? 1
          : expectedComparisonsForProfiles(profileTags.length ? profileTags : ['STANDARD']);
        const needsComparisonNote = !isPt && products.length < comparisonTarget && ready;
        const hasComparisonNote = comparisonNote.length > 0;

        caseDetailRef.current[caseId] = {
          ...caseDetailRef.current[caseId],
          selectedLender: caseRes.data.selectedLender,
          selectedProduct: caseRes.data.selectedProduct,
          selectedRate: caseRes.data.selectedRate,
          selectedFee: caseRes.data.selectedFee,
          adviserNotes: caseRes.data.adviserNotes,
          comparisonNote: caseRes.data.comparisonNote ?? null,
          stage: caseRes.data.stage,
        };
        paintOverviewLenderRow(panel.ownerDocument, caseId, caseRes.data.selectedLender);
        overviewLenderSelectRef.current?.setValue(caseRes.data.selectedLender ?? '');
        pushOpenCaseDetail(caseRes.data);

        const checklist =
          panel.ownerDocument.querySelector(`#caseview-compliance-${caseId} .cd-comp-checklist`) ??
          mountTarget.closest('.cd-comp-card')?.querySelector('.cd-comp-checklist') ??
          mountTarget.querySelector('.cd-comp-checklist');
        if (checklist && (apiStage === 'FACT_FIND' || apiStage === 'RESEARCH')) {
          const items = isPt
            ? [
                {
                  ok: Boolean(existingProduct?.lender && existingProduct?.rateEndsAt),
                  label: 'Existing product recorded',
                },
                {
                  ok: selectedCount >= 1,
                  label: 'Offer from lender recorded and recommended (1 product)',
                },
                {
                  ok: hasNotes,
                  label: 'Adviser recommendation notes written',
                },
              ]
            : [
                {
                  ok: ready,
                  label: 'Recommended product selected',
                },
                {
                  ok: products.length >= comparisonTarget,
                  label: `${comparisonTarget}+ products compared (${products.length}/${comparisonTarget}) — advisory`,
                },
                {
                  ok: hasNotes,
                  label: 'Adviser recommendation notes written',
                },
              ];
          checklist.innerHTML = items
            .map(
              (item) =>
                `<li class="cd-comp-check-item" style="display:flex;align-items:center;gap:8px"><input type="checkbox" class="cd-comp-check" ${item.ok ? 'checked' : ''} disabled aria-label="${esc(item.label)}"><span style="flex:1">${esc(item.label)}</span></li>`,
            )
            .join('');
        }
        paintOutstandingRequests(panel.ownerDocument, caseId);
        wireComplianceRequestButtons(panel.ownerDocument, caseId);

        const selectedProduct =
          products.find((p) => p.isSelected) ??
          (caseRes.data.selectedProduct
            ? products.find(
                (p) =>
                  p.productName === caseRes.data.selectedProduct &&
                  (!caseRes.data.selectedLender || p.lenderName === caseRes.data.selectedLender),
              )
            : undefined) ??
          products[0];
        const selectedSummary = ready
          ? `${selectedProduct?.lenderName ?? caseRes.data.selectedLender ?? 'Lender'} · ${
              selectedProduct?.productName ?? caseRes.data.selectedProduct ?? 'Recommended product'
            }${selectedProduct?.rate != null ? ` (${selectedProduct.rate}%)` : ''} selected.`
          : 'Required before moving to Application or generating a report.';
        const productRowsHtml =
          products.length === 0
            ? `<div style="padding:20px;text-align:center;border:1px dashed #E4E4E7;border-radius:12px;color:#71717A;font-size:13px">No products recorded yet. Add at least one recommended product to unlock Application.</div>`
            : `<div style="display:flex;flex-direction:column;gap:10px">${products
                .map((p) => renderProductRow(p, esc))
                .join('')}</div>`;

        const lockedLender = existingProduct?.lender || mountTarget.getAttribute('data-ko-pt-lender') || '';
        const money = (n: number) =>
          n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
        const ptTermYears =
          existingProduct?.remainingTermYears || caseRes.data.termYears || 25;
        const ptDealYearsDefault = selectedProduct?.initialTermMonths
          ? Math.max(1, Math.round(selectedProduct.initialTermMonths / 12))
          : 2;
        const ptRateDefault =
          selectedProduct?.rate != null ? String(selectedProduct.rate) : '';
        const ptFeeDefault =
          selectedProduct?.fee != null ? String(selectedProduct.fee) : '';
        const ptNameDefault = selectedProduct?.productName || '';
        const ptCanDelta =
          Boolean(existingProduct) &&
          existingProduct?.currentRate != null &&
          existingProduct?.outstandingBalance != null;
        const ptSeedFee = ptFeeDefault ? Number(ptFeeDefault) : 0;
        const ptSeedDelta =
          ptCanDelta && existingProduct && ptRateDefault
            ? computeRateDelta({
                balance: Number(existingProduct.outstandingBalance),
                currentRatePct: Number(existingProduct.currentRate),
                offeredRatePct: Number(ptRateDefault),
                termYears: Number(ptTermYears),
                dealYears: ptDealYearsDefault,
                productFee: ptSeedFee,
              })
            : null;

        const renderPtDeltaCard = (
          delta: ReturnType<typeof computeRateDelta> | null,
          dealYears: number,
          fee: number,
        ) => {
          if (!delta || !existingProduct || existingProduct.currentRate == null) {
            return `<div class="cd-pt-delta" data-ko-pt-delta>
              <div class="cd-pt-delta-kicker">Rate comparison · Monthly saving</div>
              <div class="cd-pt-delta-hero"><span class="cd-pt-delta-big">Enter an offered rate</span></div>
              <div class="cd-pt-delta-foot">Auto-selected AI template: <strong>Product Transfer</strong> (populates <em>Existing Product Summary</em> &amp; <em>Rate Comparison</em>).</div>
            </div>`;
          }
          const higher = !delta.isSaving;
          const monthlyLabel = higher
            ? `+${money(Math.abs(delta.monthlyDelta))} / mo`
            : `${formatGbp(delta.monthlyDelta)} / mo`;
          const annualLabel = higher
            ? `+${money(Math.abs(delta.annualDelta))} / yr`
            : formatGbp(delta.annualDelta) + ' / yr';
          const netLabel = higher
            ? `+${money(Math.abs(delta.netOverDeal))}`
            : formatGbp(delta.netOverDeal);
          return `<div class="cd-pt-delta${higher ? ' is-higher' : ''}" data-ko-pt-delta>
            <div>
              <div class="cd-pt-delta-kicker">Rate comparison · Monthly ${higher ? 'change' : 'saving'}</div>
              <div class="cd-pt-delta-hero">
                <span class="cd-pt-delta-big" data-ko-pt-delta-big>${esc(monthlyLabel)}</span>
                <span class="cd-pt-delta-badge" data-ko-pt-delta-badge>${esc(
                  (delta.rateDeltaPct <= 0 ? '↓ ' : '↑ +') +
                    Math.abs(delta.rateDeltaPct).toFixed(2) +
                    '%',
                )}</span>
              </div>
            </div>
            <div class="cd-pt-delta-table">
              <div>
                <div class="cd-pt-delta-col-label">Current deal</div>
                <div class="cd-pt-delta-rate">${esc(formatRatePct(Number(existingProduct.currentRate)))}</div>
                <div class="cd-pt-delta-pay">${esc(money(delta.oldMonthly) + ' / mo')}</div>
              </div>
              <div class="cd-pt-delta-arrow" aria-hidden="true">→</div>
              <div>
                <div class="cd-pt-delta-col-label">Offered transfer</div>
                <div class="cd-pt-delta-rate" data-ko-pt-delta-new-rate>${esc(formatRatePct(Number(existingProduct.currentRate) + delta.rateDeltaPct))}</div>
                <div class="cd-pt-delta-pay" data-ko-pt-delta-new-pay>${esc(money(delta.newMonthly) + ' / mo')}</div>
              </div>
            </div>
            <div class="cd-pt-delta-totals">
              <div class="cd-pt-delta-total-cell">
                <div class="cd-pt-delta-total-label">Annual impact</div>
                <div class="cd-pt-delta-total-val" data-ko-pt-delta-annual>${esc(annualLabel)}</div>
              </div>
              <div class="cd-pt-delta-total-cell">
                <div class="cd-pt-delta-total-label">Net over ${dealYears} yrs${fee ? ` (incl. ${money(fee)} fee)` : ''}</div>
                <div class="cd-pt-delta-total-val" data-ko-pt-delta-net>${esc(netLabel)}</div>
              </div>
            </div>
            <div class="cd-pt-delta-foot">Auto-selected AI template: <strong>Product Transfer</strong> (populates <em>Existing Product Summary</em> &amp; <em>Rate Comparison</em>).</div>
          </div>`;
        };

        panel.innerHTML = isPt
          ? `
          <div class="cd-pt-compare">
            <div class="cd-pt-offer-box">
              <div class="cd-pt-offer-head">
                <strong>Offered Transfer Product${selectedCount >= 1 ? ' (Recommended)' : ''}</strong>
                ${selectedCount >= 1 ? '<span class="cd-pt-rec-badge">✓ Recommended</span>' : ''}
              </div>
              <div class="cd-pt-field">
                <label>Lender (pre-fixed)</label>
                <div class="cd-pt-locked-lender">
                  <span>${esc(lockedLender || '—')}</span>
                  <span class="cd-pt-lock-chip">🔒 Same lender</span>
                </div>
                <input data-ko-prod="lender" type="hidden" value="${esc(lockedLender)}" />
              </div>
              <div class="cd-pt-field">
                <label for="ko-pt-prod-name">Offered product name</label>
                <input id="ko-pt-prod-name" data-ko-prod="product" type="text" value="${esc(ptNameDefault)}" placeholder="e.g. 2 Yr Fixed Switcher 60% LTV" />
              </div>
              <div class="cd-pt-row-2">
                <div class="cd-pt-field">
                  <label for="ko-pt-rate">Offered rate (%)</label>
                  <input id="ko-pt-rate" data-ko-prod="rate" type="number" step="0.01" inputmode="decimal" value="${esc(ptRateDefault)}" placeholder="4.14" />
                </div>
                <div class="cd-pt-field">
                  <label for="ko-pt-fee">Product fee (£)</label>
                  <input id="ko-pt-fee" data-ko-prod="fee" type="number" step="1" inputmode="numeric" value="${esc(ptFeeDefault)}" placeholder="999" />
                </div>
              </div>
              <div class="cd-pt-row-2">
                <div class="cd-pt-field">
                  <label for="ko-pt-deal-years">Initial period (years)</label>
                  <select id="ko-pt-deal-years" data-ko-prod="dealYears">
                    <option value="2"${ptDealYearsDefault === 2 ? ' selected' : ''}>2 years</option>
                    <option value="3"${ptDealYearsDefault === 3 ? ' selected' : ''}>3 years</option>
                    <option value="5"${ptDealYearsDefault === 5 ? ' selected' : ''}>5 years</option>
                  </select>
                  <input data-ko-prod="termMonths" type="hidden" value="${esc(String(ptDealYearsDefault * 12))}" />
                </div>
                <div class="cd-pt-field">
                  <label for="ko-pt-term-years">Term (years)</label>
                  <input id="ko-pt-term-years" data-ko-prod="termYears" type="number" min="1" max="40" value="${esc(String(ptTermYears))}" />
                </div>
              </div>
              <input data-ko-prod="selected" type="checkbox" checked hidden />
              <button type="button" class="cd-pt-save" data-ko-prod-add>Save recommended offer</button>
              ${
                selectedProduct
                  ? `<button type="button" data-ko-prod-delete="${esc(selectedProduct.id)}" style="min-height:40px;border:1px solid #E4E4E7;border-radius:10px;background:#fff;color:#B91C1C;font-size:13px;font-weight:600;cursor:pointer">Remove saved offer</button>`
                  : ''
              }
              <p data-ko-prod-status style="margin:0;font-size:12px;color:#71717a;min-height:16px"></p>
            </div>
            ${renderPtDeltaCard(ptSeedDelta, ptDealYearsDefault, ptSeedFee)}
          </div>
        `
          : `
          <div style="display:flex;flex-direction:column;gap:16px">
            <div>
              <h3 style="margin:0;font-family:'Syne',sans-serif;font-size:17px;font-weight:700;color:#18181b">Research Stage — Recommended vs Comparison Products</h3>
              <p style="margin:4px 0 0;font-size:13px;color:#52525B;line-height:1.45">
                Only the recommended product is required to move to Application or generate a suitability report. Comparing 3+ products is encouraged as an advisory check.
                ${ready && (!needsComparisonNote || hasComparisonNote) ? '<span style="color:#0F6E56;font-weight:600"> Ready to advance.</span>' : ''}
              </p>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px">
              <div style="border-radius:12px;padding:14px 16px;border:1.5px solid ${ready ? '#ABEFC6' : '#FECACA'};background:${ready ? '#F5FDF8' : '#FEF2F2'};display:flex;align-items:flex-start;gap:12px">
                <span style="width:24px;height:24px;border-radius:50%;flex-shrink:0;display:grid;place-items:center;font-size:12px;font-weight:800;color:#fff;background:${ready ? '#16A34A' : '#DC2626'}">${ready ? '✓' : '!'}</span>
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong style="font-size:13.5px;color:#18181b">Recommended product selected</strong>
                    <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:${ready ? '#ECFDF3' : '#FEF2F2'};color:${ready ? '#027A48' : '#B91C1C'};border:1px solid ${ready ? '#ABEFC6' : '#FECACA'}">Required</span>
                  </div>
                  <p style="margin:3px 0 0;font-size:12.5px;color:${ready ? '#52525B' : '#7F1D1D'}">${esc(selectedSummary)}</p>
                </div>
              </div>
              <div style="border-radius:12px;padding:14px 16px;border:1.5px solid #FDE68A;background:#FFFBEB;display:flex;align-items:flex-start;gap:12px">
                <span style="width:24px;height:24px;border-radius:50%;flex-shrink:0;display:grid;place-items:center;font-size:12px;font-weight:800;color:#fff;background:#D97706">i</span>
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong style="font-size:13.5px;color:#18181b">${comparisonTarget}+ products compared (${products.length}/${comparisonTarget})</strong>
                    <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:#FFFBEB;color:#92400E;border:1px solid #FDE68A">Recommended (Advisory)</span>
                  </div>
                  <p style="margin:3px 0 0;font-size:12.5px;color:#78350F">Encouraged where suitable alternatives exist, but no longer blocks advancing.${profileTags.includes('ADVERSE_CREDIT') ? ' Adverse credit profile expects 1 comparison.' : ''}</p>
                </div>
              </div>
            </div>
            ${
              needsComparisonNote
                ? `<div data-ko-comparison-note-box style="border-radius:14px;padding:16px 18px;background:#FFFBEB;border:1.5px solid #F59E0B;display:flex;flex-direction:column;gap:10px">
                    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
                      <strong style="font-size:14px;color:#92400E">⚠ Fewer than ${comparisonTarget} products recorded (${products.length} of ${comparisonTarget} recommended)</strong>
                      <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:#FFFBEB;color:#92400E;border:1px solid #FDE68A">Advisory · Note required to advance</span>
                    </div>
                    <p style="margin:0;font-size:13px;color:#78350F">Add a short note on why fewer than 3 products were compared (this explanation appears in the suitability report).</p>
                    <textarea data-ko-comparison-note rows="2" placeholder="e.g. Client has a historic default within 24 months; Pepper Money is the only lender whose criteria fit at 75% LTV." style="width:100%;min-height:64px;padding:10px 12px;border-radius:10px;border:1px solid ${hasComparisonNote ? '#E4E4E7' : '#F59E0B'};background:#fff;color:#18181b;font-size:14px;font-family:inherit;resize:vertical">${esc(caseRes.data.comparisonNote ?? '')}</textarea>
                    <p data-ko-comparison-note-status style="margin:0;font-size:12px;color:#71717a;min-height:16px">${hasComparisonNote ? 'Justification saved on the case.' : 'Required before advancing with fewer than 3 products.'}</p>
                  </div>`
                : ''
            }
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap">
                <strong style="font-family:'Syne',sans-serif;font-size:14.5px;color:#18181b">Recorded products (${products.length})</strong>
                <span style="font-size:12px;color:#71717A">Compliance checklist item: <strong>Recommended product recorded</strong></span>
              </div>
              ${productRowsHtml}
            </div>
            ${renderPhase2ScreeningHtml(esc, profileTags, profileParams, screeningRows)}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px">
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a;grid-column:1/-1;position:relative;z-index:2">Lender
              <div data-ko-lender-select-host></div>
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a">Product name
              <input data-ko-prod="product" type="text" placeholder="e.g. 5yr Fixed" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a">Rate (%)
              <input data-ko-prod="rate" type="number" step="0.01" placeholder="4.20" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a">Fee (£)
              <input data-ko-prod="fee" type="number" step="1" placeholder="999" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a">Product type
              <input data-ko-prod="productType" type="text" placeholder="Fixed / Tracker" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a">Initial term (months)
              <input data-ko-prod="termMonths" type="number" min="1" placeholder="60" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#71717a;grid-column:1/-1">ERC summary
              <input data-ko-prod="erc" type="text" placeholder="e.g. 5/4/3/2/1%" style="padding:8px 10px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#18181b" />
            </label>
          </div>
          <label style="display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:12px;color:#52525b">
            <input data-ko-prod="selected" type="checkbox" /> Mark as recommended product
          </label>
          <button type="button" data-ko-prod-add style="margin-bottom:8px;min-height:44px;padding:8px 18px;background:#0F6E56;color:#fff;border:none;border-radius:32px;font-size:13px;font-weight:600;cursor:pointer">Add product</button>
          <p style="margin:0 0 8px;font-size:12px;color:#71717a;line-height:1.45">Recommendation notes are in the <strong>Notes</strong> accordion on Overview. They stay with the case and are not required to leave Research.</p>
          <p data-ko-prod-status style="margin:8px 0 0;font-size:12px;color:#71717a;min-height:16px"></p>
          </div>
        `;

        if (apiStage === 'RESEARCH') {
          const researchStep = panel.ownerDocument.querySelectorAll('.cd-progress-rail .cd-comp-step')[2];
          const dot = researchStep?.querySelector('.cd-comp-dot');
          if (dot) {
            dot.classList.toggle('cd-comp-dot--done', ready);
            dot.classList.toggle('cd-comp-dot--pending', !ready);
            dot.textContent = ready ? '✓' : '';
          }
        }

        const lenderHost = panel.querySelector<HTMLElement>('[data-ko-lender-select-host]');
        if (lenderHost) {
          lenderSelect = mountLenderSelect(lenderHost, { searchFn: searchLendersForSelect });
        }

        const statusEl = panel.querySelector<HTMLElement>('[data-ko-prod-status]');
        const setStatus = (text: string, color = '#71717a') => {
          if (!statusEl) return;
          statusEl.textContent = text;
          statusEl.style.color = color;
        };

        // PRD-20: persist comparison shortfall justification (required to advance when < 3 products).
        const comparisonNoteEl = panel.querySelector<HTMLTextAreaElement>('[data-ko-comparison-note]');
        const comparisonNoteStatus = panel.querySelector<HTMLElement>('[data-ko-comparison-note-status]');
        if (comparisonNoteEl) {
          let lastSaved = (caseRes.data.comparisonNote ?? '').trim();
          const saveComparisonNote = async () => {
            const next = comparisonNoteEl.value.trim();
            if (next === lastSaved) return;
            if (comparisonNoteStatus) {
              comparisonNoteStatus.textContent = 'Saving justification…';
              comparisonNoteStatus.style.color = '#f59e0b';
            }
            try {
              const t = await getCachedSessionToken(() => getTokenRef.current());
              if (!t) throw new Error('Not authenticated');
              const updated = await casesApi.update(t, caseId, {
                comparisonNote: next.length > 0 ? next : null,
              });
              lastSaved = (updated.data.comparisonNote ?? '').trim();
              if (caseDetailRef.current[caseId]) {
                caseDetailRef.current[caseId].comparisonNote = updated.data.comparisonNote ?? null;
              }
              applyUpdatedCaseToCache(queryClient, updated.data);
              pushOpenCaseDetail(updated.data);
              if (comparisonNoteStatus) {
                comparisonNoteStatus.textContent = lastSaved
                  ? 'Justification saved on the case.'
                  : 'Required before advancing with fewer than 3 products.';
                comparisonNoteStatus.style.color = '#71717a';
              }
              comparisonNoteEl.style.borderColor = lastSaved ? '#E4E4E7' : '#F59E0B';
            } catch (err) {
              if (comparisonNoteStatus) {
                comparisonNoteStatus.textContent = formatApiError(err, {
                  fallback: 'Could not save comparison note.',
                });
                comparisonNoteStatus.style.color = '#DC2626';
              }
            }
          };
          comparisonNoteEl.addEventListener('blur', () => {
            void saveComparisonNote();
          });
          comparisonNoteEl.addEventListener('keydown', (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              void saveComparisonNote();
            }
          });
        }

        // PRD-20 Phase 2: profile tags, screening actions, override modal (FR-5..FR-7).
        if (!isPt) {
          panel.querySelectorAll<HTMLButtonElement>('[data-ko-profile-tag]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const tag = btn.getAttribute('data-ko-profile-tag') as CaseProfileTag | null;
              if (!tag) return;
              if (tag === 'STANDARD') {
                profileTags = profileTags.includes('STANDARD') ? [] : ['STANDARD'];
              } else {
                profileTags = profileTags.includes(tag)
                  ? profileTags.filter((t) => t !== tag)
                  : [...profileTags.filter((t) => t !== 'STANDARD'), tag];
              }
              storeProfile(caseId, profileTags, profileParams);
              screeningRows = screenLendersForProfile(
                profileTags.length ? profileTags : ['STANDARD'],
                profileParams,
              );
              void refresh();
            });
          });

          panel.querySelector<HTMLInputElement>('[data-ko-income-multiple]')?.addEventListener('change', (event) => {
            const value = Number((event.target as HTMLInputElement).value);
            profileParams = {
              ...profileParams,
              incomeMultiple: Number.isFinite(value) && value > 0 ? value : 6,
            };
            storeProfile(caseId, profileTags, profileParams);
            screeningRows = screenLendersForProfile(
              profileTags.length ? profileTags : ['STANDARD'],
              profileParams,
            );
            void refresh();
          });

          panel.querySelectorAll<HTMLButtonElement>('[data-ko-screen-add]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const idx = Number(btn.getAttribute('data-ko-screen-add'));
              const row = screeningRows[idx];
              if (!row) return;
              btn.disabled = true;
              setStatus(`Adding ${row.lender}…`, '#f59e0b');
              try {
                const t = await getCachedSessionToken(() => getTokenRef.current());
                if (!t) throw new Error('Not authenticated');
                await casesApi.createProduct(t, caseId, {
                  lenderName: row.lender,
                  productName: 'Screened product — confirm details',
                  isSelected: false,
                  reasonNotSelected: row.reason,
                });
                screeningRows = screeningRows.map((r, i) =>
                  i === idx ? { ...r, added: true } : r,
                );
                await refresh();
                setStatus(`${row.lender} added to products considered.`, '#0F6E56');
              } catch (err) {
                setStatus(formatApiError(err, { fallback: 'Could not add lender product.' }), '#DC2626');
                btn.disabled = false;
              }
            });
          });

          panel.querySelectorAll<HTMLButtonElement>('[data-ko-screen-override]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-ko-screen-override'));
              const row = screeningRows[idx];
              if (!row) return;
              openPrd20OverrideModal(panel.ownerDocument, row.lender, (reason) => {
                screeningRows = applyOverride(screeningRows, idx, reason);
                void (async () => {
                  try {
                    const t = await getCachedSessionToken(() => getTokenRef.current());
                    if (!t) throw new Error('Not authenticated');
                    await casesApi.createProduct(t, caseId, {
                      lenderName: row.lender,
                      productName: 'Override — confirm product details',
                      isSelected: false,
                      reasonNotSelected: `Override: ${reason}`,
                    });
                    screeningRows = screeningRows.map((r, i) =>
                      i === idx ? { ...r, added: true } : r,
                    );
                    await refresh();
                    setStatus(`Override saved for ${row.lender}.`, '#0F6E56');
                  } catch (err) {
                    setStatus(
                      formatApiError(err, { fallback: 'Override recorded locally; could not add product.' }),
                      '#DC2626',
                    );
                    void refresh();
                  }
                })();
              });
            });
          });
        }

        // PRD-25: keep accordion checklist + Ready badge in sync after product save.
        if (isPt) {
          const acc = panel.closest('[data-ko-pt-research-acc]') ||
            panel.ownerDocument.querySelector('[data-ko-pt-research-acc]');
          if (acc) {
            const boxes = acc.querySelectorAll('.cd-pt-check-box');
            const existingOk = Boolean(existingProduct?.lender && existingProduct?.rateEndsAt);
            const offerOk = selectedCount >= 1;
            boxes.forEach((box, idx) => {
              const ok = idx === 0 ? existingOk : offerOk;
              box.classList.toggle('is-done', ok);
              box.textContent = ok ? '✓' : '';
            });
            const badge = acc.querySelector('.cd-pt-research-badge');
            if (badge) {
              badge.textContent = existingOk && offerOk ? 'Ready to advance' : 'In progress';
              (badge as HTMLElement).style.background = existingOk && offerOk ? '#F0FDF4' : '#FAFAFA';
              (badge as HTMLElement).style.borderColor = existingOk && offerOk ? '#BBF7D0' : '#E4E4E7';
              (badge as HTMLElement).style.color = existingOk && offerOk ? '#166534' : '#52525B';
            }
          }

          const paintLiveDelta = () => {
            if (!existingProduct || existingProduct.currentRate == null || existingProduct.outstandingBalance == null) {
              return;
            }
            const rateEl = panel.querySelector<HTMLInputElement>('[data-ko-prod="rate"]');
            const feeEl = panel.querySelector<HTMLInputElement>('[data-ko-prod="fee"]');
            const dealEl = panel.querySelector<HTMLSelectElement>('[data-ko-prod="dealYears"]');
            const termEl = panel.querySelector<HTMLInputElement>('[data-ko-prod="termYears"]');
            const termMonthsEl = panel.querySelector<HTMLInputElement>('[data-ko-prod="termMonths"]');
            const offeredRate = Number(rateEl?.value || existingProduct.currentRate);
            const fee = Number(feeEl?.value || 0);
            const dealYears = Number(dealEl?.value || 2);
            const termYears = Number(termEl?.value || ptTermYears);
            if (termMonthsEl) termMonthsEl.value = String(dealYears * 12);
            if (!Number.isFinite(offeredRate)) return;
            const delta = computeRateDelta({
              balance: Number(existingProduct.outstandingBalance),
              currentRatePct: Number(existingProduct.currentRate),
              offeredRatePct: offeredRate,
              termYears,
              dealYears,
              productFee: fee,
            });
            const host = panel.querySelector('[data-ko-pt-delta]');
            if (!host) return;
            host.outerHTML = renderPtDeltaCard(delta, dealYears, fee);
          };
          panel.querySelectorAll('[data-ko-prod="rate"], [data-ko-prod="fee"], [data-ko-prod="dealYears"], [data-ko-prod="termYears"]').forEach((el) => {
            el.addEventListener('input', paintLiveDelta);
            el.addEventListener('change', paintLiveDelta);
          });
        }

        panel.querySelectorAll<HTMLButtonElement>('[data-ko-prod-select]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const productId = btn.getAttribute('data-ko-prod-select');
            if (!productId) return;
            btn.disabled = true;
            setStatus('Selecting…', '#f59e0b');
            try {
              const t = await getCachedSessionToken(() => getTokenRef.current());
              if (!t) throw new Error('Not authenticated');
              await casesApi.updateProduct(t, caseId, productId, { isSelected: true });
              const selected = products.find((p) => p.id === productId);
              const wasStale = Boolean(caseRes.data.recommendationStaleAt);
              if (wasStale) {
                const amendBody = `[amend] Re-selected ${selected?.lenderName ?? 'lender'} ${selected?.productName ?? ''}`.trim();
                try {
                  await casesApi.createNote(t, caseId, { body: amendBody, tag: 'amend' });
                } catch {
                  // Best-effort CaseNote; adviserNotes dual-write still covers the gate.
                }
                try {
                  const note = appendNoteThread(caseRes.data.adviserNotes ?? '', amendBody);
                  await casesApi.update(t, caseId, { adviserNotes: note });
                } catch {
                  // Selection still saved; note is best-effort.
                }
              }
              await refresh();
              try {
                const fresh = await casesApi.get(t, caseId);
                paintStaleBanner(panel.ownerDocument, caseId, fresh.data);
              } catch {
                paintStaleBanner(panel.ownerDocument, caseId, caseRes.data);
              }
            } catch (err) {
              setStatus(formatApiError(err, { fallback: 'Could not select product.' }), '#DC2626');
              btn.disabled = false;
            }
          });
        });

        panel.querySelectorAll<HTMLButtonElement>('[data-ko-prod-delete]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const productId = btn.getAttribute('data-ko-prod-delete');
            if (!productId) return;
            btn.disabled = true;
            setStatus('Removing…', '#f59e0b');
            try {
              const t = await getCachedSessionToken(() => getTokenRef.current());
              if (!t) throw new Error('Not authenticated');
              await casesApi.deleteProduct(t, caseId, productId);
              await refresh();
            } catch (err) {
              setStatus(formatApiError(err, { fallback: 'Could not remove product.' }), '#DC2626');
              btn.disabled = false;
            }
          });
        });

        panel.querySelector<HTMLButtonElement>('[data-ko-prod-add]')?.addEventListener('click', async () => {
          const selection = lenderSelect?.getSelection();
          const lender = selection?.lenderName || panel.querySelector<HTMLInputElement>('[data-ko-prod="lender"]')?.value.trim() || '';
          const productName =
            panel.querySelector<HTMLInputElement>('[data-ko-prod="product"]')?.value.trim() ?? '';
          const rateRaw = panel.querySelector<HTMLInputElement>('[data-ko-prod="rate"]')?.value ?? '';
          const feeRaw = panel.querySelector<HTMLInputElement>('[data-ko-prod="fee"]')?.value ?? '';
          const productType = panel.querySelector<HTMLInputElement>('[data-ko-prod="productType"]')?.value.trim();
          const dealYearsRaw = panel.querySelector<HTMLSelectElement>('[data-ko-prod="dealYears"]')?.value;
          const termMonthsFromDeal = dealYearsRaw ? String(Number(dealYearsRaw) * 12) : '';
          const termMonthsRaw =
            termMonthsFromDeal ||
            panel.querySelector<HTMLInputElement>('[data-ko-prod="termMonths"]')?.value.trim() ||
            '';
          const ercSummary = panel.querySelector<HTMLInputElement>('[data-ko-prod="erc"]')?.value.trim();
          const isSelected =
            panel.querySelector<HTMLInputElement>('[data-ko-prod="selected"]')?.checked ?? false;
          if (!lender || !productName) {
            setStatus(isPt ? 'Offered product name is required.' : 'Lender and product name are required.', '#DC2626');
            return;
          }
          setStatus(isPt ? 'Saving recommended offer…' : 'Saving product…', '#f59e0b');
          try {
            const t = await getCachedSessionToken(() => getTokenRef.current());
            if (!t) throw new Error('Not authenticated');
            const payload = {
              lenderName: lender,
              productName,
              rate: rateRaw ? Number(rateRaw) : undefined,
              fee: feeRaw ? Number(feeRaw) : undefined,
              isSelected,
              ...(selection?.lenderId ? { lenderId: selection.lenderId } : {}),
              ...(selection?.lenderOtherName ? { lenderOtherName: selection.lenderOtherName } : {}),
              ...(productType ? { productType } : {}),
              ...(termMonthsRaw ? { initialTermMonths: Number(termMonthsRaw) } : {}),
              ...(ercSummary ? { ercSummary } : {}),
            };
            // PT is a single recommended offer — update in place when one already exists.
            if (isPt && selectedProduct?.id) {
              await casesApi.updateProduct(t, caseId, selectedProduct.id, {
                ...payload,
                isSelected: true,
              });
            } else {
              await casesApi.createProduct(t, caseId, payload);
            }
            await refresh();
          } catch (err) {
            setStatus(formatApiError(err, { fallback: isPt ? 'Could not save offer.' : 'Could not add product.' }), '#DC2626');
          }
        });
      } catch (err) {
        lenderSelect?.destroy();
        lenderSelect = null;
        panel.innerHTML = `<p style="margin:0;font-size:13px;color:#DC2626">${esc(
          formatApiError(err, { fallback: 'Could not load products.' }),
        )}</p>`;
      }
    };

    await refresh();
  }

  function renderPhase2ScreeningHtml(
    esc: (s: string) => string,
    tags: CaseProfileTag[],
    params: CaseProfileParams,
    rows: LenderScreeningRow[],
  ) {
    const chip = (tag: CaseProfileTag, label: string) => {
      const active = tags.includes(tag);
      return `<button type="button" data-ko-profile-tag="${tag}" class="ko-profile-chip" style="min-height:44px;padding:0 14px;border-radius:999px;border:1.5px solid ${active ? '#9333EA' : '#E4E4E7'};background:${active ? '#FAF5FF' : '#fff'};color:${active ? '#7E22CE' : '#52525B'};font-size:13px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap">${esc(label)}</button>`;
    };
    const outcomePill = (outcome: LenderScreeningRow['outcome']) => {
      if (outcome === 'ELIGIBLE') {
        return '<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#ECFDF3;color:#027A48;border:1px solid #ABEFC6;white-space:nowrap">✓ Eligible</span>';
      }
      if (outcome === 'DISCARDED') {
        return '<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA;white-space:nowrap">✕ Discarded</span>';
      }
      if (outcome === 'OVERRIDDEN') {
        return '<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE;white-space:nowrap">⇄ Overridden</span>';
      }
      return '<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#FFFBEB;color:#92400E;border:1px solid #FDE68A;white-space:nowrap">? Unknown</span>';
    };
    const bodyRows = rows
      .map((r, i) => {
        const action =
          r.outcome === 'ELIGIBLE' || r.outcome === 'OVERRIDDEN'
            ? r.added
              ? '<span style="font-size:12px;font-weight:700;color:#0F6E56">Added ✓</span>'
              : `<button type="button" data-ko-screen-add="${i}" style="min-height:36px;padding:0 12px;border:1px solid #E4E4E7;border-radius:10px;background:#fff;font-size:12px;font-weight:600;cursor:pointer">+ Add to products</button>`
            : r.outcome === 'DISCARDED'
              ? `<button type="button" data-ko-screen-override="${i}" style="min-height:36px;padding:0 12px;border:1px solid #E4E4E7;border-radius:10px;background:#fff;font-size:12px;font-weight:600;cursor:pointer">Override discard</button>`
              : '<span style="font-size:12px;color:#71717A">Verify manually</span>';
        return `<tr>
          <td style="padding:13px 14px;border-bottom:1px solid #F4F4F5;font-weight:700;color:#18181b;vertical-align:middle">${esc(r.lender)}</td>
          <td style="padding:13px 14px;border-bottom:1px solid #F4F4F5;vertical-align:middle">${outcomePill(r.outcome)}</td>
          <td style="padding:13px 14px;border-bottom:1px solid #F4F4F5;color:#52525B;vertical-align:middle;font-size:13px">${esc(r.reason)}</td>
          <td style="padding:13px 14px;border-bottom:1px solid #F4F4F5;color:#71717A;white-space:nowrap;vertical-align:middle;font-size:12.5px">${esc(r.asOf)}</td>
          <td style="padding:13px 14px;border-bottom:1px solid #F4F4F5;vertical-align:middle">${action}</td>
        </tr>`;
      })
      .join('');
    const reportLines = discardedReportLines(rows);
    const reportHtml = reportLines.length
      ? reportLines.map((line) => `<li>${esc(line)}</li>`).join('')
      : '<li>No lenders excluded under the current profile.</li>';
    const showMultiple = tags.includes('HIGH_INCOME_MULTIPLE');

    return `<div data-ko-phase2-screening style="margin-top:8px;padding:20px;border:1px solid rgba(13,31,26,0.09);border-radius:16px;background:#fff;display:flex;flex-direction:column;gap:16px;box-shadow:0 1px 3px rgba(0,0,0,0.04)">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:10px">
        <div>
          <h3 style="margin:0;font-family:'Syne',sans-serif;font-size:17px;font-weight:700;color:#18181b">Case Profile &amp; Deterministic Lender Screening</h3>
          <p style="margin:4px 0 0;font-size:13px;color:#52525B;line-height:1.45">Declare specialist client profiles to filter the lender directory and record why lenders were excluded for the suitability file.</p>
        </div>
        <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:#FAF5FF;color:#7E22CE;border:1px solid #E9D5FF">Phase 2 · Niche filter</span>
      </div>
      <div>
        <div style="font-size:12.5px;font-weight:700;color:#52525B;margin-bottom:8px">Case profile tags (multi-select)</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          ${chip('STANDARD', 'Standard (3 recommended)')}
          ${chip('ADVERSE_CREDIT', 'Adverse credit (1 recommended)')}
          ${chip('HIGH_INCOME_MULTIPLE', 'High income multiple')}
          ${chip('INTEREST_ONLY', 'Interest-only')}
          ${chip('FOREIGN_NATIONAL', 'Foreign national')}
        </div>
      </div>
      <div data-ko-mult-strip style="display:${showMultiple ? 'flex' : 'none'};flex-wrap:wrap;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;background:#FAF5FF;border:1px solid #E9D5FF">
        <label style="font-size:13px;font-weight:700;color:#7E22CE" for="ko-prd20-mult">Required income multiple:</label>
        <input id="ko-prd20-mult" data-ko-income-multiple type="number" step="0.5" value="${esc(String(params.incomeMultiple ?? 6))}" style="width:96px;min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid #E4E4E7;background:#fff;color:#18181b;font-size:14px" />
        <span style="font-size:12.5px;color:#52525B">Client age: <strong>${esc(String(params.clientAge ?? 52))}</strong> · Clean credit · Screening against verified lender criteria</span>
      </div>
      <div>
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
          <strong style="font-family:'Syne',sans-serif;font-size:14.5px;color:#18181b">Lender screening results</strong>
          <span style="font-size:12px;color:#71717A">Criteria verified as of <strong>01 Dec 2026</strong> · Deterministic rules (no AI guesswork)</span>
        </div>
        <div style="overflow-x:auto">
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr>
                <th style="text-align:left;font-size:11px;font-weight:600;color:#A1A1AA;text-transform:uppercase;padding:11px 14px;border-bottom:1px solid #F0F0F2;background:#FAFAFA;white-space:nowrap">Lender</th>
                <th style="text-align:left;font-size:11px;font-weight:600;color:#A1A1AA;text-transform:uppercase;padding:11px 14px;border-bottom:1px solid #F0F0F2;background:#FAFAFA;white-space:nowrap">Outcome</th>
                <th style="text-align:left;font-size:11px;font-weight:600;color:#A1A1AA;text-transform:uppercase;padding:11px 14px;border-bottom:1px solid #F0F0F2;background:#FAFAFA;white-space:nowrap">Stored Rule Reason</th>
                <th style="text-align:left;font-size:11px;font-weight:600;color:#A1A1AA;text-transform:uppercase;padding:11px 14px;border-bottom:1px solid #F0F0F2;background:#FAFAFA;white-space:nowrap">Rules As Of</th>
                <th style="text-align:left;font-size:11px;font-weight:600;color:#A1A1AA;text-transform:uppercase;padding:11px 14px;border-bottom:1px solid #F0F0F2;background:#FAFAFA;white-space:nowrap">Action</th>
              </tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
      </div>
      <div style="border:1px solid #E4E4E7;border-radius:12px;background:#FAFAFA;padding:16px 18px;display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong style="font-family:'Syne',sans-serif;font-size:14px;color:#18181b">Suitability Report Preview — "Lenders considered and discarded"</strong>
          <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:#ECFDF3;color:#027A48;border:1px solid #ABEFC6">Verbatim from screening log</span>
        </div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:#52525B;display:flex;flex-direction:column;gap:4px">${reportHtml}</ul>
      </div>
    </div>`;
  }

  function openPrd20OverrideModal(
    idoc: Document,
    lenderName: string,
    onSave: (reason: string) => void,
  ) {
    idoc.getElementById('ko-prd20-override')?.remove();
    const wrap = idoc.createElement('div');
    wrap.id = 'ko-prd20-override';
    wrap.style.cssText =
      'position:fixed;inset:0;z-index:920;background:rgba(13,31,26,.52);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px';
    wrap.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="ko-prd20-override-title" style="width:min(480px,100%);background:#fff;border-radius:20px;box-shadow:0 24px 60px rgba(13,31,26,.28);overflow:hidden;font-family:'DM Sans',sans-serif">
      <div style="padding:18px 22px 14px;border-bottom:1px solid #F0F0F2;display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h2 id="ko-prd20-override-title" style="margin:0;font-family:'Syne',sans-serif;font-size:18px;font-weight:700;color:#18181b">Override discarded lender</h2>
        <button type="button" data-ko-ov-close style="min-width:44px;min-height:44px;border-radius:999px;border:none;background:#F4F4F5;color:#52525B;font-size:18px;cursor:pointer">×</button>
      </div>
      <div style="padding:18px 22px;display:flex;flex-direction:column;gap:14px">
        <p style="margin:0;font-size:13px;color:#52525B">You are overriding the automated discard for <strong>${lenderName.replace(/</g, '&lt;')}</strong>. State the broker rationale — this will be recorded in the screening audit trail and suitability report.</p>
        <div>
          <label style="display:block;font-size:12.5px;font-weight:700;margin-bottom:6px" for="ko-prd20-ov-reason">Mandatory override reason <span style="color:#DC2626">*</span></label>
          <textarea id="ko-prd20-ov-reason" rows="3" placeholder="e.g. BDM confirmed exception in writing on 03 Dec 2026 based on satisfied telecom default under £250." style="width:100%;min-height:88px;padding:10px 12px;border-radius:10px;border:1px solid #E4E4E7;background:#fff;color:#18181b;font-size:14px;font-family:inherit;resize:vertical"></textarea>
          <p data-ko-ov-err style="display:none;font-size:12px;font-weight:700;color:#B91C1C;margin:5px 0 0">Please enter a reason to override this discard.</p>
        </div>
      </div>
      <div style="padding:14px 22px;border-top:1px solid #F0F0F2;background:#FAFAFA;display:flex;justify-content:flex-end;gap:10px">
        <button type="button" data-ko-ov-close style="min-height:44px;padding:0 14px;border-radius:10px;border:1px solid #E4E4E7;background:#fff;color:#18181b;font-size:13px;font-weight:600;cursor:pointer">Cancel</button>
        <button type="button" data-ko-ov-save style="min-height:44px;padding:0 20px;border-radius:32px;border:none;background:#0F6E56;color:#fff;font-size:14px;font-weight:600;cursor:pointer">Save override &amp; add</button>
      </div>
    </div>`;
    const close = () => wrap.remove();
    wrap.addEventListener('click', (event) => {
      if (event.target === wrap) close();
    });
    wrap.querySelectorAll('[data-ko-ov-close]').forEach((btn) =>
      btn.addEventListener('click', close),
    );
    wrap.querySelector('[data-ko-ov-save]')?.addEventListener('click', () => {
      const reason = wrap.querySelector<HTMLTextAreaElement>('#ko-prd20-ov-reason')?.value.trim() ?? '';
      const err = wrap.querySelector<HTMLElement>('[data-ko-ov-err]');
      if (!reason) {
        if (err) err.style.display = 'block';
        wrap.querySelector<HTMLTextAreaElement>('#ko-prd20-ov-reason')?.focus();
        return;
      }
      close();
      onSave(reason);
    });
    idoc.body.appendChild(wrap);
    wrap.querySelector<HTMLTextAreaElement>('#ko-prd20-ov-reason')?.focus();
  }

  function renderProductRow(p: ProductConsidered, esc: (s: string) => string) {
    const extraBits = [
      p.productType,
      p.initialTermMonths != null ? `${p.initialTermMonths} mo` : '',
      p.ercSummary,
    ]
      .filter(Boolean)
      .join(' · ');
    const rate = p.rate != null ? `${p.rate}%` : '—';
    const fee = p.fee != null ? `£${p.fee}` : '—';
    const selected = p.isSelected
      ? '<span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:#ECFDF3;color:#027A48;border:1px solid #ABEFC6">✓ Recommended</span>'
      : `<button type="button" data-ko-prod-select="${esc(p.id)}" style="min-height:36px;padding:0 12px;border:1px solid #E4E4E7;border-radius:10px;background:#fff;font-size:12px;font-weight:600;cursor:pointer;color:#18181b">Mark recommended</button>`;
    return `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border:1px solid ${p.isSelected ? '#1D9E75' : '#E4E4E7'};border-radius:12px;background:${p.isSelected ? '#F5FBF8' : '#fff'}">
      <div style="min-width:0">
        <div style="font-family:'Syne',sans-serif;font-size:14.5px;font-weight:700;color:#18181b">${esc(p.lenderName)} — ${esc(p.productName)}</div>
        <div style="font-size:12.5px;color:#52525B;margin-top:2px">Rate: <strong>${esc(rate)}</strong> · Fee: ${esc(fee)}${extraBits ? ` · ${esc(extraBits)}` : ''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
        ${selected}
        <button type="button" data-ko-prod-delete="${esc(p.id)}" style="min-height:36px;padding:0 10px;border:none;background:transparent;color:#A1A1AA;font-size:12px;font-weight:600;cursor:pointer">Remove</button>
      </div>
    </div>`;
  }

  // ── AI report helpers ─────────────────────────────────────────────────────────
  // Prototype template keys (lowercase) → API ReportTemplate (uppercase).
  const PROTO_TPL_TO_API: Record<string, ReportTemplate> = {
    firsttime: 'FTB',      btl: 'BTL',         remortgage: 'REMORTGAGE',
    home: 'HOME_MOVER',    product: 'PRODUCT_TRANSFER',
    divorce: 'DIVORCE',    selfemployed: 'SELF_EMPLOYED',
  };
  // API case type → prototype template key (for auto-selection on case open).
  const CASE_TYPE_TO_PROTO_TPL: Record<string, string> = {
    PURCHASE: 'firsttime', REMORTGAGE: 'remortgage', BTL: 'btl',
    PRODUCT_TRANSFER: 'product', FURTHER_ADVANCE: 'remortgage',
  };

  const API_TPL_TO_PROTO: Record<string, string> = {
    FTB: 'firsttime',
    BTL: 'btl',
    REMORTGAGE: 'remortgage',
    HOME_MOVER: 'home',
    PRODUCT_TRANSFER: 'product',
    DIVORCE: 'divorce',
    SELF_EMPLOYED: 'selfemployed',
    VULNERABLE_OVERLAY: 'selfemployed',
  };

  /** Sidebar report-type labels — mirrors CD_AI_TEMPLATES in the prototype HTML. */
  const CD_AI_TEMPLATES: { key: string; label: string; wide?: boolean }[] = [
    { key: 'firsttime', label: 'First time' },
    { key: 'btl', label: 'Buy-to-let' },
    { key: 'remortgage', label: 'Remortgage' },
    { key: 'home', label: 'Home' },
    { key: 'product', label: 'Product' },
    { key: 'divorce', label: 'Divorce/Separation' },
    { key: 'selfemployed', label: 'Self employed', wide: true },
  ];

  // ── Render a real AI suitability report into the iframe's AI Report tab ───────
  const TEMPLATE_LABELS: Record<string, string> = {
    BTL: 'Buy-to-Let', FTB: 'First-Time Buyer', REMORTGAGE: 'Remortgage',
    HOME_MOVER: 'Home Mover', PRODUCT_TRANSFER: 'Product Transfer',
    DIVORCE: 'Divorce/Separation', SELF_EMPLOYED: 'Self-Employed',
    VULNERABLE_OVERLAY: 'Vulnerable Client Overlay',
  };
  const SECTION_TITLES: Record<string, string> = {
    suitabilityAssessment: 'Suitability Assessment',
    riskWarnings: 'Risk Warnings & Disclosures',
    recommendations: 'Adviser Recommendations',
    clientIntroduction: 'Client Introduction',
    'client-introduction': 'Client Introduction',
    propertyDetails: 'Property Details & Valuation',
    'property-details': 'Property Details',
    ercAnalysis: 'ERC Analysis',
    'erc-analysis': 'ERC Analysis',
    consumerDuty: 'Risks & Consumer Duty Evidencing',
    'risks-consumer-duty': 'Risks & Consumer Duty',
  };

  // Attach iframe handlers so prototype onclick="generateCaseReport(id)" calls the live API.
  function hookAiReportHandlers(
    iwin: Window & {
      generateCaseReport?: (id: string) => void;
      regenerateCaseReportSection?: () => void;
    },
  ) {
    if (!isPersonalDashboard) return;
    iwin.generateCaseReport = (id: string) => {
      const idoc = iframeRef.current?.contentDocument;
      if (!idoc) return;
      void executeGenerateAiReport(idoc, id);
    };
    // Section regen is handled via parent capture listener (.ko-ai-regen-btn).
    iwin.regenerateCaseReportSection = () => {};
  }

  function hookLiveFeatureHandlers(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    iwin: Window & Record<string, any>,
  ) {
    if (!isPersonalDashboard) return;

    iwin.koRequestCaseFees = async (caseId: string) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        const res = await feesApi.listForCase(token, caseId);
        if (res.data) {
          liveCaseFeesRef.current[caseId] = res.data.fees;
          iwin.koSetLiveCaseFees?.(caseId, res.data);
        }
      } catch {
        // Ignore if viewer/forbidden
      }
    };

    iwin.koSyncCaseFees = async (
      caseId: string,
      payload: {
        brokerLines?: Array<{
          id?: string;
          expected: number;
          received: number;
          status: FeeStatus;
          receivedAt?: string;
        }>;
        procLines?: Array<{
          id?: string;
          basis: FeeBasis;
          pct: number;
          fixed: number;
          received: number;
          status: FeeStatus;
        }>;
      },
    ) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        const tasks: Array<Promise<unknown>> = [];
        for (const b of payload.brokerLines ?? []) {
          const exp = Math.max(0, Number(b.expected) || 0);
          const rec = Math.max(0, Number(b.received) || 0);
          const st: FeeStatus = b.status || 'NOT_RECEIVED';
          const recDate = b.receivedAt || undefined;
          if (b.id) {
            tasks.push(
              feesApi.updateForCase(token, caseId, b.id, {
                basis: 'FIXED',
                amountExpected: exp.toFixed(2),
                amountReceived: rec.toFixed(2),
                status: st,
                receivedAt: recDate ?? null,
              }),
            );
          } else if (exp > 0 || rec > 0) {
            tasks.push(
              feesApi.createForCase(token, caseId, {
                feeKind: 'BROKER_FEE',
                basis: 'FIXED',
                amountExpected: exp.toFixed(2),
                amountReceived: rec.toFixed(2),
                status: st,
                ...(recDate ? { receivedAt: recDate } : {}),
              }),
            );
          }
        }
        for (const p of payload.procLines ?? []) {
          const basis: FeeBasis = p.basis === 'PERCENT_OF_LOAN' ? 'PERCENT_OF_LOAN' : 'FIXED';
          const pct = Math.max(0, Number(p.pct) || 0);
          const fixed = Math.max(0, Number(p.fixed) || 0);
          const rec = Math.max(0, Number(p.received) || 0);
          const st: FeeStatus = p.status || 'NOT_RECEIVED';
          if (p.id) {
            tasks.push(
              feesApi.updateForCase(token, caseId, p.id, {
                basis,
                ...(basis === 'FIXED'
                  ? { amountExpected: fixed.toFixed(2), percent: null }
                  : { percent: pct.toFixed(4) }),
                amountReceived: rec.toFixed(2),
                status: st,
              }),
            );
          } else if ((basis === 'FIXED' && fixed > 0) || (basis === 'PERCENT_OF_LOAN' && pct > 0) || rec > 0) {
            tasks.push(
              feesApi.createForCase(token, caseId, {
                feeKind: 'PROC_FEE',
                basis,
                ...(basis === 'FIXED'
                  ? { amountExpected: fixed.toFixed(2) }
                  : { percent: pct.toFixed(4) }),
                amountReceived: rec.toFixed(2),
                status: st,
              }),
            );
          }
        }
        if (tasks.length === 0) return;
        await Promise.all(tasks);
        const [caseFeesRes, summaryRes] = await Promise.all([
          feesApi.listForCase(token, caseId).catch(() => null),
          feesApi.summary(token).catch(() => null),
        ]);
        if (caseFeesRes?.data) {
          liveCaseFeesRef.current[caseId] = caseFeesRes.data.fees;
          iwin.koSetLiveCaseFees?.(caseId, caseFeesRes.data);
        }
        if (summaryRes?.data) {
          iwin.koSetLiveFeesSummary?.(summaryRes.data);
        }
      } catch {
        // Keep optimistic UI totals if transient error occurs
      }
    };

    iwin.koDeleteCaseFeeAction = async (caseId: string, feeId: string) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        await feesApi.deleteForCase(token, caseId, feeId);
        const [caseFeesRes, summaryRes] = await Promise.all([
          feesApi.listForCase(token, caseId).catch(() => null),
          feesApi.summary(token).catch(() => null),
        ]);
        if (caseFeesRes?.data) {
          liveCaseFeesRef.current[caseId] = caseFeesRes.data.fees;
          iwin.koSetLiveCaseFees?.(caseId, caseFeesRes.data);
        }
        if (summaryRes?.data) {
          iwin.koSetLiveFeesSummary?.(summaryRes.data);
        }
      } catch {
        // Ignore if already deleted
      }
    };

    iwin.koSaveProtectionAction = async (
      editId: string | null,
      draft: {
        clientId: string;
        caseId?: string | null;
        type: ProtectionType;
        otherTypeName?: string;
        provider?: string;
        policyNumber?: string;
        coverAmount?: number | null;
        monthlyPremium?: number | null;
        termYears?: number | null;
        status: ProtectionStatus;
        businessDoneAt?: string | null;
        notes?: string;
      },
    ) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        const baseFields = {
          caseId: draft.caseId || null,
          type: draft.type,
          otherTypeName: draft.type === 'OTHER' ? draft.otherTypeName?.trim() || null : null,
          provider: draft.provider?.trim() || null,
          policyNumber: draft.policyNumber?.trim() || null,
          coverAmount: draft.coverAmount ?? null,
          monthlyPremium: draft.monthlyPremium ?? null,
          termYears: draft.termYears ?? null,
          status: draft.status,
          businessDoneAt: draft.businessDoneAt || null,
          notes: draft.notes?.trim() || null,
        };
        if (editId) {
          await protectionApi.update(token, editId, baseFields);
        } else {
          await protectionApi.create(token, { clientId: draft.clientId, ...baseFields });
        }
        const protRes = await protectionApi.list(token, { perPage: 100 });
        iwin.koSetLiveProtectionPolicies?.((protRes.data ?? []).map(mapProtectionPolicyToProto));
      } catch {
        // Refresh from DB even on partial failure so UI reflects server state
        await refreshLiveFeatureStores(iframeRef.current?.contentDocument);
      }
    };

    iwin.koDeleteProtectionAction = async (id: string) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        await protectionApi.delete(token, id);
        const protRes = await protectionApi.list(token, { perPage: 100 });
        iwin.koSetLiveProtectionPolicies?.((protRes.data ?? []).map(mapProtectionPolicyToProto));
      } catch {
        await refreshLiveFeatureStores(iframeRef.current?.contentDocument);
      }
    };

    const runPlatformDip = async (
      caseId: string,
      options: {
        deliver?: boolean;
        assumedRatePct?: number;
        validityDays?: number;
        incomeMultiple?: number;
      },
    ) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return { ok: false, error: 'Authentication required' };
        const res = await casesApi.generatePlatformDip(token, caseId, options);
        const [docsRes, tlRes] = await Promise.all([
          documentsApi.list(token, { caseId, page: 1, perPage: 100 }).catch(() => null),
          casesApi.timeline(token, caseId).catch(() => null),
        ]);
        const docNow = iframeRef.current?.contentDocument;
        if (docNow && docsRes?.data) renderDocsTable(docNow, docsRes.data, caseId);
        if (docNow && tlRes?.data) renderTimelineTrack(docNow, tlRes.data);
        return {
          ok: true,
          documentName: res.data.documentName,
          storageUrl: res.data.storageUrl,
          sent: res.data.sent,
          snapshot: res.data.snapshot,
        };
      } catch (err) {
        return {
          ok: false,
          error: formatApiError(err, { fallback: 'Platform DIP request failed.' }),
        };
      }
    };

    iwin.koGeneratePlatformDipAction = (
      caseId: string,
      options: { assumedRatePct?: number; validityDays?: number; incomeMultiple?: number },
    ) => runPlatformDip(caseId, { ...options, deliver: false });

    iwin.koSendPlatformDipAction = (
      caseId: string,
      options: { assumedRatePct?: number; validityDays?: number; incomeMultiple?: number },
    ) => runPlatformDip(caseId, { ...options, deliver: true });

    iwin.koDismissRateEndAction = async (id: string) => {
      try {
        const token = await getCachedSessionToken(() => getTokenRef.current());
        if (!token) return;
        await rateEndsApi.updateExistingMortgage(token, id, { workflowStatus: 'DISMISSED' });
        const rateRes = await rateEndsApi.listWorklist(token, { page: 1, perPage: 100 });
        iwin.koSetLiveRateEnds?.((rateRes.data ?? []).map(mapRateEndToProto));
        softInvalidateDashboardLists(queryClient);
      } catch {
        await refreshLiveFeatureStores(iframeRef.current?.contentDocument);
      }
    };
  }

  function renderAiReportPlanLocked(idoc: Document, caseId: string) {
    const body = idoc.getElementById(`cd-rpt-body-${caseId}`);
    if (!body) return;
    body.innerHTML = `<div class="cd-rpt-card" style="padding:32px 24px;text-align:center;font-family:'DM Sans',sans-serif">
      <div style="font-size:28px;margin-bottom:12px">🔒</div>
      <p style="margin:0 0 8px;font-weight:600;color:#18181b">AI Reports require Professional</p>
      <p style="margin:0;font-size:13px;color:#71717a;max-width:320px;margin-inline:auto">Upgrade to Professional to generate AI suitability reports for this case.</p>
    </div>`;
  }

  async function executeGenerateAiReport(idoc: Document, caseId: string) {
    if (!hasAiReportsRef.current) {
      renderAiReportPlanLocked(idoc, caseId);
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const iwin = iframeRef.current?.contentWindow as any;
    const protoState = iwin?.caseAiReportState?.[caseId] as
      | { template?: string; checklist?: boolean[]; phase?: string }
      | undefined;
    if (protoState && !protoState.checklist?.every(Boolean)) return;
    if (protoState && !protoState.template) return;

    const protoKey = protoState?.template ?? '';
    const templateType: ReportTemplate = PROTO_TPL_TO_API[protoKey] ?? 'REMORTGAGE';
    const rptBody = idoc.getElementById(`cd-rpt-body-${caseId}`);
    if (rptBody) {
      rptBody.innerHTML = `<div class="cd-rpt-card"><div class="cd-rpt-loading"><div class="spinner"></div><div class="cd-rpt-loading-text">Generating AI suitability report…</div></div></div>`;
    }

    try {
      const token = await getCachedSessionToken(() => getTokenRef.current());
      if (!token) {
        if (rptBody) {
          rptBody.innerHTML = `<div class="cd-rpt-card" style="padding:24px;text-align:center;color:#ef4444;font-size:13px">Authentication required. Please sign in.</div>`;
        }
        return;
      }
      const result = await aiApi.generateReport(token, { caseId, templateType });
      if (protoState) protoState.phase = 'generated';
      renderAiReportBody(idoc, caseId, result.data);
      void refreshAiHubFromApi(idoc);
      const freshTl = await casesApi.timeline(token, caseId).catch(() => null);
      if (freshTl) {
        queryClient.setQueryData(['cases', caseId, 'timeline'], freshTl);
        renderTimelineTrack(idoc, freshTl.data);
      }
    } catch (err) {
      if (rptBody) {
        const message = isApiErrorCode(err, API_ERROR_CODES.PLAN_LIMIT_EXCEEDED)
          ? 'AI Reports require a Professional or Enterprise plan.'
          : formatApiError(err, { fallback: 'Failed to generate report. Please try again.' });
        rptBody.innerHTML = `<div class="cd-rpt-card" style="padding:24px;text-align:center;color:#ef4444;font-size:13px">${message}</div>`;
      }
    }
  }

  function renderAiReportBody(idoc: Document, caseId: string, report: AiReport) {
    const body = idoc.getElementById(`cd-rpt-body-${caseId}`);
    if (!body) return;

    const sectionEntries = normalizeAiReportSections(report.sections);
    const isApproved = report.status === 'APPROVED' || report.status === 'FINALISED';
    const caseSnap = caseDetailRef.current[caseId];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const iwin = iframeRef.current?.contentWindow as any;
    const protoState = (iwin?.caseAiReportState?.[caseId] ?? {}) as {
      template?: string;
      notifyEmail?: boolean;
      notifySms?: boolean;
    };
    const activeTemplateKey =
      protoState.template ?? API_TPL_TO_PROTO[report.templateType] ?? 'remortgage';

    const escHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const escJs = (s: string) =>
      s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n');

    const product = {
      lender: caseSnap?.selectedLender ?? '',
      product: caseSnap?.selectedProduct ?? '',
      rate: caseSnap?.selectedRate != null ? `${caseSnap.selectedRate}%` : '',
      payment: caseSnap?.loanAmount != null ? `£${caseSnap.loanAmount.toLocaleString('en-GB')}` : '',
      notes: caseSnap?.adviserNotes ?? '',
    };

    const typeListHtml = CD_AI_TEMPLATES.filter((t) => !t.wide)
      .map(
        (t) =>
          `<div class="cd-rpt-type-item ${activeTemplateKey === t.key ? 'cd-rpt-type-item--active' : ''}" onclick="selectCaseReportTemplate('${escHtml(caseId)}', '${t.key}', null)">${escHtml(t.label)}</div>`,
      )
      .join('');

    const cachedCase = queryClient.getQueryData<ApiSuccessResponse<Case>>(['cases', caseId])?.data;
    const dataSourceChecks = [
      { label: 'Fact-Find Complete', checked: Boolean(cachedCase?.factFind?.completedAt) },
      { label: 'Loan & Property Recorded', checked: Boolean(caseSnap?.loanAmount && cachedCase?.propertyValue) },
      { label: 'Recommended product recorded', checked: Boolean(caseSnap?.selectedProduct || caseSnap?.selectedLender || cachedCase?.productsConsidered?.some((p) => p.isSelected)) },
      { label: 'Product selected', checked: Boolean(caseSnap?.selectedProduct || caseSnap?.selectedLender) },
      { label: 'Adviser notes recorded', checked: Boolean(caseSnap?.adviserNotes?.trim()) },
    ];
    const dsHtml = dataSourceChecks
      .map(
        (item) =>
          `<div class="cd-rpt-ds-row"><span class="cd-rpt-ds-label">${escHtml(item.label)}</span><input type="checkbox" class="cd-rpt-ds-check" ${item.checked ? 'checked' : ''} disabled aria-label="${escHtml(item.label)}"></div>`,
      )
      .join('');

    const sectionsHtml = sectionEntries
      .map((section, i) => {
        const open = i === 0 ? ' is-open' : '';
        const collapsed = i === 0 ? '' : ' collapsed';
        const title = section.title || SECTION_TITLES[section.id] || section.id;
        const bodyText = section.content;
        const flagLabel =
          section.complianceFlag === 'REVIEW_REQUIRED' ? '⚠ Review required' : '✓ Compliant';
        const regenBtn = isApproved
          ? ''
          : `<button type="button" class="cd-rpt-sec-btn cd-rpt-sec-btn--regen ko-ai-regen-btn" data-report-id="${escHtml(report.id)}" data-section-key="${escHtml(section.id)}" onclick="event.stopPropagation()">↻ Regenerate</button>`;
        const editBtn = `<button type="button" class="cd-rpt-sec-btn" onclick="event.stopPropagation();openEditor('${escJs(title)}', '${escJs(bodyText)}')">✎ Edit</button>`;
        return `<div class="cd-rpt-section${open}">
      <div class="cd-rpt-section-head" onclick="toggleCaseReportSection(this)">
        <span class="cd-rpt-section-title">${escHtml(title)}</span>
        <div class="cd-rpt-section-actions">
          <span class="cd-rpt-compliant">${flagLabel}</span>
          ${regenBtn}
          ${editBtn}
          <span class="cd-rpt-chevron">▼</span>
        </div>
      </div>
      <div class="cd-rpt-section-body${collapsed}">${escHtml(bodyText)}</div>
    </div>`;
      })
      .join('');

    const approveBtn = isApproved
      ? `<button type="button" class="cd-rpt-btn-approve" disabled style="opacity:0.5;cursor:default">✓ Report Approved</button>`
      : `<button type="button" class="cd-rpt-btn-approve ko-ai-approve-btn" data-report-id="${escHtml(report.id)}" data-case-id="${escHtml(caseId)}">✓ Approve and Finalise</button>`;

    const exportBtn = report.pdfUrl
      ? `<a href="${escHtml(report.pdfUrl)}" target="_blank" rel="noopener noreferrer" class="cd-rpt-btn-export" style="display:inline-flex;align-items:center;text-decoration:none">Download Final PDF</a>`
      : `<button type="button" class="cd-rpt-btn-export ko-ai-export-btn" data-report-id="${escHtml(report.id)}" data-case-id="${escHtml(caseId)}">Export Draft to PDF</button>`;

    body.innerHTML = `<div class="cd-rpt-generated">
    <div class="cd-rpt-sidebar">
      <div class="cd-rpt-side-panel cd-rpt-side-panel--types">
        <h4 class="cd-rpt-side-title">Report type</h4>
        ${typeListHtml}
      </div>
      <div class="cd-rpt-side-panel cd-rpt-side-panel--sources">
        <h4 class="cd-rpt-side-title">Data sources</h4>
        ${dsHtml}
        <div class="cd-rpt-notify">
          <div class="cd-rpt-notify-label">Notify client on approval</div>
          <label class="cd-rpt-notify-opt"><input type="checkbox" ${protoState.notifyEmail !== false ? 'checked' : ''} onchange="setCaseReportNotify('${escHtml(caseId)}', 'email', this.checked)"> Email suitability report</label>
          <label class="cd-rpt-notify-opt"><input type="checkbox" ${protoState.notifySms ? 'checked' : ''} onchange="setCaseReportNotify('${escHtml(caseId)}', 'sms', this.checked)"> SMS summary</label>
        </div>
      </div>
    </div>
    <div class="cd-rpt-main-col">
      <div class="cd-rpt-panel">
        <h3 class="cd-rpt-panel-title">Product selection record</h3>
        <div class="cd-rpt-product-grid">
          <div class="cd-rpt-field"><label>Selected lender</label><input type="text" value="${escHtml(product.lender)}" readonly></div>
          <div class="cd-rpt-field"><label>Product name</label><input type="text" value="${escHtml(product.product)}" readonly></div>
          <div class="cd-rpt-field"><label>Initial rate</label><input type="text" value="${escHtml(product.rate)}" readonly></div>
          <div class="cd-rpt-field"><label>Monthly payment</label><input type="text" value="${escHtml(product.payment)}" readonly></div>
        </div>
        <div class="cd-rpt-field"><label>Adviser research notes</label><textarea readonly>${escHtml(product.notes)}</textarea></div>
      </div>
      <div class="cd-rpt-panel">
        <div class="cd-rpt-ai-banner">
          <div class="cd-rpt-ai-banner-text">
            <p class="cd-rpt-ai-banner-title">Your AI report</p>
            <p class="cd-rpt-ai-banner-sub">Model Instance: Gemini 1.5 Flash (Pay-per-case credits offset)</p>
          </div>
          <img src="/marketing/258726584_9c50a840-de4e-4d0e-b4d3-3d10c7e73295%201%20(1).png" class="cd-rpt-ai-banner-img" alt="AI Report">
        </div>
        <div id="cd-rpt-sections-${escHtml(caseId)}">${sectionsHtml}</div>
      </div>
      <div class="cd-rpt-footer">
        <div class="cd-rpt-footer-actions">
          ${approveBtn}
          ${exportBtn}
        </div>
        <div class="cd-rpt-footer-msg">
          <input type="text" class="cd-rpt-footer-input" placeholder="Send a message to the client" aria-label="Message to client">
          <button type="button" class="cd-rpt-footer-send" onclick="switchMsgThread('${escHtml(caseId)}')">
            <svg viewBox="0 0 16 16" fill="none" width="16" height="16"><path d="M3 4h10v7H5l-2 2V4Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>
            Send Message
          </button>
        </div>
      </div>
    </div>
  </div>`;
  }

  const iframeLoading = !iframeSrc;
  // Show the iframe as soon as src is set — don't wait for onLoad on a large HTML document.
  const iframeVisible = Boolean(iframeSrc);

  return (
    <div
      className={`flex w-full flex-col bg-brand-bg lg:flex-row ${
        iframeViewportLocked ? 'h-dvh max-h-dvh overflow-hidden' : 'min-h-dvh'
      }`}
    >
      {importClientsOpen && isAdmin && (
        <ImportClientsModal
          open={importClientsOpen}
          existingEmails={clientsDataRef.current.map((client) => client.email).filter((email) => Boolean(email && email.trim()))}
          onClose={() => setImportClientsOpen(false)}
          onImported={(created) => {
            if (created.length === 0) {
              softInvalidateDashboardLists(queryClient);
              return;
            }
            applyImportedClientsToCache(queryClient, created);
            pendingCreatedClientsRef.current = [
              ...created,
              ...pendingCreatedClientsRef.current.filter(
                (client) => !created.some((row) => row.id === client.id),
              ),
            ];
            const nextClients = [
              ...created,
              ...clientsDataRef.current.filter(
                (client) => !created.some((row) => row.id === client.id),
              ),
            ];
            clientsDataRef.current = nextClients;
            persistLiveListsSnapshot(
              nextClients,
              casesDataRef.current,
              advisersDataRef.current,
            );
            postClientsSync(nextClients);
            softInvalidateDashboardLists(queryClient);
          }}
        />
      )}
      {editClientId && isAdmin && (
        <EditClientModal
          clientId={editClientId}
          initialClient={clientsDataRef.current.find((client) => client.id === editClientId)}
          advisers={advisersDataRef.current}
          onClose={() => setEditClientId(null)}
          onSaved={(updated) => {
            applyUpdatedClientToCache(queryClient, updated);
            const nextClients = clientsDataRef.current.map((client) =>
              client.id === updated.id ? { ...client, ...updated } : client,
            );
            clientsDataRef.current = nextClients;
            persistLiveListsSnapshot(
              nextClients,
              casesDataRef.current,
              advisersDataRef.current,
            );
            postClientsSync(nextClients);
            softInvalidateDashboardLists(queryClient);
          }}
        />
      )}
      {feedbackClientId ? (
        <ClientFeedbackModal
          clientId={feedbackClientId}
          clientName={(() => {
            const client = clientsDataRef.current.find((row) => row.id === feedbackClientId);
            if (!client) return undefined;
            if (client.clientType === 'COMPANY') return client.companyName || client.firstName;
            return [client.firstName, client.lastName].filter(Boolean).join(' ');
          })()}
          onClose={() => setFeedbackClientId(null)}
          onOpenCase={(caseId) => {
            setFeedbackClientId(null);
            selectTab('cases');
            void (async () => {
              try {
                const token = await getCachedSessionToken(getToken);
                if (!token) return;
                const res = await casesApi.get(token, caseId);
                pushOpenCaseDetail(res.data);
              } catch {
                // Keep feedback closed; case open failures surface on next Cases visit.
              }
            })();
          }}
        />
      ) : null}
      {uploadModal && (
        <IframeUploadModal
          caseId={uploadModal.caseId || null}
          onClose={() => setUploadModal(null)}
          onUploaded={async (doc) => {
            const activeCaseId = doc.caseId || uploadModal?.caseId;
            if (!activeCaseId) return;
            try {
              const token = await getCachedSessionToken(getToken);
              if (!token) return;
              const fresh = await documentsApi.list(token, { caseId: activeCaseId, page: 1, perPage: 100 });
              const freshCase = await casesApi.get(token, activeCaseId).catch(() => null);
              if (freshCase?.data) queryClient.setQueryData(['cases', activeCaseId], freshCase);
              const idoc = iframeRef.current?.contentDocument;
              if (idoc) {
                renderDocsTable(idoc, fresh.data, activeCaseId);
                paintOutstandingRequests(
                  idoc,
                  activeCaseId,
                  freshCase?.data?.infoRequests?.map((item) => item.documentType || 'document'),
                );
              }
            } catch {
              // Non-critical — table will refresh on next case open.
            }
          }}
        />
      )}
      {logoutConfirmOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl">
            <div className="border-b border-gray-100 px-6 py-4">
              <h2 className="text-sm font-bold text-gray-900">Log out?</h2>
            </div>
            <div className="px-6 py-5">
              <p className="text-sm text-gray-600">
                You will be signed out of KO Platform on this device. Any unsaved work in open forms may be lost.
              </p>
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4">
              <button
                type="button"
                onClick={() => setLogoutConfirmOpen(false)}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setLogoutConfirmOpen(false);
                  void handleProfileLogout();
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── Mobile top bar (logo only, visible below lg) ──────────────────── */}
      <div className="sticky top-0 z-30 flex items-center border-b border-[#E4E4E4] bg-white px-4 py-3 lg:hidden">
        <Link href="/" className="flex cursor-pointer items-center gap-2" aria-label="Go to home">
          <div className="rounded-md bg-brand-teal p-1.5">
            <Building2 className="h-5 w-5 text-white" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-brand-teal">KO Platform</span>
        </Link>
      </div>

        <aside
          className="hidden w-full shrink-0 flex-col border-b border-[#E4E4E4] bg-white py-[27px] pr-[14px] pl-[14px] lg:flex lg:sticky lg:top-0 lg:h-dvh lg:w-[254px] lg:self-start lg:border-r lg:border-b-0"
          aria-label="Demo navigation"
        >
          <Link href={homeHref} className="flex shrink-0 cursor-pointer items-center gap-2 text-left" aria-label="Go to home">
            <div className="rounded-md bg-brand-teal p-1.5">
              <Building2 className="h-5 w-5 text-white" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-brand-teal">KO Platform</span>
          </Link>

          <nav className="mt-10 flex w-full flex-col items-start gap-[19px] self-stretch">
            {sidebarNavItems.map((item) => {
              const isActive = activeTab === item.id;
              const Icon = 'icon' in item ? item.icon : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-label={
                    item.id === 'messages' && notifUnread > 0
                      ? `Messages, ${notifUnread} unread`
                      : undefined
                  }
                  className={`flex w-full items-center gap-2 self-stretch rounded-[32px] px-[14px] py-[6px] text-left text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'border border-[#00B8D9] bg-[#E9FCFF] text-[#061F18]'
                      : 'border border-transparent bg-white text-[#061F18] hover:bg-[#fafafa]'
                  }`}
                >
                  <span
                    className={`flex shrink-0 items-center gap-2 rounded-[34px] p-2 ${
                      isActive ? 'bg-[rgba(255,255,255,0.95)]' : 'bg-[rgba(242,242,242,0.95)]'
                    }`}
                  >
                    {'iconUrl' in item ? (
                      <img src={item.iconUrl} alt="" width={24} height={24} className="h-6 w-6 shrink-0" />
                    ) : Icon ? (
                      <Icon
                        className="h-6 w-6 shrink-0"
                        style={{ color: isActive ? '#00B8D9' : '#535e5b' }}
                        aria-hidden
                      />
                    ) : null}
                  </span>
                  <span>{item.label}</span>
                  {item.id === 'messages' && notifUnread > 0 ? (
                    <span
                      className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-none text-white"
                      aria-hidden
                    >
                      {notifUnread > 99 ? '99+' : notifUnread}
                    </span>
                  ) : item.badge ? (
                    <span className="ml-auto rounded-full bg-brand-teal-700 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
                      {item.badge}
                    </span>
                  ) : null}
                  {isPersonalDashboard && item.id === 'messages' && !hasMessages && (
                    <span className="ml-auto text-xs text-[#71717a]" aria-label="Upgrade required">🔒</span>
                  )}
                  {isPersonalDashboard && item.id === 'ai' && !hasAiReports && (
                    <span className="ml-auto text-xs text-[#71717a]" aria-label="Upgrade required">🔒</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mt-auto flex w-full flex-col gap-3 pt-8">
            <div
              className="rounded-2xl p-3.5"
              style={
                currentPlanLabel === 'Professional'
                  ? {
                      border: '1px solid #EEC25A',
                      background: 'linear-gradient(207deg, #FEE3A5 -9.75%, #FFF 38.67%)',
                    }
                  : currentPlanLabel === 'Enterprise'
                    ? {
                        border: '1px solid #D9F3FF',
                        background: 'linear-gradient(207deg, #B8E8FD -9.75%, #FFF 38.67%)',
                      }
                    : {
                        border: '1px solid #A19BBF',
                        background: 'linear-gradient(207deg, #E9ECFF -9.75%, #FFF 38.67%)',
                      }
              }
            >
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/90 text-[#A1A1AA] shadow-sm">
                  <Briefcase className="h-3.5 w-3.5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-medium leading-none text-[#A1A1AA]">Current plan</p>
                  <p className="mt-1 text-[13px] font-bold leading-tight text-[#061F18]">{currentPlanLabel}</p>
                </div>
              </div>
              {showPlanUpgrade ? (
                <>
                  <p className="mt-3 text-[11px] leading-snug text-[#71717A]">
                    Upgrade to Professional to get exclusive features
                  </p>
                  <button
                    type="button"
                    onClick={openBillingSettings}
                    className="mt-3 flex w-full items-center justify-center rounded-xl bg-[#F3E5D0] px-3 py-2.5 text-[12px] font-semibold text-[#5C3D1E] transition-colors hover:bg-[#EED9BD]"
                  >
                    Upgrade to pro
                  </button>
                </>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => selectTab('settings')}
              className="flex w-full items-center gap-2.5 rounded-2xl border border-[#E4E4E4] bg-white p-2.5 text-left transition-colors hover:bg-[#FAFAFA]"
              aria-label="Open settings"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E4E4E4] bg-[#F4F4F5] text-[13px] font-bold text-[#061F18]">
                {profileInitial}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-tight text-[#061F18]">
                  {displayName}
                </span>
                {sidebarUserEmail ? (
                  <span className="mt-0.5 block truncate text-[11px] leading-tight text-[#A1A1AA]">
                    {sidebarUserEmail}
                  </span>
                ) : null}
              </span>
            </button>
          </div>
        </aside>

        <section className={`min-w-0 flex-1 ${iframeViewportLocked ? 'min-h-0 overflow-hidden' : ''}`}>
          <div
            className={`mx-auto w-full max-w-7xl px-0 pt-0 lg:px-6 lg:pt-6 ${
              iframeViewportLocked ? 'pb-0 lg:pb-0 h-full min-h-0' : 'pb-24 lg:pb-10'
            }`}
          >
          {/* Notification bell + profile header row */}
          <div className="relative mb-2 flex justify-end px-4 pt-4 lg:px-0 lg:pt-0">
          <div className="flex items-center gap-2">
          <div ref={notifRef} className="relative z-30">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((o) => !o);
              }}
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white shadow-sm transition-colors hover:bg-gray-50"
              aria-label={notifUnread > 0 ? `Notifications, ${notifUnread} unread` : 'Notifications'}
              aria-expanded={notifOpen}
            >
              <Bell className="h-5 w-5 text-gray-600" />
              {notifUnread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-0.5 text-[10px] font-bold leading-none text-white">
                  {notifUnread > 99 ? '99+' : notifUnread}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-[300px] overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl">
                <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                  <span className="text-sm font-semibold text-gray-900">Messages</span>
                  <button
                    type="button"
                    onClick={() => void handleMarkAllNotifsRead()}
                    disabled={notifUnread === 0 || markingNotifsRead || markingAllNotifs}
                    className="text-xs text-brand-teal hover:underline disabled:cursor-default disabled:opacity-40 disabled:no-underline"
                  >
                    Mark all as read
                  </button>
                </div>
                <ul className="max-h-[320px] divide-y divide-gray-50 overflow-y-auto">
                  {notificationItems.length === 0 ? (
                    <li className="px-4 py-6 text-center text-xs text-gray-400">
                      {isPersonalDashboard && !hasMessages
                        ? 'Messaging is not on your plan'
                        : 'No unread messages'}
                    </li>
                  ) : (
                    notificationItems.map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => void handleNotifItemClick(n)}
                          className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50"
                        >
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{ backgroundColor: n.color }}
                          >
                            {n.initials}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-gray-900">{n.name}</span>
                              <span className="shrink-0 text-[10px] text-gray-400">{n.time}</span>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-gray-500">{n.preview}</p>
                          </div>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
                <div className="border-t border-gray-100 px-4 py-3 text-center">
                  <button
                    type="button"
                    onClick={() => { selectTab('messages'); setNotifOpen(false); }}
                    className="text-xs font-medium text-brand-teal hover:underline"
                  >
                    View all messages →
                  </button>
                </div>
              </div>
            )}
          </div>
          <div ref={profileRef} className="relative z-30">
            <button
              type="button"
              onClick={() => setProfileOpen((o) => !o)}
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-sm font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
              aria-label="Profile menu"
              aria-expanded={profileOpen}
            >
              {profileInitial}
            </button>

            {profileOpen && (
              <div className="absolute right-0 top-12 w-[200px] overflow-hidden rounded-2xl border border-gray-100 bg-white py-1 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    selectTab('settings');
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  <Settings className="h-4 w-4 shrink-0 text-gray-500" aria-hidden />
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    setLogoutConfirmOpen(true);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                >
                  <LogOut className="h-4 w-4 shrink-0" aria-hidden />
                  Log out
                </button>
              </div>
            )}
          </div>
          </div>
          </div>
          {/* ── Mobile: back button when on a Settings-nested tab ───────────── */}
          {(activeTab === 'ai' || activeTab === 'calculator' || activeTab === 'intelligence') && (
            <button
              type="button"
              onClick={() => selectTab('settings')}
              className="mb-4 flex items-center gap-1.5 px-4 text-sm font-medium text-brand-teal lg:hidden lg:px-0"
              aria-label="Back to Settings"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><polyline points="15 18 9 12 15 6" /></svg>
              Settings
            </button>
          )}

          {/* Keep Calculator/Settings/Intelligence mounted (hidden) after first open — avoids remount reload. */}
          {intelligenceMounted && (
            <div className={activeTab === 'intelligence' ? undefined : 'hidden'} aria-hidden={activeTab !== 'intelligence'}>
              <MortgageIntelligencePanel
                cases={intelligenceCases}
                casesLoading={intelligenceCasesLoading}
                initialCaseId={
                  activeTab === 'intelligence'
                    ? readLocationSearchParams(searchParams).get('caseId')
                    : null
                }
                onConsumedCaseId={() => {
                  const params = readLocationSearchParams(searchParams);
                  if (!params.has('caseId')) return;
                  params.delete('caseId');
                  writeTabHref(locationHref(pathname, params), 'intelligence', { replace: true });
                }}
              />
            </div>
          )}
          {calculatorMounted && (
            <div className={activeTab === 'calculator' ? undefined : 'hidden'} aria-hidden={activeTab !== 'calculator'}>
              <MortgageCalculators />
            </div>
          )}
          {settingsMounted && (
            <div className={activeTab === 'settings' ? undefined : 'hidden'} aria-hidden={activeTab !== 'settings'}>
              {/* ── Mobile: quick-access cards for non-nav tabs ──────────────── */}
              <div className="mb-5 grid grid-cols-2 gap-3 px-4 lg:hidden lg:px-0">
                <button
                  type="button"
                  onClick={() => selectTab('ai')}
                  className="flex items-center gap-3 rounded-xl border border-[#E4E4E4] bg-white px-4 py-3.5 text-left transition-colors hover:border-[#00B8D9] hover:bg-[#E9FCFF]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f0fafb]">
                    <img src="/assets/smart_toy.svg" alt="" width={20} height={20} className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-[#061F18]">AI Reports</p>
                    <p className="text-[11px] text-[#71717a]">Generate reports</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('calculator')}
                  className="flex items-center gap-3 rounded-xl border border-[#E4E4E4] bg-white px-4 py-3.5 text-left transition-colors hover:border-[#00B8D9] hover:bg-[#E9FCFF]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f0fafb]">
                    <CalculatorIcon className="h-5 w-5 text-[#535e5b]" aria-hidden />
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-[#061F18]">Calculator</p>
                    <p className="text-[11px] text-[#71717a]">Mortgage tools</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('intelligence')}
                  className="flex items-center gap-3 rounded-xl border border-[#E4E4E4] bg-white px-4 py-3.5 text-left transition-colors hover:border-[#00B8D9] hover:bg-[#E9FCFF]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f0fafb]">
                    <TrendingUp className="h-5 w-5 text-[#535e5b]" aria-hidden />
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-[#061F18]">Mortgage Intel</p>
                    <p className="text-[11px] text-[#71717a]">Market context</p>
                  </div>
                </button>
              </div>
              <div className="px-4 lg:px-0">
                <IntegrationsSettingsPanel embedded sectionRequest={settingsSectionRequest} />
              </div>
            </div>
          )}
          {/* Keep iframe mounted across Settings/Calculator so Overview does not reload. */}
          <div className={showEmbeddedPanel ? 'hidden' : 'relative'}>
              {iframeLoading && (
                <div
                  className="absolute inset-0 z-10 flex min-h-[min(70vh,560px)] flex-col items-center justify-center gap-4 rounded-lg border border-gray-100 bg-white/95 px-6 backdrop-blur-sm"
                  aria-busy="true"
                  aria-live="polite"
                >
                  <div className="h-9 w-9 animate-spin rounded-full border-2 border-brand-teal border-t-transparent" />
                  <p className="text-sm font-medium text-gray-600">
                    {isPersonalDashboard && displayName
                      ? `${timeGreeting()}, ${displayName} — loading your dashboard…`
                      : 'Loading live demo…'}
                  </p>
                  <div className="h-32 w-full max-w-md animate-pulse rounded-md bg-gray-100" />
                </div>
              )}
              {iframeSrc && (
                <iframe
                  key={isPersonalDashboard ? 'dashboard-live' : 'demo-shell'}
                  ref={iframeRef}
                  src={iframeSrc}
                  title="KO Platform Live Demo Prototype"
                  className={`block w-full border-0 transition-opacity duration-150 ${iframeVisible ? 'opacity-100' : 'opacity-0'} ${
                    iframeViewportLocked ? 'rounded-none lg:rounded-xl' : ''
                  }`}
                  style={{ height: `${frameHeight}px` }}
                  scrolling="no"
                  loading="eager"
                  onLoad={() => {
                    try {
                      const idoc = iframeRef.current?.contentDocument;
                      if (idoc) {
                        if (isPersonalDashboard) preparePersonalDashboardIframe(idoc);
                      }
                    } catch {
                      // same-origin expected
                    }

                    setIframeLoaded(true);

                    // Sync cached bootstrap data immediately — don't wait for effects/timeouts.
                    if (isPersonalDashboard) {
                      postPersonalGreeting();
                      syncLiveDataToIframe();
                      postOverviewStats();
                    }

                    window.setTimeout(() => {
                      if (isPersonalDashboard) {
                        // Re-sync in case refs updated between onLoad and this tick.
                        syncLiveDataToIframe();
                        postOverviewStats();
                        const idoc = iframeRef.current?.contentDocument;
                        if (idoc) {
                          const iwin = iframeRef.current?.contentWindow as Window & {
                            generateCaseReport?: (id: string) => void;
                          };
                          if (iwin) {
                            hookAiReportHandlers(iwin);
                            hookLiveFeatureHandlers(iwin);
                          }
                          if (hasMessagesRef.current) void refreshMessagesHubFromApi(idoc);
                          else renderMessagesHubPlanLocked(idoc);
                          void refreshAiHubFromApi(idoc);
                          void refreshLiveFeatureStores(idoc);
                        }
                      }
                    }, 0);

                    // ── Iframe augmentation (same-origin, direct DOM) ───────────────
                    // The parent runs in the same origin as the iframe, so we can
                    // manipulate the iframe's DOM directly — no injected scripts or
                    // postMessage roundtrips needed.
                    try {
                      const idoc = iframeRef.current?.contentDocument;
                      if (idoc) {
                        // ── Mobile messages styles — injected fresh on every load ──────
                        // Injecting here bypasses any browser cache on the static HTML.
                        const mobileStyle = idoc.createElement('style');
                        mobileStyle.id = 'ko-mobile-msg-styles';
                        mobileStyle.textContent = [
                          '.msg-hub-thread-back{display:none;width:36px;height:36px;align-items:center;justify-content:center;border:none;background:transparent;cursor:pointer;color:#18181b;padding:0;flex-shrink:0;border-radius:8px}',
                          '.msg-hub-thread-back:hover{background:#f4f4f5}',
                          '.msg-hub-thread-hd-av{display:none;width:40px;height:40px;border-radius:50%;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;flex-shrink:0}',
                          '@media(max-width:700px){',
                          '.msg-hub-stats{grid-template-columns:repeat(2,1fr)!important}',
                          '.msg-hub-thread-col{position:fixed!important;inset:0!important;z-index:200!important;width:100%!important;border-left:none!important;overflow:hidden!important}',
                          '.msg-hub-thread-hd{align-items:center!important;gap:12px!important}',
                          '.msg-hub-thread-back{display:flex!important}',
                          '.msg-hub-thread-close{display:none!important}',
                          '.msg-hub-thread-hd-av{display:flex!important}',
                          '.msg-hub-thread-name{font-size:16px!important;font-weight:700!important}',
                          '.msg-hub-bbl{max-width:78%!important}',
                          '.msg-hub-composer-input{border-radius:999px!important;padding:11px 18px!important}',
                          '.msg-hub-composer-send{width:42px!important;height:42px!important;border-radius:50%!important;padding:0!important;justify-content:center!important}',
                          '.msg-hub-send-text{display:none!important}',
                          '}',
                        ].join('');
                        idoc.head.appendChild(mobileStyle);

                        const iwinOverview = idoc.defaultView as Window & {
                          koRefreshOverviewMobilePipeline?: () => void;
                        };
                        iwinOverview?.koRefreshOverviewMobilePipeline?.();

                        idoc.addEventListener('click', async (e: MouseEvent) => {
                          const target = e.target as HTMLElement;

                          // ── Messages: case-detail composer send ─────────────────
                          // Prefer wireMessageComposer (data-ko-wired); skip duplicate path.
                          const caseSendBtn = target.closest('.cd-msg-composer-btn--send') as HTMLElement | null;
                          if (caseSendBtn) {
                            if (caseSendBtn.getAttribute('data-ko-wired') === '1') return;
                            e.preventDefault();
                            e.stopPropagation();
                            e.stopImmediatePropagation();
                            if (!hasMessagesRef.current) {
                              window.alert('Messages require a Professional or Enterprise plan.');
                              return;
                            }
                            const casePanel = caseSendBtn.closest('[id^="caseview-msgs-"]') as HTMLElement | null;
                            const input = casePanel?.querySelector<HTMLInputElement>('.cd-msg-composer-input');
                            const caseId = casePanel?.id.replace('caseview-msgs-', '') ?? activeCaseIdRef.current;
                            const body = input?.value.trim() ?? '';
                            if (!caseId || !body) return;
                            if (input) input.value = '';
                            const threadKey = threadKeyForCase(caseId);
                            const pendingId = `optimistic-${crypto.randomUUID()}`;
                            addOptimisticMessage(threadKey, {
                              id: pendingId,
                              orgId: '',
                              body,
                              channel: 'IN_APP',
                              direction: 'OUTBOUND',
                              sourceType: 'CASE_UPDATE',
                              isRead: false,
                              createdAt: new Date().toISOString(),
                              caseId,
                            });
                            renderMessagesThread(idoc, caseId);
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) {
                                dropOptimisticMessage(threadKey, pendingId);
                                renderMessagesThread(idoc, caseId);
                                window.alert('Authentication required. Please sign in and try again.');
                                return;
                              }
                              const result = await messagesApi.send(token, {
                                body,
                                caseId,
                                sourceType: 'CASE_UPDATE',
                              });
                              notifyDeliveryIssues(result.meta);
                              if (result.data) confirmOptimisticMessage(threadKey, pendingId, result.data);
                              else dropOptimisticMessage(threadKey, pendingId);
                              renderMessagesThread(idoc, caseId);
                              void refreshMessagesHubFromApi(idoc);
                            } catch (err) {
                              dropOptimisticMessage(threadKey, pendingId);
                              renderMessagesThread(idoc, caseId);
                              window.alert(formatMessageSendError(err));
                            }
                            return;
                          }

                          // ── Messages hub tab: thread reply send ─────────────────
                          const hubSendBtn = target.closest('.msg-send-btn') as HTMLElement | null;
                          if (hubSendBtn) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.stopImmediatePropagation();
                            const inputArea = hubSendBtn.closest('.msg-input-area') as HTMLElement | null;
                            const input = inputArea?.querySelector<HTMLTextAreaElement>('.msg-input');
                            const body = input?.value.trim() ?? '';
                            if (!body) return;
                            if (input) input.value = '';
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) {
                                window.alert('Authentication required. Please sign in and try again.');
                                return;
                              }
                              const result = await messagesApi.send(token, {
                                body,
                                caseId: activeCaseIdRef.current || undefined,
                                sourceType: 'SYSTEM',
                              });
                              notifyDeliveryIssues(result.meta);
                              const threadBody = idoc.querySelector<HTMLElement>('#msg-thread-area .msg-thread-body');
                              if (threadBody) {
                                const now = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
                                const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                                const row = idoc.createElement('div');
                                row.className = 'msg-bubble-wrap outbound';
                                row.innerHTML = `<div class="msg-avatar-sm" style="background:var(--teal-100);color:var(--teal-800)">ME</div><div><div class="msg-bubble outbound">${esc(body)}</div><div class="msg-bubble-time">${now}</div></div>`;
                                threadBody.appendChild(row);
                                threadBody.scrollTop = threadBody.scrollHeight;
                              }
                            } catch (err) {
                              window.alert(formatMessageSendError(err));
                            }
                            return;
                          }

                          const liveHubRow = target.closest('.ko-msg-hub-row') as HTMLElement | null;
                          if (liveHubRow) {
                            e.preventDefault();
                            e.stopPropagation();
                            const threadKey = liveHubRow.getAttribute('data-thread-key');
                            if (!threadKey) return;
                            renderHubThreadPanel(idoc, threadKey);
                            const threadMsgs = hubMessagesRef.current[threadKey] ?? [];
                            const unreadIds = threadMsgs
                              .filter(
                                (m) =>
                                  !m.isRead &&
                                  (m.direction === 'INBOUND' || m.direction === 'SYSTEM'),
                              )
                              .map((m) => m.id);
                            if (unreadIds.length) {
                              applyMessagesReadToCache(queryClient, unreadIds);
                              for (const msg of threadMsgs) {
                                if (unreadIds.includes(msg.id)) msg.isRead = true;
                              }
                              try {
                                const token = await getCachedSessionToken(() => getTokenRef.current());
                                if (token) {
                                  await Promise.allSettled(
                                    unreadIds.map((id) => messagesApi.markRead(token, id)),
                                  );
                                }
                              } finally {
                                void queryClient.invalidateQueries({ queryKey: ['messages'] });
                                await refreshMessagesHubFromApi(idoc);
                              }
                            }
                            return;
                          }

                          const hubComposerSend = target.closest('.msg-hub-composer-send') as HTMLElement | null;
                          if (hubComposerSend) {
                            e.preventDefault();
                            e.stopPropagation();
                            const threadKey = hubComposerSend.getAttribute('data-thread-key');
                            if (!threadKey) return;
                            const input = idoc.querySelector<HTMLInputElement>(`.msg-hub-composer-input[data-thread-key="${threadKey}"]`);
                            const body = input?.value.trim() ?? '';
                            if (!body) return;
                            if (input) input.value = '';
                            const threadMsgs = hubMessagesRef.current[threadKey] ?? [];
                            const caseId = threadMsgs.find((m) => m.caseId)?.caseId;
                            const pendingId = `optimistic-${crypto.randomUUID()}`;
                            addOptimisticMessage(threadKey, {
                              id: pendingId,
                              orgId: '',
                              body,
                              channel: 'IN_APP',
                              direction: 'OUTBOUND',
                              sourceType: 'CASE_UPDATE',
                              isRead: false,
                              createdAt: new Date().toISOString(),
                              caseId: caseId ?? undefined,
                              clientId: threadMsgs[0]?.clientId,
                            });
                            // Ensure hub meta exists for render.
                            if (!hubMetaRef.current[threadKey] && caseId) {
                              const c = casesDataRef.current.find((k) => k.id === caseId);
                              hubMetaRef.current[threadKey] = {
                                name: c?.client
                                  ? `${c.client.firstName} ${c.client.lastName}`
                                  : 'Client conversation',
                                caseRef: c?.referenceNumber ?? '—',
                                caseSub: c?.type?.replace(/_/g, ' ') ?? 'General',
                                stage: c?.stage?.replace(/_/g, ' ') ?? 'Enquiry',
                                type: 'client',
                              };
                            }
                            renderHubThreadPanel(idoc, threadKey);
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) {
                                dropOptimisticMessage(threadKey, pendingId);
                                renderHubThreadPanel(idoc, threadKey);
                                return;
                              }
                              const result = await messagesApi.send(token, {
                                body,
                                caseId: caseId ?? undefined,
                                sourceType: 'CASE_UPDATE',
                              });
                              notifyDeliveryIssues(result.meta);
                              if (result.data) confirmOptimisticMessage(threadKey, pendingId, result.data);
                              else dropOptimisticMessage(threadKey, pendingId);
                              renderHubThreadPanel(idoc, threadKey);
                              void refreshMessagesHubFromApi(idoc);
                            } catch (err) {
                              dropOptimisticMessage(threadKey, pendingId);
                              renderHubThreadPanel(idoc, threadKey);
                              window.alert(formatMessageSendError(err));
                            }
                            return;
                          }

                          const closeHub = target.closest('.msg-hub-thread-close, .msg-hub-thread-back') as HTMLElement | null;
                          if (closeHub) {
                            const panel = idoc.getElementById('msg-hub-thread');
                            if (panel) {
                              panel.style.display = 'none';
                              panel.innerHTML = '';
                            }
                            return;
                          }

                          // ── Upload + button ──────────────────────────────────
                          if (target.closest('.cd-docs-upload')) {
                            const detailRoot = idoc.getElementById('case-detail-content');
                            let caseId = '';
                            if (detailRoot) {
                              const visible = detailRoot.querySelector('[id^="caseview-"]');
                              if (visible) {
                                const match = visible.id.match(/^caseview-[^-]+-(.+)$/);
                                if (match) caseId = match[1];
                              }
                            }
                            setUploadModal({ caseId });
                            return;
                          }

                          // ── AI: Regenerate section button ────────────────────
                          const regenBtn = target.closest('.ko-ai-regen-btn') as HTMLElement | null;
                          if (regenBtn) {
                            e.preventDefault();
                            e.stopPropagation();
                            const reportId = regenBtn.getAttribute('data-report-id');
                            const sectionKey = regenBtn.getAttribute('data-section-key');
                            if (!reportId || !sectionKey) return;
                            const origText = regenBtn.textContent ?? '↻ Regenerate';
                            regenBtn.textContent = '↻ Regenerating…';
                            regenBtn.setAttribute('disabled', 'true');
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) return;
                              const result = await aiApi.regenerateSection(token, {
                                reportId,
                                sectionId: sectionKey,
                              });
                              // Patch only that section's body text in the DOM.
                              const sectionBodyEl = regenBtn.closest('.cd-rpt-section')?.querySelector('.cd-rpt-section-body');
                              const updated = normalizeAiReportSections(result.data.sections).find(
                                (s) => s.id === sectionKey,
                              );
                              const newContent = updated?.content ?? '';
                              if (sectionBodyEl) sectionBodyEl.textContent = newContent;
                              const flagEl = regenBtn.closest('.cd-rpt-section')?.querySelector('.cd-rpt-compliant');
                              if (flagEl && updated?.complianceFlag === 'REVIEW_REQUIRED') {
                                flagEl.textContent = '⚠ Review required';
                              }
                            } catch {
                              // Silently restore on error.
                            } finally {
                              regenBtn.textContent = origText;
                              regenBtn.removeAttribute('disabled');
                            }
                          }

                          // ── AI: Approve & Finalise button ────────────────────
                          const approveBtn = target.closest('.ko-ai-approve-btn') as HTMLElement | null;
                          if (approveBtn) {
                            e.preventDefault();
                            e.stopPropagation();
                            const reportId = approveBtn.getAttribute('data-report-id');
                            const caseId = approveBtn.getAttribute('data-case-id') || activeCaseIdRef.current;
                            if (!reportId || !caseId) return;
                            approveBtn.textContent = 'Approving…';
                            approveBtn.setAttribute('disabled', 'true');
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) return;
                              const result = await aiApi.approveReport(token, reportId);
                              renderAiReportBody(idoc, caseId, result.data);
                              void refreshAiHubFromApi(idoc);
                              // Update timeline to show the approval event.
                              const freshTl = await casesApi.timeline(token, caseId).catch(() => null);
                              if (freshTl) {
                                queryClient.setQueryData(['cases', caseId, 'timeline'], freshTl);
                                renderTimelineTrack(idoc, freshTl.data);
                              }
                            } catch {
                              approveBtn.textContent = '✓ Approve and Finalise';
                              approveBtn.removeAttribute('disabled');
                            }
                          }

                          // ── AI: Export Draft to PDF ─────────────────────────
                          const exportBtnEl = target.closest('.ko-ai-export-btn') as HTMLElement | null;
                          if (exportBtnEl) {
                            e.preventDefault();
                            e.stopPropagation();
                            const reportId = exportBtnEl.getAttribute('data-report-id');
                            if (!reportId) return;
                            const origText = exportBtnEl.textContent ?? 'Export Draft to PDF';
                            exportBtnEl.textContent = 'Generating PDF…';
                            exportBtnEl.setAttribute('disabled', 'true');
                            try {
                              const token = await getCachedSessionToken(() => getTokenRef.current());
                              if (!token) {
                                exportBtnEl.textContent = origText;
                                exportBtnEl.removeAttribute('disabled');
                                return;
                              }
                              await aiApi.exportDraftPdf(token, reportId);
                            } catch {
                              // Restore label; user can retry.
                            } finally {
                              exportBtnEl.textContent = origText;
                              exportBtnEl.removeAttribute('disabled');
                            }
                          }
                        }, true);
                        idoc.addEventListener('keydown', (e: KeyboardEvent) => {
                          if (e.key !== 'Enter' || e.shiftKey) return;
                          const targetEl = e.target as HTMLElement | null;
                          if (!targetEl) return;
                          const msgInput = targetEl.closest('.cd-msg-composer-input');
                          if (msgInput) {
                            e.preventDefault();
                            const send = idoc.querySelector<HTMLElement>('.cd-msg-composer-btn--send');
                            send?.click();
                            return;
                          }
                          const hubInput = targetEl.closest('.msg-input');
                          if (hubInput) {
                            e.preventDefault();
                            const send = idoc.querySelector<HTMLElement>('.msg-send-btn');
                            send?.click();
                          }
                        }, true);
                      }
                    } catch {
                      // Guard — should never fire for same-origin iframes.
                    }
                  }}
                />
              )}
          </div>
          </div>
        </section>

      {/* ── Mobile bottom navigation bar ─────────────────────────────────── */}
      <nav
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-[#E4E4E4] bg-white lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Mobile navigation"
      >
        <div className="flex items-stretch">
          {mobileNavItems.map((item) => {
            // AI Reports and Calculator are nested under Settings on mobile.
            const mobileActive =
              activeTab === 'ai' || activeTab === 'calculator' || activeTab === 'intelligence'
                ? 'settings'
                : activeTab;
            const isActive = mobileActive === item.id;
            const Icon = 'icon' in item ? item.icon : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={
                  item.id === 'messages' && notifUnread > 0
                    ? `Messages, ${notifUnread} unread`
                    : undefined
                }
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors ${
                  isActive ? 'text-[#00B8D9]' : 'text-[#71717a]'
                }`}
              >
                {'iconUrl' in item ? (
                  <span className="relative">
                    <img
                      src={item.iconUrl}
                      alt=""
                      width={22}
                      height={22}
                      className="h-[22px] w-[22px]"
                      style={isActive ? { filter: MOBILE_ICON_ACTIVE_FILTER } : undefined}
                    />
                    {item.id === 'messages' && notifUnread > 0 ? (
                      <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold leading-none text-white" aria-hidden>
                        {notifUnread > 9 ? '9+' : notifUnread}
                      </span>
                    ) : null}
                  </span>
                ) : Icon ? (
                  <Icon
                    className="h-[22px] w-[22px]"
                    style={{ color: isActive ? '#00B8D9' : '#71717a' }}
                    aria-hidden
                  />
                ) : null}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
