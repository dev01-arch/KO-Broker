'use client';

import { useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useSendCaseSurvey, useClientSurveys } from '@/hooks/use-surveys';
import { formatApiError } from '@/lib/api/client';
import type { CaseSurveySummary } from '@/lib/survey/survey-read';
import {
  COMMUNICATION_QUESTIONS,
  EXPERIENCE_QUESTIONS,
  TEXT_QUESTIONS,
  YES_NO_QUESTIONS,
} from '@/lib/survey/feedback-survey';

type Props = {
  clientId: string;
  /** When true, hide the header chrome (used inside Edit Client). */
  compact?: boolean;
  /** Optional: jump to a case after "View response" / linked case. */
  onOpenCase?: (caseId: string) => void;
};

function formatDay(iso: string | null | undefined) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function formatScore(score: number | null | undefined) {
  if (score == null || Number.isNaN(score)) return '—';
  // Stored as 1–3 average of rating answers — show on that scale.
  return `${score.toFixed(1)} / 3`;
}

const QUESTION_LABELS: Record<string, string> = Object.fromEntries(
  [
    ...EXPERIENCE_QUESTIONS,
    ...COMMUNICATION_QUESTIONS,
    ...YES_NO_QUESTIONS,
    ...TEXT_QUESTIONS,
  ].map((q) => [q.id, q.label]),
);

function answerRows(survey: CaseSurveySummary) {
  const answers = survey.answers ?? {};
  return Object.entries(answers)
    .filter(([id]) => id in QUESTION_LABELS)
    .map(([id, value]) => ({
      id,
      label: QUESTION_LABELS[id] ?? id,
      value,
      isLow: value === 'Below expectation' || value === 'No',
    }));
}

