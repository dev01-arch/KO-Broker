/**
 * POST /api/ai/generate-report
 *
 * Generates a new AI suitability report for a case.
 * Validates preconditions (fact-find complete, recommended product selected,
 * optional comparisonNote if < 3 products considered), constructs the prompt,
 * calls OpenRouter, and stores the report as DRAFT.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { prisma } from '@/lib/db';
import { logAuditEvent } from '@/lib/compliance/audit';
import { requireVisibility } from '@/lib/auth';
import { buildReportPrompt, SYSTEM_PROMPT, type ReportTemplate as PromptTemplate } from '@/lib/ai/buildReportPrompt';
import { callOpenRouter, AI_AVAILABLE } from '@/lib/ai/azureClient';
import { evaluateResearch } from '@/lib/cases/research-rules';
import {
  calculateProductTransferDeltas,
  resolveReportTemplateForCase,
} from '@/lib/cases/product-transfer';
import { ReportTemplate } from '@ko/db';
import { GenerateReportSchema, type CaseType } from '@ko/types';


export const POST = createHandler({
    method: 'POST',
    requiredFeature: 'ai_reports',
    schema: GenerateReportSchema,
    handler: async (_req: NextRequest, { body, user, orgId }) => {
        // Enforce AI summary visibility switch
        await requireVisibility('canViewAiSummaries');

        const { caseId, templateType } = body;

        // Fetch case with all required relations
        const caseRecord = await prisma.case.findFirst({
            where: { id: caseId, orgId },
            include: {
                client: true,
                factFind: true,
                productsConsidered: true,
            },
        });

        if (!caseRecord) {
            return NextResponse.json(
                { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } },
                { status: 404 }
            );
        }

        // Precondition: fact-find must be complete
        if (!caseRecord.factFind || !caseRecord.factFind.completedAt) {
            return NextResponse.json(
                {
                    success: false,
                    error: {
                        code: 'BUSINESS_RULE_VIOLATION',
                        message: 'Fact-find must be completed before generating a report.',
                    },
                },
                { status: 422 }
            );
        }

        // Precondition: research rules (selected product + justification if < 3 products, plus existing product for PT)
        const research = evaluateResearch({
            ...caseRecord,
            caseType: caseRecord.type,
        });
        if (research.blocking.length > 0) {
            return NextResponse.json(
                {
                    success: false,
                    error: {
                        code: 'BUSINESS_RULE_VIOLATION',
                        message: research.blocking[0],
                        details: research.blocking,
                    },
                },
                { status: 422 }
            );
        }

        const resolvedTemplateType = resolveReportTemplateForCase(
            caseRecord.type as CaseType,
            templateType,
        );

        // Build prompt
        let selectedProduct = caseRecord.productsConsidered.find((p) => p.isSelected) ?? null;
        if (!selectedProduct && caseRecord.selectedProduct && caseRecord.selectedLender) {
            selectedProduct = {
                id: 'selected-fallback',
                lenderName: caseRecord.selectedLender,
                productName: caseRecord.selectedProduct,
                rate: caseRecord.selectedRate,
                fee: caseRecord.selectedFee,
                isSelected: true,
                caseId: caseRecord.id,
            } as unknown as (typeof caseRecord.productsConsidered)[number];
        }
        const existingProductRecord =
            caseRecord.existingProduct &&
            typeof caseRecord.existingProduct === 'object' &&
            !Array.isArray(caseRecord.existingProduct)
                ? (caseRecord.existingProduct as Record<string, unknown>)
                : null;
        const productTransferDeltas =
            caseRecord.type === 'PRODUCT_TRANSFER' && existingProductRecord
                ? calculateProductTransferDeltas(
                      existingProductRecord,
                      {
                          rate:
                              (selectedProduct as { rate?: number | null } | null)?.rate ??
                              caseRecord.selectedRate ??
                              null,
                          monthlyPayment: caseRecord.monthlyPayment ?? null,
                      },
                      {
                          loanAmount: caseRecord.loanAmount ?? null,
                          termYears: caseRecord.termYears ?? null,
                      },
                  )
                : null;

        const userPrompt = buildReportPrompt({
            templateType: resolvedTemplateType as PromptTemplate,
            client: caseRecord.client as Record<string, unknown>,
            caseData: {
                id: caseRecord.id,
                referenceNumber: caseRecord.referenceNumber,
                type: caseRecord.type,
                stage: caseRecord.stage,
                propertyValue: caseRecord.propertyValue,
                loanAmount: caseRecord.loanAmount,
                ltv: caseRecord.ltv,
                termYears: caseRecord.termYears,
                selectedLender: caseRecord.selectedLender,
                selectedProduct: caseRecord.selectedProduct,
                selectedRate: caseRecord.selectedRate,
            },
            productsConsidered: caseRecord.productsConsidered as Record<string, unknown>[],
            selectedProduct: selectedProduct as Record<string, unknown> | null,
            existingProduct: existingProductRecord,
            productTransferDeltas,
            adviserNotes: caseRecord.adviserNotes,
            comparisonCount: research.comparisonCount,
            comparisonShortfallReason: research.comparisonShortfallReason,
            isVulnerable: caseRecord.client.isVulnerable ?? false,
        });

        // Call OpenRouter
        if (!AI_AVAILABLE) {
            return NextResponse.json(
                {
                    success: false,
                    error: {
                        code: 'INTERNAL_ERROR',
                        message: 'OpenRouter is not configured. Set OPENROUTER_API_KEY.',
                    },
                },
                { status: 503 }
            );
        }

        const rawResponse = await callOpenRouter([
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
        ]);

        const parsed = JSON.parse(rawResponse);

        // Create SuitabilityReport record as DRAFT
        const report = await prisma.suitabilityReport.create({
            data: {
                caseId,
                templateType: resolvedTemplateType as ReportTemplate,
                status: 'DRAFT',
                sections: parsed.sections ?? [],
                generatedBy: user?.id ?? null,
            },
        });

        await logAuditEvent({
            orgId: orgId!,
            userId: user?.id,
            entityType: 'SuitabilityReport',
            entityId: report.id,
            action: 'REPORT_GENERATED',
            diff: {
                after: {
                    caseId,
                    templateType: resolvedTemplateType,
                    status: 'DRAFT',
                    sectionsCount: (parsed.sections ?? []).length,
                },
            },
        });

        return NextResponse.json({ success: true, data: report }, { status: 201 });
    },
});
