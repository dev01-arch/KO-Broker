/**
 * KO Broker API specification — used by the /api-docs page.
 * Describes every route, method, params, request body, and response shape.
 */

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type ParamIn = 'query' | 'path' | 'body';

export interface ParamDef {
    name: string;
    in: ParamIn;
    required: boolean;
    type: string;
    description: string;
    example?: string | number | boolean;
    enum?: string[];
}

export interface ResponseDef {
    status: number;
    description: string;
    example: unknown;
}

export interface EndpointDef {
    method: HttpMethod;
    path: string;
    summary: string;
    description: string;
    auth: boolean;
    tags: string[];
    params?: ParamDef[];
    responses: ResponseDef[];
}

export interface TagGroup {
    tag: string;
    color: string;
    description: string;
}

// ── Tag groups ────────────────────────────────────────────────────────────────

export const TAG_GROUPS: TagGroup[] = [
    { tag: 'Clients', color: '#1D9E75', description: 'Client records — the people the brokerage services.' },
    { tag: 'Cases', color: '#7E22CE', description: 'Cases (deals/transactions) that move through the pipeline.' },
    { tag: 'Documents', color: '#0EA5E9', description: 'File uploads (ID, income, compliance, ESIS) stored on Cloudflare R2.' },
    { tag: 'Compliance', color: '#10B981', description: 'Compliance engine stage gating and workflows.' },
    { tag: 'AI', color: '#3B82F6', description: 'AI suitability report generation, section regeneration, and approval.' },
    { tag: 'Messages', color: '#378ADD', description: 'In-app, email, and SMS message threads.' },
    { tag: 'Timeline', color: '#C2410C', description: 'Immutable audit log entries for a case.' },
    { tag: 'Billing', color: '#EC4899', description: 'Subscription plans, customer checkout, and webhook ingestion.' },
    { tag: 'Settings', color: '#F59E0B', description: 'Organization configuration and third-party integrations.' },
    { tag: 'Portal', color: '#F43F5E', description: 'Client portal onboarding, authentication, fact-find, and messaging.' },
    { tag: 'System', color: '#6B7280', description: 'Health checks and infrastructure endpoints.' },
    { tag: 'Intelligence', color: '#0F6E56', description: 'Mortgage Intelligence — BoE rate benchmarks, HMLR price aggregates, FCA lender directory, case snapshots, and insight generation. PRD-15 / PRD-16.' },
    { tag: 'Protection', color: '#059669', description: 'Standalone client protection policies (life, IPI, CIC, life & CI, other). PRD-21.' },
    { tag: 'Commission', color: '#D97706', description: 'Broker fee & procuration fee tracking with exact Decimal totals and RBAC. PRD-22.' },
    { tag: 'Rate Ends', color: '#0284C7', description: 'Client existing mortgages, renewal countdowns, cron alerts, and alert settings. PRD-24.' },
];

// ── Endpoint definitions ──────────────────────────────────────────────────────

