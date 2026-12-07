import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createParamHandler } from '@/lib/api/handler';
import { prisma } from '@/lib/db';
import { requireVisibility, getCurrentUser, maskClientFinancials, maskCaseFinancials } from '@/lib/auth';
import { clientAssignedToAdviserWhere, isRestrictedAdviser } from '@/lib/auth/adviser-scope';
import { UpdateClientSchema } from '@ko/types';
import { deleteClientForOrg, patchClientForOrg } from '@/lib/api/clients-data';
import { getClientProtectionSummary } from '@/lib/api/protection-data';
import { getClientExistingMortgages } from '@/lib/api/rate-ends-data';

// ── GET /api/clients/[id] ─────────────────────────────────────────────────────

export const GET = createParamHandler<unknown, { id: string }>({
    method: 'GET',
    handler: async (_req: NextRequest, { orgId, params }) => {
        const { id } = params;

        // ADVISER with canViewAllClients=false: only show assigned clients
        const currentUser = await getCurrentUser();
        const isAdviserWithRestriction = isRestrictedAdviser(currentUser);
        const hideAccountDetails =
            currentUser?.role === 'ADVISER' && !currentUser.canViewAccountDetails;

        const client = await prisma.client.findFirst({
            where: {
                id,
                orgId,
                ...(isAdviserWithRestriction && currentUser
                    ? clientAssignedToAdviserWhere(currentUser.id)
                    : {}),
            },
            include: {
                cases: {
                    orderBy: { createdAt: 'desc' },
                    include: {
                        adviser: { select: { id: true, firstName: true, lastName: true } },
                    },
                },
                // PRD-16 W3: client-owned properties
                properties: {
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true,
                        postcode: true,
                        address: true,
                        type: true,
                        tenure: true,
                        currentValue: true,
                        monthlyRent: true,
                        createdAt: true,
                        updatedAt: true,
                    },
                },
                // === FRONTEND ADDITION: assigned member for dashboard UI ===
                assignedMember: {
                    select: { id: true, firstName: true, lastName: true, email: true },
                },
                // === END FRONTEND ADDITION ===
                _count: { select: { messages: true, documents: true } },
            },
        });

        if (!client) {
            return NextResponse.json(
                { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } },
                { status: 404 }
            );
        }

        let responseData = client;
        if (hideAccountDetails) {
            responseData = maskClientFinancials(client);
            responseData.cases = client.cases.map((c) => maskCaseFinancials(c));
        }

        const [protectionSummary, existingMortgages] = await Promise.all([
            getClientProtectionSummary(orgId!, id),
            getClientExistingMortgages(orgId!, id, hideAccountDetails),
        ]);

        return NextResponse.json(
            {
                success: true,
                data: {
                    ...responseData,
                    _count: {
                        ...responseData._count,
                        protectionPolicies: protectionSummary.count,
                        existingMortgages: existingMortgages.length,
                    },
                    protectionSummary,
                    existingMortgages,
                },
            },
            { status: 200 },
        );
    },
});

// ── PATCH /api/clients/[id] ───────────────────────────────────────────────────

export const PATCH = createParamHandler<z.infer<typeof UpdateClientSchema>, { id: string }>({
    method: 'PATCH',
    schema: UpdateClientSchema,
    handler: async (_req: NextRequest, { body, user, orgId, params }) => {
        const { id } = params;

        // Advisers must have canViewAllClients to edit client records
        // === FRONTEND ADDITION: ADMIN always allowed; skip hard fail for org admins ===
        const currentUser = await getCurrentUser();
        if (currentUser?.role !== 'ADMIN') {
            await requireVisibility('canViewAllClients');
        }
        // === END FRONTEND ADDITION ===

        const result = await patchClientForOrg(orgId!, id, body, { userId: user?.id });
        if ('error' in result) {
            if (result.error === 'VALIDATION') {
                return NextResponse.json(
                    {
                        success: false,
                        error: {
                            code: 'VALIDATION',
                            message: result.message,
                            fields: result.fields,
                        },
                    },
                    { status: 400 },
                );
            }
            return NextResponse.json(
                { success: false, error: { code: 'NOT_FOUND', message: result.message } },
                { status: 404 },
            );
        }

        return NextResponse.json({ success: true, data: result.client }, { status: 200 });
    },
});

// ── DELETE /api/clients/[id] ──────────────────────────────────────────────────

export const DELETE = createParamHandler<unknown, { id: string }>({
    method: 'DELETE',
    handler: async (_req: NextRequest, { orgId, params }) => {
        const { id } = params;
        const currentUser = await getCurrentUser();
        if (isRestrictedAdviser(currentUser) && currentUser) {
            const allowed = await prisma.client.findFirst({
                where: {
                    id,
                    orgId,
                    ...clientAssignedToAdviserWhere(currentUser.id),
                },
                select: { id: true },
            });
            if (!allowed) {
                const stillThere = await prisma.client.findFirst({
                    where: { id, orgId },
                    select: { id: true },
                });
                if (stillThere) {
                    return NextResponse.json(
                        { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } },
                        { status: 404 },
                    );
                }
                return NextResponse.json({ success: true, data: { deleted: true } }, { status: 200 });
            }
        }

        const result = await deleteClientForOrg(orgId!, id);
        if ('error' in result) {
            if (result.error === 'NOT_FOUND') {
                return NextResponse.json({ success: true, data: { deleted: true } }, { status: 200 });
            }
            return NextResponse.json(
                { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } },
                { status: 404 },
            );
        }

        return NextResponse.json({ success: true, data: { deleted: true } }, { status: 200 });
    },
});
