'use client';

import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { casesApi, clientsApi } from '@/lib/api/client';
import { getCachedSessionToken } from '@/lib/api/session-token';

export function clientSurveysQueryKey(clientId: string) {
  return ['clients', clientId, 'surveys'] as const;
}

export function caseSurveyQueryKey(caseId: string) {
  return ['cases', caseId, 'survey'] as const;
}

export function useClientSurveys(clientId: string | null, enabled = true) {
  const { getToken } = useAuth();
  return useQuery({
    queryKey: clientSurveysQueryKey(clientId ?? ''),
    enabled: Boolean(clientId) && enabled,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const token = (await getCachedSessionToken(getToken)) ?? '';
      return clientsApi.getSurveys(token, clientId!);
    },
  });
}

export function useCaseSurvey(caseId: string | null, enabled = true) {
  const { getToken } = useAuth();
  return useQuery({
    queryKey: caseSurveyQueryKey(caseId ?? ''),
    enabled: Boolean(caseId) && enabled,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const token = (await getCachedSessionToken(getToken)) ?? '';
      const res = await casesApi.getSurvey(token, caseId!);
      return res.data.survey;
    },
  });
}

/** Resend / send feedback survey for a case (admin or adviser with email on file). */
export function useSendCaseSurvey() {
  const { getToken } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (caseId: string) => {
      const token = (await getCachedSessionToken(getToken)) ?? '';
      return casesApi.sendClientDocument(token, caseId, 'survey');
    },
    onSuccess: (_data, caseId) => {
      void qc.invalidateQueries({ queryKey: caseSurveyQueryKey(caseId) });
      void qc.invalidateQueries({ queryKey: ['clients'] });
      void qc.invalidateQueries({ queryKey: ['cases'] });
    },
  });
}