export const ENDPOINTS: EndpointDef[] = [
    // ── Health ──────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/health',
        summary: 'Health check',
        description: 'Returns the operational status of core services (DB, AI) plus Bank of England feed health (`feeds.boe.isStale`, `lastSuccessAt`, `lastError`). Polled by uptime monitoring every 5 minutes.',
        auth: false,
        tags: ['System'],
        responses: [
            {
                status: 200,
                description: 'Service is healthy',
                example: {
                    status: 'ok',
                    timestamp: '2026-12-07T10:00:00.000Z',
                    services: { db: true, openrouter: true, openrouterModel: 'openrouter/free' },
                    feeds: { boe: { feedId: 'BOE_RATES', lastSuccessAt: '2026-12-07T07:00:00.000Z', isStale: false } },
                    version: '0.1.0',
                },
            },
        ],
    },

    // ── Clients ─────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/clients',
        summary: 'List clients',
        description: 'Returns a paginated, filterable list of clients scoped to the authenticated organisation.',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'page', in: 'query', required: false, type: 'integer', description: 'Page number (default: 1)', example: 1 },
            { name: 'perPage', in: 'query', required: false, type: 'integer', description: 'Results per page, max 100 (default: 25)', example: 25 },
            { name: 'search', in: 'query', required: false, type: 'string', description: 'Free-text search across name, email, reference', example: 'James' },
            {
                name: 'employmentStatus',
                in: 'query',
                required: false,
                type: 'string',
                description: 'Filter by employment status',
                enum: ['EMPLOYED', 'SELF_EMPLOYED', 'CONTRACTOR', 'RETIRED', 'UNEMPLOYED'],
            },
        ],
        responses: [
            {
                status: 200,
                description: 'Paginated client list',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'clx1abc',
                            referenceNumber: 'KOC-2026-0001',
                            firstName: 'James',
                            lastName: 'Osei',
                            email: 'james@example.com',
                            employmentStatus: 'EMPLOYED',
                            annualIncome: 65000,
                            isVulnerable: false,
                            _count: { cases: 2, messages: 5 },
                        },
                    ],
                    meta: { total: 42, page: 1, perPage: 25 },
                },
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/clients',
        summary: 'Create client',
        description: 'Creates a new client record. Auto-generates a KOC reference number. Writes an audit log entry.',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'firstName', in: 'body', required: true, type: 'string', description: 'First name', example: 'James' },
            { name: 'lastName', in: 'body', required: true, type: 'string', description: 'Last name', example: 'Osei' },
            { name: 'email', in: 'body', required: true, type: 'string', description: 'Email address', example: 'james@example.com' },
            { name: 'title', in: 'body', required: false, type: 'string', description: 'Title (Mr, Mrs, Ms…)', example: 'Mr' },
            { name: 'phone', in: 'body', required: false, type: 'string', description: 'Phone number', example: '+44 7700 900000' },
            { name: 'dateOfBirth', in: 'body', required: false, type: 'string', description: 'ISO date string', example: '1985-06-15' },
            { name: 'employmentStatus', in: 'body', required: false, type: 'string', description: 'Employment status', enum: ['EMPLOYED', 'SELF_EMPLOYED', 'CONTRACTOR', 'RETIRED', 'UNEMPLOYED'] },
            { name: 'annualIncome', in: 'body', required: false, type: 'number', description: 'Gross annual income in GBP', example: 65000 },
        ],
        responses: [
            {
                status: 201,
                description: 'Client created',
                example: { success: true, data: { id: 'clx1abc', referenceNumber: 'KOC-2026-0001', firstName: 'James', lastName: 'Osei', email: 'james@example.com' } },
            },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', fields: { email: ['Valid email is required'] } } } },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/clients/import',
        summary: 'Import clients',
        description: 'ADMIN-only batch create from mapped JSON rows. Parses never happen on the server. Duplicate emails in the org are skipped. Welcome emails default off. Partial success is allowed.',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'fileName', in: 'body', required: false, type: 'string', description: 'Original spreadsheet name for the audit log', example: 'clients.xlsx' },
            { name: 'sendWelcomeEmails', in: 'body', required: false, type: 'boolean', description: 'When true, send welcome (and adviser-assigned) emails. Default false.', example: false },
            { name: 'duplicateEmail', in: 'body', required: false, type: 'string', description: 'Duplicate strategy. v1 only supports skip.', example: 'skip' },
            { name: 'rows', in: 'body', required: true, type: 'array', description: 'Mapped client rows (max 1,000). Prefer 500 from the UI.', example: 1 },
        ],
        responses: [
            {
                status: 200,
                description: 'Import finished with per-row results',
                example: {
                    success: true,
                    data: {
                        created: 2,
                        skipped: 1,
                        failed: 1,
                        results: [
                            { rowNumber: 1, status: 'CREATED', clientId: 'clx1abc', referenceNumber: 'KOC-2026-0001' },
                            { rowNumber: 2, status: 'SKIPPED' },
                            { rowNumber: 3, status: 'FAILED', fields: { email: 'Valid email is required' } },
                        ],
                    },
                },
            },
            { status: 403, description: 'Not an admin', example: { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions. Required role: ADMIN' } } },
            { status: 422, description: 'Empty body, invalid payload, or over 1,000 rows', example: { success: false, error: { code: 'IMPORT_TOO_LARGE', message: 'Split the file (max 1,000 rows per import).' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/clients/import/template',
        summary: 'Download client import template',
        description: 'ADMIN-only CSV attachment with canonical KO headers and one example row.',
        auth: true,
        tags: ['Clients'],
        responses: [
            { status: 200, description: 'CSV file', example: 'firstName,lastName,email,...' },
            { status: 403, description: 'Not an admin', example: { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions. Required role: ADMIN' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/clients/[id]',
        summary: 'Get client',
        description: 'Returns a single client record with their associated cases and message/document counts.',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Client CUID', example: 'clx1abc' },
        ],
        responses: [
            {
                status: 200,
                description: 'Client record with cases',
                example: {
                    success: true,
                    data: {
                        id: 'clx1abc',
                        referenceNumber: 'KOC-2026-0001',
                        firstName: 'James',
                        lastName: 'Osei',
                        email: 'james@example.com',
                        isVulnerable: false,
                        cases: [{ id: 'clf2xyz', referenceNumber: 'KOF-2026-0001', type: 'PURCHASE', stage: 'RESEARCH' }],
                        _count: { messages: 5, documents: 3, protectionPolicies: 1, existingMortgages: 1 },
                        protectionSummary: { count: 1, inForceCount: 1, totalMonthlyPremium: 32, totalCover: 250000 },
                        existingMortgages: [{ id: 'em_1', lenderName: 'Halifax', rateType: 'FIXED', daysRemaining: 74, countdownTone: 'amber' }],
                    },
                },
            },
            { status: 404, description: 'Client not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/clients/[id]',
        summary: 'Update client',
        description: 'Partially updates a client record. All fields are optional. Writes a diff-based audit log entry.',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Client CUID', example: 'clx1abc' },
            { name: 'firstName', in: 'body', required: false, type: 'string', description: 'Updated first name' },
            { name: 'lastName', in: 'body', required: false, type: 'string', description: 'Updated last name' },
            { name: 'email', in: 'body', required: false, type: 'string', description: 'Updated email' },
            { name: 'phone', in: 'body', required: false, type: 'string', description: 'Updated phone' },
            { name: 'employmentStatus', in: 'body', required: false, type: 'string', description: 'Updated employment status', enum: ['EMPLOYED', 'SELF_EMPLOYED', 'CONTRACTOR', 'RETIRED', 'UNEMPLOYED'] },
            { name: 'annualIncome', in: 'body', required: false, type: 'number', description: 'Updated annual income' },
            { name: 'isVulnerable', in: 'body', required: false, type: 'boolean', description: 'Vulnerable customer flag' },
            { name: 'vulnerabilityNotes', in: 'body', required: false, type: 'string', description: 'Adviser notes on vulnerability' },
            { name: 'portalEnabled', in: 'body', required: false, type: 'boolean', description: 'Enable client portal access' },
        ],
        responses: [
            { status: 200, description: 'Updated client', example: { success: true, data: { id: 'clx1abc', firstName: 'James', isVulnerable: true } } },
            { status: 404, description: 'Client not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/clients/[id]/surveys',
        summary: 'List client feedback surveys',
        description: 'Returns feedback survey history, statuses (`Not sent | Sent | Submitted | Expired`), score summaries, and linked COMPLIANCE documents across all cases for a client account (PRD-28 B28-4).',
        auth: true,
        tags: ['Clients'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Client CUID', example: 'clx1abc' },
        ],
        responses: [
            {
                status: 200,
                description: 'Client survey history and latest summary',
                example: {
                    success: true,
                    data: {
                        client: { id: 'clx1abc', referenceNumber: 'KOC-2026-0001', firstName: 'Amira', lastName: 'Khan', email: 'amira@example.com', canResend: true },
                        latestSurvey: {
                            caseId: 'clf2xyz',
                            caseReference: 'KOF-2026-0001',
                            status: 'Submitted',
                            sentAt: '2026-10-01T10:00:00.000Z',
                            expiresAt: '2027-01-29T10:00:00.000Z',
                            submittedAt: '2026-10-02T14:20:00.000Z',
                            belowExpected: false,
                            overallScore: 2.33,
                            comment: 'Clear throughout.',
                        },
                        summary: { totalCases: 1, sentCount: 1, submittedCount: 1, expiredCount: 0, belowExpectedCount: 0 },
                        surveys: [],
                    },
                },
            },
            { status: 404, description: 'Client not found or outside adviser scope', example: { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } } },
        ],
    },

    // ── Cases ────────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/cases',
        summary: 'List cases',
        description: 'Returns a paginated list of cases for the organisation. Supports filtering by stage, type, adviser, and free-text search.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'page', in: 'query', required: false, type: 'integer', description: 'Page number', example: 1 },
            { name: 'perPage', in: 'query', required: false, type: 'integer', description: 'Results per page, max 100', example: 25 },
            { name: 'search', in: 'query', required: false, type: 'string', description: 'Search by reference or client name', example: 'KOF-2026' },
            { name: 'stage', in: 'query', required: false, type: 'string', description: 'Filter by pipeline stage', enum: ['ENQUIRY', 'FACT_FIND', 'RESEARCH', 'DIP', 'OFFER', 'COMPLETION', 'ARCHIVED'] },
            { name: 'type', in: 'query', required: false, type: 'string', description: 'Filter by case type', enum: ['PURCHASE', 'REMORTGAGE', 'BTL', 'FURTHER_ADVANCE', 'PRODUCT_TRANSFER'] },
            { name: 'adviserId', in: 'query', required: false, type: 'string', description: 'Filter by assigned adviser ID' },
        ],
        responses: [
            {
                status: 200,
                description: 'Paginated case list',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'clf2xyz',
                            referenceNumber: 'KOF-2026-0001',
                            type: 'PURCHASE',
                            stage: 'RESEARCH',
                            loanAmount: 280000,
                            propertyValue: 350000,
                            ltv: 80,
                            client: { id: 'clx1abc', firstName: 'James', lastName: 'Osei' },
                            adviser: { id: 'usr1', firstName: 'Sarah', lastName: 'Davies' },
                            _count: { messages: 3, documents: 2 },
                        },
                    ],
                    meta: { total: 18, page: 1, perPage: 25 },
                },
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cases',
        summary: 'Create case',
        description: 'Creates a new case in ENQUIRY stage. Auto-generates a KOF reference. Validates client belongs to the same org. Calculates LTV if both loan and property values are provided.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'clientId', in: 'body', required: true, type: 'string', description: 'ID of the client this case belongs to', example: 'clx1abc' },
            { name: 'type', in: 'body', required: true, type: 'string', description: 'Case type', enum: ['PURCHASE', 'REMORTGAGE', 'BTL', 'FURTHER_ADVANCE', 'PRODUCT_TRANSFER'] },
            { name: 'propertyValue', in: 'body', required: false, type: 'number', description: 'Estimated property value in GBP', example: 350000 },
            { name: 'loanAmount', in: 'body', required: false, type: 'number', description: 'Requested loan amount in GBP', example: 280000 },
            { name: 'termYears', in: 'body', required: false, type: 'integer', description: 'Mortgage term in years', example: 25 },
            { name: 'existingProduct', in: 'body', required: false, type: 'object', description: 'Existing mortgage snapshot for PRODUCT_TRANSFER cases (`lenderName`, `rateEndsAt` required for transfers, `currentRate`, `monthlyPayment`, `outstandingBalance`, `remainingTermMonths`, etc.).' },
        ],
        responses: [
            {
                status: 201,
                description: 'Case created',
                example: { success: true, data: { id: 'clf2xyz', referenceNumber: 'KOF-2026-0001', type: 'PURCHASE', stage: 'ENQUIRY', ltv: 80 } },
            },
            { status: 404, description: 'Client not found in org', example: { success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', fields: { clientId: ['Client is required'] } } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/cases/[id]',
        summary: 'Get case',
        description: 'Returns a full case record including client, adviser, fact-find, compliance records, suitability reports, messages (last 50), documents, and products considered.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
        ],
        responses: [
            {
                status: 200,
                description: 'Full case record',
                example: {
                    success: true,
                    data: {
                        id: 'clf2xyz',
                        referenceNumber: 'KOF-2026-0001',
                        type: 'PURCHASE',
                        stage: 'RESEARCH',
                        loanAmount: 280000,
                        propertyValue: 350000,
                        ltv: 80,
                        client: { id: 'clx1abc', firstName: 'James', lastName: 'Osei', isVulnerable: false },
                        adviser: { id: 'usr1', firstName: 'Sarah', lastName: 'Davies' },
                        complianceRecords: [],
                        messages: [],
                        documents: [],
                    },
                },
            },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/cases/[id]/survey',
        summary: 'Get case feedback survey status & response',
        description: 'Returns the feedback survey status (`Not sent | Sent | Submitted | Expired`), score summary, submitted answers/comment, and linked COMPLIANCE documents for a single case (PRD-28 B28-4).',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
        ],
        responses: [
            {
                status: 200,
                description: 'Case survey status and optional response payload',
                example: {
                    success: true,
                    data: {
                        survey: {
                            caseId: 'clf2xyz',
                            caseReference: 'KOF-2026-0001',
                            caseType: 'PURCHASE',
                            caseStage: 'COMPLETION',
                            clientId: 'clx1abc',
                            clientName: 'Amira Khan',
                            canResend: true,
                            status: 'Sent',
                            sentAt: '2026-10-01T10:00:00.000Z',
                            expiresAt: '2027-01-29T10:00:00.000Z',
                            submittedAt: null,
                            belowExpected: false,
                            overallScore: null,
                            ratingsSummary: null,
                            answers: null,
                            comment: null,
                            documents: [],
                        },
                    },
                },
            },
            { status: 404, description: 'Case not found or outside adviser scope', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/cases/[id]',
        summary: 'Update case',
        description: 'Partially updates a case. Stage changes are recorded as CASE_STAGE_CHANGED in the audit log. LTV is recalculated automatically when loan or property values change.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'stage', in: 'body', required: false, type: 'string', description: 'New pipeline stage', enum: ['ENQUIRY', 'FACT_FIND', 'RESEARCH', 'DIP', 'OFFER', 'COMPLETION', 'ARCHIVED'] },
            { name: 'propertyValue', in: 'body', required: false, type: 'number', description: 'Updated property value' },
            { name: 'loanAmount', in: 'body', required: false, type: 'number', description: 'Updated loan amount' },
            { name: 'termYears', in: 'body', required: false, type: 'integer', description: 'Updated term in years' },
            { name: 'selectedLender', in: 'body', required: false, type: 'string', description: 'Selected lender name', example: 'Halifax' },
            { name: 'selectedProduct', in: 'body', required: false, type: 'string', description: 'Selected product name' },
            { name: 'selectedRate', in: 'body', required: false, type: 'number', description: 'Selected interest rate %', example: 4.49 },
            { name: 'selectedFee', in: 'body', required: false, type: 'number', description: 'Product fee in GBP', example: 999 },
            { name: 'adviserNotes', in: 'body', required: false, type: 'string', description: 'Free-text adviser notes' },
            { name: 'comparisonNote', in: 'body', required: false, type: 'string', description: 'Short justification note required when advancing or reporting with fewer than 3 compared products (PRD-20)' },
            { name: 'assignedAdviserId', in: 'body', required: false, type: 'string', description: 'Reassign to a different adviser' },
        ],
        responses: [
            { status: 200, description: 'Updated case', example: { success: true, data: { id: 'clf2xyz', stage: 'DIP', ltv: 80 } } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' } } },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cases/[id]/products',
        summary: 'Sync compared products',
        description: 'Replaces the case\'s list of compared products. If one is marked as recommended (isSelected: true), it automatically synchronizes the parent Case\'s selected product details.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'products', in: 'body', required: true, type: 'array', description: 'List of compared products' },
        ],
        responses: [
            {
                status: 200,
                description: 'Products updated successfully',
                example: {
                    success: true,
                    data: [
                        { id: 'prod123', lenderName: 'NatWest', productName: '5yr Fixed', rate: 4.2, fee: 0, isSelected: true },
                        { id: 'prod456', lenderName: 'Halifax', productName: '2yr Fixed', rate: 4.5, fee: 999, isSelected: false }
                    ]
                }
            },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' } } },
        ],
    },

    // ── Timeline ─────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/cases/[id]/timeline',
        summary: 'Case timeline',
        description: 'Returns all AuditLog entries for a case and its client, ordered chronologically. Entries with notificationSent: true indicate a client notification was triggered.',
        auth: true,
        tags: ['Timeline'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
        ],
        responses: [
            {
                status: 200,
                description: 'Chronological audit entries',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'aud1',
                            entityType: 'Case',
                            entityId: 'clf2xyz',
                            action: 'CASE_CREATED',
                            diff: { after: { stage: 'ENQUIRY' } },
                            notificationSent: false,
                            createdAt: '2026-05-01T09:00:00.000Z',
                            user: { firstName: 'Sarah', lastName: 'Davies' },
                        },
                        {
                            id: 'aud2',
                            entityType: 'Case',
                            entityId: 'clf2xyz',
                            action: 'CASE_STAGE_CHANGED',
                            diff: { stage: { before: 'ENQUIRY', after: 'FACT_FIND' } },
                            notificationSent: true,
                            createdAt: '2026-05-03T14:22:00.000Z',
                            user: { firstName: 'Sarah', lastName: 'Davies' },
                        },
                    ],
                    meta: { total: 2, page: 1, perPage: 2 },
                },
            },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },

    // ── Messages ─────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/messages',
        summary: 'List messages',
        description: 'Returns paginated messages for the organisation. Filter by caseId or clientId to get a specific thread.',
        auth: true,
        tags: ['Messages'],
        params: [
            { name: 'page', in: 'query', required: false, type: 'integer', description: 'Page number', example: 1 },
            { name: 'perPage', in: 'query', required: false, type: 'integer', description: 'Results per page', example: 25 },
            { name: 'caseId', in: 'query', required: false, type: 'string', description: 'Filter to a specific case thread', example: 'clf2xyz' },
            { name: 'clientId', in: 'query', required: false, type: 'string', description: 'Filter to a specific client thread', example: 'clx1abc' },
        ],
        responses: [
            {
                status: 200,
                description: 'Paginated message list',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'msg1',
                            direction: 'OUTBOUND',
                            channel: 'EMAIL',
                            sourceType: 'CASE_UPDATE',
                            body: 'Your application has moved to the Research stage.',
                            isRead: true,
                            createdAt: '2026-05-03T14:22:00.000Z',
                        },
                    ],
                    meta: { total: 1, page: 1, perPage: 25 },
                },
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/messages',
        summary: 'Send message',
        description: 'Creates a new outbound message. Writes an audit log entry when caseId is provided.',
        auth: true,
        tags: ['Messages'],
        params: [
            { name: 'body', in: 'body', required: true, type: 'string', description: 'Message body text', example: 'Your mortgage offer has been received.' },
            { name: 'caseId', in: 'body', required: false, type: 'string', description: 'Associate with a case', example: 'clf2xyz' },
            { name: 'clientId', in: 'body', required: false, type: 'string', description: 'Associate with a client', example: 'clx1abc' },
            { name: 'channel', in: 'body', required: false, type: 'string', description: 'Delivery channel (default: IN_APP)', enum: ['EMAIL', 'SMS', 'IN_APP'] },
            { name: 'sourceType', in: 'body', required: false, type: 'string', description: 'Message source (default: CASE_UPDATE)', enum: ['CASE_UPDATE', 'COMPLIANCE', 'AI_REPORT', 'CLIENT_REPLY', 'SYSTEM'] },
            { name: 'subject', in: 'body', required: false, type: 'string', description: 'Email subject line', example: 'Mortgage offer received' },
        ],
        responses: [
            { status: 201, description: 'Message created', example: { success: true, data: { id: 'msg2', direction: 'OUTBOUND', channel: 'IN_APP', body: 'Your mortgage offer has been received.' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', fields: { body: ['Message body is required'] } } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/messages/[id]',
        summary: 'Mark message read',
        description: 'Updates the isRead flag on a message. Used to clear unread badges in the UI.',
        auth: true,
        tags: ['Messages'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Message CUID', example: 'msg1' },
            { name: 'isRead', in: 'body', required: true, type: 'boolean', description: 'Read state to set', example: true },
        ],
        responses: [
            { status: 200, description: 'Updated message', example: { success: true, data: { id: 'msg1', isRead: true } } },
            { status: 404, description: 'Message not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Message not found' } } },
        ],
    },
    // ── Documents ────────────────────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/documents',
        summary: 'List documents',
        description: 'Returns a paginated list of documents scoped to the org. Filter by caseId, clientId, or documentType. Used by the Documents tab on the case detail view.',
        auth: true,
        tags: ['Documents'],
        params: [
            { name: 'page',         in: 'query', required: false, type: 'integer', description: 'Page number (default: 1)',              example: 1 },
            { name: 'perPage',      in: 'query', required: false, type: 'integer', description: 'Results per page, max 100 (default: 25)', example: 25 },
            { name: 'caseId',       in: 'query', required: false, type: 'string',  description: 'Filter to a specific case',             example: 'clf2xyz' },
            { name: 'clientId',     in: 'query', required: false, type: 'string',  description: 'Filter to a specific client',           example: 'clx1abc' },
            { name: 'documentType', in: 'query', required: false, type: 'string',  description: 'Filter by document type', enum: ['ID', 'INCOME', 'FINANCIAL', 'LENDER', 'COMPLIANCE', 'OTHER'] },
        ],
        responses: [
            {
                status: 200,
                description: 'Paginated document list',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'doc1abc',
                            name: 'ESIS_Document.pdf',
                            documentType: 'COMPLIANCE',
                            mimeType: 'application/pdf',
                            sizeBytes: 204800,
                            storageUrl: 'https://storage.koplatform.co.uk/documents/...',
                            uploadedBy: 'usr1',
                            createdAt: '2026-05-10T11:00:00.000Z',
                            case: { id: 'clf2xyz', referenceNumber: 'KOF-2026-0001' },
                        },
                    ],
                    meta: { total: 3, page: 1, perPage: 25 },
                },
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/documents/upload-url',
        summary: 'Issue presigned R2 upload URL',
        description: 'Validates filename, MIME type, and file size (<= 25 MB), verifies caseId/clientId ownership in the caller org, and returns a short-lived presigned PUT URL for direct-to-R2 upload plus a confirm payload.',
        auth: true,
        tags: ['Documents'],
        params: [
            { name: 'filename',  in: 'body', required: true,  type: 'string', description: 'Original filename', example: 'ESIS_Document.pdf' },
            { name: 'mimeType',  in: 'body', required: true,  type: 'string', description: 'MIME type (PDF, jpeg, png, webp, doc, docx, xls, xlsx, txt)', example: 'application/pdf' },
            { name: 'sizeBytes', in: 'body', required: true,  type: 'number', description: 'File byte size (1 .. 26214400 / 25 MB)', example: '204800' },
            { name: 'caseId',    in: 'body', required: false, type: 'string', description: 'Associate with a case (caseId or clientId required)', example: 'clf2xyz' },
            { name: 'clientId',  in: 'body', required: false, type: 'string', description: 'Associate with a client', example: 'clx1abc' },
        ],
        responses: [
            {
                status: 200,
                description: 'Presigned upload URL issued',
                example: {
                    success: true,
                    data: {
                        uploadUrl: 'https://r2.example.com/...',
                        storageKey: 'documents/org1/case/clf2xyz/1700000000-ESIS_Document.pdf',
                        expiresInSeconds: 300,
                        requiredHeaders: { 'Content-Type': 'application/pdf' },
                        maxFileSizeBytes: 26214400,
                    },
                },
            },
            { status: 401, description: 'Unauthenticated', example: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } } },
            { status: 413, description: 'File exceeds 25 MB limit', example: { success: false, error: { code: 'FILE_TOO_LARGE', message: 'File size exceeds maximum of 25MB' } } },
            { status: 422, description: 'Validation error or unsupported MIME type', example: { success: false, error: { code: 'UNSUPPORTED_TYPE', message: 'File type not allowed. Accepted: PDF, JPEG, PNG, WebP, Word, Excel, plain text' } } },
            { status: 404, description: 'Case or client not found in org', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
            { status: 503, description: 'Storage unavailable', example: { success: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'Document storage is temporarily unavailable' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/documents/upload-url',
        summary: 'Issue presigned R2 upload URL (Client Portal)',
        description: 'Portal equivalent of /api/documents/upload-url for authenticated client portal sessions.',
        auth: true,
        tags: ['Documents', 'Portal'],
        params: [
            { name: 'filename',  in: 'body', required: true, type: 'string', description: 'Original filename', example: 'passport.pdf' },
            { name: 'mimeType',  in: 'body', required: true, type: 'string', description: 'MIME type (PDF, jpeg, png, webp, doc, docx, xls, xlsx, txt)', example: 'application/pdf' },
            { name: 'sizeBytes', in: 'body', required: true, type: 'number', description: 'File byte size (1 .. 26214400 / 25 MB)', example: '204800' },
        ],
        responses: [
            { status: 200, description: 'Presigned upload URL issued', example: { success: true, data: { uploadUrl: 'https://r2.example.com/...', storageKey: 'documents/org1/portal/clx1abc/1700000000-passport.pdf', expiresInSeconds: 300, requiredHeaders: { 'Content-Type': 'application/pdf' }, maxFileSizeBytes: 26214400 } } },
            { status: 401, description: 'Unauthenticated', example: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Portal authentication required' } } },
            { status: 413, description: 'File exceeds 25 MB limit', example: { success: false, error: { code: 'FILE_TOO_LARGE', message: 'File size exceeds maximum of 25MB' } } },
            { status: 503, description: 'Storage unavailable', example: { success: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'Document storage is temporarily unavailable' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/documents',
        summary: 'Upload or confirm document',
        description: 'Creates a Document record via either application/json (confirming a presigned direct-to-R2 upload with storageKey) or multipart/form-data (legacy small-file upload <= 25 MB). Verifies R2 object existence/size on confirm. The documentType and name fields control compliance gate satisfaction: uploading a COMPLIANCE document with a name containing "ESIS" satisfies the ESIS checklist gate; uploading any COMPLIANCE document satisfies the INITIAL_DISCLOSURE gate.',
        auth: true,
        tags: ['Documents'],
        params: [
            { name: 'storageKey',   in: 'body', required: false, type: 'string',  description: 'R2 object key returned by /api/documents/upload-url (JSON confirm mode)', example: 'documents/org1/case/clf2xyz/1700000000-ESIS_Document.pdf' },
            { name: 'file',         in: 'body', required: false, type: 'file',    description: 'The file to upload (multipart mode). Max 25 MB. Accepted: PDF, Word, Excel, images, plain text.' },
            { name: 'name',         in: 'body', required: true,  type: 'string',  description: 'Display name for the document',                     example: 'ESIS_Document.pdf' },
            { name: 'documentType', in: 'body', required: false, type: 'string',  description: 'Document category (default: OTHER)', enum: ['ID', 'INCOME', 'FINANCIAL', 'LENDER', 'COMPLIANCE', 'OTHER'] },
            { name: 'caseId',       in: 'body', required: false, type: 'string',  description: 'Associate with a case (caseId or clientId required)', example: 'clf2xyz' },
            { name: 'clientId',     in: 'body', required: false, type: 'string',  description: 'Associate with a client',                           example: 'clx1abc' },
        ],
        responses: [
            {
                status: 201,
                description: 'Document uploaded and record created',
                example: {
                    success: true,
                    data: {
                        id: 'doc1abc',
                        name: 'ESIS_Document.pdf',
                        documentType: 'COMPLIANCE',
                        mimeType: 'application/pdf',
                        sizeBytes: 204800,
                        storageUrl: 'https://storage.koplatform.co.uk/documents/...',
                        caseId: 'clf2xyz',
                        clientId: null,
                        uploadedBy: 'usr1',
                        createdAt: '2026-05-10T11:00:00.000Z',
                    },
                },
            },
            { status: 401, description: 'Unauthenticated', example: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } } },
            { status: 413, description: 'File exceeds 25 MB limit', example: { success: false, error: { code: 'FILE_TOO_LARGE', message: 'File size exceeds maximum of 25MB' } } },
            { status: 422, description: 'Validation error (missing name, unsupported type, missing R2 object, or size mismatch)', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Document name is required', fields: { name: ['Document name is required'] } } } },
            { status: 404, description: 'Case or client not found in org', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
            { status: 503, description: 'Storage unavailable', example: { success: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'Document storage is temporarily unavailable' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/documents/[id]',
        summary: 'Get document',
        description: 'Returns a single document record. Refreshes the R2 pre-signed URL so the returned storageUrl is always valid for at least 7 days from the time of this request.',
        auth: true,
        tags: ['Documents'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Document CUID', example: 'doc1abc' },
        ],
        responses: [
            {
                status: 200,
                description: 'Document record with fresh signed URL',
                example: {
                    success: true,
                    data: {
                        id: 'doc1abc',
                        name: 'ESIS_Document.pdf',
                        documentType: 'COMPLIANCE',
                        storageUrl: 'https://r2.cloudflarestorage.com/...?X-Amz-Expires=604800&...',
                        case: { id: 'clf2xyz', referenceNumber: 'KOF-2026-0001' },
                    },
                },
            },
            { status: 404, description: 'Document not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Document not found' } } },
        ],
    },
    {
        method: 'DELETE',
        path: '/api/documents/[id]',
        summary: 'Delete document',
        description: 'Removes the Document record from the database and writes an audit log entry. The R2 object is intentionally retained for compliance audit purposes — it is not purged from storage.',
        auth: true,
        tags: ['Documents'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Document CUID', example: 'doc1abc' },
        ],
        responses: [
            { status: 200, description: 'Document record deleted', example: { success: true, data: { id: 'doc1abc' } } },
            { status: 404, description: 'Document not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Document not found' } } },
        ],
    },

    // ── Compliance ────────────────────────────────────────────────────────────────
    {
        method: 'POST',
        path: '/api/compliance/advance',
        summary: 'Advance case stage',
        description: 'Attempts to advance a case to the next compliance stage. Performs strict linear stage transitions and runs mandatory gate checks (e.g. initial disclosures, DIP document containing ESIS, suitability report finalized). Updates Case and creates a ComplianceRecord in a transaction, creates system notifications, and sends email/SMS client updates.',
        auth: true,
        tags: ['Compliance'],
        params: [
            { name: 'caseId', in: 'body', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'targetStage', in: 'body', required: true, type: 'string', description: 'Compliance stage to advance to', enum: ['FACT_FIND', 'RESEARCH', 'ESIS', 'SUITABILITY_REPORT', 'COMPLETION'] },
        ],
        responses: [
            { status: 200, description: 'Case advanced successfully', example: { success: true, data: { id: 'clf2xyz', stage: 'FACT_FIND' } } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
            { status: 422, description: 'Business rule violation / Checklist validation failed', example: { success: false, error: { code: 'BUSINESS_RULE_VIOLATION', message: 'Compliance checklist verification failed for current stage.', details: ['A document of type COMPLIANCE is required to complete INITIAL_DISCLOSURE stage.'] } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/compliance',
        summary: 'Compliance overview',
        description: 'Returns organisation-wide compliance KPIs, stage distribution, per-case checklist progress, advisory flags, and the firm document library. Derived from live cases, documents, fact-finds, and compliance records — does not mutate pipeline state.',
        auth: true,
        tags: ['Compliance'],
        responses: [
            {
                status: 200,
                description: 'Compliance overview',
                example: {
                    success: true,
                    data: {
                        kpis: { activeCases: 3, totalCases: 4, checklistDone: 22, checklistTotal: 64, checklistPct: 34, advisoryFlags: 1, docsUploaded: 0, docsTotal: 7, docsProForma: 7, platformPct: 34 },
                        stages: [{ key: 'disclosure', label: 'Initial Disclosure', count: 2 }],
                        cases: [],
                        flags: [],
                        documents: [],
                    },
                },
            },
        ],
    },
    {
        method: 'GET',
        path: '/api/compliance/cases/[id]',
        summary: 'Case compliance checklist',
        description: 'Returns the evaluated 16-item compliance checklist for a single case, derived from documents, fact-find, products, reports, and adviser-confirmed checklist records.',
        auth: true,
        tags: ['Compliance'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
        ],
        responses: [
            { status: 200, description: 'Case checklist', example: { success: true, data: { caseId: 'clf2xyz', progressDone: 4, progressTotal: 16, phases: [] } } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/compliance/items',
        summary: 'Complete checklist item',
        description: 'Marks a non-gate checklist item complete by writing a CHECKLIST:<itemId> ComplianceRecord. Does not change Case.stage or run stage-advance notifications.',
        auth: true,
        tags: ['Compliance'],
        params: [
            { name: 'caseId', in: 'body', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'itemId', in: 'body', required: true, type: 'string', description: 'Checklist item id (e.g. tob-accepted)', example: 'tob-accepted' },
        ],
        responses: [
            { status: 200, description: 'Updated case checklist', example: { success: true, data: { caseId: 'clf2xyz', progressDone: 5, progressTotal: 16, phases: [] } } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },

    // ── Fact-Find ───────────────────────────────────────────────────────────────
    {
        method: 'PUT',
        path: '/api/cases/[id]/fact-find',
        summary: 'Upsert fact-find',
        description: 'Upserts the FactFind record associated with the case. Performs step 7 vulnerability calculations on the fly to flag vulnerable clients.',
        auth: true,
        tags: ['Cases'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'personalDetails', in: 'body', required: false, type: 'object', description: 'Step 1 personal details block' },
            { name: 'employmentDetails', in: 'body', required: false, type: 'object', description: 'Step 2 employment details block' },
            { name: 'incomeDetails', in: 'body', required: false, type: 'object', description: 'Step 3 income details block' },
            { name: 'expenditureDetails', in: 'body', required: false, type: 'object', description: 'Step 4 expenditure details block' },
            { name: 'propertyDetails', in: 'body', required: false, type: 'object', description: 'Step 5 property details block' },
            { name: 'existingMortgages', in: 'body', required: false, type: 'object', description: 'Step 6 existing mortgages block' },
            { name: 'clientPreferences', in: 'body', required: false, type: 'object', description: 'Step 7 preferences & vulnerability answers block' },
            { name: 'markComplete', in: 'body', required: false, type: 'boolean', description: 'Mark fact-find complete' },
        ],
        responses: [
            { status: 200, description: 'Fact-find upserted', example: { success: true, data: { factFind: { id: 'ff1', caseId: 'clf2xyz' }, client: { id: 'clx1abc', isVulnerable: false } } } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },

    // ── AI Suitability Reports ──────────────────────────────────────────────────
    {
        method: 'POST',
        path: '/api/ai/generate-report',
        summary: 'Generate AI report',
        description: 'Generates a new AI suitability report for a case. Validates preconditions (fact-find complete, recommended product selected, plus comparisonNote justification when fewer than 3 products are considered), constructs the prompt, calls OpenRouter, and stores the report as DRAFT.',
        auth: true,
        tags: ['AI'],
        params: [
            { name: 'caseId', in: 'body', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'templateType', in: 'body', required: false, type: 'string', description: 'Report template type (optional — server selects PRODUCT_TRANSFER automatically for PRODUCT_TRANSFER cases)', enum: ['BTL', 'FTB', 'REMORTGAGE', 'HOME_MOVER', 'PRODUCT_TRANSFER', 'DIVORCE', 'SELF_EMPLOYED', 'VULNERABLE_OVERLAY'] },
        ],
        responses: [
            {
                status: 201,
                description: 'Report draft created',
                example: {
                    success: true,
                    data: {
                        id: 'rep123',
                        caseId: 'clf2xyz',
                        templateType: 'BTL',
                        status: 'DRAFT',
                        sections: [
                            {
                                id: 'client-introduction',
                                title: 'Client Introduction',
                                content: 'Sophie Williams (reference KOC-1003) is a contractor with an annual income of £80,000...',
                                complianceFlag: 'REVIEW_REQUIRED',
                                flagReason: 'Missing address, date of birth, and telephone number.'
                            },
                            {
                                id: 'product-research-recommendation',
                                title: 'Product Research & Recommendation',
                                content: 'Three products were reviewed: Halifax 2-year fixed at 4.5% (no fee), Natwest 5-year fixed at 4.2%...',
                                complianceFlag: 'OK',
                                flagReason: null
                            }
                        ],
                        pdfUrl: null,
                        generatedBy: 'usr1abc',
                        approvedBy: null,
                        createdAt: '2026-07-10T09:00:00.000Z',
                        updatedAt: '2026-07-10T09:00:00.000Z'
                    }
                }
            },
            { status: 422, description: 'Precondition check failed', example: { success: false, error: { code: 'BUSINESS_RULE_VIOLATION', message: 'Fact-find must be completed before generating a report.' } } },
            { status: 503, description: 'AI service unavailable', example: { success: false, error: { code: 'INTERNAL_ERROR', message: 'OpenRouter is not configured.' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/ai/regenerate-section',
        summary: 'Regenerate report section',
        description: 'Regenerates a single section of an existing suitability report. Replaces only the target section; all other sections remain unchanged. Resets the section\'s complianceFlag to REVIEW_REQUIRED.',
        auth: true,
        tags: ['AI'],
        params: [
            { name: 'reportId', in: 'body', required: true, type: 'string', description: 'Report CUID', example: 'rep123' },
            { name: 'sectionId', in: 'body', required: true, type: 'string', description: 'Section CUID', example: 'sec456' },
            { name: 'adviserContext', in: 'body', required: false, type: 'string', description: 'Adviser guidelines or context for regeneration', example: 'Emphasize the client\'s deposit source' },
        ],
        responses: [
            {
                status: 200,
                description: 'Section regenerated',
                example: {
                    success: true,
                    data: {
                        id: 'rep123',
                        caseId: 'clf2xyz',
                        templateType: 'BTL',
                        status: 'DRAFT',
                        sections: [
                            {
                                id: 'client-introduction',
                                title: 'Client Introduction',
                                content: 'Sophie Williams is a contractor with an annual income of £80,000, preferring weekly email updates...',
                                complianceFlag: 'REVIEW_REQUIRED',
                                flagReason: 'Regenerated — requires adviser review before finalisation.'
                            },
                            {
                                id: 'product-research-recommendation',
                                title: 'Product Research & Recommendation',
                                content: 'Three products were reviewed: Halifax 2-year fixed at 4.5% (no fee), Natwest 5-year fixed at 4.2%...',
                                complianceFlag: 'OK',
                                flagReason: null
                            }
                        ],
                        pdfUrl: null,
                        generatedBy: 'usr1abc',
                        approvedBy: null,
                        createdAt: '2026-07-10T09:00:00.000Z',
                        updatedAt: '2026-07-10T09:02:00.000Z'
                    }
                }
            },
            { status: 404, description: 'Report or section not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Report not found' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/ai/reports/[id]/approve',
        summary: 'Approve & finalise report',
        description: 'Runs pre-finalisation compliance checks (deterministic layout check, Consumer Duty phrase check, placeholder checks), sets report status to FINALISED, generates and uploads the PDF report, and triggers client notifications.',
        auth: true,
        tags: ['AI'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Report CUID', example: 'rep123' },
        ],
        responses: [
            { status: 200, description: 'Report finalised and notifications sent', example: { success: true, data: { id: 'rep123', status: 'FINALISED', pdfUrl: 'https://...' } } },
            { status: 422, description: 'Compliance check failed', example: { success: false, error: { code: 'BUSINESS_RULE_VIOLATION', message: 'Pre-finalisation compliance checks failed.', details: ['Required section [Mortgage Details] is missing.'] } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/ai/extract-fact-find',
        summary: 'Extract structured fact-find fields from a document (broker)',
        description: 'Extracts structured fact-find fields from a PDF, PNG, or JPEG document (via multipart/form-data or presigned R2 storageKey JSON body) scoped to CLIENT1, CLIENT2, or JOINT. Read-only against case applicant names; performs no database writes.',
        auth: true,
        tags: ['AI'],
        params: [
            { name: 'file', in: 'body', required: false, type: 'File', description: 'Multipart PDF/PNG/JPEG upload (max 25 MB). Required unless storageKey is provided.' },
            { name: 'storageKey', in: 'body', required: false, type: 'string', description: 'Org/case-scoped R2 object key (`documents/{orgId}/cases/{caseId}/...`). Alternative to multipart file.', example: 'documents/org_123/cases/clf2xyz/partner-payslip.pdf' },
            { name: 'caseId', in: 'body', required: false, type: 'string', description: 'Case CUID used for read-only applicant name mismatch detection (`nameMatch`).', example: 'clf2xyz' },
            { name: 'documentCategory', in: 'body', required: false, type: 'string', description: 'Document category hint (Personal details, Employment, Income, Financial commitments, Credit report, Property details, Adverse credit, Goals & preferences, Vulnerability assessment, Other).', example: 'Employment' },
            { name: 'applicant', in: 'body', required: false, type: 'string', enum: ['CLIENT1', 'CLIENT2', 'JOINT'], description: 'Target applicant scope for extracted fields (defaults to CLIENT1).', example: 'CLIENT2' },
        ],
        responses: [
            {
                status: 200,
                description: 'Extracted fields scoped to target applicant',
                example: {
                    success: true,
                    data: {
                        extracted: { client2Employment: { employerName: 'NHS Trust', jobTitle: 'Nurse' } },
                        fieldsFound: 2,
                        documentCategory: 'Employment',
                        applicant: 'CLIENT2',
                        nameMatch: null,
                    },
                },
            },
            { status: 413, description: 'File exceeds 25 MB limit', example: { success: false, error: { code: 'FILE_TOO_LARGE', message: 'File exceeds the maximum allowed size of 25 MB.' } } },
            { status: 422, description: 'Validation error or unsupported file/applicant target', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'applicant must be one of CLIENT1, CLIENT2, or JOINT' } } },
            { status: 503, description: 'AI provider or storage unavailable', example: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'AI document extraction is not configured. Set OPENROUTER_API_KEY in your environment.' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/fact-find/extract',
        summary: 'Extract structured fact-find fields from a document (client portal)',
        description: 'Client-portal counterpart to /api/ai/extract-fact-find authenticated via portal session cookie/token. Uses the authenticated portal client\'s active case (`documents/{orgId}/portal-cases/{caseId}/...`) and defaults `applicant` to CLIENT1. Read-only; performs no database writes.',
        auth: false,
        tags: ['AI', 'Portal'],
        params: [
            { name: 'file', in: 'body', required: false, type: 'File', description: 'Multipart PDF/PNG/JPEG upload (max 25 MB). Required unless storageKey is provided.' },
            { name: 'storageKey', in: 'body', required: false, type: 'string', description: 'Portal-case-scoped R2 object key (`documents/{orgId}/portal-cases/{caseId}/...`).', example: 'documents/org_123/portal-cases/clf2xyz/passport.jpg' },
            { name: 'documentCategory', in: 'body', required: false, type: 'string', description: 'Document category hint.', example: 'Personal details' },
            { name: 'applicant', in: 'body', required: false, type: 'string', enum: ['CLIENT1', 'CLIENT2', 'JOINT'], description: 'Target applicant scope for extracted fields (defaults to CLIENT1).', example: 'CLIENT1' },
        ],
        responses: [
            {
                status: 200,
                description: 'Extracted fields scoped to target applicant',
                example: {
                    success: true,
                    data: {
                        extracted: { client1Personal: { firstName: 'Alice', lastName: 'Smith' } },
                        fieldsFound: 2,
                        documentCategory: 'Personal details',
                        applicant: 'CLIENT1',
                        nameMatch: null,
                    },
                },
            },
            { status: 401, description: 'Unauthenticated portal session', example: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Portal authentication required' } } },
            { status: 413, description: 'File exceeds 25 MB limit', example: { success: false, error: { code: 'FILE_TOO_LARGE', message: 'File exceeds the maximum allowed size of 25 MB.' } } },
            { status: 422, description: 'Validation error or unsupported file/applicant target', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'applicant must be one of CLIENT1, CLIENT2, or JOINT' } } },
            { status: 503, description: 'AI provider or storage unavailable', example: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'AI document extraction is not configured. Set OPENROUTER_API_KEY in your environment.' } } },
        ],
    },

    // ── Billing & Subscriptions ─────────────────────────────────────────────────
    {
        method: 'POST',
        path: '/api/billing/checkout',
        summary: 'Create Checkout Session',
        description: 'Creates a Stripe Checkout Session for upgrading an organization\'s plan to PROFESSIONAL or ENTERPRISE.',
        auth: true,
        tags: ['Billing'],
        params: [
            { name: 'plan', in: 'body', required: true, type: 'string', description: 'Subscription plan tier', enum: ['PROFESSIONAL', 'ENTERPRISE'] },
        ],
        responses: [
            { status: 200, description: 'Session created successfully', example: { success: true, data: { url: 'https://checkout.stripe.com/...' } } },
        ],
    },

    {
        method: 'GET',
        path: '/api/lenders',
        summary: 'Search lender directory',
        description: 'Returns up to 20 ACTIVE and LEGACY lenders matching the query. The Other sentinel is always last. INACTIVE lenders are excluded. Any authenticated org member may call this — used by adviser lender search.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'q', in: 'query', required: false, type: 'string', description: 'Optional name search', example: 'clydes' },
        ],
        responses: [
            {
                status: 200,
                description: 'Matching lenders',
                example: {
                    success: true,
                    data: [
                        { id: 'cm1', name: 'Clydesdale Bank PLC', normalizedName: 'clydesdale bank plc', status: 'ACTIVE', source: 'SEED' },
                        { id: 'cm-other', name: 'Other', normalizedName: 'other', status: 'ACTIVE', source: 'OTHER' },
                    ],
                },
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/admin/lenders',
        summary: 'List all lenders (admin)',
        description: 'ADMIN only. Lists every lender including INACTIVE, with FRN and lastSeenAt. Used by D&E monthly maintenance. Does not change adviser search.',
        auth: true,
        tags: ['Settings'],
        responses: [
            {
                status: 200,
                description: 'Full directory with counts',
                example: {
                    success: true,
                    data: [
                        { id: 'cm1', name: 'Perenna', normalizedName: 'perenna', fcaFrn: '956868', status: 'ACTIVE', source: 'SEED', lastSeenAt: '2026-09-01T06:00:00.000Z' },
                    ],
                    meta: { total: 190, active: 185, legacy: 4, inactive: 1, withFrn: 14 },
                },
            },
            { status: 403, description: 'Requires ADMIN', example: { success: false, error: { code: 'FORBIDDEN', message: 'Admin role required' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/admin/lenders',
        summary: 'Add a confirmed lender (admin)',
        description: 'ADMIN only. Inserts a lender after D&E confirms the firm on the FCA register. The name is immediately available on GET /api/lenders. Duplicate names and FRNs return 409. INACTIVE rows cannot be re-added; reactivate the existing row instead.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'name', in: 'body', required: true, type: 'string', description: 'Exact name from the FCA register', example: 'Perenna' },
            { name: 'fcaFrn', in: 'body', required: false, type: 'string', description: '6–7 digit FCA Firm Reference Number', example: '956868' },
            { name: 'status', in: 'body', required: false, type: 'string', description: 'ACTIVE or LEGACY. Defaults to ACTIVE.', enum: ['ACTIVE', 'LEGACY'] },
        ],
        responses: [
            {
                status: 201,
                description: 'Lender created',
                example: {
                    success: true,
                    data: { id: 'cm...', name: 'Perenna', normalizedName: 'perenna', fcaFrn: '956868', status: 'ACTIVE', source: 'SEED' },
                },
            },
            { status: 409, description: 'Name or FRN already exists', example: { success: false, error: { code: 'CONFLICT', message: 'A lender with this name already exists: "Perenna" (status: INACTIVE). If it is INACTIVE, update it instead of adding a duplicate.' } } },
            { status: 403, description: 'Requires ADMIN', example: { success: false, error: { code: 'FORBIDDEN', message: 'Admin role required' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/admin/lenders/other-usage',
        summary: 'Other-usage discovery report (admin)',
        description: 'ADMIN only. Ranked free-text names from ProductConsidered.lenderOtherName when advisers selected Other. Focus on alreadyInDirectory=false and count ≥ 3. Discovery is human-driven; the FCA cron does not search for new firms.',
        auth: true,
        tags: ['Settings'],
        responses: [
            {
                status: 200,
                description: 'Ranked Other names for this org',
                example: {
                    success: true,
                    data: [
                        { name: 'Perenna', normalizedName: 'perenna', count: 5, alreadyInDirectory: false, firstSeen: '2026-07-14T10:22:00.000Z', lastSeen: '2026-09-02T14:05:00.000Z', caseRefs: ['KOF-2026-0041'] },
                    ],
                    meta: { total: 2, pendingReview: 1 },
                },
            },
            { status: 403, description: 'Requires ADMIN', example: { success: false, error: { code: 'FORBIDDEN', message: 'Admin role required' } } },
        ],
    },

    // ── Settings & Integrations ─────────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/settings/integrations',
        summary: 'Get integrations keys',
        description: 'Fetches third-party integration settings (Equifax, Twilio) with sensitive API keys masked.',
        auth: true,
        tags: ['Settings'],
        responses: [
            { status: 200, description: 'Settings fetched successfully', example: { success: true, data: { equifax: { apiKey: 'sk_eq••••••••1234', enabled: true }, twilio: { accountSid: 'AC...', authToken: '••••••••', enabled: false } } } },
        ],
    },
    {
        method: 'PUT',
        path: '/api/settings/integrations',
        summary: 'Update integrations keys',
        description: 'Updates third-party integration settings. Enforces ADMIN role. Preserves existing secrets if they are passed back masked.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'equifax', in: 'body', required: false, type: 'object', description: 'Equifax configuration' },
            { name: 'twilio', in: 'body', required: false, type: 'object', description: 'Twilio configuration' },
        ],
        responses: [
            { status: 200, description: 'Settings updated successfully', example: { success: true, message: 'Integration settings updated successfully' } },
        ],
    },
    {
        method: 'GET',
        path: '/api/settings/advisers',
        summary: 'List advisers',
        description: 'Returns a list of all advisers in the organisation. Enforces ADMIN role.',
        auth: true,
        tags: ['Settings'],
        responses: [
            {
                status: 200,
                description: 'Advisers list',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'usr_adviser1',
                            email: 'jane.smith@example.com',
                            firstName: 'Jane',
                            lastName: 'Smith',
                            role: 'ADVISER',
                            isActive: true,
                            invitePending: false,
                            inviteTokenExpiry: null,
                            canViewAllClients: false,
                            canViewAccountDetails: false,
                            canViewAiSummaries: false,
                            createdAt: '2026-07-17T10:00:00.000Z'
                        }
                    ]
                }
            },
            { status: 401, description: 'Not authenticated', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in' } } },
            { status: 403, description: 'Forbidden - ADMIN required', example: { success: false, error: { code: 'FORBIDDEN', message: 'Admin role is required' } } }
        ]
    },
    {
        method: 'POST',
        path: '/api/settings/advisers',
        summary: 'Invite adviser',
        description: 'Creates a pending adviser shell record, generates a 48h invite token, and sends an invite email. Enforces ADMIN role.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'email', in: 'body', required: true, type: 'string', description: 'Adviser email address', example: 'jane.smith@example.com' },
            { name: 'firstName', in: 'body', required: true, type: 'string', description: 'First name', example: 'Jane' },
            { name: 'lastName', in: 'body', required: true, type: 'string', description: 'Last name', example: 'Smith' },
            { name: 'canViewAllClients', in: 'body', required: false, type: 'boolean', description: 'Permission to view all clients (default: false)', example: false },
            { name: 'canViewAccountDetails', in: 'body', required: false, type: 'boolean', description: 'Permission to view full financial account details (default: false)', example: false },
            { name: 'canViewAiSummaries', in: 'body', required: false, type: 'boolean', description: 'Permission to view AI reports (default: false)', example: false }
        ],
        responses: [
            {
                status: 201,
                description: 'Adviser invited',
                example: {
                    success: true,
                    data: {
                        id: 'usr_adviser1',
                        email: 'jane.smith@example.com'
                    }
                }
            },
            { status: 409, description: 'Conflict - Adviser already exists', example: { success: false, error: { code: 'CONFLICT', message: 'An adviser with this email already exists in your organisation.' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' } } }
        ]
    },
    {
        method: 'PATCH',
        path: '/api/settings/advisers/[id]',
        summary: 'Update adviser visibility/status',
        description: 'Updates an adviser\'s status (active/inactive) or visibility permission flags. Enforces ADMIN role.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Adviser user CUID', example: 'usr_adviser1' },
            { name: 'isActive', in: 'body', required: false, type: 'boolean', description: 'Adviser active status', example: true },
            { name: 'canViewAllClients', in: 'body', required: false, type: 'boolean', description: 'Permission to view all clients', example: true },
            { name: 'canViewAccountDetails', in: 'body', required: false, type: 'boolean', description: 'Permission to view account details', example: true },
            { name: 'canViewAiSummaries', in: 'body', required: false, type: 'boolean', description: 'Permission to view AI summaries', example: true }
        ],
        responses: [
            {
                status: 200,
                description: 'Adviser updated',
                example: {
                    success: true,
                    data: {
                        id: 'usr_adviser1',
                        email: 'jane.smith@example.com',
                        isActive: true,
                        canViewAllClients: true,
                        canViewAccountDetails: true,
                        canViewAiSummaries: true
                    }
                }
            },
            { status: 404, description: 'Adviser not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Adviser not found.' } } }
        ]
    },
    {
        method: 'DELETE',
        path: '/api/settings/advisers/[id]',
        summary: 'Delete adviser',
        description: 'Permanently deletes an adviser record. Adviser must be deactivated first. Enforces ADMIN role.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Adviser user CUID', example: 'usr_adviser1' }
        ],
        responses: [
            {
                status: 200,
                description: 'Adviser deleted',
                example: {
                    success: true,
                    message: 'Adviser permanently deleted.'
                }
            },
            { status: 409, description: 'Conflict - Adviser is active', example: { success: false, error: { code: 'CONFLICT', message: 'Adviser must be deactivated before deletion. Deactivate them first.' } } },
            { status: 404, description: 'Adviser not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Adviser not found.' } } }
        ]
    },
    {
        method: 'POST',
        path: '/api/settings/advisers/[id]/resend-invite',
        summary: 'Resend invite',
        description: 'Regenerates a 48h invite token and resends the invitation email to a pending adviser. Enforces ADMIN role.',
        auth: true,
        tags: ['Settings'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Adviser user CUID', example: 'usr_adviser1' }
        ],
        responses: [
            {
                status: 200,
                description: 'Invite resent',
                example: {
                    success: true,
                    message: 'Invite resent successfully.'
                }
            },
            { status: 404, description: 'Pending adviser not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Pending adviser not found.' } } }
        ]
    },
    {
        method: 'POST',
        path: '/api/advisers/accept-invite',
        summary: 'Accept adviser invite',
        description: 'Accepts an adviser invitation link. Validates token expiry, links the Clerk user ID, and activates the adviser user. Bypasses standard auth wrapper so a user mid sign-up can accept.',
        auth: false,
        tags: ['Settings'],
        params: [
            { name: 'token', in: 'body', required: true, type: 'string', description: 'Secret invite token', example: 'invite_token_hex' }
        ],
        responses: [
            {
                status: 200,
                description: 'Invite accepted successfully',
                example: {
                    success: true,
                    message: 'Invite accepted. Welcome to KO Broker.'
                }
            },
            { status: 400, description: 'Invalid, used, or expired token', example: { success: false, error: { code: 'INVALID_TOKEN', message: 'Invite link is invalid or has already been used.' } } },
            { status: 401, description: 'Missing user ID header', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in to accept an invite.' } } }
        ]
    },

    // ── Webhooks & System Integrations ──────────────────────────────────────────
    {
        method: 'POST',
        path: '/api/webhooks/email',
        summary: 'Email webhook receiver',
        description: 'Handles inbound email webhooks. Verifies signature via Svix (if secret configured) or API secret key, resolves client by sender email, and creates an INBOUND Message record linked to the case timeline.',
        auth: false,
        tags: ['System'],
        params: [
            { name: 'from', in: 'body', required: true, type: 'object', description: 'Sender details' },
            { name: 'to', in: 'body', required: true, type: 'array', description: 'Recipient list' },
            { name: 'subject', in: 'body', required: true, type: 'string', description: 'Email subject' },
            { name: 'text', in: 'body', required: false, type: 'string', description: 'Email plaintext body' },
        ],
        responses: [
            { status: 201, description: 'Inbound message logged', example: { success: true, messageId: 'msgInbound123' } },
        ],
    },
    {
        method: 'POST',
        path: '/api/webhooks/stripe',
        summary: 'Stripe webhook receiver',
        description: 'Ingests Stripe subscription events (checkout.session.completed, customer.subscription.updated/deleted) to update the organization\'s subscription plan tier in real-time.',
        auth: false,
        tags: ['System'],
        responses: [
            { status: 200, description: 'Webhook processed successfully', example: { received: true } },
        ],
    },
    {
        method: 'POST',
        path: '/api/webhooks/clerk',
        summary: 'Clerk webhook receiver',
        description: 'Ingests Clerk authentication events (user.created, organization.created, organizationMembership.created) to sync users, organizations, and memberships with the local database.',
        auth: false,
        tags: ['System'],
        responses: [
            { status: 200, description: 'Webhook processed successfully', example: { success: true } },
        ],
    },
    // ── Client Portal ───────────────────────────────────────────────────────────
    {
        method: 'POST',
        path: '/api/portal/invite',
        summary: 'Invite client to portal',
        description: 'Generates a secure single-use portalAccessToken for the client, initializes the FactFind JSON structure with pre-populated client details, and sends onboarding links via Resend (email) and Twilio (SMS).',
        auth: true,
        tags: ['Portal'],
        params: [
            { name: 'caseId', in: 'body', required: true, type: 'string', description: 'Case ID CUID', example: 'clf2xyz' },
        ],
        responses: [
            { status: 201, description: 'Portal invite generated and notifications sent', example: { success: true, message: 'Onboarding invitation sent successfully.' } },
            { status: 404, description: 'Case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/verify-token',
        summary: 'Verify portal setup token',
        description: 'Checks if a magic link portalAccessToken is valid and returns basic client metadata to prompt account setup.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'token', in: 'body', required: true, type: 'string', description: 'Secret magic token', example: 'd3b07384...' },
        ],
        responses: [
            { status: 200, description: 'Token is valid', example: { success: true, data: { email: 'james@example.com', firstName: 'James', lastName: 'Osei' } } },
            { status: 404, description: 'Invalid or expired token', example: { success: false, error: { code: 'NOT_FOUND', message: 'Invalid or expired setup token' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/setup',
        summary: 'Setup client account',
        description: 'Consumes the portalAccessToken, sets the password, and creates the authenticated client session cookie.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'token', in: 'body', required: true, type: 'string', description: 'Setup token', example: 'd3b07384...' },
            { name: 'password', in: 'body', required: true, type: 'string', description: 'New password for the client portal', example: 'P@ssword123!' },
        ],
        responses: [
            { status: 200, description: 'Client portal account configured successfully', example: { success: true, message: 'Account configured successfully.' } },
            { status: 404, description: 'Token not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Invalid or expired setup token' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/login',
        summary: 'Client portal login',
        description: 'Authenticates a client using email and password, returning a secure client_session JWT cookie.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'email', in: 'body', required: true, type: 'string', description: 'Client email address', example: 'james@example.com' },
            { name: 'password', in: 'body', required: true, type: 'string', description: 'Client password', example: 'P@ssword123!' },
        ],
        responses: [
            { status: 200, description: 'Login successful', example: { success: true, data: { id: 'clx1abc', email: 'james@example.com' } } },
            { status: 401, description: 'Invalid credentials', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/logout',
        summary: 'Client portal logout',
        description: 'Clears the client_session cookie to end the session.',
        auth: false,
        tags: ['Portal'],
        responses: [
            { status: 200, description: 'Logged out successfully', example: { success: true } },
        ],
    },
    {
        method: 'GET',
        path: '/api/portal/fact-find',
        summary: 'Get client fact-find',
        description: 'Fetches the current case FactFind JSON questionnaire. Authenticates via client_session cookie.',
        auth: false,
        tags: ['Portal'],
        responses: [
            { status: 200, description: 'Fact-find record returned', example: { success: true, data: { personalDetails: {}, employmentDetails: {}, completedAt: null } } },
        ],
    },
    {
        method: 'PUT',
        path: '/api/portal/fact-find',
        summary: 'Update client fact-find',
        description: 'Updates sections of the FactFind. Fails with 403 Forbidden if marked completed.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'personalDetails', in: 'body', required: false, type: 'object', description: 'Step 1 personal details block' },
            { name: 'employmentDetails', in: 'body', required: false, type: 'object', description: 'Step 2 employment details block' },
            { name: 'incomeDetails', in: 'body', required: false, type: 'object', description: 'Step 3 income details block' },
            { name: 'expenditureDetails', in: 'body', required: false, type: 'object', description: 'Step 4 expenditure details block' },
            { name: 'propertyDetails', in: 'body', required: false, type: 'object', description: 'Step 5 property details block' },
            { name: 'existingMortgages', in: 'body', required: false, type: 'object', description: 'Step 6 existing mortgages block' },
            { name: 'clientPreferences', in: 'body', required: false, type: 'object', description: 'Step 7 preferences & vulnerability answers block' },
        ],
        responses: [
            { status: 200, description: 'Fact-find updated successfully', example: { success: true, data: { id: 'ff123', completedAt: null } } },
            { status: 403, description: 'Fact-find is completed and locked', example: { success: false, error: { code: 'FORBIDDEN', message: 'This fact-find is already complete and cannot be edited.' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/fact-find/complete',
        summary: 'Complete client fact-find',
        description: 'Marks FactFind completedAt to lock editing, runs vulnerability scoring, logs a completed audit trail event, and alerts the broker via Resend email and in-app thread update.',
        auth: false,
        tags: ['Portal'],
        responses: [
            { status: 200, description: 'Fact-find complete status locked', example: { success: true, data: { completedAt: '2026-06-26T12:00:00Z' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/portal/messages',
        summary: 'Get client messages',
        description: 'Fetches the in-app 2-way conversation thread between client and broker. Authenticates via client_session cookie.',
        auth: false,
        tags: ['Portal'],
        responses: [
            { status: 200, description: 'List of messages in chronological order', example: { success: true, data: [{ direction: 'INBOUND', body: 'Hello adviser' }] } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/messages',
        summary: 'Send client message',
        description: 'Sends a message to the adviser. Creates an INBOUND Message record in the database.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'body', in: 'body', required: true, type: 'string', description: 'Message body text', example: 'I have uploaded my proof of address.' },
        ],
        responses: [
            { status: 201, description: 'Message sent', example: { success: true, data: { id: 'msg999', direction: 'INBOUND', body: 'I have uploaded my proof of address.' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/portal/documents',
        summary: 'Client upload document',
        description: 'Uploads verification documents (ID, Income proof, etc.) to Cloudflare R2 and links them to the client record. Authenticates via client_session cookie.',
        auth: false,
        tags: ['Portal'],
        params: [
            { name: 'file', in: 'body', required: true, type: 'file', description: 'File to upload (max 50 MB)' },
            { name: 'name', in: 'body', required: true, type: 'string', description: 'Display name', example: 'Passport.pdf' },
            { name: 'documentType', in: 'body', required: true, type: 'string', description: 'Document type', enum: ['ID', 'INCOME', 'FINANCIAL', 'OTHER'] },
        ],
        responses: [
            { status: 201, description: 'File uploaded and logged in Case documents', example: { success: true, data: { id: 'doc999', name: 'Passport.pdf', storageUrl: 'https://...' } } },
        ],
    },

    // ── Intelligence (PRD-15) ────────────────────────────────────────────────

    // ── Intelligence (PRD-15) ────────────────────────────────────────────────

    {
        method: 'GET',
        path: '/api/cron/intelligence-rates',
        summary: 'Ingest BoE quoted rate series (GET / Vercel Cron)',
        description: 'Vercel Cron scheduled endpoint (daily at 07:00 UTC). Ingests the 6 verified Bank of England benchmark rate series via _iadb-fromshowcolumns.asp CSV (IUMBV34 2yr fixed, IUMBV42 5yr fixed, IUMBV48 variable 75% LTV, CFMBJ78 effective fixed dwellings, CFMHSDE effective avg dwellings, IUDBEDR Official Bank Rate). Validates response titles, upserts RateSeriesPoint, updates DataFeedStatus for BOE_RATES, and alerts if stale > 40 days. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Ingest succeeded', example: { ok: true, feedStatus: 'success', seriesIngested: 5, ranAt: '2026-09-08T07:00:00.000Z' } },
            { status: 401, description: 'Unauthorized — invalid CRON_SECRET', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET is required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'POST',
        path: '/api/cron/intelligence-rates',
        summary: 'Manually trigger BoE rate ingest',
        description: 'Manual or webhook trigger to immediately run the Bank of England rate ingest job. Idempotent. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Ingest succeeded', example: { ok: true, feedStatus: 'success', seriesIngested: 5, ranAt: '2026-09-08T07:00:00.000Z' } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'GET',
        path: '/api/cron/intelligence-prices',
        summary: 'Ingest HMLR house price aggregates (GET / Vercel Cron)',
        description: 'Vercel Cron scheduled endpoint (daily at 08:00 UTC). Queries HM Land Registry SPARQL endpoint for sold prices grouped by outward code (up to 50 outward codes per run). Computes median price, 12-month change %, and transaction count, and upserts into LocalPriceStat. Updates DataFeedStatus for HMLR_PRICES. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'HMLR ingest completed', example: { ok: true, feedStatus: 'success', codesProcessed: 6, results: [{ outwardCode: 'SW1A', status: 'upserted', medianPrice: 1250000, txnCount: 48 }], ranAt: '2026-09-08T08:00:00.000Z' } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'POST',
        path: '/api/cron/intelligence-prices',
        summary: 'Manually trigger HMLR price ingest',
        description: 'Manual or webhook trigger to refresh HM Land Registry sold-price aggregates. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'HMLR ingest completed', example: { ok: true, feedStatus: 'noop', codesProcessed: 0, results: [], ranAt: '2026-09-08T08:00:00.000Z' } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'GET',
        path: '/api/cron/message-email-digests',
        summary: 'Process delayed client message digest emails (GET / Vercel Cron)',
        description: 'Vercel Cron scheduled endpoint (daily at 06:00 UTC). Sends batched email notifications for unread adviser messages (up to 50 due digests per run) and piggybacks orphaned R2 upload cleanup (PRD-19) plus client rate-end renewal alerts (PRD-24). Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['System'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Digest run completed', example: { ok: true, processed: 3, skipped: 1 } },
            { status: 401, description: 'Unauthorized — invalid CRON_SECRET', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET is required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'POST',
        path: '/api/cron/message-email-digests',
        summary: 'Manually trigger message email digests',
        description: 'Manual or webhook trigger for delayed client message digest emails. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['System'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Digest run completed', example: { ok: true, processed: 0, skipped: 0 } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
            { status: 503, description: 'CRON_SECRET required in production', example: { error: 'CRON_SECRET is required in production' } },
        ],
    },

    {
        method: 'GET',
        path: '/api/cron/lenders-fca',
        summary: 'Verify lender FRNs from FCA FS Register (GET / Vercel Cron)',
        description: 'Vercel Cron scheduled endpoint (monthly, 1st at 06:00 UTC). Verification only: checks existing lenders that have an FRN, updates lastSeenAt, and marks long-absent FCA lenders INACTIVE (32-day grace; never if referenced by an active case or product). Does not discover new firms. New names are added by D&E via POST /api/admin/lenders after reviewing GET /api/admin/lenders/other-usage. Updates DataFeedStatus for FCA_LENDERS. Requires FCA_API_EMAIL and FCA_API_KEY. Protected by CRON_SECRET in production.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Verification completed', example: { ok: true, feedStatus: 'success', lendersWithFrn: 12, verified: 12, stillActive: 11, noLongerActive: 1, notFound: 0, markedInactive: 0 } },
            { status: 401, description: 'Unauthorized — invalid CRON_SECRET', example: { error: 'Unauthorized' } },
            { status: 503, description: 'Missing CRON_SECRET or FCA API credentials', example: { ok: false, error: 'FCA_API_EMAIL and FCA_API_KEY are required. Register for a free key at https://register.fca.org.uk/developer/s/' } },
        ],
    },

    {
        method: 'POST',
        path: '/api/cron/lenders-fca',
        summary: 'Manually trigger FCA lender FRN verification',
        description: 'Manual or webhook trigger for the monthly FCA FS Register verification (no automated discovery). Protected by CRON_SECRET in production. Returns HTTP 503 if FCA_API_EMAIL or FCA_API_KEY is unset.',
        auth: false,
        tags: ['Intelligence'],
        params: [
            { name: 'authorization', in: 'body', required: false, type: 'string', description: 'Bearer <CRON_SECRET> header required in production', example: 'Bearer cron_secret_abc123' },
        ],
        responses: [
            { status: 200, description: 'Ingest succeeded or no-op', example: { ok: true, feedStatus: 'no-op' } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
            { status: 503, description: 'Missing CRON_SECRET or FCA API credentials', example: { ok: false, error: 'FCA_API_EMAIL and FCA_API_KEY are required. Register for a free key at https://register.fca.org.uk/developer/s/' } },
        ],
    },

    {
        method: 'GET',
        path: '/api/intelligence/overview',
        summary: 'Market overview (Rate Cards & Signal)',
        description: 'Returns cached BoE rate benchmarks (2yr fixed, 5yr fixed, variable 75% LTV, effective new fixed dwellings, and Official Bank Rate), retrievedAt timestamps, 12-month changes in basis points, market signal (IMPROVING/STABLE/WORSENING), and data feed health statuses. Reads purely from local database cache with zero live HTTP calls.',
        auth: true,
        tags: ['Intelligence'],
        responses: [
            {
                status: 200,
                description: 'Overview data with rate cards and feed health',
                example: {
                    success: true,
                    data: {
                        rates: [
                            { seriesId: 'IUMBV34', label: '2yr Fixed (75% LTV)', value: 5.39, change12mBps: -48, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                            { seriesId: 'IUMBV42', label: '5yr Fixed (75% LTV)', value: 5.19, change12mBps: -35, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                            { seriesId: 'IUMBV48', label: 'Variable Rate (75% LTV)', value: 4.22, change12mBps: -25, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                            { seriesId: 'CFMBJ78', label: 'Effective Fixed (Dwellings)', value: 3.94, change12mBps: -41, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                            { seriesId: 'IUDBEDR', label: 'Official Bank Rate', value: 4.00, change12mBps: -75, asAt: '2026-12-02T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                        ],
                        marketSignal: 'IMPROVING',
                        feedStatuses: [
                            { feedId: 'BOE_RATES', lastSuccessAt: '2026-09-08T07:00:00.000Z', lastAttemptAt: '2026-09-08T07:00:00.000Z', lastError: null, isStale: false },
                            { feedId: 'HMLR_PRICES', lastSuccessAt: '2026-09-08T08:00:00.000Z', lastAttemptAt: '2026-09-08T08:00:00.000Z', lastError: null, isStale: false },
                            { feedId: 'FCA_LENDERS', lastSuccessAt: '2026-09-01T06:00:00.000Z', lastAttemptAt: '2026-09-01T06:00:00.000Z', lastError: null, isStale: false },
                        ],
                    },
                },
            },
            { status: 401, description: 'Unauthorized', example: { success: false, error: { code: 'UNAUTHORIZED', message: 'You must be signed in to access this resource' } } },
            { status: 403, description: 'Forbidden — plan gate', example: { success: false, error: { code: 'FORBIDDEN', message: "Feature 'mortgage_intelligence' is not available on your plan." } } },
        ],
    },

    {
        method: 'GET',
        path: '/api/intelligence/rates/current',
        summary: 'Current benchmark rates (Calculator context)',
        description: 'Slim payload for calculator panels and quick context widgets. Returns fixed2yr, fixed5yr, variable75, and Official Bank Rate with asAt and retrievedAt dates.',
        auth: true,
        tags: ['Intelligence'],
        responses: [
            {
                status: 200,
                description: 'Current rates',
                example: {
                    success: true,
                    data: {
                        fixed2yr: { value: 5.39, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                        fixed5yr: { value: 5.19, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                        variable75: { value: 4.22, asAt: '2026-10-01T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                        bankRate: { value: 4.00, asAt: '2026-12-02T00:00:00.000Z', retrievedAt: '2026-12-04T07:00:00.000Z' },
                    },
                },
            },
        ],
    },
    {
        method: 'POST',
        path: '/api/intelligence/rates/refresh',
        summary: 'Admin manual refresh for BoE rates (PRD-27 B27-7)',
        description: 'Admin-only endpoint that runs BoE rate ingestion server-side without exposing CRON_SECRET to the browser.',
        auth: true,
        tags: ['Intelligence'],
        responses: [
            { status: 200, description: 'BoE ingest completed', example: { success: true, data: { feedStatus: 'success', ranAt: '2026-12-04T09:00:00.000Z', results: [] } } },
            { status: 403, description: 'Forbidden — ADMIN role required', example: { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions. Required role: ADMIN' } } },
        ],
    },

    {
        method: 'GET',
        path: '/api/intelligence/cases/:caseId/preview',
        summary: 'Case pre-flight preview (Confirm box)',
        description: 'Assembles Case + Client + FactFind figures for the pre-flight confirmation dialog. Every field returns { value, present } — missing data returns present: false, never £0 or fabricated numbers. Restricted advisers can only preview cases assigned to them.',
        auth: true,
        tags: ['Intelligence'],
        params: [
            { name: 'caseId', in: 'path', required: true, type: 'string', description: 'Target case ID', example: 'cmttb96si0006ns9vtlkurk6g' },
        ],
        responses: [
            {
                status: 200,
                description: 'Pre-flight case figures',
                example: {
                    success: true,
                    data: {
                        caseLabel: 'KO-INTEL-123456 — Jane Doe',
                        postcode: { value: 'SW1A 2AA', present: true },
                        propertyValue: { value: 450000, present: true },
                        deposit: { value: 130000, present: true },
                        mortgageAmount: { value: 320000, present: true },
                        termYears: { value: 25, present: true },
                        grossIncome: { value: 95000, present: true },
                        secondIncome: { value: null, present: false },
                        monthlyCommitments: { value: 600, present: true },
                    },
                },
            },
            { status: 404, description: 'Case not found or invisible to caller', example: { success: false, error: { code: 'NOT_FOUND', message: 'Case not found' } } },
        ],
    },

    {
        method: 'POST',
        path: '/api/intelligence/snapshots',
        summary: 'Generate intelligence snapshot (Create)',
        description: 'Validates inputs using CreateSnapshotSchema, executes the formula engine, resolves geography via PostcodeGeography, generates non-advisory insight and watch paragraphs, and INSERT-ONLY records a CaseIntelligenceSnapshot. Subsequent generations create new rows to preserve an audit trail. Returns fully rendered SnapshotResponse.',
        auth: true,
        tags: ['Intelligence'],
        params: [
            { name: 'postcode', in: 'body', required: true, type: 'string', description: 'Full or outward UK postcode', example: 'SW1A 2AA' },
            { name: 'propertyValue', in: 'body', required: true, type: 'number', description: 'Property valuation (£)', example: 450000 },
            { name: 'mortgageAmount', in: 'body', required: true, type: 'number', description: 'Mortgage loan amount (£)', example: 320000 },
            { name: 'termYears', in: 'body', required: true, type: 'number', description: 'Mortgage term (1–40 years)', example: 25 },
            { name: 'source', in: 'body', required: true, type: 'string', description: 'Origin of figures', enum: ['MANUAL', 'CONFIRMED_FROM_CASE'] },
            { name: 'caseId', in: 'body', required: false, type: 'string', description: 'Required when source=CONFIRMED_FROM_CASE', example: 'cmttb96si0006ns9vtlkurk6g' },
            { name: 'confirmedAt', in: 'body', required: false, type: 'string', description: 'ISO timestamp (required when source=CONFIRMED_FROM_CASE)', example: '2026-09-08T23:45:00.000Z' },
            { name: 'deposit', in: 'body', required: false, type: 'number', description: 'Deposit amount (£)', example: 130000 },
            { name: 'grossIncome', in: 'body', required: false, type: 'number', description: 'Primary gross annual income (£)', example: 95000 },
            { name: 'secondIncome', in: 'body', required: false, type: 'number', description: 'Second applicant gross annual income (£)', example: 35000 },
            { name: 'monthlyCommitments', in: 'body', required: false, type: 'number', description: 'Monthly credit obligations (£)', example: 600 },
        ],
        responses: [
            {
                status: 201,
                description: 'Snapshot generated and stored',
                example: {
                    success: true,
                    data: {
                        id: 'cmttbk4vr000bnseaj8l3ey2x',
                        orgId: 'org_123',
                        caseId: 'cmttb96si0006ns9vtlkurk6g',
                        source: 'CONFIRMED_FROM_CASE',
                        generatedAt: '2026-09-08T23:47:12.183Z',
                        postcode: 'SW1A 2AA',
                        outwardCode: 'SW1A',
                        propertyValue: 450000,
                        mortgageAmount: 320000,
                        termYears: 25,
                        deposit: 130000,
                        grossIncome: 95000,
                        monthlyCommitments: 600,
                        ltv: 71.11,
                        lti: 3.37,
                        dti: 7.58,
                        dtiBand: 'LOW',
                        monthlyPayment: 1765.97,
                        marketSignal: 'IMPROVING',
                        insightText: 'The loan-to-value ratio is 71.1%. At the 4.43% 2-year fixed benchmark (BoE, September 2026), an indicative repayment figure would be £1,766 per month over 25 years.',
                        watchText: null,
                        geography: {
                            region: 'London',
                            adminDistrict: 'Westminster',
                            constituency: 'Cities of London and Westminster',
                        },
                        outputsJson: {
                            benchmarkRate2yr: 4.43,
                            monthlyAt2yr: 1765.97,
                            benchmarkRate5yr: 4.18,
                            monthlyAt5yr: 1721.45,
                            medianPriceLocal: 1250000,
                            change12mPctLocal: 3.2,
                        },
                        sourcesJson: {
                            rates: { asAt: '2026-09-01T00:00:00.000Z', series: ['IUMBV42', 'IUMBV44', 'IUMBV47'] },
                            localPrices: { outwardCode: 'SW1A', asOf: '2026-09-08T00:00:00.000Z' },
                        },
                    },
                },
            },
            { status: 422, description: 'Zod Validation Error on payload', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', fields: { caseId: ['caseId is required when source is CONFIRMED_FROM_CASE'] } } } },
            { status: 503, description: 'Benchmark rates not yet ingested into database', example: { success: false, error: { code: 'RATE_DATA_NOT_READY', message: 'Rate data is not yet available. Please trigger the BoE rates ingest cron.' } } },
        ],
    },

    {
        method: 'GET',
        path: '/api/intelligence/snapshots',
        summary: 'List snapshots history',
        description: 'Returns snapshots for the authenticated organization, optionally filtered by ?caseId=. Sorted newest first (ORDER BY generatedAt DESC).',
        auth: true,
        tags: ['Intelligence'],
        params: [
            { name: 'caseId', in: 'query', required: false, type: 'string', description: 'Filter snapshots by Case ID', example: 'cmttb96si0006ns9vtlkurk6g' },
        ],
        responses: [
            {
                status: 200,
                description: 'List of snapshots',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'cmttbk4vr000bnseaj8l3ey2x',
                            caseId: 'cmttb96si0006ns9vtlkurk6g',
                            source: 'CONFIRMED_FROM_CASE',
                            generatedAt: '2026-09-08T23:47:12.183Z',
                            postcode: 'SW1A 2AA',
                            ltv: 71.11,
                            monthlyPayment: 1765.97,
                            marketSignal: 'IMPROVING',
                            insightText: 'The loan-to-value ratio is 71.1%...',
                        },
                    ],
                },
            },
        ],
    },

    {
        method: 'GET',
        path: '/api/intelligence/snapshots/:id',
        summary: 'Get snapshot by ID (Replay normalized response)',
        description: 'Fetches a single snapshot by ID for UI replay and audit inspection. Returns the normalized SnapshotResponse contract (ISO string dates, structured geography, typed outputsJson, and sourcesJson). Org-scoped — returns 404 if belonging to another organisation.',
        auth: true,
        tags: ['Intelligence'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Snapshot CUID', example: 'cmttbk4vr000bnseaj8l3ey2x' },
        ],
        responses: [
            {
                status: 200,
                description: 'Normalized snapshot contract',
                example: {
                    success: true,
                    data: {
                        id: 'cmttbk4vr000bnseaj8l3ey2x',
                        orgId: 'org_123',
                        caseId: 'cmttb96si0006ns9vtlkurk6g',
                        source: 'CONFIRMED_FROM_CASE',
                        generatedAt: '2026-09-08T23:47:12.183Z',
                        postcode: 'SW1A 2AA',
                        outwardCode: 'SW1A',
                        propertyValue: 450000,
                        mortgageAmount: 320000,
                        termYears: 25,
                        deposit: 130000,
                        grossIncome: 95000,
                        monthlyCommitments: 600,
                        ltv: 71.11,
                        lti: 3.37,
                        dti: 7.58,
                        dtiBand: 'LOW',
                        monthlyPayment: 1765.97,
                        marketSignal: 'IMPROVING',
                        insightText: 'The loan-to-value ratio is 71.1%. At the 4.43% 2-year fixed benchmark (BoE, September 2026), an indicative repayment figure would be £1,766 per month over 25 years.',
                        watchText: null,
                        geography: {
                            region: 'London',
                            adminDistrict: 'Westminster',
                            constituency: 'Cities of London and Westminster',
                        },
                        outputsJson: {
                            benchmarkRate2yr: 4.43,
                            monthlyAt2yr: 1765.97,
                            benchmarkRate5yr: 4.18,
                            monthlyAt5yr: 1721.45,
                        },
                        sourcesJson: {
                            rates: { asAt: '2026-09-01T00:00:00.000Z' },
                            localPrices: { outwardCode: 'SW1A', asOf: '2026-09-08T00:00:00.000Z' },
                        },
                    },
                },
            },
            { status: 404, description: 'Snapshot not found in caller organisation', example: { success: false, error: { code: 'NOT_FOUND', message: 'Snapshot not found' } } },
        ],
    },

    {
        method: 'POST',
        path: '/api/intelligence/snapshots/:id/copy-to-notes',
        summary: 'Copy snapshot block to Case adviser notes',
        description: 'Appends a formatted J4 compliance block ([Mortgage Intelligence · Date], insight text, sources, and regulatory non-advice disclaimer) to Case.adviserNotes. Only available for case-linked snapshots. Logs an immutable audit event Case / INTELLIGENCE_COPIED_TO_NOTES.',
        auth: true,
        tags: ['Intelligence'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Snapshot CUID', example: 'cmttbk4vr000bnseaj8l3ey2x' },
        ],
        responses: [
            {
                status: 200,
                description: 'Notes successfully appended',
                example: {
                    success: true,
                    data: {
                        caseId: 'cmttb96si0006ns9vtlkurk6g',
                        snapshotId: 'cmttbk4vr000bnseaj8l3ey2x',
                    },
                },
            },
            { status: 404, description: 'Snapshot or linked case not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Snapshot not found' } } },
            { status: 409, description: 'Conflict — snapshot is not linked to a case', example: { success: false, error: { code: 'CONFLICT', message: 'This snapshot is not linked to a case. Copy to notes is only available for case-linked snapshots.' } } },
        ],
    },

    // ── Protection Policies (PRD-21) ────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/protection',
        summary: 'List protection policies',
        description: 'Lists org-scoped protection policies with filters (`clientId`, `caseId`, `type`, `status`, `adviser`, `from`/`to` on `businessDoneAt`), pagination, adviser scoping, and filter-aware totals (`policyCount`, `totalMonthlyPremium`, `totalCover`).',
        auth: true,
        tags: ['Protection'],
        params: [
            { name: 'clientId', in: 'query', required: false, type: 'string', description: 'Filter by client CUID' },
            { name: 'caseId', in: 'query', required: false, type: 'string', description: 'Filter by linked mortgage case CUID' },
            { name: 'type', in: 'query', required: false, type: 'string', description: 'Filter by policy type', enum: ['LIFE', 'INCOME_PROTECTION', 'CRITICAL_ILLNESS', 'LIFE_AND_CI', 'OTHER'] },
            { name: 'status', in: 'query', required: false, type: 'string', description: 'Filter by status', enum: ['QUOTED', 'APPLIED', 'IN_FORCE', 'DECLINED', 'CANCELLED'] },
            { name: 'adviser', in: 'query', required: false, type: 'string', description: 'Filter by assigned member or adviser user ID' },
            { name: 'from', in: 'query', required: false, type: 'string', description: 'Start date (YYYY-MM-DD) for businessDoneAt', example: '2026-01-01' },
            { name: 'to', in: 'query', required: false, type: 'string', description: 'End date (YYYY-MM-DD) for businessDoneAt', example: '2026-12-31' },
            { name: 'page', in: 'query', required: false, type: 'integer', description: 'Page number', example: 1 },
            { name: 'perPage', in: 'query', required: false, type: 'integer', description: 'Page size (max 100)', example: 25 },
        ],
        responses: [
            {
                status: 200,
                description: 'Paginated protection policies with filter-aware totals',
                example: {
                    success: true,
                    data: [
                        {
                            id: 'pol_1',
                            clientId: 'clx1abc',
                            type: 'LIFE',
                            provider: 'Aviva',
                            coverAmount: 250000,
                            monthlyPremium: 32,
                            status: 'IN_FORCE',
                        },
                    ],
                    meta: {
                        total: 1,
                        page: 1,
                        perPage: 25,
                        totals: { policyCount: 1, totalMonthlyPremium: 32, totalCover: 250000 },
                    },
                },
            },
        ],
    },
    {
        method: 'POST',
        path: '/api/protection',
        summary: 'Create protection policy',
        description: 'Creates a client-linked (and optionally case-linked) protection policy. Rejects VIEWER role (403), enforces `otherTypeName` when `type === "OTHER"`, verifies `caseId` belongs to the same org & client, and writes `PROTECTION_POLICY_CREATED` audit log.',
        auth: true,
        tags: ['Protection'],
        params: [
            { name: 'clientId', in: 'body', required: true, type: 'string', description: 'Client CUID', example: 'clx1abc' },
            { name: 'caseId', in: 'body', required: false, type: 'string', description: 'Optional linked case CUID (must belong to same client)' },
            { name: 'type', in: 'body', required: true, type: 'string', description: 'Protection type', enum: ['LIFE', 'INCOME_PROTECTION', 'CRITICAL_ILLNESS', 'LIFE_AND_CI', 'OTHER'] },
            { name: 'otherTypeName', in: 'body', required: false, type: 'string', description: 'Required when type === "OTHER"', example: 'Family income benefit' },
            { name: 'provider', in: 'body', required: false, type: 'string', description: 'Insurer / provider name', example: 'Aviva' },
            { name: 'policyNumber', in: 'body', required: false, type: 'string', description: 'Policy reference number' },
            { name: 'coverAmount', in: 'body', required: false, type: 'number', description: 'Sum assured in GBP (>= 0)', example: 250000 },
            { name: 'monthlyPremium', in: 'body', required: false, type: 'number', description: 'Monthly premium in GBP (>= 0)', example: 32 },
            { name: 'termYears', in: 'body', required: false, type: 'integer', description: 'Policy term in years', example: 25 },
            { name: 'status', in: 'body', required: false, type: 'string', description: 'Policy status (defaults to QUOTED)', enum: ['QUOTED', 'APPLIED', 'IN_FORCE', 'DECLINED', 'CANCELLED'] },
            { name: 'businessDoneAt', in: 'body', required: false, type: 'string', description: 'ISO / YYYY-MM-DD business done date' },
            { name: 'assignedMemberId', in: 'body', required: false, type: 'string', description: 'OrganisationMember ID' },
            { name: 'notes', in: 'body', required: false, type: 'string', description: 'Policy notes' },
        ],
        responses: [
            { status: 201, description: 'Protection policy created', example: { success: true, data: { id: 'pol_1', type: 'LIFE', status: 'IN_FORCE' } } },
            { status: 403, description: 'VIEWER role blocked', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers have read-only access.' } } },
            { status: 422, description: 'Validation error (e.g. missing otherTypeName or cross-client caseId)', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Linked case must belong to the same client.' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/protection/[id]',
        summary: 'Get protection policy',
        description: 'Returns a single org- & adviser-scoped protection policy.',
        auth: true,
        tags: ['Protection'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ProtectionPolicy CUID', example: 'pol_1' },
        ],
        responses: [
            { status: 200, description: 'Protection policy detail', example: { success: true, data: { id: 'pol_1', type: 'LIFE', status: 'IN_FORCE' } } },
            { status: 404, description: 'Policy not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Protection policy not found' } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/protection/[id]',
        summary: 'Update protection policy',
        description: 'Updates a protection policy with VIEWER read-only guard, merged OTHER validation, same-client case check, and PROTECTION_POLICY_UPDATED diff audit.',
        auth: true,
        tags: ['Protection'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ProtectionPolicy CUID', example: 'pol_1' },
        ],
        responses: [
            { status: 200, description: 'Protection policy updated', example: { success: true, data: { id: 'pol_1', status: 'IN_FORCE' } } },
            { status: 403, description: 'VIEWER role blocked', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers have read-only access.' } } },
            { status: 404, description: 'Policy not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Protection policy not found' } } },
            { status: 422, description: 'Validation error', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Specify the protection type when Other is selected.' } } },
        ],
    },
    {
        method: 'DELETE',
        path: '/api/protection/[id]',
        summary: 'Delete protection policy',
        description: 'Deletes a protection policy with VIEWER guard, org/adviser scoping, and PROTECTION_POLICY_DELETED audit entry.',
        auth: true,
        tags: ['Protection'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ProtectionPolicy CUID', example: 'pol_1' },
        ],
        responses: [
            { status: 200, description: 'Protection policy deleted', example: { success: true, data: { deleted: true } } },
            { status: 403, description: 'VIEWER role blocked', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers have read-only access.' } } },
            { status: 404, description: 'Policy not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Protection policy not found' } } },
        ],
    },

    // ── Commission & Fees (PRD-22) ──────────────────────────────────────────────
    {
        method: 'GET',
        path: '/api/cases/[id]/fees',
        summary: 'List case fees & totals',
        description: 'Lists broker fees and procuration fees on a case with header chip totals (`expectedTotal`, `receivedTotal`, `outstandingTotal`, `writtenOffTotal`). Enforces org isolation, adviser ownership, and `VIEWER` / commission permission blocks (`403`).',
        auth: true,
        tags: ['Commission'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
        ],
        responses: [
            {
                status: 200,
                description: 'Case fee rows and totals as decimal strings',
                example: {
                    success: true,
                    data: {
                        fees: [
                            { id: 'fee_1', feeKind: 'BROKER_FEE', payer: 'CLIENT', amountExpected: '495.00', basis: 'FIXED', status: 'NOT_RECEIVED', amountReceived: '0.00' },
                        ],
                        totals: { expectedTotal: '495.00', receivedTotal: '0.00', outstandingTotal: '495.00', writtenOffTotal: '0.00', feeCount: 1 },
                    },
                },
            },
            { status: 403, description: 'Forbidden (VIEWER or unrestricted/hidden financial permission)', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers cannot access commission or fee records.' } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cases/[id]/fees',
        summary: 'Create case fee line',
        description: 'Records a broker fee or procuration fee on a case. Defaults `payer` from `feeKind` (`BROKER_FEE -> CLIENT`, `PROC_FEE -> LENDER`), calculates `PERCENT_OF_LOAN` server-side using exact base-10 math, warns cleanly when `PROC_FEE` precedes lender selection, and writes `CASE_FEE_CREATED` audit diff.',
        auth: true,
        tags: ['Commission'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID', example: 'clf2xyz' },
            { name: 'feeKind', in: 'body', required: true, type: 'string', description: 'Fee type', enum: ['BROKER_FEE', 'PROC_FEE'] },
            { name: 'payer', in: 'body', required: false, type: 'string', description: 'Defaults from feeKind', enum: ['CLIENT', 'LENDER'] },
            { name: 'basis', in: 'body', required: false, type: 'string', description: 'FIXED or PERCENT_OF_LOAN (defaults FIXED)', enum: ['FIXED', 'PERCENT_OF_LOAN'] },
            { name: 'amountExpected', in: 'body', required: false, type: 'string', description: 'Expected GBP amount when basis=FIXED', example: '495.00' },
            { name: 'percent', in: 'body', required: false, type: 'string', description: 'Percent of loan when basis=PERCENT_OF_LOAN', example: '0.35' },
        ],
        responses: [
            { status: 201, description: 'Fee created with updated case totals & optional warnings', example: { success: true, data: { fee: { id: 'fee_1', amountExpected: '945.00' }, totals: { expectedTotal: '945.00', receivedTotal: '0.00', outstandingTotal: '945.00', writtenOffTotal: '0.00', feeCount: 1 } } } },
            { status: 403, description: 'Forbidden', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers cannot access commission or fee records.' } } },
            { status: 422, description: 'Validation error (invalid money, percent without loanAmount, or conflicting status)', example: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Percentage is required for percent-of-loan fees' } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/cases/[id]/fees/[feeId]',
        summary: 'Update case fee line',
        description: 'Updates expected/received amounts, status (`NOT_RECEIVED | PARTIALLY_RECEIVED | RECEIVED | WRITTEN_OFF`), or dates, invalidates cached `/api/fees/summary`, and writes `CASE_FEE_UPDATED` audit diff.',
        auth: true,
        tags: ['Commission'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID' },
            { name: 'feeId', in: 'path', required: true, type: 'string', description: 'CaseFee CUID' },
        ],
        responses: [
            { status: 200, description: 'Fee updated with recalculated totals', example: { success: true, data: { fee: { id: 'fee_1', status: 'RECEIVED', amountReceived: '495.00' }, totals: { expectedTotal: '495.00', receivedTotal: '495.00', outstandingTotal: '0.00', writtenOffTotal: '0.00', feeCount: 1 } } } },
        ],
    },
    {
        method: 'DELETE',
        path: '/api/cases/[id]/fees/[feeId]',
        summary: 'Delete or write off case fee',
        description: 'Hard-deletes unpaid draft fees (`NOT_RECEIVED` with `0.00` received) with `CASE_FEE_DELETED` audit; marks received/part-paid fees as `WRITTEN_OFF` (`CASE_FEE_WRITTEN_OFF`) to preserve financial audit history (Decision D6).',
        auth: true,
        tags: ['Commission'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID' },
            { name: 'feeId', in: 'path', required: true, type: 'string', description: 'CaseFee CUID' },
        ],
        responses: [
            { status: 200, description: 'Fee deleted or written off', example: { success: true, data: { deleted: true, writtenOff: false, totals: { expectedTotal: '0.00', receivedTotal: '0.00', outstandingTotal: '0.00', writtenOffTotal: '0.00', feeCount: 0 } } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/fees/summary',
        summary: 'Pipeline commission & fee summary',
        description: 'Returns SQL `groupBy` totals across visible cases (`expectedTotal`, `receivedTotal`, `outstandingTotal`, `writtenOffTotal`, `byKind`, `byStatus`, `byStage`, `overdueCount`) cached via `fees-summary-cache` / `query-cache`. Respects org & adviser scoping and `VIEWER` block (`403`).',
        auth: true,
        tags: ['Commission'],
        params: [
            { name: 'from', in: 'query', required: false, type: 'string', description: 'Filter createdAt start (YYYY-MM-DD)' },
            { name: 'to', in: 'query', required: false, type: 'string', description: 'Filter createdAt end (YYYY-MM-DD)' },
            { name: 'adviser', in: 'query', required: false, type: 'string', description: 'Filter by adviser user ID' },
            { name: 'stage', in: 'query', required: false, type: 'string', description: 'Filter by case stage', enum: ['ENQUIRY', 'FACT_FIND', 'RESEARCH', 'DIP', 'OFFER', 'COMPLETION', 'ARCHIVED'] },
        ],
        responses: [
            {
                status: 200,
                description: 'Pipeline commission summary',
                example: {
                    success: true,
                    data: {
                        expectedTotal: '3932.50',
                        receivedTotal: '2190.00',
                        outstandingTotal: '1742.50',
                        writtenOffTotal: '595.00',
                        overdueCount: 1,
                    },
                },
            },
            { status: 403, description: 'Forbidden', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers cannot access commission or fee records.' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/rate-ends',
        summary: 'Client existing-mortgage rate-end worklist (PRD-24)',
        description: 'Lists client ExistingMortgage records ordered by soonest `rateEndsAt`, with UTC `daysRemaining`, countdown severity (`red <= 30`, `amber <= 90`), adviser/window/status filters, and `meta.clientRatesEnding90d` separate from the pipeline radar.',
        auth: true,
        tags: ['Rate Ends'],
        params: [
            { name: 'window', in: 'query', required: false, type: 'number', description: 'Window in days (e.g. 30, 90, 180) or `all`' },
            { name: 'adviser', in: 'query', required: false, type: 'string', description: 'Filter by assigned member ID' },
            { name: 'status', in: 'query', required: false, type: 'string', description: 'Workflow status', enum: ['NOT_CONTACTED', 'CONTACTED', 'CASE_OPENED', 'DISMISSED'] },
            { name: 'clientId', in: 'query', required: false, type: 'string', description: 'Filter by client ID' },
            { name: 'search', in: 'query', required: false, type: 'string', description: 'Search lender, product, client name, or reference' },
        ],
        responses: [
            { status: 200, description: 'Rate-end worklist items', example: { success: true, data: [], meta: { total: 0, page: 1, perPage: 25, clientRatesEnding90d: 0 } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/existing-mortgages',
        summary: 'List client existing mortgages (PRD-24)',
        description: 'Lists structured ExistingMortgage records filtered by `clientId`, `window`, `adviser`, `status`, or `search`, strictly scoped by org & adviser visibility.',
        auth: true,
        tags: ['Rate Ends'],
        params: [
            { name: 'clientId', in: 'query', required: false, type: 'string', description: 'Filter by client ID' },
            { name: 'window', in: 'query', required: false, type: 'number', description: 'Window in days (e.g. 30, 90, 180)' },
            { name: 'status', in: 'query', required: false, type: 'string', description: 'Workflow status', enum: ['NOT_CONTACTED', 'CONTACTED', 'CASE_OPENED', 'DISMISSED'] },
        ],
        responses: [
            { status: 200, description: 'Existing mortgage list', example: { success: true, data: [], meta: { total: 0, page: 1, perPage: 25 } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/existing-mortgages',
        summary: 'Create client existing mortgage record',
        description: 'Creates a structured ExistingMortgage row linked to a client (and optionally a property) to power Client card countdowns, Product Transfer pre-fill, and threshold alerts. Blocks VIEWER role with 403.',
        auth: true,
        tags: ['Rate Ends'],
        responses: [
            { status: 201, description: 'Existing mortgage created', example: { success: true, data: { id: 'em_1', rateType: 'FIXED', daysRemaining: 74, countdownTone: 'amber' } } },
            { status: 403, description: 'Forbidden for VIEWER', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers cannot modify existing mortgage records' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/existing-mortgages/[id]',
        summary: 'Get single existing mortgage record',
        description: 'Returns a single ExistingMortgage record with computed `daysRemaining` and `countdownTone`, scoped to org and adviser visibility.',
        auth: true,
        tags: ['Rate Ends'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ExistingMortgage CUID' },
        ],
        responses: [
            { status: 200, description: 'Existing mortgage detail', example: { success: true, data: { id: 'em_1', rateType: 'FIXED', daysRemaining: 74, countdownTone: 'amber' } } },
            { status: 404, description: 'Not found', example: { success: false, error: { code: 'NOT_FOUND', message: 'Existing mortgage not found' } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/existing-mortgages/[id]',
        summary: 'Update or dismiss existing mortgage record',
        description: 'Updates rate-end details or workflow status (`NOT_CONTACTED | CONTACTED | CASE_OPENED | DISMISSED`). Setting `DISMISSED` records `dismissedAt` and stops future rate-end alerts.',
        auth: true,
        tags: ['Rate Ends'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ExistingMortgage CUID' },
        ],
        responses: [
            { status: 200, description: 'Existing mortgage updated', example: { success: true, data: { id: 'em_1', workflowStatus: 'DISMISSED' } } },
        ],
    },
    {
        method: 'DELETE',
        path: '/api/existing-mortgages/[id]',
        summary: 'Delete existing mortgage record',
        description: 'Deletes an ExistingMortgage record and cascades any historical RateEndAlert ledger rows, writing an `EXISTING_MORTGAGE_DELETED` audit entry. Blocks VIEWER with 403.',
        auth: true,
        tags: ['Rate Ends'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'ExistingMortgage CUID' },
        ],
        responses: [
            { status: 200, description: 'Deleted', example: { success: true, data: { deleted: true } } },
            { status: 403, description: 'Forbidden for VIEWER', example: { success: false, error: { code: 'FORBIDDEN', message: 'Viewers cannot delete existing mortgage records' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/cron/rate-end-alerts',
        summary: 'Run daily rate-end renewal alerts cron (GET)',
        description: 'Evaluates active ExistingMortgage records against org `leadDays` (`[180, 90, 30]`) and emits idempotent `IN_APP` system messages + optional email alerts. Protected by CRON_SECRET.',
        auth: false,
        tags: ['System', 'Rate Ends'],
        responses: [
            { status: 200, description: 'Cron summary', example: { ok: true, orgsScanned: 1, mortgagesEvaluated: 5, alertsCreated: 2, skippedDuplicate: 3 } },
            { status: 401, description: 'Unauthorized', example: { error: 'Unauthorized' } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cron/rate-end-alerts',
        summary: 'Manually trigger rate-end renewal alerts (POST)',
        description: 'Manual trigger for the idempotent rate-end renewal alert job. Protected by CRON_SECRET.',
        auth: false,
        tags: ['System', 'Rate Ends'],
        responses: [
            { status: 200, description: 'Cron summary', example: { ok: true, orgsScanned: 1, mortgagesEvaluated: 5, alertsCreated: 2, skippedDuplicate: 3 } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cases/[id]/illustrations',
        summary: 'Generate ESIS, Research pack, or Platform DIP PDF (without sending email)',
        description: 'Deterministically renders and files an ESIS, Research pack, or Platform Decision in Principle (`kind: "dip"`) PDF to R2 and `Document` (`documentType: COMPLIANCE`) without emailing the client.',
        auth: true,
        tags: ['Cases', 'Compliance'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID' },
            { name: 'kind', in: 'body', required: true, type: 'string', description: 'Document kind to generate', enum: ['esis', 'research', 'dip'] },
            { name: 'assumedRatePct', in: 'body', required: false, type: 'number', description: 'Optional assumed rate % when `kind="dip"`' },
            { name: 'validityDays', in: 'body', required: false, type: 'integer', description: 'Optional validity days (default 30) when `kind="dip"`' },
        ],
        responses: [
            { status: 200, description: 'PDF generated and filed', example: { success: true, data: { kind: 'dip', documentName: 'Decision in Principle (platform assessment) - KOF-2026-0001.pdf', sent: false } } },
            { status: 422, description: 'Missing case inputs (`INCOMPLETE`)', example: { success: false, error: { code: 'INCOMPLETE', message: 'Complete the required case/fact-find fields before generating a Platform DIP: income.' } } },
        ],
    },
    {
        method: 'GET',
        path: '/api/settings/rate-end-alerts',
        summary: 'Get organisation rate-end alert settings',
        description: 'Returns configured `leadDays` (default `[180, 90, 30]`) and `emailEnabled` flag.',
        auth: true,
        tags: ['Rate Ends'],
        responses: [
            { status: 200, description: 'Rate-end alert settings', example: { success: true, data: { leadDays: [180, 90, 30], emailEnabled: false } } },
        ],
    },
    {
        method: 'PATCH',
        path: '/api/settings/rate-end-alerts',
        summary: 'Update organisation rate-end alert settings (ADMIN)',
        description: 'Updates threshold lead days (e.g. `[180, 90, 30]`) and email notification flag.',
        auth: true,
        tags: ['Rate Ends'],
        responses: [
            { status: 200, description: 'Settings updated', example: { success: true, data: { leadDays: [180, 90, 30], emailEnabled: true } } },
        ],
    },
    {
        method: 'POST',
        path: '/api/cases/[id]/client-documents',
        summary: 'Generate/send firm template or Platform DIP assessment (PRD-23)',
        description: 'Supports firm disclosure/survey sends (`template: idd | privacy | tob | survey | research | esis`) as well as deterministic Platform Decision in Principle generation/delivery (`kind: "DIP"`, `deliver?: boolean`, `assumedRatePct?`, `validityDays?`, `incomeMultiple?`). Platform DIP PDFs are filed insert-only without ticking lender AIP compliance.',
        auth: true,
        tags: ['Cases', 'Compliance'],
        params: [
            { name: 'id', in: 'path', required: true, type: 'string', description: 'Case CUID' },
            { name: 'kind', in: 'body', required: false, type: 'string', description: 'Set `"DIP"` to generate/send a Platform Decision in Principle PDF' },
            { name: 'assumedRatePct', in: 'body', required: false, type: 'number', description: 'Optional assumed interest rate % (defaults to latest PRD-27 BoE rate)' },
            { name: 'validityDays', in: 'body', required: false, type: 'integer', description: 'Optional validity days (default 30)' },
        ],
        responses: [
            { status: 200, description: 'Document generated/sent', example: { success: true, data: { kind: 'DIP', documentName: 'Decision in Principle (platform assessment) - KOF-2026-0001.pdf', sent: false } } },
            { status: 422, description: 'Missing case minimums (`INCOMPLETE`) or missing client email (`NO_EMAIL`)', example: { success: false, error: { code: 'INCOMPLETE', message: 'Complete the required case/fact-find fields before generating a Platform DIP: income.' } } },
        ],
    },
];