export function ClientFeedbackPanel({ clientId, compact = false, onOpenCase }: Props) {
  const { data, isLoading, isError, error, refetch, isFetching } = useClientSurveys(clientId, true);
  const sendSurvey = useSendCaseSurvey();

  const payload = data?.data;
  const latest = payload?.latestSurvey ?? null;
  const canResend = Boolean(payload?.client.canResend ?? latest?.canResend);
  const resendCaseId =
    latest?.caseId ??
    payload?.surveys.find((s) => s.status !== 'Submitted')?.caseId ??
    payload?.surveys[0]?.caseId ??
    null;
  const below = Boolean(latest?.belowExpected);
  const rows = latest ? answerRows(latest) : [];
  const lowRows = rows.filter((row) => row.isLow);
  const [showFullResponse, setShowFullResponse] = useState(false);

  useEffect(() => {
    setShowFullResponse(false);
  }, [clientId, latest?.caseId, latest?.submittedAt]);

  return (
    <article
      aria-label="Client Feedback Panel"
      className={
        compact
          ? 'rounded-2xl border border-[rgba(13,31,26,0.09)] bg-white p-5'
          : 'rounded-2xl border border-[rgba(13,31,26,0.09)] bg-white p-5 shadow-sm sm:p-6'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {!compact ? (
            <>
              <h2 className="font-heading text-[17px] font-bold text-[#18181B]">Client Feedback</h2>
              <p className="mt-0.5 max-w-[62ch] text-[13px] text-[#52525B]">
                Survey responses logged against this client account. No need to open the case or
                download a <code className="font-mono text-[12px]">.txt</code> file.
              </p>
            </>
          ) : (
            <>
              <h3 className="font-heading text-[15px] font-bold text-[#18181B]">Client Feedback</h3>
              <p className="mt-0.5 text-xs text-[#71717A]">
                Latest survey response for this account (PRD-28).
              </p>
            </>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <button
            type="button"
            disabled={!canResend || !resendCaseId || sendSurvey.isPending}
            onClick={() => {
              if (!resendCaseId) return;
              sendSurvey.mutate(resendCaseId, { onSuccess: () => void refetch() });
            }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border border-[#E4E4E7] bg-white px-3.5 text-[13px] font-semibold text-[#18181B] disabled:cursor-not-allowed disabled:bg-[#F4F4F5] disabled:text-[#A1A1AA]"
          >
            {sendSurvey.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            {latest?.status === 'Not sent' || !latest ? 'Send survey' : 'Resend survey'}
          </button>
          {!canResend ? (
            <span className="max-w-[220px] text-right text-[12px] text-[#92400E]">
              Add an email address to enable this.
            </span>
          ) : null}
        </div>
      </div>

      {isLoading || isFetching ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-[#71717A]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading feedback…
        </div>
      ) : null}

      {isError ? (
        <p className="mt-4 text-sm text-[#B91C1C]">
          {formatApiError(error, { fallback: 'Could not load survey feedback.' })}
        </p>
      ) : null}

      {sendSurvey.isError ? (
        <p className="mt-3 text-sm text-[#B91C1C]">
          {formatApiError(sendSurvey.error, { fallback: 'Could not send the survey.' })}
        </p>
      ) : null}
      {sendSurvey.isSuccess ? (
        <p className="mt-3 text-sm font-medium text-brand-teal-700">Survey link sent.</p>
      ) : null}

      {!isLoading && !latest ? (
        <div className="mt-4 rounded-xl border border-dashed border-[#E4E4E7] bg-[#FAFAFA] px-4 py-7 text-center">
          <p className="font-heading text-[15px] font-bold text-[#18181B]">
            No survey responses recorded yet
          </p>
          <p className="mt-1 text-[13px] text-[#71717A]">
            When a feedback survey is sent from a case and submitted by the client, their rating and
            comments will appear here automatically.
          </p>
        </div>
      ) : null}

      {!isLoading && latest ? (
        <div className="mt-4 flex flex-col gap-4">
          {below ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3.5"
            >
              <div className="max-w-[62ch]">
                <strong className="block text-[13.5px] text-[#BE123C]">
                  Below-expected score: adviser follow-up recommended
                </strong>
                <p className="mt-0.5 text-[12.5px] text-[#881337]">
                  Submitted {formatDay(latest.submittedAt)}. Summary below; open the full response when
                  you need every answer.
                </p>
              </div>
              <span className="inline-flex items-center rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-0.5 text-[11.5px] font-bold text-[#BE123C]">
                Adviser alerted
              </span>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#F0F0F2] bg-[#FAFAFA] px-4 py-3.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#71717A]">
                Overall rating
              </p>
              <p
                className={`font-numeric mt-1 text-2xl font-extrabold ${
                  below ? 'text-[#BE123C]' : 'text-[#027A48]'
                }`}
              >
                {formatScore(latest.overallScore)}
              </p>
              <div className="mt-1">
                {below ? (
                  <span className="inline-flex rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-0.5 text-[11.5px] font-bold text-[#BE123C]">
                    Below expected
                  </span>
                ) : (
                  <span className="inline-flex rounded-full border border-[#ABEFC6] bg-[#ECFDF3] px-2.5 py-0.5 text-[11.5px] font-bold text-[#027A48]">
                    Above expected
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-[#F0F0F2] bg-[#FAFAFA] px-4 py-3.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#71717A]">
                Submitted on
              </p>
              <p className="font-numeric mt-1 text-xl font-extrabold text-[#18181B]">
                {formatDay(latest.submittedAt)}
              </p>
              <p className="mt-1 text-xs text-[#71717A]">Sent {formatDay(latest.sentAt)}</p>
            </div>
            <div className="rounded-xl border border-[#F0F0F2] bg-[#FAFAFA] px-4 py-3.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#71717A]">
                Linked case
              </p>
              <p className="font-numeric mt-1 text-lg font-extrabold text-[#18181B]">
                # {latest.caseReference || '—'}
              </p>
              <p className="mt-1 text-xs font-semibold text-brand-teal-700">Saved to client & case</p>
              {onOpenCase ? (
                <button
                  type="button"
                  className="mt-2 text-xs font-bold text-brand-teal-700 underline-offset-2 hover:underline"
                  onClick={() => onOpenCase(latest.caseId)}
                >
                  Open case
                </button>
              ) : null}
            </div>
          </div>

          {below && lowRows.length > 0 ? (
            <div className="rounded-xl border border-[#F0F0F2] bg-[#FAFAFA] px-4 py-3.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#71717A]">
                Low marks summary
              </p>
              <ul className="mt-2 max-w-[62ch] list-disc space-y-1.5 pl-4 text-[13px] text-[#3F3F46]">
                {lowRows.map((row) => (
                  <li key={row.id}>
                    <span>{row.label}: </span>
                    <strong className="text-[#BE123C]">{row.value}</strong>
                  </li>
                ))}
              </ul>
              {latest.comment ? (
                <p className="mt-3 max-w-[62ch] text-[13px] text-[#52525B]">
                  Client comment:{' '}
                  <span className="italic text-[#18181B]">
                    “
                    {latest.comment.length > 160
                      ? `${latest.comment.slice(0, 157).trimEnd()}…`
                      : latest.comment}
                    ”
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}

          {!below && latest.comment ? (
            <blockquote className="rounded-r-[10px] border-l-[3px] border-brand-teal-500 bg-[#F7FBF9] px-4 py-3 text-[13.5px] italic text-[#18181B]">
              “{latest.comment}”
            </blockquote>
          ) : null}

          {rows.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-[#E4E4E7]">
              <button
                type="button"
                className="flex w-full cursor-pointer items-center justify-between bg-[#FAFAFA] px-4 py-3 text-left text-[13px] font-bold text-brand-teal-700"
                aria-expanded={showFullResponse}
                onClick={() => setShowFullResponse((open) => !open)}
              >
                {showFullResponse
                  ? 'Hide full survey response'
                  : `View full survey response (${rows.length} answers)`}
                <span aria-hidden>{showFullResponse ? '▴' : '▾'}</span>
              </button>
              {showFullResponse ? (
                <div className="flex flex-col gap-2.5 border-t border-[#F0F0F2] px-4 py-3">
                  {below && latest.comment ? (
                    <blockquote className="rounded-r-[10px] border-l-[3px] border-[#BE123C] bg-[#FFF8F9] px-4 py-3 text-[13.5px] italic text-[#18181B]">
                      “{latest.comment}”
                    </blockquote>
                  ) : null}
                  {rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-start justify-between gap-2 text-[13px]"
                    >
                      <span className="max-w-[70%] text-[#3F3F46]">{row.label}</span>
                      <strong className={row.isLow ? 'text-[#BE123C]' : 'text-[#18181B]'}>
                        {row.value}
                        {row.isLow ? ' (Below expected)' : ''}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {payload && payload.surveys.length > 1 ? (
            <p className="text-xs text-[#71717A]">
              {payload.summary.submittedCount} submitted · {payload.summary.sentCount} sent ·{' '}
              {payload.summary.expiredCount} expired
              {payload.summary.belowExpectedCount
                ? ` · ${payload.summary.belowExpectedCount} below expected`
                : ''}
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
