'use client';

import { X } from 'lucide-react';
import { ClientFeedbackPanel } from '@/components/dashboard/clients/client-feedback-panel';

type Props = {
  clientId: string;
  clientName?: string;
  onClose: () => void;
  onOpenCase?: (caseId: string) => void;
};

/** Read-only client Feedback panel for advisers (and admins) — PRD-28 FR-1. */
export function ClientFeedbackModal({ clientId, clientName, onClose, onOpenCase }: Props) {
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="client-feedback-title"
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-[#F7F8FA] shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] bg-white px-5 py-4">
          <div>
            <h2 id="client-feedback-title" className="font-heading text-lg font-bold text-ink">
              Client Feedback
            </h2>
            <p className="mt-0.5 text-sm text-[#5b665f]">
              {clientName ? `${clientName} · ` : ''}
              Survey responses against this account
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#71717A] hover:bg-[#F4F4F5] hover:text-ink"
            aria-label="Close feedback panel"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 sm:p-5">
          <ClientFeedbackPanel clientId={clientId} onOpenCase={onOpenCase} />
        </div>
      </div>
    </div>
  );
}
