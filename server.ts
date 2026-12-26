import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as XLSX from 'xlsx';
import { createServer as createViteServer } from 'vite';
import {
  computePreviewToken,
  paiseToDecimal,
  simulateAllocation,
  toPaise,
  VALID_ALLOCATION_METHODS,
  validateBulkRows,
} from './server/allocationEngine';
import {
  buildEmployeeDashboard,
  buildIntelligenceFeed,
  buildManagementDashboard,
  buildMisWorkbookData,
  buildPivotMasterRows,
  classifyCaseReachability,
  computeOwnershipLedger,
  computeReconciliation,
  evaluateCaseEmiAnalytics,
  generateReportData,
  getCasePaymentFlags,
  REPORT_CATALOG,
} from './server/analyticsEngine';
import {
  AVAILABILITY_OPTIONS,
  FEEDBACK_TYPE_OPTIONS,
  getMergedFeedbackOptions,
  NON_CONTACTABLE_REASONS,
  STANDARD_FEEDBACK_OPTIONS,
  mapLegacyStatusToStructuredDefaults,
  mapStandardFeedbackToLegacyStatus,
  matchOption,
} from './server/feedbackTaxonomy';
import {
  computeApproxForeclosure,
  formatIstDateTimeParts,
  hashPassword,
  IDFC_DEFAULT_BUCKETS,
  inferStateFromCity,
  isSmallCase,
  maskPhoneNumber,
  normalizeBucketCode,
  seedDefaultBucketRulesForClient,
  seedDefaultReleaseReasons,
  store,
  sumDecimalStrings,
  toDecimalString,
  verifyPassword,
  type AllocationBatchRecord,
  type AllocationMethodCode,
  type AssignmentType,
  type AttributionStatus,
  type CaseCallSessionRecord,
  type CaseRecord,
  type ClientBucketRuleRecord,
  type ClientRecord,
  type CustomFeedbackOptionCategory,
  type MonthlyTargetRecord,
  type OrganizationRecord,
  type PaidCaseReassignmentRecord,
  type PaymentDecisionStatus,
  type PaymentTransactionRecord,
  type PaymentType,
  type RecordStatus,
  type ReleaseRequestRecord,
  type RoleCode,
  type SessionRecord,
  type TransferRequestRecord,
  type UserRecord,
  type UserWorkSessionRecord,
  type WorkStateCode,
} from './server/store';

dotenv.config();

const nowIso = () => new Date().toISOString();
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    result[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return result;
}

function sendOk(res: Response, data: unknown, meta?: Record<string, unknown>, status = 200) {
  const payload: Record<string, unknown> = { ok: true, data };
  if (meta) payload.meta = meta;
  return res.status(status).json(payload);
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string>
) {
  const error: Record<string, unknown> = {
    code,
    message,
    request_id: res.locals.requestId as string,
  };
  if (fields && Object.keys(fields).length > 0) error.fields = fields;
  return res.status(status).json({ ok: false, error });
}

function parseMultiParam(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .flatMap((v) => String(v ?? '').split(','))
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
  }
  const str = String(raw ?? '').trim();
  if (!str) return [];
  return Array.from(
    new Set(
      str
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function pushNotification(params: {
  organization_id: number;
  user_id: number;
  type: string;
  title: string;
  message: string;
  entity_type?: string | null;
  entity_id?: string | null;
  route?: string | null;
}) {
  store.notifications.push({
    id: store.nextNotificationId++,
    organization_id: params.organization_id,
    user_id: params.user_id,
    type: params.type,
    title: params.title.slice(0, 180),
    message: params.message.slice(0, 500),
    entity_type: params.entity_type ?? null,
    entity_id: params.entity_id ?? null,
    route: params.route ?? null,
    is_read: false,
    read_at: null,
    created_at: nowIso(),
  });
}

function notifyManagementUsers(params: {
  organization_id: number;
  exclude_user_id?: number | null;
  type: string;
  title: string;
  message: string;
  entity_type?: string | null;
  entity_id?: string | null;
  route?: string | null;
}) {
  const mgmtUsers = store.users.filter(
    (u) =>
      u.organization_id === params.organization_id &&
      u.role === 'MANAGEMENT' &&
      u.status === 'ACTIVE' &&
      u.id !== (params.exclude_user_id ?? -1)
  );
  for (const mu of mgmtUsers) {
    pushNotification({
      organization_id: params.organization_id,
      user_id: mu.id,
      type: params.type,
      title: params.title,
      message: params.message,
      entity_type: params.entity_type,
      entity_id: params.entity_id,
      route: params.route,
    });
  }
}

function recordAudit(
  res: Response,
  params: {
    organization_id: number;
    client_id: number | null;
    user_id: number | null;
    role_code: RoleCode | 'SYSTEM';
    action: string;
    entity_type: string;
    entity_id: string | null;
    before_json: unknown;
    after_json: unknown;
  }
) {
  store.auditLogs.unshift({
    id: store.nextAuditId++,
    ...params,
    request_id: res.locals.requestId as string,
    created_at: nowIso(),
  });
}

function issueSession(req: Request, res: Response, user: UserRecord) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const csrfToken = crypto.randomBytes(32).toString('hex');

  store.sessions.set(tokenHash, {
    id: store.nextSessionId++,
    user_id: user.id,
    organization_id: user.organization_id,
    token_hash: tokenHash,
    csrf_token: csrfToken,
    expires_at: Date.now() + SESSION_TTL_MS,
    revoked_at: null,
  });

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('mahavtaar_sid', rawToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    maxAge: SESSION_TTL_MS,
    path: '/',
  });

  return { rawToken, csrfToken };
}

function getAuthorizedClientsForUser(user: UserRecord): ClientRecord[] {
  const orgClients = store.clients.filter((c) => c.organization_id === user.organization_id);
  if (user.role === 'MANAGEMENT') return orgClients;
  return orgClients.filter((c) => user.authorized_client_ids.includes(c.id));
}

function sanitizeUserForClient(u: UserRecord) {
  const authClients = store.clients
    .filter((c) => c.organization_id === u.organization_id && u.authorized_client_ids.includes(c.id))
    .map((c) => ({ id: c.id, name: c.name, code: c.code }));

  // Live workload computed strictly from canonical cases array (unique cases)
  const activeCases = store.cases.filter(
    (c) =>
      c.organization_id === u.organization_id &&
      c.current_owner_id === u.id &&
      (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
  );

  return {
    id: u.id,
    employee_code: u.employee_code,
    full_name: u.full_name,
    email: u.email,
    mobile_number: u.mobile_number,
    city: u.city,
    role: u.role,
    status: u.status,
    theme_preference: u.theme_preference,
    max_active_cases: u.max_active_cases,
    max_active_pos: u.max_active_pos,
    allocation_weight: u.allocation_weight,
    active_cases_count: activeCases.length,
    active_pos: sumDecimalStrings(activeCases.map((c) => c.principal_outstanding)),
    authorized_clients: authClients,
    last_login_at: u.last_login_at,
    created_at: u.created_at,
  };
}

function formatClientWithPortfolio(c: ClientRecord) {
  const clientCases = store.cases.filter((ca) => ca.client_id === c.id);
  return {
    ...c,
    total_cases: clientCases.length,
    total_pos: sumDecimalStrings(clientCases.map((ca) => ca.principal_outstanding)),
    assigned_users_count: store.users.filter(
      (u) => u.organization_id === c.organization_id && u.authorized_client_ids.includes(c.id)
    ).length,
  };
}

interface AuthContext {
  session: SessionRecord;
  user: UserRecord;
  organization: OrganizationRecord;
  authorizedClientIds: number[];
}

function requireAuth(requireCsrf = true) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const cookies = parseCookies(req);
    let rawToken = '';
    let usedBearer = false;

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
      usedBearer = true;
    } else if (cookies.mahavtaar_sid) {
      rawToken = cookies.mahavtaar_sid;
    }

    if (!rawToken) {
      return sendError(res, 401, 'UNAUTHENTICATED', 'Authentication is required.');
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const session = store.sessions.get(tokenHash);
    if (!session || session.revoked_at !== null || session.expires_at <= Date.now()) {
      return sendError(res, 401, 'SESSION_EXPIRED', 'Session is invalid or expired.');
    }

    const user = store.users.find((u) => u.id === session.user_id);
    const org = store.organizations.find((o) => o.id === session.organization_id);
    if (!user || !org) {
      return sendError(res, 401, 'SESSION_EXPIRED', 'Account not found.');
    }
    if (user.status !== 'ACTIVE' || org.status !== 'ACTIVE') {
      return sendError(res, 403, 'ACCOUNT_INACTIVE', 'Your account or organization is inactive.');
    }

    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (requireCsrf && isMutating && !usedBearer) {
      const csrfHeader = String(req.headers['x-csrf-token'] ?? '');
      const xrw = String(req.headers['x-requested-with'] ?? '');
      if (csrfHeader !== session.csrf_token && xrw !== 'XMLHttpRequest') {
        return sendError(res, 403, 'CSRF_INVALID', 'Missing or invalid CSRF token.');
      }
    }

    res.locals.auth = {
      session,
      user,
      organization: org,
      authorizedClientIds: getAuthorizedClientsForUser(user).map((c) => c.id),
    } satisfies AuthContext;

    next();
  };
}

function requireManagement(_req: Request, res: Response, next: NextFunction) {
  const auth = res.locals.auth as AuthContext;
  if (auth.user.role !== 'MANAGEMENT') {
    return sendError(res, 403, 'FORBIDDEN_ROLE', 'Management authorization is required for this action.');
  }
  next();
}

function filterCases(req: Request, auth: AuthContext): CaseRecord[] {
  let list = store.cases.filter((c) => c.organization_id === auth.organization.id);

  if (auth.user.role !== 'MANAGEMENT') {
    list = list.filter(
      (c) => auth.authorizedClientIds.includes(c.client_id) && c.current_owner_id === auth.user.id
    );
  } else {
    const rawClients = [
      ...parseMultiParam(req.query.client_ids),
      ...parseMultiParam(req.query.client_id),
    ]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (rawClients.length > 0) {
      const allowedRequested = new Set(rawClients.filter((cid) => auth.authorizedClientIds.includes(cid)));
      if (allowedRequested.size === 0) return [];
      list = list.filter((c) => allowedRequested.has(c.client_id));
    }
  }

  const assignmentState = String(req.query.assignment_state ?? '').trim().toUpperCase();
  if (assignmentState === 'ASSIGNED') {
    list = list.filter((c) => c.current_owner_id !== null);
  } else if (assignmentState === 'UNASSIGNED') {
    list = list.filter((c) => c.current_owner_id === null);
  }

  const caseStatuses = [
    ...parseMultiParam(req.query.case_statuses),
    ...parseMultiParam(req.query.case_status),
  ].map((s) => s.toUpperCase());
  if (caseStatuses.length > 0) {
    const stSet = new Set(caseStatuses);
    list = list.filter((c) => stSet.has(c.case_status));
  }

  const settlementStatus = String(req.query.settlement_status ?? '').trim().toUpperCase();
  if (settlementStatus) {
    list = list.filter((c) => c.settlement_status === settlementStatus);
  }

  const paymentState = String(req.query.payment_state ?? req.query.paid_state ?? '').trim().toUpperCase();
  if (
    paymentState === 'PAID' ||
    paymentState === 'UNPAID' ||
    paymentState === 'UNCLASSIFIED' ||
    paymentState === 'PENDING_UNKNOWN' ||
    paymentState === 'PARTIAL'
  ) {
    const { paidCaseIds, partialCaseIds, unclassifiedCaseIds } = getCasePaymentFlags(auth.organization.id);
    if (paymentState === 'PAID') {
      list = list.filter((c) => paidCaseIds.has(c.id));
    } else if (paymentState === 'UNPAID') {
      list = list.filter((c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id));
    } else if (paymentState === 'PARTIAL') {
      list = list.filter((c) => partialCaseIds.has(c.id));
    } else {
      list = list.filter((c) => !paidCaseIds.has(c.id) && unclassifiedCaseIds.has(c.id));
    }
  }

  const buckets = [...parseMultiParam(req.query.buckets), ...parseMultiParam(req.query.bucket)];
  if (buckets.length > 0) {
    const bSet = new Set(buckets);
    list = list.filter((c) => bSet.has(c.bucket));
  }

  const cities = [...parseMultiParam(req.query.cities), ...parseMultiParam(req.query.city)];
  if (cities.length > 0) {
    const cSet = new Set(cities);
    list = list.filter((c) => cSet.has(c.city));
  }

  const states = [...parseMultiParam(req.query.states), ...parseMultiParam(req.query.state)].map((s) =>
    s.toLowerCase()
  );
  if (states.length > 0) {
    const stSet = new Set(states);
    list = list.filter((c) => stSet.has((c.state ?? inferStateFromCity(c.city) ?? '').toLowerCase()));
  }

  if (auth.user.role === 'MANAGEMENT') {
    const ownerIds = [
      ...parseMultiParam(req.query.executive_ids),
      ...parseMultiParam(req.query.owner_ids),
      ...parseMultiParam(req.query.owner_id),
    ]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ownerIds.length > 0) {
      const oSet = new Set(ownerIds);
      list = list.filter((c) => c.current_owner_id !== null && oSet.has(c.current_owner_id));
    }
  }

  const posMin = Number(req.query.pos_min ?? '');
  if (req.query.pos_min !== undefined && req.query.pos_min !== '' && Number.isFinite(posMin)) {
    list = list.filter((c) => Number(c.principal_outstanding) >= posMin);
  }
  const posMax = Number(req.query.pos_max ?? '');
  if (req.query.pos_max !== undefined && req.query.pos_max !== '' && Number.isFinite(posMax)) {
    list = list.filter((c) => Number(c.principal_outstanding) <= posMax);
  }

  const emiMin = Number(req.query.emi_min ?? '');
  if (req.query.emi_min !== undefined && req.query.emi_min !== '' && Number.isFinite(emiMin)) {
    list = list.filter((c) => Number(c.emi_amount) >= emiMin);
  }
  const emiMax = Number(req.query.emi_max ?? '');
  if (req.query.emi_max !== undefined && req.query.emi_max !== '' && Number.isFinite(emiMax)) {
    list = list.filter((c) => Number(c.emi_amount) <= emiMax);
  }

  const sizeClass = String(req.query.size_class ?? '').trim().toUpperCase();
  if (sizeClass === 'SMALL' || sizeClass === 'LARGE') {
    const clMap = new Map(store.clients.map((cl) => [cl.id, cl]));
    list = list.filter((c) => {
      const small = isSmallCase(c, clMap.get(c.client_id));
      return sizeClass === 'SMALL' ? small : !small;
    });
  }

  const posRange = String(req.query.pos_range ?? '').trim().toUpperCase();
  if (posRange && posRange !== 'ALL') {
    list = list.filter((c) => {
      const pos = Number(c.principal_outstanding);
      if (posRange === '0_10K') return pos <= 10000;
      if (posRange === '10K_25K') return pos > 10000 && pos <= 25000;
      if (posRange === '25K_50K') return pos > 25000 && pos <= 50000;
      if (posRange === '50K_1L') return pos > 50000 && pos <= 100000;
      if (posRange === '1L_5L') return pos > 100000 && pos <= 500000;
      if (posRange === '5L_PLUS') return pos > 500000;
      return true;
    });
  }

  const q = String(req.query.q ?? '').trim().toLowerCase();
  if (q) {
    list = list.filter((c) => {
      const owner = c.current_owner_id
        ? store.users.find((u) => u.id === c.current_owner_id)?.full_name.toLowerCase() ?? ''
        : '';
      const maskedMain = (maskPhoneNumber(c.mobile_number) ?? '').toLowerCase();
      const maskedR1 = (maskPhoneNumber(c.ref1_mobile) ?? '').toLowerCase();
      const maskedR2 = (maskPhoneNumber(c.ref2_mobile) ?? '').toLowerCase();
      return (
        c.agreement_id.toLowerCase().includes(q) ||
        c.customer_name.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        maskedMain.includes(q) ||
        (c.ref1_name && c.ref1_name.toLowerCase().includes(q)) ||
        maskedR1.includes(q) ||
        (c.ref2_name && c.ref2_name.toLowerCase().includes(q)) ||
        maskedR2.includes(q) ||
        owner.includes(q)
      );
    });
  }

  const idsRaw = String(req.query.ids ?? '').trim();
  if (idsRaw) {
    const idSet = new Set(
      idsRaw
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
    );
    if (idSet.size > 0) {
      list = list.filter((c) => idSet.has(c.id));
    }
  }

  const fcMin = Number(req.query.foreclosure_min ?? '');
  if (req.query.foreclosure_min !== undefined && req.query.foreclosure_min !== '' && Number.isFinite(fcMin)) {
    list = list.filter((c) => Number(c.approximate_foreclosure_amount) >= fcMin);
  }
  const fcMax = Number(req.query.foreclosure_max ?? '');
  if (req.query.foreclosure_max !== undefined && req.query.foreclosure_max !== '' && Number.isFinite(fcMax)) {
    list = list.filter((c) => Number(c.approximate_foreclosure_amount) <= fcMax);
  }

  const ageMin = Number(req.query.case_age_min ?? '');
  const ageMax = Number(req.query.case_age_max ?? '');
  if (
    (req.query.case_age_min !== undefined && req.query.case_age_min !== '' && Number.isFinite(ageMin)) ||
    (req.query.case_age_max !== undefined && req.query.case_age_max !== '' && Number.isFinite(ageMax))
  ) {
    list = list.filter((c) => {
      const days = Math.max(0, Math.floor((Date.now() - new Date(c.created_at).getTime()) / 86400000));
      if (req.query.case_age_min !== undefined && req.query.case_age_min !== '' && Number.isFinite(ageMin) && days < ageMin) return false;
      if (req.query.case_age_max !== undefined && req.query.case_age_max !== '' && Number.isFinite(ageMax) && days > ageMax) return false;
      return true;
    });
  }

  const prevOwnerId = Number(req.query.previous_owner_id ?? 0);
  if (prevOwnerId > 0) {
    const matchingCaseIds = new Set(
      store.ownershipHistory
        .filter((oh) => oh.owner_id === prevOwnerId && oh.released_at !== null)
        .map((oh) => oh.case_id)
    );
    list = list.filter((c) => matchingCaseIds.has(c.id));
  }

  const releasedAfter = String(req.query.released_after ?? '').trim();
  if (releasedAfter) {
    const afterMs = Date.parse(releasedAfter);
    if (Number.isFinite(afterMs)) {
      const matchingCaseIds = new Set(
        store.ownershipHistory
          .filter((oh) => oh.released_at !== null && Date.parse(oh.released_at) >= afterMs)
          .map((oh) => oh.case_id)
      );
      list = list.filter((c) => matchingCaseIds.has(c.id));
    }
  }

  const agreementIdsRaw = String(req.query.agreement_ids ?? '').trim();
  if (agreementIdsRaw) {
    const aidSet = new Set(
      agreementIdsRaw
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
    if (aidSet.size > 0) {
      list = list.filter((c) => aidSet.has(c.agreement_id));
    }
  }

  const ownershipDepth = String(req.query.ownership_depth ?? '').trim().toUpperCase();
  if (
    ownershipDepth === 'NEVER_ASSIGNED' ||
    ownershipDepth === 'SINGLE_OWNER' ||
    ownershipDepth === 'MULTI_OWNER'
  ) {
    const ohCountByCase = new Map<number, number>();
    for (const oh of store.ownershipHistory) {
      if (oh.organization_id !== auth.organization.id) continue;
      ohCountByCase.set(oh.case_id, (ohCountByCase.get(oh.case_id) ?? 0) + 1);
    }
    list = list.filter((c) => {
      const cnt = ohCountByCase.get(c.id) ?? 0;
      if (ownershipDepth === 'NEVER_ASSIGNED') return cnt === 0;
      if (ownershipDepth === 'SINGLE_OWNER') return cnt === 1;
      return cnt >= 2;
    });
  }

  const standardFeedbacks = [
    ...parseMultiParam(req.query.standard_feedbacks),
    ...parseMultiParam(req.query.standard_feedback),
  ];
  if (standardFeedbacks.length > 0) {
    const wantNever = standardFeedbacks.some(
      (s) => s.toUpperCase() === 'NO_FEEDBACK' || s.toUpperCase() === 'NEVER_CALLED'
    );
    const sfSet = new Set(standardFeedbacks);
    list = list.filter((c) => {
      if (wantNever && !c.last_standard_feedback && !c.last_feedback_at) return true;
      return sfSet.has(c.last_standard_feedback ?? '');
    });
  }

  const ncReasonFilters = [
    ...parseMultiParam(req.query.non_contactable_reasons),
    ...parseMultiParam(req.query.non_contactable_reason),
  ];
  if (ncReasonFilters.length > 0) {
    const ncSet = new Set(ncReasonFilters);
    list = list.filter((c) => ncSet.has(c.last_non_contactable_reason ?? ''));
  }

  const availFilters = [
    ...parseMultiParam(req.query.availabilities),
    ...parseMultiParam(req.query.availability),
  ];
  if (availFilters.length > 0) {
    const wantNotCalled = availFilters.some((s) => s.toUpperCase() === 'NOT_CALLED');
    const avSet = new Set(availFilters);
    list = list.filter((c) => {
      if (wantNotCalled && !c.last_availability && !c.last_feedback_at) return true;
      return avSet.has(c.last_availability ?? '');
    });
  }

  const fbTypeFilters = [
    ...parseMultiParam(req.query.feedback_types),
    ...parseMultiParam(req.query.feedback_type),
  ];
  if (fbTypeFilters.length > 0) {
    const wantUntagged = fbTypeFilters.some((s) => s.toUpperCase() === 'UNTAGGED');
    const ftSet = new Set(fbTypeFilters);
    list = list.filter((c) => {
      if (wantUntagged && !c.last_feedback_type) return true;
      return ftSet.has(c.last_feedback_type ?? '');
    });
  }

  const ref1FbFilter = String(req.query.ref1_standard_feedback ?? '').trim();
  if (ref1FbFilter) {
    if (ref1FbFilter.toUpperCase() === 'NO_FEEDBACK') {
      list = list.filter((c) => !c.last_ref1_standard_feedback);
    } else {
      list = list.filter((c) => (c.last_ref1_standard_feedback ?? '') === ref1FbFilter);
    }
  }

  const ref2FbFilter = String(req.query.ref2_standard_feedback ?? '').trim();
  if (ref2FbFilter) {
    if (ref2FbFilter.toUpperCase() === 'NO_FEEDBACK') {
      list = list.filter((c) => !c.last_ref2_standard_feedback);
    } else {
      list = list.filter((c) => (c.last_ref2_standard_feedback ?? '') === ref2FbFilter);
    }
  }

  const reachCombos = [
    ...parseMultiParam(req.query.reachability_combos),
    ...parseMultiParam(req.query.reachability_combo),
  ].map((s) => s.toUpperCase());
  if (reachCombos.length > 0) {
    const rcSet = new Set(reachCombos);
    list = list.filter((c) => rcSet.has(classifyCaseReachability(c)));
  }

  const fbToday = req.query.feedback_today === '1' || String(req.query.feedback_today ?? '').toLowerCase() === 'true';
  const fbByMeToday = req.query.feedback_by_me_today === '1' || String(req.query.feedback_by_me_today ?? '').toLowerCase() === 'true';
  if (fbToday || fbByMeToday) {
    const todayIst = formatIstDateTimeParts(nowIso()).dateIst;
    const matchedCaseIds = new Set<number>();
    for (const f of store.feedback) {
      if (f.organization_id !== auth.organization.id) continue;
      if (formatIstDateTimeParts(f.created_at).dateIst !== todayIst) continue;
      if (fbByMeToday && f.user_id !== auth.user.id) continue;
      matchedCaseIds.add(f.case_id);
    }
    list = list.filter(
      (c) =>
        matchedCaseIds.has(c.id) ||
        (!fbByMeToday && Boolean(c.last_feedback_at && formatIstDateTimeParts(c.last_feedback_at).dateIst === todayIst))
    );
  }

  return list;
}

function sortCasesList(list: CaseRecord[], sortKey: string, sortOrder: number, paidCaseIds: Set<number>): CaseRecord[] {
  return [...list].sort((a, b) => {
    if (sortKey === 'principal_outstanding' || sortKey === 'emi_amount' || sortKey === 'approximate_foreclosure_amount') {
      const diff = Number(a[sortKey]) - Number(b[sortKey]);
      if (diff !== 0) return diff * sortOrder;
    } else if (sortKey === 'agreement_id' || sortKey === 'customer_name' || sortKey === 'city' || sortKey === 'bucket' || sortKey === 'updated_at') {
      const cmp = String(a[sortKey]).localeCompare(String(b[sortKey]));
      if (cmp !== 0) return cmp * sortOrder;
    } else if (sortKey === 'last_feedback_at') {
      const aVal = a.last_feedback_at ?? '';
      const bVal = b.last_feedback_at ?? '';
      if (aVal !== bVal) {
        if (!aVal) return 1;
        if (!bVal) return -1;
        return aVal.localeCompare(bVal) * sortOrder;
      }
    } else if (sortKey === 'last_standard_feedback' || sortKey === 'last_feedback_type' || sortKey === 'last_availability') {
      const aVal = (a[sortKey] ?? '').trim();
      const bVal = (b[sortKey] ?? '').trim();
      if (aVal !== bVal) {
        if (!aVal) return 1;
        if (!bVal) return -1;
        return aVal.localeCompare(bVal) * sortOrder;
      }
    } else if (sortKey === 'paid_status') {
      const aPaid = paidCaseIds.has(a.id) || a.case_status === 'ALREADY_PAID' || a.settlement_status === 'CONFIRMED_SETTLED' ? 1 : 0;
      const bPaid = paidCaseIds.has(b.id) || b.case_status === 'ALREADY_PAID' || b.settlement_status === 'CONFIRMED_SETTLED' ? 1 : 0;
      if (aPaid !== bPaid) return (aPaid - bPaid) * sortOrder;
    }
    return Number(b.principal_outstanding) - Number(a.principal_outstanding) || a.agreement_id.localeCompare(b.agreement_id);
  });
}

function computeFilterSummary(orgId: number, casesList: CaseRecord[]) {
  const { paidCaseIds } = getCasePaymentFlags(orgId);
  const todayIst = formatIstDateTimeParts(nowIso()).dateIst;
  const fbTodayCaseIds = new Set<number>();
  for (const f of store.feedback) {
    if (f.organization_id === orgId && formatIstDateTimeParts(f.created_at).dateIst === todayIst) {
      fbTodayCaseIds.add(f.case_id);
    }
  }

  let totalPosP = 0n;
  let paidCases = 0;
  let paidPosP = 0n;
  let unpaidCases = 0;
  let unpaidPosP = 0n;
  let assignedCases = 0;
  let assignedPosP = 0n;
  let unassignedCases = 0;
  let unassignedPosP = 0n;
  let feedbackTodayCases = 0;

  const bucketMap = new Map<
    string,
    {
      count: number;
      posP: bigint;
      paid_count: number;
      unpaid_count: number;
      cities: Map<string, { count: number; posP: bigint }>;
    }
  >();
  const cityMap = new Map<string, { count: number; posP: bigint }>();
  const fbMap = new Map<string, { count: number; posP: bigint }>();

  for (const c of casesList) {
    const posP = toPaise(c.principal_outstanding);
    totalPosP += posP;
    const isPaid = paidCaseIds.has(c.id) || c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED';
    if (isPaid) {
      paidCases++;
      paidPosP += posP;
    } else {
      unpaidCases++;
      unpaidPosP += posP;
    }
    if (c.current_owner_id !== null) {
      assignedCases++;
      assignedPosP += posP;
    } else {
      unassignedCases++;
      unassignedPosP += posP;
    }
    if (
      fbTodayCaseIds.has(c.id) ||
      (c.last_feedback_at && formatIstDateTimeParts(c.last_feedback_at).dateIst === todayIst)
    ) {
      feedbackTodayCases++;
    }

    const bKey = c.bucket || 'Unknown';
    const bEntry = bucketMap.get(bKey) ?? {
      count: 0,
      posP: 0n,
      paid_count: 0,
      unpaid_count: 0,
      cities: new Map(),
    };
    bEntry.count++;
    bEntry.posP += posP;
    if (isPaid) bEntry.paid_count++;
    else bEntry.unpaid_count++;

    const cityKey = c.city || 'Unknown';
    const bcEntry = bEntry.cities.get(cityKey) ?? { count: 0, posP: 0n };
    bcEntry.count++;
    bcEntry.posP += posP;
    bEntry.cities.set(cityKey, bcEntry);
    bucketMap.set(bKey, bEntry);

    const cEntry = cityMap.get(cityKey) ?? { count: 0, posP: 0n };
    cEntry.count++;
    cEntry.posP += posP;
    cityMap.set(cityKey, cEntry);

    const fbKey = c.last_standard_feedback || 'Never Called';
    const fEntry = fbMap.get(fbKey) ?? { count: 0, posP: 0n };
    fEntry.count++;
    fEntry.posP += posP;
    fbMap.set(fbKey, fEntry);
  }

  const by_bucket = Array.from(bucketMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([bucket, val]) => ({
      bucket,
      count: val.count,
      pos: paiseToDecimal(val.posP),
      paid_count: val.paid_count,
      unpaid_count: val.unpaid_count,
      cities: Array.from(val.cities.entries())
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
        .map(([city, cv]) => ({ city, count: cv.count, pos: paiseToDecimal(cv.posP) })),
    }));

  const by_city = Array.from(cityMap.entries())
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .map(([city, val]) => ({ city, count: val.count, pos: paiseToDecimal(val.posP) }));

  const by_feedback = Array.from(fbMap.entries())
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .map(([label, val]) => ({ label, count: val.count, pos: paiseToDecimal(val.posP) }));

  return {
    total_cases: casesList.length,
    total_pos: paiseToDecimal(totalPosP),
    paid_cases: paidCases,
    paid_pos: paiseToDecimal(paidPosP),
    unpaid_cases: unpaidCases,
    unpaid_pos: paiseToDecimal(unpaidPosP),
    assigned_cases: assignedCases,
    assigned_pos: paiseToDecimal(assignedPosP),
    unassigned_cases: unassignedCases,
    unassigned_pos: paiseToDecimal(unassignedPosP),
    feedback_today_cases: feedbackTodayCases,
    by_bucket,
    by_city,
    by_feedback,
  };
}

function hydrateCaseRow(c: CaseRecord, viewer?: { userId: number; role: string }) {
  const client = store.clients.find((cl) => cl.id === c.client_id);
  const owner = c.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
  const intervals = store.ownershipHistory
    .filter((oh) => oh.case_id === c.id)
    .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at) || a.id - b.id);
  const openInterval = intervals.find((oh) => oh.released_at === null) ?? null;
  const priorNames = intervals
    .map((oh) => store.users.find((u) => u.id === oh.owner_id)?.full_name ?? `User #${oh.owner_id}`)
    .join(' → ');

  // Strict privacy rule: ALL roles see masked numbers until an explicit OPEN Reveal-to-Dial session exists.
  const openUserSessions = viewer
    ? store.callSessions.filter(
        (cs) =>
          cs.case_id === c.id &&
          cs.user_id === viewer.userId &&
          cs.status === 'OPEN'
      )
    : [];
  const openCallSession = openUserSessions[0] ?? null;
  const revealedSlots = Array.from(new Set(openUserSessions.map((cs) => cs.phone_slot)));

  const maskedMain = maskPhoneNumber(c.mobile_number) ?? '';
  const maskedRef1 = maskPhoneNumber(c.ref1_mobile);
  const maskedRef2 = maskPhoneNumber(c.ref2_mobile);
  const maskedAlt = maskPhoneNumber(c.alternate_mobile);

  const caseFeedbacks = store.feedback
    .filter((f) => f.case_id === c.id)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const latestFb = caseFeedbacks[0];
  const distinctCallers = new Set(caseFeedbacks.map((f) => f.user_id));
  const firstCaller = c.first_call_owner_id
    ? store.users.find((u) => u.id === c.first_call_owner_id)
    : caseFeedbacks.length > 0
    ? store.users.find((u) => u.id === caseFeedbacks[caseFeedbacks.length - 1].user_id)
    : null;
  const openPingsCount = store.managementPings.filter(
    (p) => p.case_id === c.id && (p.status === 'OPEN' || p.status === 'ACKNOWLEDGED')
  ).length;

  return {
    ...c,
    mobile_number: revealedSlots.includes('MAIN') ? c.mobile_number : maskedMain,
    ref1_mobile: revealedSlots.includes('REF1') ? c.ref1_mobile : maskedRef1,
    ref2_mobile: revealedSlots.includes('REF2') ? c.ref2_mobile : maskedRef2,
    alternate_mobile: revealedSlots.includes('ALT') ? c.alternate_mobile ?? null : maskedAlt,
    masked_mobile_number: maskedMain,
    masked_ref1_mobile: maskedRef1,
    masked_ref2_mobile: maskedRef2,
    masked_alternate_mobile: maskedAlt,
    revealed_slots: revealedSlots,
    phone_revealed: revealedSlots.length > 0,
    active_call_session: openCallSession,
    last_call_duration_seconds: latestFb?.call_duration_seconds ?? null,
    last_feedback_gap_seconds: latestFb?.feedback_gap_seconds ?? null,
    is_small_case: isSmallCase(c, client),
    small_case_rule_summary: client
      ? `POS ≤ ₹${Number(client.small_case_pos_limit ?? '25000').toLocaleString('en-IN')} ${client.small_case_rule_mode ?? 'AND'} EMI ≤ ₹${Number(client.small_case_emi_limit ?? '5000').toLocaleString('en-IN')}`
      : 'POS ≤ ₹25,000 AND EMI ≤ ₹5,000',
    state: c.state ?? inferStateFromCity(c.city),
    reachability_combo: classifyCaseReachability(c),
    client_name: client?.name ?? 'Unknown Client',
    client_code: client?.code ?? '',
    owner_name: owner?.full_name ?? null,
    owner_code: owner?.employee_code ?? null,
    owner_role: owner?.role ?? null,
    assigned_at: openInterval?.assigned_at ?? null,
    owner_count: intervals.length,
    first_assigned_at: intervals[0]?.assigned_at ?? null,
    prior_owner_names: priorNames || null,
    first_call_owner_id: c.first_call_owner_id ?? firstCaller?.id ?? null,
    first_call_owner_name: firstCaller?.full_name ?? null,
    first_called_at: c.first_called_at ?? (caseFeedbacks.length > 0 ? caseFeedbacks[caseFeedbacks.length - 1].created_at : null),
    switched_call_count: Math.max(0, distinctCallers.size - 1),
    zero_credit_excluded: Boolean(c.zero_credit_excluded),
    zero_credit_reason: c.zero_credit_reason ?? null,
    open_pings_count: openPingsCount,
  };
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseIstTimestampToUtc(
  dateStr: string,
  timeStr: string
): { ok: boolean; utc: string | null; raw: string } {
  const d = String(dateStr ?? '').trim();
  const t = String(timeStr ?? '').trim();
  const raw = `${d}${t ? ` ${t}` : ''}`.trim();
  if (!d) {
    return { ok: false, utc: null, raw };
  }

  // Direct ISO timestamp with explicit offset or Z
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return { ok: true, utc: new Date(ms).toISOString(), raw };
    }
    return { ok: false, utc: null, raw };
  }

  let year = 0;
  let month = 0;
  let day = 0;
  let m: RegExpMatchArray | null = null;

  if ((m = d.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else if ((m = d.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/))) {
    day = Number(m[1]);
    month = Number(m[2]);
    year = Number(m[3]);
  } else {
    return { ok: false, utc: null, raw };
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) {
    return { ok: false, utc: null, raw };
  }

  let hh = 12;
  let mm = 0;
  let ss = 0;
  if (t) {
    const tm = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!tm) {
      return { ok: false, utc: null, raw };
    }
    hh = Number(tm[1]);
    mm = Number(tm[2]);
    ss = tm[3] ? Number(tm[3]) : 0;
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
      return { ok: false, utc: null, raw };
    }
  }

  const istTest = new Date(Date.UTC(year, month - 1, day, hh, mm, ss));
  if (
    istTest.getUTCFullYear() !== year ||
    istTest.getUTCMonth() !== month - 1 ||
    istTest.getUTCDate() !== day
  ) {
    return { ok: false, utc: null, raw };
  }

  const utcMs = istTest.getTime() - 330 * 60 * 1000;
  return { ok: true, utc: new Date(utcMs).toISOString(), raw: `${raw} IST` };
}

function getIstYearMonth(utcIso: string | null): string | null {
  if (!utcIso) return null;
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return null;
  const ist = new Date(ms + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function resolveAttributionInMemory(
  caseId: number,
  utcIso: string | null,
  decisionHint?: PaymentDecisionStatus | null
): {
  attribution_status: AttributionStatus;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
} {
  if (!utcIso) {
    return {
      attribution_status: 'EXCEPTION_NO_TIMESTAMP',
      attributed_owner_id: null,
      ownership_history_id: null,
    };
  }
  const pMs = Date.parse(utcIso);
  if (!Number.isFinite(pMs)) {
    return {
      attribution_status: 'EXCEPTION_NO_TIMESTAMP',
      attributed_owner_id: null,
      ownership_history_id: null,
    };
  }

  // R1: Ownership half-open interval [assigned_at, released_at)
  const matches = store.ownershipHistory.filter((oh) => {
    if (oh.case_id !== caseId) return false;
    const startMs = Date.parse(oh.assigned_at);
    const endMs = oh.released_at ? Date.parse(oh.released_at) : Number.POSITIVE_INFINITY;
    return pMs >= startMs && pMs < endMs;
  });
  if (matches.length === 1) {
    return {
      attribution_status: 'ATTRIBUTED',
      attributed_owner_id: matches[0].owner_id,
      ownership_history_id: matches[0].id,
    };
  }
  if (matches.length > 1) {
    return {
      attribution_status: 'EXCEPTION_AMBIGUOUS',
      attributed_owner_id: null,
      ownership_history_id: null,
    };
  }

  // R2: Paid with no owner at timestamp -> Already Paid - No Owner (no executive credit, auto-settled)
  if (decisionHint === 'PAID') {
    return {
      attribution_status: 'ALREADY_PAID_NO_OWNER',
      attributed_owner_id: null,
      ownership_history_id: null,
    };
  }

  return {
    attribution_status: 'EXCEPTION_NO_OWNER',
    attributed_owner_id: null,
    ownership_history_id: null,
  };
}

function recordCaseStatusHistoryEntry(
  orgId: number,
  caseId: number,
  fromStatus: CaseRecord['case_status'] | null,
  toStatus: CaseRecord['case_status'],
  changedBy: number,
  sourceEvent: string,
  remarks: string | null
) {
  store.caseStatusHistory.push({
    id: store.nextCaseStatusHistoryId++,
    organization_id: orgId,
    case_id: caseId,
    from_status: fromStatus,
    to_status: toStatus,
    changed_by: changedBy,
    source_event: sourceEvent,
    remarks,
    created_at: nowIso(),
  });
}

function handleAlreadyPaidNoOwnerTransition(
  caseRec: CaseRecord,
  tx: PaymentTransactionRecord,
  actorId: number,
  ts: string
) {
  if (
    caseRec.case_status === 'ALREADY_PAID' ||
    caseRec.settlement_status === 'CONFIRMED_SETTLED'
  ) {
    return;
  }
  const prevStatus = caseRec.case_status;
  const openOh = store.ownershipHistory.find((oh) => oh.case_id === caseRec.id && oh.released_at === null);
  if (openOh) openOh.released_at = ts;

  caseRec.case_status = 'ALREADY_PAID';
  caseRec.settlement_status = 'CONFIRMED_SETTLED';
  caseRec.current_owner_id = null;
  caseRec.is_locked = true;
  caseRec.row_version++;
  caseRec.updated_at = ts;

  if (!store.caseSettlements.some((cs) => cs.case_id === caseRec.id && cs.is_active)) {
    store.caseSettlements.push({
      id: store.nextSettlementId++,
      organization_id: caseRec.organization_id,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      confirmed_paid_total: tx.amount,
      foreclosure_amount: caseRec.approximate_foreclosure_amount,
      settlement_amount: tx.amount,
      settlement_notes: `Auto-recorded Already Paid - No Owner (${tx.source_reference}) per R2.`,
      confirmed_by: actorId,
      confirmed_at: ts,
      is_active: true,
    });
  }

  recordCaseStatusHistoryEntry(
    caseRec.organization_id,
    caseRec.id,
    prevStatus,
    'ALREADY_PAID',
    actorId,
    'PAYMENT_ALREADY_PAID_NO_OWNER',
    `Already Paid with no owner at ${tx.raw_timestamp_string} (${tx.source_reference}).`
  );

  store.notifications.push({
    id: store.nextNotificationId++,
    organization_id: caseRec.organization_id,
    user_id: actorId,
    type: 'ALREADY_PAID_NO_OWNER',
    title: 'Already Paid - No Owner Recorded',
    message: `Case ${caseRec.agreement_id} marked Already Paid with no executive credit (${tx.source_reference}).`,
    entity_type: 'case',
    entity_id: String(caseRec.id),
    route: '/payments?tab=ALREADY_PAID_NO_OWNER',
    is_read: false,
    read_at: null,
    created_at: ts,
  });
}

function recomputeCaseSettlementFlag(caseRec: CaseRecord) {
  if (
    caseRec.settlement_status === 'CONFIRMED_SETTLED' ||
    caseRec.case_status === 'ALREADY_PAID'
  ) {
    return;
  }
  const paidTxs = store.paymentTransactions.filter(
    (pt) => pt.case_id === caseRec.id && pt.decision_status === 'PAID'
  );
  const paidTotal = sumDecimalStrings(paidTxs.map((pt) => pt.amount));
  const paidPaise = toPaise(paidTotal);
  const fcPaise = toPaise(caseRec.approximate_foreclosure_amount);

  if (paidPaise <= 0n) {
    caseRec.settlement_status = 'UNSETTLED';
  } else if (fcPaise > 0n && paidPaise >= fcPaise) {
    caseRec.settlement_status = 'PENDING_CONFIRMATION';
  } else {
    caseRec.settlement_status = 'PARTIAL_PAID';
  }
  caseRec.updated_at = nowIso();
}

function hydratePaymentTx(tx: PaymentTransactionRecord) {
  const c = store.cases.find((ca) => ca.id === tx.case_id);
  const cl = store.clients.find((cli) => cli.id === tx.client_id);
  const owner = tx.attributed_owner_id
    ? store.users.find((u) => u.id === tx.attributed_owner_id)
    : null;
  const decider = tx.decision_by ? store.users.find((u) => u.id === tx.decision_by) : null;
  return {
    ...tx,
    customer_name: c?.customer_name ?? '',
    city: c?.city ?? '',
    bucket: c?.bucket ?? '',
    principal_outstanding: c?.principal_outstanding ?? '0.00',
    approximate_foreclosure_amount: c?.approximate_foreclosure_amount ?? '0.00',
    case_status: c?.case_status ?? 'ACTIVE',
    settlement_status: c?.settlement_status ?? 'UNSETTLED',
    client_name: cl?.name ?? '',
    client_code: cl?.code ?? '',
    attributed_owner_name: owner?.full_name ?? null,
    attributed_owner_code: owner?.employee_code ?? null,
    decision_by_name: decider?.full_name ?? null,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  const authRateMap = new Map<string, number[]>();
  const checkAuthRateLimit = (req: Request, res: Response, bucket: string, maxHits = 25, windowMs = 60_000): boolean => {
    const ip = req.ip || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const recent = (authRateMap.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxHits) {
      sendError(res, 429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please wait a minute and retry.');
      return false;
    }
    recent.push(now);
    authRateMap.set(key, recent);
    return true;
  };

  app.use('/api', (req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const reqId =
      typeof incoming === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)
        ? incoming
        : `req_${crypto.randomBytes(10).toString('hex')}`;
    res.locals.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store, private');
    next();
  });

  // -------------------------------------------------------------------------
  // Health & Auth
  // -------------------------------------------------------------------------
  app.get('/api/v1/health', (_req, res) => {
    return sendOk(res, {
      status: 'healthy',
      utc_time: nowIso(),
      phase: '8-production-readiness',
      mode: 'express-contract-mirror',
    });
  });

  app.get('/api/v1/auth/setup-status', (_req, res) => {
    const prodAdmins = store.users.filter((u) => {
      const org = store.organizations.find((o) => o.id === u.organization_id);
      return u.role === 'MANAGEMENT' && org && !org.is_demo;
    }).length;
    const demoAvailable = store.organizations.some((o) => o.is_demo && o.status === 'ACTIVE');
    return sendOk(res, { needs_first_admin: prodAdmins === 0, demo_available: demoAvailable });
  });

  app.post('/api/v1/auth/setup-admin', (req, res) => {
    if (!checkAuthRateLimit(req, res, 'setup-admin', 10)) return;
    const prodAdmins = store.users.filter((u) => {
      const org = store.organizations.find((o) => o.id === u.organization_id);
      return u.role === 'MANAGEMENT' && org && !org.is_demo;
    }).length;
    if (prodAdmins > 0) {
      return sendError(res, 409, 'SETUP_ALREADY_COMPLETED', 'Initial administrator has already been configured.');
    }

    const orgName = String(req.body?.organization_name ?? '').trim();
    const orgCode = String(req.body?.organization_code ?? '').trim().toUpperCase();
    const fullName = String(req.body?.full_name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const mobile = String(req.body?.mobile_number ?? '').replace(/\D+/g, '');
    const password = String(req.body?.password ?? '');

    const fields: Record<string, string> = {};
    if (!orgName) fields.organization_name = 'Organization name is required.';
    if (!/^[A-Z0-9_]{2,32}$/.test(orgCode)) fields.organization_code = 'Use 2-32 uppercase letters, numbers, or underscores.';
    if (!fullName) fields.full_name = 'Full name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email address.';
    if (mobile.length !== 10) fields.mobile_number = 'Enter a valid 10-digit mobile number.';
    if (password.length < 8) fields.password = 'Password must be at least 8 characters.';
    if (Object.keys(fields).length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', fields);
    }

    const newOrg: OrganizationRecord = {
      id: store.nextOrgId++,
      name: orgName,
      code: orgCode,
      brand_color: '#3730A3',
      is_demo: false,
      status: 'ACTIVE',
      created_at: nowIso(),
    };
    store.organizations.push(newOrg);

    const newAdmin: UserRecord = {
      id: store.nextUserId++,
      organization_id: newOrg.id,
      role: 'MANAGEMENT',
      employee_code: 'MGT-001',
      full_name: fullName,
      email,
      mobile_number: mobile,
      city: null,
      password_hash: hashPassword(password),
      status: 'ACTIVE',
      is_demo: false,
      theme_preference: 'system',
      max_active_cases: 100,
      max_active_pos: '50000000.00',
      allocation_weight: '1.0000',
      authorized_client_ids: [],
      last_login_at: nowIso(),
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.users.push(newAdmin);
    seedDefaultReleaseReasons(newOrg.id, newAdmin.id);

    const { rawToken, csrfToken } = issueSession(req, res, newAdmin);
    recordAudit(res, {
      organization_id: newOrg.id,
      client_id: null,
      user_id: newAdmin.id,
      role_code: 'MANAGEMENT',
      action: 'FIRST_ADMIN_SETUP',
      entity_type: 'user',
      entity_id: String(newAdmin.id),
      before_json: null,
      after_json: { organization_id: newOrg.id, email, role: 'MANAGEMENT' },
    });

    return sendOk(
      res,
      {
        access_token: rawToken,
        csrf_token: csrfToken,
        expires_in_seconds: SESSION_TTL_MS / 1000,
        user: sanitizeUserForClient(newAdmin),
        organization: {
          id: newOrg.id,
          name: newOrg.name,
          code: newOrg.code,
          brand_color: newOrg.brand_color,
          is_demo: newOrg.is_demo,
        },
        authorized_clients: [],
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/auth/login', (req, res) => {
    if (!checkAuthRateLimit(req, res, 'login', 25)) return;
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const fields: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email address.';
    if (!password) fields.password = 'Password is required.';
    if (Object.keys(fields).length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Email and password are required.', fields);
    }

    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    const org = store.organizations.find((o) => o.id === user.organization_id);
    if (!org || user.status !== 'ACTIVE' || org.status !== 'ACTIVE') {
      return sendError(res, 403, 'ACCOUNT_INACTIVE', 'Your account is inactive. Contact management.');
    }

    user.last_login_at = nowIso();
    const { rawToken, csrfToken } = issueSession(req, res, user);
    recordAudit(res, {
      organization_id: org.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_LOGIN',
      entity_type: 'user',
      entity_id: String(user.id),
      before_json: null,
      after_json: { method: 'password' },
    });

    return sendOk(res, {
      access_token: rawToken,
      csrf_token: csrfToken,
      expires_in_seconds: SESSION_TTL_MS / 1000,
      user: sanitizeUserForClient(user),
      organization: {
        id: org.id,
        name: org.name,
        code: org.code,
        brand_color: org.brand_color,
        is_demo: org.is_demo,
      },
      authorized_clients: getAuthorizedClientsForUser(user).map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        status: c.status,
      })),
    });
  });

  app.post('/api/v1/auth/demo-login', (req, res) => {
    const role = String(req.body?.role ?? 'MANAGEMENT').toUpperCase();
    if (role !== 'MANAGEMENT' && role !== 'EMPLOYEE') {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Demo role must be MANAGEMENT or EMPLOYEE.');
    }
    const demoOrg = store.organizations.find((o) => o.is_demo && o.status === 'ACTIVE');
    const demoUser = demoOrg
      ? store.users.find((u) => u.organization_id === demoOrg.id && u.role === role && u.status === 'ACTIVE')
      : undefined;
    if (!demoOrg || !demoUser) {
      return sendError(res, 404, 'DEMO_UNAVAILABLE', 'Demo workspace user is not seeded.');
    }

    demoUser.last_login_at = nowIso();
    const { rawToken, csrfToken } = issueSession(req, res, demoUser);
    recordAudit(res, {
      organization_id: demoOrg.id,
      client_id: null,
      user_id: demoUser.id,
      role_code: demoUser.role,
      action: 'USER_DEMO_LOGIN',
      entity_type: 'user',
      entity_id: String(demoUser.id),
      before_json: null,
      after_json: { demo_role: role },
    });

    return sendOk(res, {
      access_token: rawToken,
      csrf_token: csrfToken,
      expires_in_seconds: SESSION_TTL_MS / 1000,
      user: sanitizeUserForClient(demoUser),
      organization: {
        id: demoOrg.id,
        name: demoOrg.name,
        code: demoOrg.code,
        brand_color: demoOrg.brand_color,
        is_demo: demoOrg.is_demo,
      },
      authorized_clients: getAuthorizedClientsForUser(demoUser).map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        status: c.status,
      })),
    });
  });

  app.get('/api/v1/auth/me', requireAuth(false), (_req, res) => {
    const { session, user, organization } = res.locals.auth as AuthContext;
    return sendOk(res, {
      csrf_token: session.csrf_token,
      user: sanitizeUserForClient(user),
      organization: {
        id: organization.id,
        name: organization.name,
        code: organization.code,
        brand_color: organization.brand_color,
        is_demo: organization.is_demo,
      },
      authorized_clients: getAuthorizedClientsForUser(user).map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        status: c.status,
      })),
    });
  });

  app.post('/api/v1/auth/logout', requireAuth(true), (_req, res) => {
    const { session, user, organization } = res.locals.auth as AuthContext;
    session.revoked_at = Date.now();
    recordAudit(res, {
      organization_id: organization.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_LOGOUT',
      entity_type: 'user_session',
      entity_id: String(session.id),
      before_json: null,
      after_json: { revoked: true },
    });
    res.clearCookie('mahavtaar_sid', { path: '/' });
    return sendOk(res, { logged_out: true });
  });

  app.patch('/api/v1/auth/preferences', requireAuth(true), (req, res) => {
    const { user } = res.locals.auth as AuthContext;
    const theme = String(req.body?.theme_preference ?? '');
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') {
      return sendError(res, 422, 'VALIDATION_ERROR', 'theme_preference must be light, dark, or system.');
    }
    user.theme_preference = theme;
    user.updated_at = nowIso();
    return sendOk(res, { theme_preference: theme });
  });

  // -------------------------------------------------------------------------
  // Clients
  // -------------------------------------------------------------------------
  app.get('/api/v1/clients', requireAuth(false), (req, res) => {
    const { user, organization, authorizedClientIds } = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const status = String(req.query.status ?? '').trim().toUpperCase();

    let list = store.clients.filter((c) => c.organization_id === organization.id);
    if (user.role !== 'MANAGEMENT') {
      list = list.filter((c) => authorizedClientIds.includes(c.id));
    }
    if (status === 'ACTIVE' || status === 'INACTIVE') list = list.filter((c) => c.status === status);
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          (c.contact_email ?? '').toLowerCase().includes(q)
      );
    }

    list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    const total = list.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, list.slice(offset, offset + perPage).map(formatClientWithPortfolio), {
      page,
      per_page: perPage,
      total,
    });
  });

  app.post('/api/v1/clients', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${organization.id}:POST /api/v1/clients:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const name = String(req.body?.name ?? '').trim();
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const contactName = String(req.body?.contact_name ?? '').trim();
    const contactEmail = String(req.body?.contact_email ?? '').trim();
    const contactPhone = String(req.body?.contact_phone ?? '').replace(/\D+/g, '');
    const transferApproval = Boolean(req.body?.transfer_requires_management_approval);
    const smallPosLimit = req.body?.small_case_pos_limit !== undefined ? Math.max(0, Number(req.body.small_case_pos_limit) || 0) : 25000;
    const smallEmiLimit = req.body?.small_case_emi_limit !== undefined ? Math.max(0, Number(req.body.small_case_emi_limit) || 0) : 5000;
    const smallRuleModeRaw = String(req.body?.small_case_rule_mode ?? 'AND').toUpperCase();
    const smallRuleMode: 'AND' | 'OR' = smallRuleModeRaw === 'OR' ? 'OR' : 'AND';

    const fields: Record<string, string> = {};
    if (!name) fields.name = 'Client name is required.';
    if (!/^[A-Z0-9_]{2,32}$/.test(code)) fields.code = 'Use 2-32 uppercase letters, numbers, or underscores.';
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) fields.contact_email = 'Enter a valid email address.';
    if (contactPhone && contactPhone.length !== 10) fields.contact_phone = 'Phone must be 10 digits.';
    if (Object.keys(fields).length > 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid client details.', fields);

    if (store.clients.some((c) => c.organization_id === organization.id && c.code === code)) {
      return sendError(res, 409, 'DUPLICATE_CLIENT_CODE', `Client code ${code} already exists in this organization.`);
    }

    const created: ClientRecord = {
      id: store.nextClientId++,
      organization_id: organization.id,
      name,
      code,
      contact_name: contactName || null,
      contact_email: contactEmail || null,
      contact_phone: contactPhone || null,
      status: 'ACTIVE',
      transfer_requires_management_approval: transferApproval,
      confirm_word_case_threshold: 100,
      small_case_pos_limit: smallPosLimit.toFixed(2),
      small_case_emi_limit: smallEmiLimit.toFixed(2),
      small_case_rule_mode: smallRuleMode,
      expected_master_headers: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.clients.push(created);
    seedDefaultBucketRulesForClient(organization.id, created.id);
    user.authorized_client_ids = Array.from(new Set([...user.authorized_client_ids, created.id]));

    const formatted = formatClientWithPortfolio(created);
    recordAudit(res, {
      organization_id: organization.id,
      client_id: created.id,
      user_id: user.id,
      role_code: user.role,
      action: 'CLIENT_CREATED',
      entity_type: 'client',
      entity_id: String(created.id),
      before_json: null,
      after_json: formatted,
    });

    const responseBody = { ok: true, data: formatted };
    if (idemHeader) {
      store.idempotencyStore.set(`${organization.id}:POST /api/v1/clients:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 201,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(201).json(responseBody);
  });

  app.patch('/api/v1/clients/:id', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const client = store.clients.find((c) => c.id === id && c.organization_id === organization.id);
    if (!client) return sendError(res, 404, 'CLIENT_NOT_FOUND', 'Client record not found.');

    const before = { ...client };
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : client.name;
    const status = req.body?.status !== undefined ? (String(req.body.status).toUpperCase() as RecordStatus) : client.status;
    const contactName = req.body?.contact_name !== undefined ? String(req.body.contact_name).trim() || null : client.contact_name;
    const contactEmail = req.body?.contact_email !== undefined ? String(req.body.contact_email).trim() || null : client.contact_email;
    const contactPhone = req.body?.contact_phone !== undefined ? String(req.body.contact_phone).replace(/\D+/g, '') || null : client.contact_phone;

    const fields: Record<string, string> = {};
    if (!name) fields.name = 'Client name is required.';
    if (status !== 'ACTIVE' && status !== 'INACTIVE') fields.status = 'Status must be ACTIVE or INACTIVE.';
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) fields.contact_email = 'Enter a valid email address.';
    if (contactPhone && contactPhone.length !== 10) fields.contact_phone = 'Phone must be 10 digits.';
    if (Object.keys(fields).length > 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid client update.', fields);

    client.name = name;
    client.status = status;
    client.contact_name = contactName;
    client.contact_email = contactEmail;
    client.contact_phone = contactPhone;
    if (req.body?.transfer_requires_management_approval !== undefined) {
      client.transfer_requires_management_approval = Boolean(req.body.transfer_requires_management_approval);
    }
    if (req.body?.small_case_pos_limit !== undefined) {
      client.small_case_pos_limit = Math.max(0, Number(req.body.small_case_pos_limit) || 0).toFixed(2);
    }
    if (req.body?.small_case_emi_limit !== undefined) {
      client.small_case_emi_limit = Math.max(0, Number(req.body.small_case_emi_limit) || 0).toFixed(2);
    }
    if (req.body?.small_case_rule_mode !== undefined) {
      client.small_case_rule_mode = String(req.body.small_case_rule_mode).toUpperCase() === 'OR' ? 'OR' : 'AND';
    }
    client.updated_at = nowIso();

    recordAudit(res, {
      organization_id: organization.id,
      client_id: client.id,
      user_id: user.id,
      role_code: user.role,
      action: 'CLIENT_UPDATED',
      entity_type: 'client',
      entity_id: String(client.id),
      before_json: before,
      after_json: client,
    });

    return sendOk(res, formatClientWithPortfolio(client));
  });

  // -------------------------------------------------------------------------
  // Users / Employees
  // -------------------------------------------------------------------------
  app.get('/api/v1/users', requireAuth(false), requireManagement, (req, res) => {
    const { organization } = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const role = String(req.query.role ?? '').trim().toUpperCase();
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const city = String(req.query.city ?? '').trim();

    let list = store.users.filter((u) => u.organization_id === organization.id);
    if (role === 'MANAGEMENT' || role === 'EMPLOYEE') list = list.filter((u) => u.role === role);
    if (status === 'ACTIVE' || status === 'INACTIVE') list = list.filter((u) => u.status === status);
    if (city) list = list.filter((u) => (u.city ?? '') === city);
    if (q) {
      list = list.filter(
        (u) =>
          u.full_name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.employee_code.toLowerCase().includes(q) ||
          u.mobile_number.includes(q)
      );
    }

    list = [...list].sort((a, b) => a.role.localeCompare(b.role) || a.full_name.localeCompare(b.full_name));
    const total = list.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, list.slice(offset, offset + perPage).map(sanitizeUserForClient), {
      page,
      per_page: perPage,
      total,
    });
  });

  app.post('/api/v1/users', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${organization.id}:POST /api/v1/users:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const role = String(req.body?.role ?? 'EMPLOYEE').trim().toUpperCase();
    const employeeCode = String(req.body?.employee_code ?? '').trim().toUpperCase();
    const fullName = String(req.body?.full_name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const mobile = String(req.body?.mobile_number ?? '').replace(/\D+/g, '');
    const city = String(req.body?.city ?? '').trim();
    const password = String(req.body?.password ?? '');
    const maxCases = Number(req.body?.max_active_cases ?? 100);
    const maxPos = String(req.body?.max_active_pos ?? '50000000.00').trim();
    const weight = String(req.body?.allocation_weight ?? '1.0000').trim();
    const clientIds: number[] = Array.isArray(req.body?.client_ids)
      ? req.body.client_ids.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    const fields: Record<string, string> = {};
    if (role !== 'MANAGEMENT' && role !== 'EMPLOYEE') fields.role = 'Only MANAGEMENT and EMPLOYEE roles are permitted.';
    if (!employeeCode) fields.employee_code = 'Employee code is required.';
    if (!fullName) fields.full_name = 'Full name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email address.';
    if (mobile.length !== 10) fields.mobile_number = 'Enter a valid 10-digit mobile number.';
    if (password.length < 8) fields.password = 'Password must be at least 8 characters.';
    if (!Number.isInteger(maxCases) || maxCases < 1 || maxCases > 100000) fields.max_active_cases = 'Max active cases must be between 1 and 100,000.';
    if (!/^\d+(\.\d{1,2})?$/.test(maxPos)) fields.max_active_pos = 'Enter a valid decimal amount.';
    if (!/^\d+(\.\d{1,4})?$/.test(weight)) fields.allocation_weight = 'Enter a valid decimal weight.';
    if (Object.keys(fields).length > 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Please check the employee details.', fields);

    if (store.users.some((u) => u.organization_id === organization.id && (u.email === email || u.employee_code === employeeCode))) {
      return sendError(res, 409, 'DUPLICATE_USER', 'A user with that email or employee code already exists.');
    }

    const validClientIds = store.clients.filter((c) => c.organization_id === organization.id && clientIds.includes(c.id)).map((c) => c.id);

    const created: UserRecord = {
      id: store.nextUserId++,
      organization_id: organization.id,
      role: role as RoleCode,
      employee_code: employeeCode,
      full_name: fullName,
      email,
      mobile_number: mobile,
      city: city || null,
      password_hash: hashPassword(password),
      status: 'ACTIVE',
      is_demo: organization.is_demo,
      theme_preference: 'system',
      max_active_cases: maxCases,
      max_active_pos: toDecimalString(maxPos),
      allocation_weight: weight.includes('.') ? weight : `${weight}.0000`,
      authorized_client_ids: role === 'MANAGEMENT' ? store.clients.filter((c) => c.organization_id === organization.id).map((c) => c.id) : validClientIds,
      last_login_at: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.users.push(created);

    const sanitized = sanitizeUserForClient(created);
    recordAudit(res, {
      organization_id: organization.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_CREATED',
      entity_type: 'user',
      entity_id: String(created.id),
      before_json: null,
      after_json: sanitized,
    });

    const responseBody = { ok: true, data: sanitized };
    if (idemHeader) {
      store.idempotencyStore.set(`${organization.id}:POST /api/v1/users:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 201,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(201).json(responseBody);
  });

  app.patch('/api/v1/users/:id', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const target = store.users.find((u) => u.id === id && u.organization_id === organization.id);
    if (!target) return sendError(res, 404, 'USER_NOT_FOUND', 'Employee record not found.');

    const before = sanitizeUserForClient(target);
    const fullName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : target.full_name;
    const mobile = req.body?.mobile_number !== undefined ? String(req.body.mobile_number).replace(/\D+/g, '') : target.mobile_number;
    const city = req.body?.city !== undefined ? String(req.body.city).trim() || null : target.city;
    const role = req.body?.role !== undefined ? String(req.body.role).trim().toUpperCase() : target.role;
    const maxCases = req.body?.max_active_cases !== undefined ? Number(req.body.max_active_cases) : target.max_active_cases;
    const maxPos = req.body?.max_active_pos !== undefined ? String(req.body.max_active_pos).trim() : target.max_active_pos;
    const weight = req.body?.allocation_weight !== undefined ? String(req.body.allocation_weight).trim() : target.allocation_weight;

    const fields: Record<string, string> = {};
    if (!fullName) fields.full_name = 'Full name is required.';
    if (mobile.length !== 10) fields.mobile_number = 'Enter a valid 10-digit mobile number.';
    if (role !== 'MANAGEMENT' && role !== 'EMPLOYEE') fields.role = 'Only MANAGEMENT and EMPLOYEE roles are permitted.';
    if (!Number.isInteger(maxCases) || maxCases < 1 || maxCases > 100000) fields.max_active_cases = 'Max active cases must be between 1 and 100,000.';
    if (!/^\d+(\.\d{1,2})?$/.test(maxPos)) fields.max_active_pos = 'Enter a valid decimal amount.';
    if (!/^\d+(\.\d{1,4})?$/.test(weight)) fields.allocation_weight = 'Enter a valid decimal weight.';
    if (Object.keys(fields).length > 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid employee update.', fields);

    target.full_name = fullName;
    target.mobile_number = mobile;
    target.city = city;
    target.role = role as RoleCode;
    target.max_active_cases = maxCases;
    target.max_active_pos = toDecimalString(maxPos);
    target.allocation_weight = weight.includes('.') ? weight : `${weight}.0000`;

    if (Array.isArray(req.body?.client_ids)) {
      const requestedIds = req.body.client_ids.map((v: unknown) => Number(v));
      target.authorized_client_ids = store.clients
        .filter((c) => c.organization_id === organization.id && requestedIds.includes(c.id))
        .map((c) => c.id);
    }
    target.updated_at = nowIso();

    const after = sanitizeUserForClient(target);
    recordAudit(res, {
      organization_id: organization.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_UPDATED',
      entity_type: 'user',
      entity_id: String(target.id),
      before_json: before,
      after_json: after,
    });
    return sendOk(res, after);
  });

  app.post('/api/v1/users/:id/deactivate', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    if (id === user.id) return sendError(res, 422, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own active session account.');

    const target = store.users.find((u) => u.id === id && u.organization_id === organization.id);
    if (!target) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const heldCases = store.cases.filter(
      (c) =>
        c.organization_id === organization.id &&
        c.current_owner_id === target.id &&
        (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
    );

    const handling = String(req.body?.active_cases_handling ?? '').toUpperCase();
    const reassignToId = req.body?.reassign_to_user_id ? Number(req.body.reassign_to_user_id) : null;

    if (heldCases.length > 0) {
      if (handling !== 'REASSIGN' && handling !== 'RELEASE_TO_POOL') {
        return sendError(
          res,
          409,
          'ACTIVE_CASES_REQUIRE_HANDLING',
          'This employee holds active cases. Choose REASSIGN or RELEASE_TO_POOL before deactivating.'
        );
      }

      if (handling === 'REASSIGN') {
        const recipient = store.users.find(
          (u) => u.id === reassignToId && u.organization_id === organization.id && u.id !== target.id && u.status === 'ACTIVE'
        );
        if (!recipient) return sendError(res, 422, 'INVALID_REASSIGN_TARGET', 'Select a valid active employee to receive these cases.');
      }

      const ts = nowIso();
      for (const c of heldCases) {
        const open = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
        if (open) open.released_at = ts;

        if (handling === 'REASSIGN' && reassignToId) {
          store.ownershipHistory.push({
            id: store.nextOwnershipId++,
            organization_id: organization.id,
            client_id: c.client_id,
            case_id: c.id,
            owner_id: reassignToId,
            assigned_at: ts,
            released_at: null,
            assignment_type: 'MANAGEMENT_REASSIGN',
            assigned_by: user.id,
            assignment_batch_id: null,
            transfer_reference: null,
            release_reference: null,
          });
          c.current_owner_id = reassignToId;
          c.case_status = 'ACTIVE';
        } else {
          c.current_owner_id = null;
          c.case_status = 'READY_TO_ASSIGN';
        }
        c.row_version++;
        c.updated_at = ts;
      }
    }

    const prevStatus = target.status;
    target.status = 'INACTIVE';
    target.updated_at = nowIso();

    for (const s of store.sessions.values()) {
      if (s.user_id === target.id && s.revoked_at === null) s.revoked_at = Date.now();
    }

    recordAudit(res, {
      organization_id: organization.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_DEACTIVATED',
      entity_type: 'user',
      entity_id: String(target.id),
      before_json: { status: prevStatus, active_cases_count: heldCases.length },
      after_json: { status: 'INACTIVE', handling: handling || 'NONE', reassign_to_user_id: reassignToId },
    });

    return sendOk(res, { id: target.id, status: 'INACTIVE', cases_processed: heldCases.length });
  });

  app.post('/api/v1/users/:id/activate', requireAuth(true), requireManagement, (req, res) => {
    const { user, organization } = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const target = store.users.find((u) => u.id === id && u.organization_id === organization.id);
    if (!target) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const prevStatus = target.status;
    target.status = 'ACTIVE';
    target.updated_at = nowIso();

    recordAudit(res, {
      organization_id: organization.id,
      client_id: null,
      user_id: user.id,
      role_code: user.role,
      action: 'USER_ACTIVATED',
      entity_type: 'user',
      entity_id: String(target.id),
      before_json: { status: prevStatus },
      after_json: { status: 'ACTIVE' },
    });
    return sendOk(res, { id: target.id, status: 'ACTIVE' });
  });

  // -------------------------------------------------------------------------
  // Phase 2: Cases Register, Details, Feedback, Notes, Lock, Export
  // -------------------------------------------------------------------------
  app.get('/api/v1/cases/facets', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    let scoped = store.cases.filter((c) => c.organization_id === auth.organization.id);
    if (auth.user.role !== 'MANAGEMENT') {
      scoped = scoped.filter(
        (c) => auth.authorizedClientIds.includes(c.client_id) && c.current_owner_id === auth.user.id
      );
    }
    const buckets = Array.from(new Set(scoped.map((c) => c.bucket))).sort();
    const cities = Array.from(new Set(scoped.map((c) => c.city))).sort();
    const states = Array.from(
      new Set(
        scoped
          .map((c) => c.state ?? inferStateFromCity(c.city))
          .filter((s): s is string => Boolean(s && s.trim()))
      )
    ).sort((a, b) => a.localeCompare(b));
    const owners =
      auth.user.role === 'MANAGEMENT'
        ? store.users
            .filter((u) => u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE')
            .map((u) => ({ id: u.id, full_name: u.full_name, employee_code: u.employee_code, role: u.role }))
            .sort((a, b) => a.full_name.localeCompare(b.full_name))
        : [];
    const management_owners =
      auth.user.role === 'MANAGEMENT'
        ? store.users
            .filter((u) => u.organization_id === auth.organization.id && u.role === 'MANAGEMENT' && u.status === 'ACTIVE')
            .map((u) => ({ id: u.id, full_name: u.full_name, employee_code: u.employee_code, role: u.role }))
            .sort((a, b) => a.full_name.localeCompare(b.full_name))
        : [];
    const facetSummary = computeFilterSummary(auth.organization.id, scoped);
    return sendOk(res, {
      buckets,
      cities,
      states,
      owners,
      management_owners,
      cities_summary: facetSummary.by_city,
      buckets_summary: facetSummary.by_bucket,
      feedback_summary: facetSummary.by_feedback,
    });
  });

  app.get('/api/v1/cases/export', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const filtered = filterCases(req, auth).sort(
      (a, b) => Number(b.principal_outstanding) - Number(a.principal_outstanding) || a.agreement_id.localeCompare(b.agreement_id)
    );
    const filename = `mahavtaar_cases_${new Date().toISOString().slice(0, 10)}.csv`;
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASES_EXPORTED',
      entity_type: 'export_log',
      entity_id: filename,
      before_json: null,
      after_json: { row_count: filtered.length },
    });

    const lines = [
      [
        'Agreement ID', 'Client', 'Customer Name', 'Mobile Number', 'REF 1 Name', 'REF 1 Mobile', 'REF 2 Name', 'REF 2 Mobile',
        'City', 'Bucket', 'EMI Amount', 'Principal Outstanding', 'BCC Pending', 'Penal Pending', 'Approx Foreclosure', 'Owner',
        'Owners Count', 'First Assigned', 'Held Since', 'Prior Owners Chain',
        'Case Status', 'Settlement Status', 'Availability', 'Standard Feedback', 'Non Contactable Reason', 'Feedback Type',
        'REF 1 Feedback', 'REF 2 Feedback', 'Latest Feedback',
      ]
        .map(csvEscape)
        .join(','),
    ];
    const viewer = { userId: auth.user.id, role: auth.user.role };
    for (const c of filtered) {
      const h = hydrateCaseRow(c, viewer);
      lines.push(
        [
          h.agreement_id, h.client_name, h.customer_name, h.mobile_number, h.ref1_name ?? '', h.ref1_mobile ?? '', h.ref2_name ?? '', h.ref2_mobile ?? '',
          h.city, h.bucket, h.emi_amount, h.principal_outstanding, h.bcc_pending, h.penal_pending, h.approximate_foreclosure_amount,
          h.owner_name ?? 'Unassigned', h.owner_count ?? 0, h.first_assigned_at ?? '', h.assigned_at ?? '', h.prior_owner_names ?? '',
          h.case_status, h.settlement_status, h.last_availability ?? '', h.last_standard_feedback ?? '', h.last_non_contactable_reason ?? '', h.last_feedback_type ?? '',
          h.last_ref1_standard_feedback ?? '', h.last_ref2_standard_feedback ?? '', h.last_feedback_text ?? '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send('\uFEFF' + lines.join('\r\n'));
  });

  // -------------------------------------------------------------------------
  // Multi-Sheet Excel MIS Workbook Export (.xlsx)
  // -------------------------------------------------------------------------
  app.get('/api/v1/exports/mis-workbook.xlsx', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const bundle = buildMisWorkbookData(auth.organization.id, auth.authorizedClientIds, {
      clientId: clientId > 0 ? clientId : undefined,
      assignmentState: String(req.query.assignment_state ?? 'ALL'),
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      executiveId: Number(req.query.executive_id ?? 0) || undefined,
      paymentState: String(req.query.payment_state ?? 'ALL'),
      dateFrom: String(req.query.date_from ?? '').trim() || undefined,
      dateTo: String(req.query.date_to ?? '').trim() || undefined,
      targetMonth: String(req.query.target_month ?? '').trim() || undefined,
      standardFeedback: String(req.query.standard_feedback ?? '').trim() || undefined,
      nonContactableReason: String(req.query.non_contactable_reason ?? '').trim() || undefined,
      availability: String(req.query.availability ?? '').trim() || undefined,
      feedbackType: String(req.query.feedback_type ?? '').trim() || undefined,
      ref1StandardFeedback: String(req.query.ref1_standard_feedback ?? '').trim() || undefined,
      ref2StandardFeedback: String(req.query.ref2_standard_feedback ?? '').trim() || undefined,
      reachabilityCombo: String(req.query.reachability_combo ?? '').trim() || undefined,
    });

    const wb = XLSX.utils.book_new();
    const appendSheet = (name: string, rows: Array<Record<string, unknown>>, fallbackCols: string[]) => {
      const sheet =
        rows.length > 0
          ? XLSX.utils.json_to_sheet(rows)
          : XLSX.utils.aoa_to_sheet([fallbackCols]);
      XLSX.utils.book_append_sheet(wb, sheet, name);
    };

    appendSheet('Summary & KPIs', bundle.summaryRows, ['metric', 'value', 'category']);
    appendSheet('City Performance', bundle.cityRows, ['priority_rank', 'city', 'case_count', 'total_pos']);
    appendSheet('Executive Scorecard', bundle.execRows, ['employee_code', 'executive_name', 'case_count', 'total_pos', 'calls_logged', 'ptp_conversion_pct']);
    appendSheet('Feedback Categories', bundle.feedbackRows, ['dimension', 'category_key', 'label', 'case_count', 'total_pos']);
    appendSheet('Master Case Data', bundle.masterRows, ['agreement_id', 'client_name', 'customer_name', 'city', 'bucket', 'principal_outstanding', 'standard_feedback']);

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const filename = `mahavtaar_mis_workbook_${new Date().toISOString().slice(0, 10)}.xlsx`;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'MIS_WORKBOOK_XLSX_EXPORTED',
      entity_type: 'mis_workbook',
      entity_id: filename,
      before_json: null,
      after_json: {
        master_rows: bundle.masterRows.length,
        city_rows: bundle.cityRows.length,
        exec_rows: bundle.execRows.length,
      },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buf);
  });

  // -------------------------------------------------------------------------
  // Bulk Release & Bulk Quick-Assign from Feedback Categories / Register
  // -------------------------------------------------------------------------
  const resolveBulkCandidates = (req: Request, auth: AuthContext): CaseRecord[] => {
    const rawIds = Array.isArray(req.body?.case_ids) ? (req.body.case_ids as unknown[]) : [];
    const parsedIds = rawIds
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (parsedIds.length > 0) {
      const idSet = new Set(parsedIds);
      return store.cases.filter(
        (c) =>
          c.organization_id === auth.organization.id &&
          auth.authorizedClientIds.includes(c.client_id) &&
          idSet.has(c.id)
      );
    }
    const filters = (req.body?.filters ?? {}) as Record<string, unknown>;
    const normalizedQuery: Record<string, string> = {};
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        normalizedQuery[k] = String(v).trim();
      }
    }
    const fakeReq = { query: normalizedQuery } as unknown as Request;
    return filterCases(fakeReq, auth);
  };

  app.post('/api/v1/cases/bulk-release', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const dryRun = Boolean(req.body?.dry_run);
    const reason = String(req.body?.reason ?? '').trim();
    if (!dryRun && !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Audit reason is required to bulk release cases.', {
        reason: 'Provide a clear reason for releasing these accounts.',
      });
    }

    const candidates = resolveBulkCandidates(req, auth);
    const eligible: CaseRecord[] = [];
    const skippedReasons: Record<string, number> = {};
    const bumpSkip = (key: string) => {
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    };

    for (const c of candidates) {
      if (!c.current_owner_id) {
        bumpSkip('NOT_ASSIGNED');
        continue;
      }
      if (c.is_locked) {
        bumpSkip('LOCKED');
        continue;
      }
      if (c.settlement_status === 'CONFIRMED_SETTLED' || c.case_status === 'ALREADY_PAID') {
        bumpSkip('SETTLED_OR_PAID');
        continue;
      }
      if (c.case_status !== 'ACTIVE' && c.case_status !== 'RELEASE_REQUESTED') {
        bumpSkip(`STATUS_${c.case_status}`);
        continue;
      }
      const inTransfer = store.transferItems.some((ti) => {
        if (ti.case_id !== c.id) return false;
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        return tr && (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');
      });
      if (inTransfer) {
        bumpSkip('PENDING_TRANSFER');
        continue;
      }
      eligible.push(c);
    }

    const eligiblePos = sumDecimalStrings(eligible.map((c) => c.principal_outstanding));
    const skippedCount = candidates.length - eligible.length;
    const affectedOwners = new Set(eligible.map((c) => c.current_owner_id).filter((id): id is number => id !== null));

    if (dryRun) {
      return sendOk(res, {
        dry_run: true,
        eligible_count: eligible.length,
        eligible_pos: eligiblePos,
        eligible_case_ids: eligible.map((c) => c.id),
        skipped_count: skippedCount,
        skipped_reasons: skippedReasons,
        affected_owners_count: affectedOwners.size,
      });
    }

    if (eligible.length === 0) {
      return sendError(res, 422, 'NO_ELIGIBLE_CASES', 'No eligible active assigned cases found to release.');
    }

    const ts = nowIso();
    let closedReleaseReqs = 0;
    const ownerReleaseCounts = new Map<number, number>();

    for (const c of eligible) {
      const prevOwnerId = c.current_owner_id!;
      ownerReleaseCounts.set(prevOwnerId, (ownerReleaseCounts.get(prevOwnerId) ?? 0) + 1);
      const prevStatus = c.case_status;

      const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
      if (openOh) {
        openOh.released_at = ts;
      }

      for (const rr of store.releaseRequests) {
        if (
          rr.case_id === c.id &&
          rr.organization_id === auth.organization.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
        ) {
          rr.status = 'APPROVED';
          rr.decision_by = auth.user.id;
          rr.decision_reason = reason;
          rr.decided_at = ts;
          rr.updated_at = ts;
          closedReleaseReqs++;
          store.releaseEvents.push({
            id: store.nextReleaseEventId++,
            release_request_id: rr.id,
            organization_id: auth.organization.id,
            actor_id: auth.user.id,
            event_type: 'APPROVED',
            message: `Bulk released to Ready Pool: ${reason}`,
            created_at: ts,
          });
        }
      }

      c.current_owner_id = null;
      c.case_status = 'READY_TO_ASSIGN';
      c.row_version++;
      c.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: c.id,
        from_status: prevStatus,
        to_status: 'READY_TO_ASSIGN',
        changed_by: auth.user.id,
        source_event: 'BULK_FEEDBACK_RELEASE',
        remarks: reason,
        created_at: ts,
      });
    }

    for (const [ownerId, cnt] of ownerReleaseCounts.entries()) {
      pushNotification({
        organization_id: auth.organization.id,
        user_id: ownerId,
        type: 'BULK_RELEASE',
        title: `${cnt} case(s) moved to Ready Pool`,
        message: `Management released ${cnt} case(s) from your queue: ${reason}`,
        entity_type: 'bulk_release',
        entity_id: String(cnt),
        route: '/my-cases',
      });
    }

    notifyManagementUsers({
      organization_id: auth.organization.id,
      type: 'READY_POOL_ENTRY',
      title: `${eligible.length} case(s) entered Ready-to-Assign`,
      message: `${auth.user.full_name} released ${eligible.length} case(s) (POS ₹${eligiblePos}) into Ready Pool: ${reason}`,
      entity_type: 'ready_pool',
      entity_id: String(eligible.length),
      route: '/releases?tab=ready',
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'BULK_FEEDBACK_RELEASE',
      entity_type: 'case_bulk_action',
      entity_id: `${eligible.length}_cases`,
      before_json: { candidate_count: candidates.length, affected_owners_count: affectedOwners.size },
      after_json: {
        released_count: eligible.length,
        released_pos: eligiblePos,
        closed_release_requests_count: closedReleaseReqs,
        reason,
      },
    });

    return sendOk(res, {
      dry_run: false,
      eligible_count: eligible.length,
      eligible_pos: eligiblePos,
      eligible_case_ids: eligible.map((c) => c.id),
      skipped_count: skippedCount,
      skipped_reasons: skippedReasons,
      affected_owners_count: affectedOwners.size,
      released_count: eligible.length,
      closed_release_requests_count: closedReleaseReqs,
    });
  });

  app.post('/api/v1/cases/bulk-quick-assign', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const dryRun = Boolean(req.body?.dry_run);
    const targetExecId = Number(req.body?.target_executive_id ?? 0);
    const overrideCapacity = Boolean(req.body?.override_capacity);
    const reason = String(req.body?.reason ?? '').trim();

    const targetExec = store.users.find(
      (u) =>
        u.id === targetExecId &&
        u.organization_id === auth.organization.id &&
        (u.role === 'EMPLOYEE' || u.role === 'MANAGEMENT') &&
        u.status === 'ACTIVE'
    );
    if (!targetExec) {
      return sendError(res, 422, 'INVALID_EXECUTIVE', 'Select a valid active user to assign cases.', {
        target_executive_id: 'Select an active employee or management user.',
      });
    }
    if (!dryRun && !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Audit reason is required to quick-assign cases.', {
        reason: 'Provide a clear reason for quick-assigning these accounts.',
      });
    }

    const candidates = resolveBulkCandidates(req, auth);
    const eligible: CaseRecord[] = [];
    const skippedReasons: Record<string, number> = {};
    let skippedPaidCount = 0;
    let skippedPaidPosPaise = 0n;
    const bumpSkip = (key: string) => {
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    };

    for (const c of candidates) {
      if (c.settlement_status === 'CONFIRMED_SETTLED' || c.case_status === 'ALREADY_PAID') {
        bumpSkip('SETTLED_OR_PAID');
        skippedPaidCount++;
        skippedPaidPosPaise += toPaise(c.principal_outstanding);
        continue;
      }
      if (c.current_owner_id !== null) {
        bumpSkip('ALREADY_ASSIGNED');
        continue;
      }
      if (c.is_locked) {
        bumpSkip('LOCKED');
        continue;
      }
      if (c.case_status !== 'UNASSIGNED' && c.case_status !== 'READY_TO_ASSIGN') {
        bumpSkip(`STATUS_${c.case_status}`);
        continue;
      }
      if (!targetExec.authorized_client_ids.includes(c.client_id)) {
        bumpSkip('UNAUTHORIZED_CLIENT');
        continue;
      }
      const inTransfer = store.transferItems.some((ti) => {
        if (ti.case_id !== c.id) return false;
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        return tr && (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');
      });
      if (inTransfer) {
        bumpSkip('PENDING_TRANSFER');
        continue;
      }
      eligible.push(c);
    }

    const execActiveCases = store.cases.filter(
      (c) =>
        c.organization_id === auth.organization.id &&
        c.current_owner_id === targetExec.id &&
        (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
    );
    const currentActiveCases = execActiveCases.length;
    const currentActivePos = sumDecimalStrings(execActiveCases.map((c) => c.principal_outstanding));
    const eligiblePos = sumDecimalStrings(eligible.map((c) => c.principal_outstanding));
    const projectedCases = currentActiveCases + eligible.length;
    const projectedPos = paiseToDecimal(toPaise(currentActivePos) + toPaise(eligiblePos));
    const exceedsCapacity =
      projectedCases > targetExec.max_active_cases ||
      toPaise(projectedPos) > toPaise(targetExec.max_active_pos);

    const basePayload = {
      dry_run: dryRun,
      target_executive: {
        id: targetExec.id,
        full_name: targetExec.full_name,
        employee_code: targetExec.employee_code,
        current_active_cases: currentActiveCases,
        current_active_pos: currentActivePos,
        max_active_cases: targetExec.max_active_cases,
        max_active_pos: targetExec.max_active_pos,
      },
      eligible_count: eligible.length,
      eligible_pos: eligiblePos,
      eligible_case_ids: eligible.map((c) => c.id),
      skipped_count: candidates.length - eligible.length,
      skipped_reasons: skippedReasons,
      skipped_paid_count: skippedPaidCount,
      skipped_paid_pos: paiseToDecimal(skippedPaidPosPaise),
      projected_active_cases: projectedCases,
      projected_active_pos: projectedPos,
      exceeds_capacity: exceedsCapacity,
    };

    if (dryRun) {
      return sendOk(res, basePayload);
    }

    if (eligible.length === 0) {
      return sendError(res, 422, 'NO_ELIGIBLE_CASES', 'No eligible unassigned or ready-pool cases found.');
    }
    if (exceedsCapacity && !overrideCapacity) {
      return sendError(
        res,
        422,
        'CAPACITY_EXCEEDED',
        `${targetExec.full_name} would exceed capacity (${projectedCases}/${targetExec.max_active_cases} cases). Confirm capacity override to proceed.`
      );
    }

    const ts = nowIso();
    const batchId = store.nextAllocationBatchId++;
    const versionMap: Record<string, number> = {};
    for (const c of eligible) versionMap[String(c.id)] = c.row_version;

    store.allocationBatches.push({
      id: batchId,
      organization_id: auth.organization.id,
      client_id: null,
      strategy_id: null,
      source_mode: 'MANUAL',
      method_code: 'BULK_DIRECT',
      original_filename: null,
      status: 'COMMITTED',
      config_json: { target_executive_id: targetExec.id, reason },
      filters_json: (req.body?.filters as Record<string, unknown>) ?? null,
      seed_hex: null,
      preview_token: null,
      case_versions_json: versionMap,
      total_selected_cases: eligible.length,
      total_selected_pos: eligiblePos,
      allocated_cases_count: eligible.length,
      allocated_pos: eligiblePos,
      unallocated_cases_count: 0,
      invalid_rows_count: 0,
      override_capacity_violations: overrideCapacity,
      allow_reassign_existing: false,
      imbalance_spread_pos: '0.00',
      imbalance_cv_pct: 0,
      created_by: auth.user.id,
      committed_by: auth.user.id,
      previewed_at: ts,
      committed_at: ts,
      created_at: ts,
    });

    store.allocationExecutives.set(batchId, [
      {
        user_id: targetExec.id,
        full_name: targetExec.full_name,
        employee_code: targetExec.employee_code,
        city: targetExec.city,
        current_cases: currentActiveCases,
        new_cases: eligible.length,
        projected_cases: projectedCases,
        max_cases: targetExec.max_active_cases,
        current_pos: currentActivePos,
        new_pos: eligiblePos,
        projected_pos: projectedPos,
        max_pos: targetExec.max_active_pos,
        capacity_violated: exceedsCapacity,
      },
    ]);
    store.allocationPreviewResults.set(
      batchId,
      eligible.map((c, idx) => {
        const cl = store.clients.find((x) => x.id === c.client_id);
        return {
          batch_id: batchId,
          sequence_order: idx + 1,
          case_id: c.id,
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          client_id: c.client_id,
          client_name: cl?.name ?? 'Client',
          executive_id: targetExec.id,
          executive_name: targetExec.full_name,
          executive_code: targetExec.employee_code,
          previous_owner_id: c.current_owner_id,
          group_label: c.bucket,
          bucket: c.bucket,
          city: c.city,
          principal_outstanding: c.principal_outstanding,
          case_row_version: c.row_version,
        };
      })
    );

    for (const c of eligible) {
      const prevStatus = c.case_status;
      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        owner_id: targetExec.id,
        assigned_at: ts,
        released_at: null,
        assignment_type: 'MANUAL_ASSIGN',
        assigned_by: auth.user.id,
        assignment_batch_id: batchId,
        transfer_reference: null,
        release_reference: null,
      });
      c.current_owner_id = targetExec.id;
      c.case_status = 'ACTIVE';
      c.row_version++;
      c.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: c.id,
        from_status: prevStatus,
        to_status: 'ACTIVE',
        changed_by: auth.user.id,
        source_event: 'BULK_QUICK_ASSIGN',
        remarks: `Quick-assigned to ${targetExec.full_name} (${targetExec.employee_code}): ${reason}`,
        created_at: ts,
      });
    }

    store.notifications.push({
      id: store.nextNotificationId++,
      organization_id: auth.organization.id,
      user_id: targetExec.id,
      type: 'ALLOCATION_COMMITTED',
      title: `${eligible.length} case(s) assigned to you`,
      message: `Management quick-assigned ${eligible.length} case(s) (POS ${eligiblePos}): ${reason}`,
      entity_type: 'allocation_batch',
      entity_id: String(batchId),
      route: '/my-cases',
      is_read: false,
      read_at: null,
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'BULK_QUICK_ASSIGN',
      entity_type: 'allocation_batch',
      entity_id: String(batchId),
      before_json: { target_executive_id: targetExec.id, current_active_cases: currentActiveCases },
      after_json: {
        assigned_count: eligible.length,
        assigned_pos: eligiblePos,
        projected_active_cases: projectedCases,
        override_capacity: overrideCapacity,
        reason,
      },
    });

    return sendOk(res, {
      ...basePayload,
      assigned_count: eligible.length,
      batch_id: batchId,
    });
  });

  app.post('/api/v1/cases/bulk-direct-reassign', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const dryRun = Boolean(req.body?.dry_run);
    const targetUserId = Number(req.body?.target_executive_id ?? req.body?.target_user_id ?? 0);
    const reason = String(req.body?.reason ?? '').trim();

    const targetUser = store.users.find(
      (u) =>
        u.id === targetUserId &&
        u.organization_id === auth.organization.id &&
        (u.role === 'EMPLOYEE' || u.role === 'MANAGEMENT') &&
        u.status === 'ACTIVE'
    );
    if (!targetUser) {
      return sendError(res, 422, 'INVALID_EXECUTIVE', 'Select a valid active executive or management owner.', {
        target_executive_id: 'Select an active owner.',
      });
    }
    if (!dryRun && !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Audit reason is required to bulk-reassign cases.', {
        reason: 'Provide a clear reason for reassigning these accounts.',
      });
    }

    const candidates = resolveBulkCandidates(req, auth);
    const eligible: CaseRecord[] = [];
    const skippedReasons: Record<string, number> = {};
    const bumpSkip = (key: string) => {
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    };

    for (const c of candidates) {
      if (c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED' || c.case_status === 'ALREADY_PAID') {
        bumpSkip('LOCKED_OR_PAID');
        continue;
      }
      if (c.case_status === 'RELEASE_REQUESTED') {
        bumpSkip('PENDING_RELEASE_REQUEST');
        continue;
      }
      if (c.current_owner_id === targetUser.id) {
        bumpSkip('ALREADY_WITH_TARGET_OWNER');
        continue;
      }
      if (!targetUser.authorized_client_ids.includes(c.client_id)) {
        bumpSkip('UNAUTHORIZED_CLIENT');
        continue;
      }
      const inTransfer = store.transferItems.some((ti) => {
        if (ti.case_id !== c.id) return false;
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        return tr && (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');
      });
      if (inTransfer) {
        bumpSkip('PENDING_TRANSFER');
        continue;
      }
      eligible.push(c);
    }

    const eligiblePos = sumDecimalStrings(eligible.map((c) => c.principal_outstanding));
    const priorOwnersCount = new Set(eligible.map((c) => c.current_owner_id).filter((x): x is number => x !== null)).size;

    const previewPayload = {
      dry_run: dryRun,
      target_executive: {
        id: targetUser.id,
        full_name: targetUser.full_name,
        employee_code: targetUser.employee_code,
        role: targetUser.role,
      },
      eligible_count: eligible.length,
      eligible_pos: eligiblePos,
      eligible_case_ids: eligible.map((c) => c.id),
      skipped_count: candidates.length - eligible.length,
      skipped_reasons: skippedReasons,
      affected_prior_owners_count: priorOwnersCount,
    };
    if (dryRun) {
      return sendOk(res, previewPayload);
    }
    if (eligible.length === 0) {
      return sendError(res, 422, 'NO_ELIGIBLE_CASES', 'No eligible cases matched your City/Bucket/Feedback criteria for reassignment.');
    }

    const ts = nowIso();
    const trId = store.nextTransferRequestId++;
    store.transferRequests.push({
      id: trId,
      organization_id: auth.organization.id,
      requesting_user_id: auth.user.id,
      receiving_user_id: targetUser.id,
      request_kind: 'MANAGEMENT_DIRECT_REASSIGN',
      reason,
      status: 'APPROVED',
      requires_management_approval: false,
      recipient_decision_reason: null,
      recipient_decided_at: null,
      management_decision_by: auth.user.id,
      management_decision_reason: reason,
      management_decided_at: ts,
      final_ownership_at: ts,
      created_at: ts,
      updated_at: ts,
    });

    const prevOwnerCounts = new Map<number, number>();
    for (const c of eligible) {
      const prevOwner = c.current_owner_id;
      const prevStatus = c.case_status;
      if (prevOwner) prevOwnerCounts.set(prevOwner, (prevOwnerCounts.get(prevOwner) ?? 0) + 1);

      const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
      if (openOh) openOh.released_at = ts;

      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        owner_id: targetUser.id,
        assigned_at: ts,
        released_at: null,
        assignment_type: 'MANAGEMENT_REASSIGN',
        assigned_by: auth.user.id,
        assignment_batch_id: null,
        transfer_reference: trId,
        release_reference: null,
      });

      store.transferItems.push({
        id: store.nextTransferItemId++,
        transfer_request_id: trId,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        case_row_version: c.row_version,
        item_status: 'TRANSFERRED',
        ineligible_reason: null,
        created_at: ts,
      });

      c.current_owner_id = targetUser.id;
      c.case_status = 'ACTIVE';
      c.row_version++;
      c.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: c.id,
        from_status: prevStatus,
        to_status: 'ACTIVE',
        changed_by: auth.user.id,
        source_event: 'BULK_DIRECT_REASSIGN',
        remarks: `Bulk reassigned to ${targetUser.full_name} (${targetUser.employee_code}): ${reason}`,
        created_at: ts,
      });

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: c.client_id,
        user_id: auth.user.id,
        role_code: 'MANAGEMENT',
        action: 'BULK_DIRECT_REASSIGN_CASE',
        entity_type: 'case',
        entity_id: String(c.id),
        before_json: { owner_id: prevOwner, case_status: prevStatus },
        after_json: { owner_id: targetUser.id, case_status: 'ACTIVE', reason, transfer_request_id: trId },
      });
    }

    pushNotification({
      organization_id: auth.organization.id,
      user_id: targetUser.id,
      type: 'TRANSFER_DIRECT_REASSIGN',
      title: `${eligible.length} Case(s) Bulk Assigned to You`,
      message: `${auth.user.full_name} reassigned ${eligible.length} case(s) (POS ₹${eligiblePos}) to you: ${reason}`,
      entity_type: 'transfer_request',
      entity_id: String(trId),
      route: '/my-cases',
    });

    for (const [prevId, cnt] of prevOwnerCounts.entries()) {
      pushNotification({
        organization_id: auth.organization.id,
        user_id: prevId,
        type: 'BULK_REASSIGNED_OUT',
        title: `${cnt} case(s) reassigned by Management`,
        message: `${cnt} case(s) were moved to ${targetUser.full_name}: ${reason}`,
        entity_type: 'transfer_request',
        entity_id: String(trId),
        route: '/my-cases',
      });
    }

    return sendOk(res, {
      ...previewPayload,
      reassigned_count: eligible.length,
      transfer_request_id: trId,
    });
  });

  app.post('/api/v1/cases/bulk-mark-already-paid-zero-credit', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const dryRun = Boolean(req.body?.dry_run);
    const reason = String(req.body?.reason ?? '').trim();
    if (!dryRun && !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Audit reason is mandatory to mark NO / Non Contactable cases as Paid (0 Credit).', {
        reason: 'Provide a clear audit reason.',
      });
    }

    const candidates = resolveBulkCandidates(req, auth);
    const eligible: CaseRecord[] = [];
    const skippedReasons: Record<string, number> = {};
    const bumpSkip = (key: string) => {
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    };

    for (const c of candidates) {
      if (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED') {
        bumpSkip('ALREADY_PAID_OR_SETTLED');
        continue;
      }
      if (c.is_locked) {
        bumpSkip('LOCKED');
        continue;
      }
      const hasPaidTx = store.paymentTransactions.some(
        (pt) => pt.organization_id === auth.organization.id && pt.case_id === c.id && pt.decision_status === 'PAID'
      );
      if (hasPaidTx) {
        bumpSkip('HAS_VERIFIED_PAID_TRANSACTION');
        continue;
      }
      eligible.push(c);
    }

    const eligiblePos = sumDecimalStrings(eligible.map((c) => c.principal_outstanding));
    const affectedOwners = new Set<number>(
      eligible.map((c) => c.current_owner_id).filter((id): id is number => id !== null)
    );
    const preview = {
      dry_run: dryRun,
      eligible_count: eligible.length,
      eligible_pos: eligiblePos,
      eligible_case_ids: eligible.map((c) => c.id),
      skipped_count: candidates.length - eligible.length,
      skipped_reasons: skippedReasons,
      affected_owners_count: affectedOwners.size,
      zero_credit_guarantee: true,
    };
    if (dryRun) return sendOk(res, preview);
    if (eligible.length === 0) {
      return sendError(res, 422, 'NO_ELIGIBLE_CASES', 'No eligible non-paid unlocked cases found for zero-credit exclusion.');
    }

    const ts = nowIso();
    const ownerCounts = new Map<number, number>();
    let closedReleaseReqs = 0;

    for (const c of eligible) {
      const prevOwner = c.current_owner_id;
      const prevStatus = c.case_status;
      if (prevOwner) ownerCounts.set(prevOwner, (ownerCounts.get(prevOwner) ?? 0) + 1);

      const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
      if (openOh) openOh.released_at = ts;

      for (const rr of store.releaseRequests) {
        if (
          rr.case_id === c.id &&
          rr.organization_id === auth.organization.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
        ) {
          rr.status = 'APPROVED';
          rr.decision_by = auth.user.id;
          rr.decision_reason = `Closed via NO/NC Zero-Credit Paid Audit: ${reason}`;
          rr.decided_at = ts;
          rr.updated_at = ts;
          closedReleaseReqs++;
        }
      }

      c.current_owner_id = null;
      c.case_status = 'ALREADY_PAID';
      c.is_locked = true;
      c.zero_credit_excluded = true;
      c.zero_credit_reason = reason;
      c.row_version++;
      c.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: c.id,
        from_status: prevStatus,
        to_status: 'ALREADY_PAID',
        changed_by: auth.user.id,
        source_event: 'NO_WORK_ALREADY_PAID_ZERO_CREDIT',
        remarks: `Zero-credit paid audit closure (0 executive credit): ${reason}`,
        created_at: ts,
      });

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: c.client_id,
        user_id: auth.user.id,
        role_code: 'MANAGEMENT',
        action: 'CASE_NO_WORK_ALREADY_PAID_ZERO_CREDIT',
        entity_type: 'case',
        entity_id: String(c.id),
        before_json: { owner_id: prevOwner, case_status: prevStatus },
        after_json: {
          owner_id: null,
          case_status: 'ALREADY_PAID',
          zero_credit_excluded: true,
          reason,
        },
      });
    }

    for (const [ownerId, cnt] of ownerCounts.entries()) {
      pushNotification({
        organization_id: auth.organization.id,
        user_id: ownerId,
        type: 'ZERO_CREDIT_PAID_AUDIT',
        title: `${cnt} NO/Non-Contactable case(s) closed by Admin (0 Credit)`,
        message: `Management marked ${cnt} NO/Non-Contactable case(s) as Already Paid (0 credit attributed): ${reason}`,
        entity_type: 'zero_credit_audit',
        entity_id: String(cnt),
        route: '/my-cases',
      });
    }

    return sendOk(res, {
      ...preview,
      closed_count: eligible.length,
      closed_release_requests_count: closedReleaseReqs,
    });
  });

  app.get('/api/v1/cases', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const sortKey = String(req.query.sort ?? 'principal_outstanding');
    const sortOrder = String(req.query.order ?? 'desc').toLowerCase() === 'asc' ? 1 : -1;
    const excludePaid =
      req.query.exclude_paid === '1' || String(req.query.exclude_paid ?? '').toLowerCase() === 'true';

    let filtered = filterCases(req, auth);
    let skippedPaidCount = 0;
    let skippedPaidPos = '0.00';
    if (excludePaid) {
      const skippedPaid = filtered.filter(
        (c) => c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED'
      );
      skippedPaidCount = skippedPaid.length;
      skippedPaidPos = sumDecimalStrings(skippedPaid.map((c) => c.principal_outstanding));
      filtered = filtered.filter(
        (c) => c.case_status !== 'ALREADY_PAID' && c.settlement_status !== 'CONFIRMED_SETTLED'
      );
    }

    const total = filtered.length;
    const totalPos = sumDecimalStrings(filtered.map((c) => c.principal_outstanding));
    const { paidCaseIds } = getCasePaymentFlags(auth.organization.id);
    const sorted = sortCasesList(filtered, sortKey, sortOrder, paidCaseIds);
    const filterSummary = computeFilterSummary(auth.organization.id, sorted);

    const offset = (page - 1) * perPage;
    const viewer = { userId: auth.user.id, role: auth.user.role };
    const pageRows = sorted.slice(offset, offset + perPage).map((c) => hydrateCaseRow(c, viewer));

    return sendOk(res, pageRows, {
      page,
      per_page: perPage,
      total,
      total_pos: totalPos,
      skipped_paid_count: skippedPaidCount,
      skipped_paid_pos: skippedPaidPos,
      filter_summary: filterSummary,
    });
  });

  app.get('/api/v1/cases/:id', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only view cases currently assigned to you.');
    }

    store.activeUserCaseMap.set(auth.user.id, { case_id: caseRec.id, opened_at: nowIso() });
    const hydrated = hydrateCaseRow(caseRec, { userId: auth.user.id, role: auth.user.role });
    const ownership = store.ownershipHistory
      .filter((oh) => oh.case_id === caseRec.id)
      .sort((a, b) => b.assigned_at.localeCompare(a.assigned_at))
      .map((oh) => ({
        ...oh,
        owner_name: store.users.find((u) => u.id === oh.owner_id)?.full_name ?? 'Unknown',
        owner_code: store.users.find((u) => u.id === oh.owner_id)?.employee_code ?? '',
        assigned_by_name: store.users.find((u) => u.id === oh.assigned_by)?.full_name ?? 'System',
      }));

    const attributes =
      auth.user.role === 'MANAGEMENT'
        ? store.attributeHistory
            .filter((ah) => ah.case_id === caseRec.id)
            .sort((a, b) => b.effective_from.localeCompare(a.effective_from))
            .map((ah) => ({
              ...ah,
              changed_by_name: store.users.find((u) => u.id === ah.changed_by)?.full_name ?? 'System',
            }))
        : [];

    const feedback = store.feedback
      .filter((f) => f.case_id === caseRec.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((f) => ({
        ...f,
        user_name: store.users.find((u) => u.id === f.user_id)?.full_name ?? 'User',
        employee_code: store.users.find((u) => u.id === f.user_id)?.employee_code ?? '',
      }));

    const notes = store.notes
      .filter((n) => n.case_id === caseRec.id && (auth.user.role === 'MANAGEMENT' || n.visibility === 'ALL_AUTHORIZED'))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((n) => ({
        ...n,
        user_name: store.users.find((u) => u.id === n.user_id)?.full_name ?? 'User',
        user_role: store.users.find((u) => u.id === n.user_id)?.role ?? 'EMPLOYEE',
      }));

    const audits =
      auth.user.role === 'MANAGEMENT'
        ? store.auditLogs.filter((a) => a.entity_type === 'case' && a.entity_id === String(caseRec.id)).slice(0, 50)
        : [];

    const caseReleases = store.releaseRequests
      .filter((rr) => rr.case_id === caseRec.id && rr.organization_id === auth.organization.id)
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
      .map((rr) => ({
        ...rr,
        requested_by_name: store.users.find((u) => u.id === rr.requested_by)?.full_name ?? 'User',
        decision_by_name: rr.decision_by ? store.users.find((u) => u.id === rr.decision_by)?.full_name ?? null : null,
        events: store.releaseEvents.filter((ev) => ev.release_request_id === rr.id).map((ev) => ({
          ...ev,
          actor_name: store.users.find((u) => u.id === ev.actor_id)?.full_name ?? 'User',
        })),
      }));

    const caseTransfers = store.transferItems
      .filter((ti) => ti.case_id === caseRec.id && ti.organization_id === auth.organization.id)
      .map((ti) => {
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        if (!tr) return null;
        return {
          ...tr,
          requesting_user_name: store.users.find((u) => u.id === tr.requesting_user_id)?.full_name ?? 'User',
          receiving_user_name: store.users.find((u) => u.id === tr.receiving_user_id)?.full_name ?? 'User',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const casePayments = store.paymentTransactions
      .filter((pt) => pt.case_id === caseRec.id && pt.organization_id === auth.organization.id)
      .filter((pt) => auth.user.role === 'MANAGEMENT' || pt.attributed_owner_id === auth.user.id)
      .sort((a, b) => (b.payment_ts ?? b.created_at).localeCompare(a.payment_ts ?? a.created_at))
      .map(hydratePaymentTx);

    const activeSettlement = store.caseSettlements.find(
      (s) => s.case_id === caseRec.id && s.organization_id === auth.organization.id && s.is_active
    );
    const settlement = activeSettlement
      ? {
          ...activeSettlement,
          confirmed_by_name:
            store.users.find((u) => u.id === activeSettlement.confirmed_by)?.full_name ?? 'Management',
        }
      : null;

    const reassignmentHistory = store.paidCaseReassignments
      .filter((r) => r.case_id === caseRec.id && r.organization_id === auth.organization.id)
      .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id)
      .map((r) => {
        const prevU = r.previous_executive_id ? store.users.find((u) => u.id === r.previous_executive_id) : null;
        const newU = store.users.find((u) => u.id === r.new_executive_id);
        const byU = store.users.find((u) => u.id === r.reassigned_by);
        return {
          ...r,
          previous_executive_name: prevU?.full_name ?? null,
          previous_executive_code: prevU?.employee_code ?? null,
          new_executive_name: newU?.full_name ?? `User #${r.new_executive_id}`,
          new_executive_code: newU?.employee_code ?? '',
          reassigned_by_name: byU?.full_name ?? `User #${r.reassigned_by}`,
          reassigned_by_code: byU?.employee_code ?? '',
        };
      });

    const statusHistory = store.caseStatusHistory
      .filter((sh) => sh.case_id === caseRec.id && sh.organization_id === auth.organization.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((sh) => ({
        ...sh,
        changed_by_name: store.users.find((u) => u.id === sh.changed_by)?.full_name ?? 'System',
      }));

    const callSessions = store.callSessions
      .filter((cs) => cs.case_id === caseRec.id && cs.organization_id === auth.organization.id)
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
      .slice(0, 30)
      .map((cs) => {
        const u = store.users.find((usr) => usr.id === cs.user_id);
        return {
          ...cs,
          user_name: u?.full_name ?? 'User',
          employee_code: u?.employee_code ?? '',
        };
      });

    const emiAnalytics = evaluateCaseEmiAnalytics(auth.organization.id, caseRec);
    const managementPings = store.managementPings
      .filter((p) => p.case_id === caseRec.id && p.organization_id === auth.organization.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((p) => ({
        ...p,
        from_user_name: store.users.find((u) => u.id === p.from_user_id)?.full_name ?? 'User',
        from_employee_code: store.users.find((u) => u.id === p.from_user_id)?.employee_code ?? '',
        resolved_by_name: p.resolved_by ? store.users.find((u) => u.id === p.resolved_by)?.full_name ?? 'Management' : null,
      }));

    return sendOk(res, {
      case: hydrated,
      emi_analytics: emiAnalytics,
      ownership_history: ownership,
      attribute_history: attributes,
      case_status_history: statusHistory,
      call_sessions: callSessions,
      management_pings: managementPings,
      feedback,
      notes,
      audit_logs: audits,
      release_requests: caseReleases,
      transfer_requests: caseTransfers,
      payments: casePayments,
      settlement,
      reassignment_history: reassignmentHistory,
    });
  });

  app.patch('/api/v1/cases/:id/contacts', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');

    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only update reference contacts on your assigned cases.');
    }

    const r1Name = String(req.body?.ref1_name ?? '').trim();
    const r1MobRaw = String(req.body?.ref1_mobile ?? '').replace(/\D+/g, '');
    const r2Name = String(req.body?.ref2_name ?? '').trim();
    const r2MobRaw = String(req.body?.ref2_mobile ?? '').replace(/\D+/g, '');

    const fields: Record<string, string> = {};
    if (r1MobRaw && r1MobRaw.length !== 10) fields.ref1_mobile = 'REF 1 mobile must be 10 digits.';
    if (r2MobRaw && r2MobRaw.length !== 10) fields.ref2_mobile = 'REF 2 mobile must be 10 digits.';
    if (Object.keys(fields).length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Check reference mobile numbers.', fields);
    }

    const before = {
      ref1_name: caseRec.ref1_name,
      ref1_mobile: caseRec.ref1_mobile,
      ref2_name: caseRec.ref2_name,
      ref2_mobile: caseRec.ref2_mobile,
    };
    const nextVals = {
      ref1_name: r1Name || null,
      ref1_mobile: r1MobRaw || null,
      ref2_name: r2Name || null,
      ref2_mobile: r2MobRaw || null,
    };

    const ts = nowIso();
    const keys: Array<keyof typeof before> = ['ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile'];
    for (const k of keys) {
      if ((before[k] ?? '') !== (nextVals[k] ?? '')) {
        store.attributeHistory.push({
          id: store.nextAttrHistoryId++,
          organization_id: auth.organization.id,
          client_id: caseRec.client_id,
          case_id: caseRec.id,
          import_batch_id: null,
          field_name: k,
          old_value: before[k],
          new_value: nextVals[k],
          changed_by: auth.user.id,
          effective_from: ts,
        });
      }
    }

    caseRec.ref1_name = nextVals.ref1_name;
    caseRec.ref1_mobile = nextVals.ref1_mobile;
    caseRec.ref2_name = nextVals.ref2_name;
    caseRec.ref2_mobile = nextVals.ref2_mobile;
    caseRec.row_version++;
    caseRec.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_REF_CONTACTS_UPDATED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: before,
      after_json: nextVals,
    });

    return sendOk(res, hydrateCaseRow(caseRec, { userId: auth.user.id, role: auth.user.role }));
  });

  app.patch('/api/v1/cases/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const rawState = req.body?.state !== undefined ? String(req.body.state ?? '').trim() : undefined;
    if (rawState === undefined) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'No updatable fields supplied.');
    }
    if (rawState.length > 80) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'State must be 80 characters or fewer.', {
        state: 'State name is too long (max 80 chars).',
      });
    }

    const nextState = rawState ? rawState : inferStateFromCity(caseRec.city);
    const prevState = caseRec.state ?? inferStateFromCity(caseRec.city);
    const ts = nowIso();
    if ((prevState ?? '') !== (nextState ?? '')) {
      store.attributeHistory.push({
        id: store.nextAttrHistoryId++,
        organization_id: auth.organization.id,
        client_id: caseRec.client_id,
        case_id: caseRec.id,
        import_batch_id: null,
        field_name: 'state',
        old_value: prevState,
        new_value: nextState,
        changed_by: auth.user.id,
        effective_from: ts,
      });
    }
    caseRec.state = nextState;
    caseRec.row_version++;
    caseRec.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_ATTRIBUTES_UPDATED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: { state: prevState },
      after_json: { state: nextState },
    });

    return sendOk(res, hydrateCaseRow(caseRec, { userId: auth.user.id, role: auth.user.role }));
  });

  app.get('/api/v1/telecalling/queue', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page ?? 30) || 30));
    const fbFilter = String(req.query.feedback_filter ?? 'ALL').trim().toUpperCase();

    let list = filterCases(req, auth);
    if (auth.user.role !== 'MANAGEMENT') {
      list = list.filter((c) => c.current_owner_id === auth.user.id);
    }

    const totalScoped = list.length;
    const neverCalledCount = list.filter((c) => !c.last_standard_feedback && !c.last_feedback_at).length;
    const rnrOrNcCount = list.filter(
      (c) => c.last_standard_feedback === 'RNR' || c.last_standard_feedback === 'Non Contactable'
    ).length;
    const ptpCount = list.filter(
      (c) => c.last_standard_feedback === 'PTP' || c.last_standard_feedback === 'Multiple PTP'
    ).length;
    const holdCount = list.filter((c) => c.last_feedback_type === 'Hold').length;
    const releaseTaggedCount = list.filter((c) => c.last_feedback_type === 'Release').length;
    const all3UnreachableCount = list.filter((c) => classifyCaseReachability(c) === 'ALL_3_UNREACHABLE').length;
    const mainNcRefReachableCount = list.filter((c) => classifyCaseReachability(c) === 'MAIN_NC_REF_REACHABLE').length;

    const nowMs = Date.now();
    const followUpDueCaseIds = new Set<number>();
    const latestFollowUpByCase = new Map<number, string | null>();
    const fbCountByCase = new Map<number, number>();
    const latestFbByCase = new Map<number, (typeof store.feedback)[number]>();
    for (const f of store.feedback) {
      if (f.organization_id !== auth.organization.id) continue;
      fbCountByCase.set(f.case_id, (fbCountByCase.get(f.case_id) ?? 0) + 1);
      const prev = latestFbByCase.get(f.case_id);
      if (!prev || f.created_at.localeCompare(prev.created_at) > 0 || (f.created_at === prev.created_at && f.id > prev.id)) {
        latestFbByCase.set(f.case_id, f);
      }
    }
    for (const [cid, f] of latestFbByCase.entries()) {
      latestFollowUpByCase.set(cid, f.next_follow_up_at);
      if (f.next_follow_up_at && Date.parse(f.next_follow_up_at) <= nowMs + 86400000) {
        followUpDueCaseIds.add(cid);
      }
    }

    if (fbFilter === 'NEVER_CALLED') {
      list = list.filter((c) => !c.last_standard_feedback && !c.last_feedback_at);
    } else if (fbFilter === 'FOLLOW_UP_DUE') {
      list = list.filter((c) => followUpDueCaseIds.has(c.id));
    } else if (fbFilter === 'PTP') {
      list = list.filter((c) => c.last_standard_feedback === 'PTP' || c.last_standard_feedback === 'Multiple PTP');
    } else if (fbFilter === 'RNR') {
      list = list.filter((c) => c.last_standard_feedback === 'RNR');
    } else if (fbFilter === 'NON_CONTACTABLE') {
      list = list.filter((c) => c.last_standard_feedback === 'Non Contactable');
    } else if (fbFilter === 'HOLD') {
      list = list.filter((c) => c.last_feedback_type === 'Hold');
    } else if (fbFilter === 'RELEASE') {
      list = list.filter((c) => c.last_feedback_type === 'Release');
    } else if (fbFilter === 'ALL_3_UNREACHABLE') {
      list = list.filter((c) => classifyCaseReachability(c) === 'ALL_3_UNREACHABLE');
    } else if (fbFilter === 'MAIN_NC_REF_REACHABLE') {
      list = list.filter((c) => classifyCaseReachability(c) === 'MAIN_NC_REF_REACHABLE');
    } else if (fbFilter === 'MAIN_NC_REF_PENDING') {
      list = list.filter((c) => classifyCaseReachability(c) === 'MAIN_NC_REF_PENDING');
    } else if (fbFilter === 'MAIN_REACHABLE') {
      list = list.filter((c) => classifyCaseReachability(c) === 'MAIN_REACHABLE');
    }

    const sortKey = String(req.query.sort ?? 'priority').trim();
    const sortOrder = String(req.query.order ?? 'desc').toLowerCase() === 'asc' ? 1 : -1;
    const { paidCaseIds } = getCasePaymentFlags(auth.organization.id);

    // Default 'priority' preserves never-called first, then due follow-ups, then highest POS;
    // otherwise delegate to shared sortCasesList (e.g., last_standard_feedback, last_feedback_at, paid_status, principal_outstanding)
    const sorted =
      sortKey === 'priority' || !sortKey
        ? [...list].sort((a, b) => {
            const aNever = !a.last_standard_feedback && !a.last_feedback_at ? 0 : 1;
            const bNever = !b.last_standard_feedback && !b.last_feedback_at ? 0 : 1;
            if (aNever !== bNever) return aNever - bNever;
            const aDue = followUpDueCaseIds.has(a.id) ? 0 : 1;
            const bDue = followUpDueCaseIds.has(b.id) ? 0 : 1;
            if (aDue !== bDue) return aDue - bDue;
            return Number(b.principal_outstanding) - Number(a.principal_outstanding) || a.agreement_id.localeCompare(b.agreement_id);
          })
        : sortCasesList(list, sortKey, sortOrder, paidCaseIds);

    const filterSummary = computeFilterSummary(auth.organization.id, sorted);
    const offset = (page - 1) * perPage;
    const viewer = { userId: auth.user.id, role: auth.user.role };
    const rows = sorted.slice(offset, offset + perPage).map((c) => ({
      ...hydrateCaseRow(c, viewer),
      feedback_attempts_count: fbCountByCase.get(c.id) ?? 0,
      next_follow_up_at: latestFollowUpByCase.get(c.id) ?? null,
    }));

    return sendOk(
      res,
      {
        summary: {
          total_scoped: totalScoped,
          never_called: neverCalledCount,
          follow_up_due: followUpDueCaseIds.size,
          ptp_count: ptpCount,
          rnr_or_non_contactable: rnrOrNcCount,
          hold_count: holdCount,
          release_tagged: releaseTaggedCount,
          all_3_unreachable: all3UnreachableCount,
          main_nc_ref_reachable: mainNcRefReachableCount,
        },
        rows,
      },
      {
        page,
        per_page: perPage,
        total: sorted.length,
        total_pos: sumDecimalStrings(sorted.map((c) => c.principal_outstanding)),
        filter_summary: filterSummary,
      }
    );
  });

  app.get('/api/v1/feedback-options', requireAuth(false), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    const merged = getMergedFeedbackOptions(store.customFeedbackOptions, auth.organization.id);
    const customItems = store.customFeedbackOptions
      .filter((o) => o.organization_id === auth.organization.id)
      .sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label))
      .map((o) => ({
        ...o,
        created_by_name: store.users.find((u) => u.id === o.created_by)?.full_name ?? 'Management',
      }));
    return sendOk(res, {
      ...merged,
      defaults: {
        availability_options: [...AVAILABILITY_OPTIONS],
        standard_feedback_options: [...STANDARD_FEEDBACK_OPTIONS],
        non_contactable_reasons: [...NON_CONTACTABLE_REASONS],
        feedback_type_options: [...FEEDBACK_TYPE_OPTIONS],
      },
      custom_options: customItems,
      can_manage: auth.user.role === 'MANAGEMENT',
    });
  });

  app.post('/api/v1/feedback-options', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const rawCat = String(req.body?.category ?? '').trim().toUpperCase();
    const label = String(req.body?.label ?? '').trim();
    const validCats: CustomFeedbackOptionCategory[] = [
      'STANDARD_FEEDBACK',
      'NON_CONTACTABLE_REASON',
      'FEEDBACK_TYPE',
    ];
    if (!validCats.includes(rawCat as CustomFeedbackOptionCategory)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Select a valid feedback option category.');
    }
    const category = rawCat as CustomFeedbackOptionCategory;
    if (label.length < 2 || label.length > 80) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Option label must be between 2 and 80 characters.');
    }

    const defaultsForCat =
      category === 'STANDARD_FEEDBACK'
        ? STANDARD_FEEDBACK_OPTIONS
        : category === 'NON_CONTACTABLE_REASON'
        ? NON_CONTACTABLE_REASONS
        : FEEDBACK_TYPE_OPTIONS;
    if (defaultsForCat.some((d) => d.toLowerCase() === label.toLowerCase())) {
      return sendError(res, 409, 'DUPLICATE_OPTION', `"${label}" is already part of the official format.`);
    }

    const dupCustom = store.customFeedbackOptions.find(
      (o) =>
        o.organization_id === auth.organization.id &&
        o.category === category &&
        o.label.toLowerCase() === label.toLowerCase()
    );
    if (dupCustom) {
      return sendError(res, 409, 'DUPLICATE_OPTION', `Custom option "${dupCustom.label}" already exists.`);
    }

    const ts = nowIso();
    const item = {
      id: store.nextCustomFeedbackOptionId++,
      organization_id: auth.organization.id,
      category,
      label,
      is_active: true,
      created_by: auth.user.id,
      created_at: ts,
      updated_at: ts,
    };
    store.customFeedbackOptions.push(item);
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CUSTOM_FEEDBACK_OPTION_CREATED',
      entity_type: 'custom_feedback_option',
      entity_id: String(item.id),
      before_json: null,
      after_json: { category, label },
    });
    return res.status(201).json({
      ok: true,
      data: {
        ...item,
        created_by_name: auth.user.full_name,
      },
    });
  });

  app.patch('/api/v1/feedback-options/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const optId = Number(req.params.id);
    const item = store.customFeedbackOptions.find(
      (o) => o.id === optId && o.organization_id === auth.organization.id
    );
    if (!item) {
      return sendError(res, 404, 'FEEDBACK_OPTION_NOT_FOUND', 'Custom feedback option not found.');
    }
    const before = { label: item.label, is_active: item.is_active };
    if (req.body?.is_active !== undefined) {
      item.is_active = Boolean(req.body.is_active);
    }
    if (req.body?.label !== undefined) {
      const nextLbl = String(req.body.label ?? '').trim();
      if (nextLbl.length < 2 || nextLbl.length > 80) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Option label must be between 2 and 80 characters.');
      }
      item.label = nextLbl;
    }
    item.updated_at = nowIso();
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CUSTOM_FEEDBACK_OPTION_UPDATED',
      entity_type: 'custom_feedback_option',
      entity_id: String(item.id),
      before_json: before,
      after_json: { label: item.label, is_active: item.is_active },
    });
    return sendOk(res, {
      ...item,
      created_by_name: store.users.find((u) => u.id === item.created_by)?.full_name ?? 'Management',
    });
  });

  app.post('/api/v1/cases/:id/feedback', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');

    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only add feedback to your assigned cases.');
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawDialedSlot = String(body.dialed_slot ?? '').trim().toUpperCase();
    const explicitSlot: 'MAIN' | 'REF1' | 'REF2' | null =
      rawDialedSlot === 'MAIN' || rawDialedSlot === 'REF1' || rawDialedSlot === 'REF2'
        ? (rawDialedSlot as 'MAIN' | 'REF1' | 'REF2')
        : null;

    const isStructuredRequest =
      explicitSlot !== null ||
      body.standard_feedback !== undefined ||
      body.availability !== undefined ||
      body.feedback_type !== undefined ||
      body.ref1_standard_feedback !== undefined ||
      body.ref2_standard_feedback !== undefined;

    const mergedOptions = getMergedFeedbackOptions(store.customFeedbackOptions, auth.organization.id);
    const allowedAvailability = mergedOptions.availability_options;
    const allowedStandardFeedback = mergedOptions.standard_feedback_options;
    const allowedNcReasons = mergedOptions.non_contactable_reasons;
    const allowedFeedbackTypes = mergedOptions.feedback_type_options;

    const fields: Record<string, string> = {};
    let availability: string = caseRec.last_availability ?? 'No';
    let standardFeedback: string = caseRec.last_standard_feedback ?? 'Other';
    let nonContactableReason: string | null = null;
    let detailedFeedback = '';
    let feedbackType: string = caseRec.last_feedback_type ?? 'Hold';
    let contactStatus = 'CONTACTED';
    let ref1Availability: string | null = null;
    let ref1StandardFeedback: string | null = null;
    let ref1NcReason: string | null = null;
    let ref1DetailedFeedback: string | null = null;
    let ref2Availability: string | null = null;
    let ref2StandardFeedback: string | null = null;
    let ref2NcReason: string | null = null;
    let ref2DetailedFeedback: string | null = null;
    let hasMainUpdate = false;
    let hasRef1Update = false;
    let hasRef2Update = false;
    let explicitTypeSent = false;

    if (isStructuredRequest && explicitSlot === 'REF1') {
      const r1Avail = matchOption(body.ref1_availability ?? body.availability, allowedAvailability);
      const r1Std = matchOption(body.ref1_standard_feedback ?? body.standard_feedback, allowedStandardFeedback);
      const r1Detail = String(body.ref1_detailed_feedback ?? body.ref1_feedback ?? body.detailed_feedback ?? body.remarks ?? '').trim();
      const typeMatched = body.feedback_type ? matchOption(body.feedback_type, allowedFeedbackTypes) : null;
      if (body.feedback_type !== undefined && !typeMatched) {
        fields.feedback_type = 'Select a valid Type.';
      }
      if (!r1Avail) fields.ref1_availability = 'REF 1 Availability is required.';
      if (!r1Std) fields.ref1_standard_feedback = 'REF 1 Standard Feedback is required.';
      if (!r1Detail) fields.ref1_detailed_feedback = 'REF 1 Detailed Feedback is required.';
      if (r1Std === 'Non Contactable') {
        const r1Nc = matchOption(body.ref1_non_contactable_reason ?? body.non_contactable_reason, allowedNcReasons);
        if (!r1Nc) fields.ref1_non_contactable_reason = 'Select REF 1 Non Contactable reason.';
        else ref1NcReason = r1Nc;
      }
      if (body.ref1_mobile !== undefined && String(body.ref1_mobile).trim() !== '') {
        const m1 = String(body.ref1_mobile).replace(/\D+/g, '');
        if (m1.length !== 10) fields.ref1_mobile = 'REF 1 mobile must be 10 digits.';
      }
      if (Object.keys(fields).length > 0) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Please complete REF 1 call feedback fields.', fields);
      }

      hasRef1Update = true;
      ref1Availability = r1Avail!;
      ref1StandardFeedback = r1Std!;
      ref1DetailedFeedback = r1Detail;
      availability = r1Avail!;
      standardFeedback = r1Std!;
      nonContactableReason = ref1NcReason;
      detailedFeedback = r1Detail;
      if (typeMatched) {
        feedbackType = typeMatched;
        explicitTypeSent = true;
      }
      contactStatus = mapStandardFeedbackToLegacyStatus(standardFeedback);
    } else if (isStructuredRequest && explicitSlot === 'REF2') {
      const r2Avail = matchOption(body.ref2_availability ?? body.availability, allowedAvailability);
      const r2Std = matchOption(body.ref2_standard_feedback ?? body.standard_feedback, allowedStandardFeedback);
      const r2Detail = String(body.ref2_detailed_feedback ?? body.ref2_feedback ?? body.detailed_feedback ?? body.remarks ?? '').trim();
      const typeMatched = body.feedback_type ? matchOption(body.feedback_type, allowedFeedbackTypes) : null;
      if (body.feedback_type !== undefined && !typeMatched) {
        fields.feedback_type = 'Select a valid Type.';
      }
      if (!r2Avail) fields.ref2_availability = 'REF 2 Availability is required.';
      if (!r2Std) fields.ref2_standard_feedback = 'REF 2 Standard Feedback is required.';
      if (!r2Detail) fields.ref2_detailed_feedback = 'REF 2 Detailed Feedback is required.';
      if (r2Std === 'Non Contactable') {
        const r2Nc = matchOption(body.ref2_non_contactable_reason ?? body.non_contactable_reason, allowedNcReasons);
        if (!r2Nc) fields.ref2_non_contactable_reason = 'Select REF 2 Non Contactable reason.';
        else ref2NcReason = r2Nc;
      }
      if (body.ref2_mobile !== undefined && String(body.ref2_mobile).trim() !== '') {
        const m2 = String(body.ref2_mobile).replace(/\D+/g, '');
        if (m2.length !== 10) fields.ref2_mobile = 'REF 2 mobile must be 10 digits.';
      }
      if (Object.keys(fields).length > 0) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Please complete REF 2 call feedback fields.', fields);
      }

      hasRef2Update = true;
      ref2Availability = r2Avail!;
      ref2StandardFeedback = r2Std!;
      ref2DetailedFeedback = r2Detail;
      availability = r2Avail!;
      standardFeedback = r2Std!;
      nonContactableReason = ref2NcReason;
      detailedFeedback = r2Detail;
      if (typeMatched) {
        feedbackType = typeMatched;
        explicitTypeSent = true;
      }
      contactStatus = mapStandardFeedbackToLegacyStatus(standardFeedback);
    } else if (isStructuredRequest) {
      const availMatched = matchOption(body.availability, allowedAvailability);
      const stdMatched = matchOption(body.standard_feedback, allowedStandardFeedback);
      const typeMatched = matchOption(body.feedback_type, allowedFeedbackTypes);
      const detailStr = String(body.detailed_feedback ?? body.remarks ?? '').trim();

      if (!availMatched) fields.availability = 'Select Main Availability (Yes, No, or Third Party).';
      if (!stdMatched) fields.standard_feedback = 'Select a valid Standard Feedback.';
      if (!detailStr) fields.detailed_feedback = 'Detailed Feedback is required.';
      if (!typeMatched) fields.feedback_type = 'Select a valid Type.';

      if (stdMatched === 'Non Contactable') {
        const ncMatched = matchOption(body.non_contactable_reason, allowedNcReasons);
        if (!ncMatched) fields.non_contactable_reason = 'Select a Non Contactable reason.';
        else nonContactableReason = ncMatched;
      }

      // Legacy multi-contact enforcement ONLY when dialed_slot is NOT specified
      const needsBothRefs =
        explicitSlot === null && (stdMatched === 'RNR' || stdMatched === 'Non Contactable');

      const r1Avail = matchOption(body.ref1_availability, allowedAvailability);
      const r1Std = matchOption(body.ref1_standard_feedback, allowedStandardFeedback);
      const r1Detail = String(body.ref1_detailed_feedback ?? body.ref1_feedback ?? '').trim();
      const r1AnyProvided =
        explicitSlot === null && Boolean(body.ref1_availability || body.ref1_standard_feedback || r1Detail);

      if (needsBothRefs || r1AnyProvided) {
        if (!r1Avail) fields.ref1_availability = 'REF 1 Availability is required.';
        if (!r1Std) fields.ref1_standard_feedback = 'REF 1 Standard Feedback is required.';
        if (!r1Detail) fields.ref1_detailed_feedback = 'REF 1 Detailed Feedback is required.';
        if (r1Std === 'Non Contactable') {
          const r1Nc = matchOption(body.ref1_non_contactable_reason, allowedNcReasons);
          if (!r1Nc) fields.ref1_non_contactable_reason = 'Select REF 1 Non Contactable reason.';
          else ref1NcReason = r1Nc;
        }
        ref1Availability = r1Avail;
        ref1StandardFeedback = r1Std;
        ref1DetailedFeedback = r1Detail || null;
        hasRef1Update = Boolean(r1Std);
      }

      const r2Avail = matchOption(body.ref2_availability, allowedAvailability);
      const r2Std = matchOption(body.ref2_standard_feedback, allowedStandardFeedback);
      const r2Detail = String(body.ref2_detailed_feedback ?? body.ref2_feedback ?? '').trim();
      const r2AnyProvided =
        explicitSlot === null && Boolean(body.ref2_availability || body.ref2_standard_feedback || r2Detail);

      if (needsBothRefs || r2AnyProvided) {
        if (!r2Avail) fields.ref2_availability = 'REF 2 Availability is required.';
        if (!r2Std) fields.ref2_standard_feedback = 'REF 2 Standard Feedback is required.';
        if (!r2Detail) fields.ref2_detailed_feedback = 'REF 2 Detailed Feedback is required.';
        if (r2Std === 'Non Contactable') {
          const r2Nc = matchOption(body.ref2_non_contactable_reason, allowedNcReasons);
          if (!r2Nc) fields.ref2_non_contactable_reason = 'Select REF 2 Non Contactable reason.';
          else ref2NcReason = r2Nc;
        }
        ref2Availability = r2Avail;
        ref2StandardFeedback = r2Std;
        ref2DetailedFeedback = r2Detail || null;
        hasRef2Update = Boolean(r2Std);
      }

      // Optional inline REF contact updates submitted alongside feedback
      if (body.ref1_mobile !== undefined && String(body.ref1_mobile).trim() !== '') {
        const m1 = String(body.ref1_mobile).replace(/\D+/g, '');
        if (m1.length !== 10) fields.ref1_mobile = 'REF 1 mobile must be 10 digits.';
      }
      if (body.ref2_mobile !== undefined && String(body.ref2_mobile).trim() !== '') {
        const m2 = String(body.ref2_mobile).replace(/\D+/g, '');
        if (m2.length !== 10) fields.ref2_mobile = 'REF 2 mobile must be 10 digits.';
      }

      if (Object.keys(fields).length > 0) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Please complete all required structured feedback fields.', fields);
      }

      hasMainUpdate = true;
      availability = availMatched!;
      standardFeedback = stdMatched!;
      detailedFeedback = detailStr;
      feedbackType = typeMatched!;
      explicitTypeSent = true;
      contactStatus = mapStandardFeedbackToLegacyStatus(standardFeedback);
    } else {
      const legacyStatus = String(body.contact_status ?? '').trim().toUpperCase();
      const remarks = String(body.remarks ?? '').trim();
      const validStatuses = ['CONTACTED', 'NOT_REACHABLE', 'WRONG_NUMBER', 'PROMISE_TO_PAY', 'DISPUTE', 'REFUSED', 'OTHER'];
      if (!validStatuses.includes(legacyStatus)) fields.contact_status = 'Select a valid contact status.';
      if (!remarks) fields.remarks = 'Remarks are required.';
      if (Object.keys(fields).length > 0) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Please provide valid feedback details.', fields);
      }
      const mapped = mapLegacyStatusToStructuredDefaults(legacyStatus);
      hasMainUpdate = true;
      contactStatus = legacyStatus;
      availability = mapped.availability;
      standardFeedback = mapped.standard_feedback;
      nonContactableReason = mapped.non_contactable_reason;
      detailedFeedback = remarks;
      feedbackType = mapped.feedback_type;
      explicitTypeSent = true;
    }

    const feedbackCode = String(body.feedback_code ?? 'TELECALL_DISPOSITION').trim();
    const followUp = String(body.next_follow_up_at ?? '').trim() || null;
    const ts = nowIso();

    // Apply inline REF 1 / REF 2 contact edits if supplied
    if (body.ref1_name !== undefined || body.ref1_mobile !== undefined || body.ref2_name !== undefined || body.ref2_mobile !== undefined) {
      const updatePair = (
        fld: 'ref1_name' | 'ref1_mobile' | 'ref2_name' | 'ref2_mobile',
        rawVal: unknown,
        isMobile: boolean
      ) => {
        if (rawVal === undefined) return;
        const clean = isMobile ? String(rawVal).replace(/\D+/g, '') || null : String(rawVal).trim() || null;
        if ((caseRec[fld] ?? null) !== clean) {
          store.attributeHistory.push({
            id: store.nextAttrHistoryId++,
            organization_id: auth.organization.id,
            client_id: caseRec.client_id,
            case_id: caseRec.id,
            import_batch_id: null,
            field_name: fld,
            old_value: caseRec[fld],
            new_value: clean,
            changed_by: auth.user.id,
            effective_from: ts,
          });
          caseRec[fld] = clean;
        }
      };
      updatePair('ref1_name', body.ref1_name, false);
      updatePair('ref1_mobile', body.ref1_mobile, true);
      updatePair('ref2_name', body.ref2_name, false);
      updatePair('ref2_mobile', body.ref2_mobile, true);
    }

    // Handle Type = Release -> Auto-open Release Request when eligible
    let autoReleaseRequestId: number | null = null;
    let autoReleaseStatus: 'OPENED' | 'SKIPPED' | null = null;
    let autoReleaseNote: string | null = null;

    if (explicitTypeSent && feedbackType === 'Release') {
      const hasOpenRelease = store.releaseRequests.some(
        (rr) =>
          rr.case_id === caseRec.id &&
          rr.organization_id === auth.organization.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
      );
      const inTransfer = store.transferItems.some((ti) => {
        if (ti.case_id !== caseRec.id) return false;
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        return tr && (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');
      });

      if (!caseRec.current_owner_id) {
        autoReleaseStatus = 'SKIPPED';
        autoReleaseNote = 'Feedback saved, but case has no current owner to release.';
      } else if (caseRec.case_status !== 'ACTIVE') {
        autoReleaseStatus = 'SKIPPED';
        autoReleaseNote = `Feedback saved; release request not opened because case status is ${caseRec.case_status}.`;
      } else if (caseRec.is_locked || caseRec.settlement_status === 'CONFIRMED_SETTLED') {
        autoReleaseStatus = 'SKIPPED';
        autoReleaseNote = 'Feedback saved; locked or settled cases cannot open a release request.';
      } else if (hasOpenRelease) {
        autoReleaseStatus = 'SKIPPED';
        autoReleaseNote = 'Feedback saved; an active release request already exists for this case.';
      } else if (inTransfer) {
        autoReleaseStatus = 'SKIPPED';
        autoReleaseNote = 'Feedback saved; case currently has a pending transfer request.';
      } else {
        seedDefaultReleaseReasons(auth.organization.id, auth.user.id);
        const reasons = store.releaseReasons.filter(
          (r) => r.organization_id === auth.organization.id && r.is_active
        );
        const requestedReasonId = Number(req.body?.release_reason_id ?? 0);
        const matchingReason =
          (requestedReasonId > 0 ? reasons.find((r) => r.id === requestedReasonId) : undefined) ??
          reasons.find((r) => standardFeedback === 'Non Contactable' && r.label.toLowerCase().includes('unreachable')) ??
          reasons.find((r) => r.label.toLowerCase().includes('other')) ??
          reasons[0];
        const rrId = store.nextReleaseRequestId++;
        const reasonLabel = matchingReason?.label ?? `Feedback Release (${standardFeedback})`;
        store.releaseRequests.push({
          id: rrId,
          organization_id: auth.organization.id,
          client_id: caseRec.client_id,
          case_id: caseRec.id,
          requested_by: auth.user.id,
          current_owner_id: caseRec.current_owner_id,
          release_reason_id: matchingReason?.id ?? null,
          reason_text: reasonLabel,
          remarks: `Auto-opened from Telecalling Feedback (${standardFeedback}${nonContactableReason ? ` - ${nonContactableReason}` : ''}): ${detailedFeedback}`,
          last_action_feedback: `${availability} · ${standardFeedback}${nonContactableReason ? ` (${nonContactableReason})` : ''}`,
          status: 'PENDING',
          clarification_message: null,
          clarification_reply: null,
          decision_by: null,
          decision_reason: null,
          submitted_at: ts,
          decided_at: null,
          created_at: ts,
          updated_at: ts,
        });
        store.releaseEvents.push({
          id: store.nextReleaseEventId++,
          release_request_id: rrId,
          organization_id: auth.organization.id,
          actor_id: auth.user.id,
          event_type: 'SUBMITTED',
          message: `Auto-submitted from feedback Type=Release: ${detailedFeedback}`,
          created_at: ts,
        });
        store.caseStatusHistory.push({
          id: store.nextCaseStatusHistoryId++,
          organization_id: auth.organization.id,
          case_id: caseRec.id,
          from_status: caseRec.case_status,
          to_status: 'RELEASE_REQUESTED',
          changed_by: auth.user.id,
          source_event: 'FEEDBACK_AUTO_RELEASE',
          remarks: detailedFeedback,
          created_at: ts,
        });
        caseRec.case_status = 'RELEASE_REQUESTED';
        caseRec.row_version++;
        autoReleaseRequestId = rrId;
        autoReleaseStatus = 'OPENED';
        autoReleaseNote = `Pending Release Request #${rrId} opened automatically for Management review.`;

        recordAudit(res, {
          organization_id: auth.organization.id,
          client_id: caseRec.client_id,
          user_id: auth.user.id,
          role_code: auth.user.role,
          action: 'RELEASE_REQUEST_AUTO_OPENED_FROM_FEEDBACK',
          entity_type: 'release_request',
          entity_id: String(rrId),
          before_json: { case_id: caseRec.id, case_status: 'ACTIVE' },
          after_json: { case_id: caseRec.id, case_status: 'RELEASE_REQUESTED', feedback_type: 'Release' },
        });

        notifyManagementUsers({
          organization_id: auth.organization.id,
          exclude_user_id: auth.user.id,
          type: 'FEEDBACK_AUTO_RELEASE',
          title: `Release Tagged on ${caseRec.agreement_id}`,
          message: `${auth.user.full_name} tagged Type=Release (${standardFeedback}). Request #${rrId} awaiting review.`,
          entity_type: 'release_request',
          entity_id: String(rrId),
          route: '/releases?tab=release',
        });
      }
    }

    const todayIst = formatIstDateTimeParts(ts).dateIst;
    const nowMs = Date.parse(ts);
    const matchingOpenSessions = store.callSessions
      .filter(
        (cs) =>
          cs.organization_id === auth.organization.id &&
          cs.case_id === caseRec.id &&
          cs.user_id === auth.user.id &&
          cs.status === 'OPEN'
      )
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at) || b.id - a.id);

    const openCallSession =
      (explicitSlot ? matchingOpenSessions.find((cs) => cs.phone_slot === explicitSlot) : undefined) ??
      matchingOpenSessions[0] ??
      null;

    const callSessionId = openCallSession ? openCallSession.id : null;
    const dialedSlot = explicitSlot ?? (openCallSession ? openCallSession.phone_slot : null);
    const callDurationSec = openCallSession
      ? Math.max(1, Math.round((nowMs - Date.parse(openCallSession.started_at)) / 1000))
      : null;

    const prevUserFbToday = store.feedback
      .filter(
        (f) =>
          f.organization_id === auth.organization.id &&
          f.user_id === auth.user.id &&
          formatIstDateTimeParts(f.created_at).dateIst === todayIst
      )
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0];

    let feedbackGapSec: number | null = null;
    if (prevUserFbToday) {
      const prevMs = Date.parse(prevUserFbToday.created_at);
      const rawGap = Math.max(0, Math.round((nowMs - prevMs) / 1000));
      let pauseMs = 0;
      for (const ws of store.workSessions) {
        if (ws.organization_id !== auth.organization.id || ws.user_id !== auth.user.id) continue;
        if (ws.state !== 'ON_BREAK' && ws.state !== 'IDLE') continue;
        const wsStart = Math.max(prevMs, Date.parse(ws.started_at));
        const wsEnd = Math.min(nowMs, ws.ended_at ? Date.parse(ws.ended_at) : nowMs);
        if (wsEnd > wsStart) pauseMs += wsEnd - wsStart;
      }
      feedbackGapSec = Math.max(0, rawGap - Math.round(pauseMs / 1000));
    }

    const fb = {
      id: store.nextFeedbackId++,
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      user_id: auth.user.id,
      contact_status: contactStatus,
      feedback_code: feedbackCode,
      remarks: detailedFeedback,
      availability,
      standard_feedback: standardFeedback,
      non_contactable_reason: nonContactableReason,
      detailed_feedback: detailedFeedback,
      ref1_availability: ref1Availability,
      ref1_standard_feedback: ref1StandardFeedback,
      ref1_non_contactable_reason: ref1NcReason,
      ref1_detailed_feedback: ref1DetailedFeedback,
      ref2_availability: ref2Availability,
      ref2_standard_feedback: ref2StandardFeedback,
      ref2_non_contactable_reason: ref2NcReason,
      ref2_detailed_feedback: ref2DetailedFeedback,
      feedback_type: explicitTypeSent ? feedbackType : null,
      auto_release_request_id: autoReleaseRequestId,
      call_session_id: callSessionId,
      call_duration_seconds: callDurationSec,
      feedback_gap_seconds: feedbackGapSec,
      dialed_slot: dialedSlot,
      next_follow_up_at: followUp,
      created_at: ts,
    };
    store.feedback.push(fb);
    if (openCallSession) {
      openCallSession.ended_at = ts;
      openCallSession.duration_seconds = callDurationSec;
      openCallSession.feedback_id = fb.id;
      openCallSession.status = 'COMPLETED';
    }

    if (!caseRec.first_call_owner_id) {
      caseRec.first_call_owner_id = auth.user.id;
      caseRec.first_called_at = ts;
    }

    if (hasMainUpdate) {
      const summaryHeadline = `${standardFeedback}${nonContactableReason ? ` (${nonContactableReason})` : ''}: ${detailedFeedback}`;
      caseRec.last_feedback_text = summaryHeadline.slice(0, 255);
      caseRec.last_availability = availability;
      caseRec.last_standard_feedback = standardFeedback;
      caseRec.last_non_contactable_reason = nonContactableReason;
      caseRec.last_feedback_type = feedbackType;
    } else if (explicitTypeSent) {
      caseRec.last_feedback_type = feedbackType;
    }

    if (hasRef1Update) {
      caseRec.last_ref1_availability = ref1Availability;
      caseRec.last_ref1_standard_feedback = ref1StandardFeedback;
      caseRec.last_ref1_non_contactable_reason = ref1NcReason;
      caseRec.last_ref1_feedback = ref1DetailedFeedback;
    }
    if (hasRef2Update) {
      caseRec.last_ref2_availability = ref2Availability;
      caseRec.last_ref2_standard_feedback = ref2StandardFeedback;
      caseRec.last_ref2_non_contactable_reason = ref2NcReason;
      caseRec.last_ref2_feedback = ref2DetailedFeedback;
    }

    caseRec.last_feedback_at = ts;
    caseRec.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_FEEDBACK_ADDED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: null,
      after_json: {
        dialed_slot: dialedSlot,
        availability: hasMainUpdate ? availability : null,
        standard_feedback: hasMainUpdate ? standardFeedback : null,
        non_contactable_reason: hasMainUpdate ? nonContactableReason : null,
        feedback_type: explicitTypeSent ? feedbackType : null,
        ref1_standard_feedback: ref1StandardFeedback,
        ref2_standard_feedback: ref2StandardFeedback,
        auto_release_request_id: autoReleaseRequestId,
        remarks: detailedFeedback,
      },
    });

    return sendOk(
      res,
      {
        ...fb,
        auto_release_status: autoReleaseStatus,
        auto_release_note: autoReleaseNote,
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/cases/:id/notes', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only add notes to your assigned cases.');
    }

    const noteText = String(req.body?.note_text ?? '').trim();
    const visibility =
      auth.user.role === 'MANAGEMENT' && req.body?.visibility === 'MANAGEMENT_ONLY'
        ? 'MANAGEMENT_ONLY'
        : 'ALL_AUTHORIZED';
    if (!noteText) return sendError(res, 422, 'VALIDATION_ERROR', 'Note text is required.', { note_text: 'Note text is required.' });

    const note = {
      id: store.nextNoteId++,
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      user_id: auth.user.id,
      visibility,
      note_text: noteText,
      created_at: nowIso(),
    } as const;
    store.notes.push(note);

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_NOTE_ADDED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: null,
      after_json: { visibility, note_text: noteText },
    });

    return sendOk(res, note, undefined, 201);
  });

  app.post('/api/v1/cases/:id/lock', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case not found.');
    const before = { is_locked: caseRec.is_locked };
    caseRec.is_locked = true;
    caseRec.row_version++;
    caseRec.updated_at = nowIso();
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_LOCKED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: before,
      after_json: { is_locked: true },
    });
    return sendOk(res, { id: caseRec.id, is_locked: true });
  });

  app.post('/api/v1/cases/:id/unlock', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case not found.');
    const before = { is_locked: caseRec.is_locked };
    caseRec.is_locked = false;
    caseRec.row_version++;
    caseRec.updated_at = nowIso();
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_UNLOCKED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: before,
      after_json: { is_locked: false },
    });
    return sendOk(res, { id: caseRec.id, is_locked: false });
  });

  app.post('/api/v1/cases/:id/hold-action', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === id && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have client access for this case.');
    }
    if (caseRec.case_status === 'ALREADY_PAID' || caseRec.settlement_status === 'CONFIRMED_SETTLED') {
      return sendError(res, 409, 'CASE_SETTLED', 'Settled / Already Paid cases cannot be modified via Hold actions.');
    }

    const action = String(req.body?.action ?? '').trim().toUpperCase();
    const reason = String(req.body?.reason ?? '').trim();
    if (!['RESTRICT', 'RETURN_ACTIVE', 'RELEASE_TO_POOL'].includes(action)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Action must be RESTRICT, RETURN_ACTIVE, or RELEASE_TO_POOL.');
    }
    if (!reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Audit reason is required.', {
        reason: 'Provide a clear reason for this disposition decision.',
      });
    }

    const ts = nowIso();
    const before = {
      case_status: caseRec.case_status,
      is_locked: caseRec.is_locked,
      current_owner_id: caseRec.current_owner_id,
    };

    if (action === 'RESTRICT') {
      caseRec.case_status = 'RESTRICTED';
      caseRec.is_locked = true;
      caseRec.row_version++;
      caseRec.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: caseRec.id,
        from_status: before.case_status,
        to_status: 'RESTRICTED',
        changed_by: auth.user.id,
        source_event: 'HOLD_RESTRICTED',
        remarks: reason,
        created_at: ts,
      });
    } else if (action === 'RETURN_ACTIVE') {
      const targetStatus = caseRec.current_owner_id
        ? 'ACTIVE'
        : store.ownershipHistory.some((oh) => oh.case_id === caseRec.id)
          ? 'READY_TO_ASSIGN'
          : 'UNASSIGNED';

      // Reject any open release request if returning to active owner
      for (const rr of store.releaseRequests) {
        if (
          rr.case_id === caseRec.id &&
          rr.organization_id === auth.organization.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
        ) {
          rr.status = 'REJECTED';
          rr.decision_by = auth.user.id;
          rr.decision_reason = reason;
          rr.decided_at = ts;
          rr.updated_at = ts;
          store.releaseEvents.push({
            id: store.nextReleaseEventId++,
            release_request_id: rr.id,
            organization_id: auth.organization.id,
            actor_id: auth.user.id,
            event_type: 'REJECTED',
            message: `Returned to ${targetStatus}: ${reason}`,
            created_at: ts,
          });
        }
      }

      caseRec.case_status = targetStatus;
      caseRec.is_locked = false;
      caseRec.row_version++;
      caseRec.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: caseRec.id,
        from_status: before.case_status,
        to_status: targetStatus,
        changed_by: auth.user.id,
        source_event: 'HOLD_CLEARED',
        remarks: reason,
        created_at: ts,
      });
    } else {
      // RELEASE_TO_POOL
      const prevOwnerId = caseRec.current_owner_id;
      const openOh = store.ownershipHistory.find((oh) => oh.case_id === caseRec.id && oh.released_at === null);
      if (openOh) openOh.released_at = ts;

      for (const rr of store.releaseRequests) {
        if (
          rr.case_id === caseRec.id &&
          rr.organization_id === auth.organization.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
        ) {
          rr.status = 'APPROVED';
          rr.decision_by = auth.user.id;
          rr.decision_reason = reason;
          rr.decided_at = ts;
          rr.updated_at = ts;
          store.releaseEvents.push({
            id: store.nextReleaseEventId++,
            release_request_id: rr.id,
            organization_id: auth.organization.id,
            actor_id: auth.user.id,
            event_type: 'APPROVED',
            message: `Released from Hold Hub: ${reason}`,
            created_at: ts,
          });
        }
      }

      caseRec.current_owner_id = null;
      caseRec.case_status = 'READY_TO_ASSIGN';
      caseRec.is_locked = false;
      caseRec.row_version++;
      caseRec.updated_at = ts;

      store.caseStatusHistory.push({
        id: store.nextCaseStatusHistoryId++,
        organization_id: auth.organization.id,
        case_id: caseRec.id,
        from_status: before.case_status,
        to_status: 'READY_TO_ASSIGN',
        changed_by: auth.user.id,
        source_event: 'HOLD_RELEASED_TO_POOL',
        remarks: reason,
        created_at: ts,
      });

      if (prevOwnerId) {
        pushNotification({
          organization_id: auth.organization.id,
          user_id: prevOwnerId,
          type: 'RELEASE_APPROVED',
          title: `${caseRec.agreement_id} moved to Ready Pool`,
          message: `Management moved ${caseRec.agreement_id} to Ready Pool: ${reason}`,
          entity_type: 'case',
          entity_id: String(caseRec.id),
          route: '/my-cases',
        });
      }
      notifyManagementUsers({
        organization_id: auth.organization.id,
        type: 'READY_POOL_ENTRY',
        title: `${caseRec.agreement_id} moved to Ready Pool`,
        message: `${auth.user.full_name} released ${caseRec.agreement_id} (POS ₹${caseRec.principal_outstanding}) to Ready Pool.`,
        entity_type: 'ready_pool',
        entity_id: String(caseRec.id),
        route: '/releases?tab=ready',
      });
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: `CASE_HOLD_ACTION_${action}`,
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: before,
      after_json: {
        case_status: caseRec.case_status,
        is_locked: caseRec.is_locked,
        current_owner_id: caseRec.current_owner_id,
        reason,
      },
    });

    return sendOk(res, {
      id: caseRec.id,
      case_status: caseRec.case_status,
      is_locked: caseRec.is_locked,
      current_owner_id: caseRec.current_owner_id,
    });
  });

  // -------------------------------------------------------------------------
  // Phase 2: Master Allocation Imports
  // -------------------------------------------------------------------------
  app.get('/api/v1/imports', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));

    const list = store.importBatches
      .filter((b) => b.organization_id === auth.organization.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((b) => ({
        ...b,
        client_name: store.clients.find((c) => c.id === b.client_id)?.name ?? 'Client',
        client_code: store.clients.find((c) => c.id === b.client_id)?.code ?? '',
        uploaded_by_name: store.users.find((u) => u.id === b.uploaded_by)?.full_name ?? 'User',
      }));

    const total = list.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, list.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.get('/api/v1/imports/template', requireAuth(false), requireManagement, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="master_allocation_template.csv"');
    const lines = [
      'agreement_id,customer_name,mobile_number,ref1_name,ref1_mobile,ref2_name,ref2_mobile,city,state,bucket,emi_amount,principal_outstanding,bcc_pending,penal_pending,approximate_foreclosure_amount',
      '187329802,Ravi Kumar 1,9826011001,Suresh Kumar,9826011002,Meena Devi,9826011003,Indore,Madhya Pradesh,B2,12500.00,348500.00,6400.00,7540.00,362440.00',
      '199001122,Ananya Verma,9826099112,Rakesh Verma,9826099113,,,Bhopal,Madhya Pradesh,B1,9200.00,215000.00,4500.00,5000.00,',
    ];
    return res.send(lines.join('\n'));
  });

  app.post('/api/v1/imports/master/upload', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.body?.client_id ?? 0);
    const fileName = String(req.body?.file_name ?? 'master_upload.csv').trim();
    const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Array<Record<string, string>>) : [];
    const allowDuplicate = Boolean(req.body?.allow_duplicate_file);
    const overrideReason = String(req.body?.duplicate_override_reason ?? '').trim();

    if (!clientId || !store.clients.some((c) => c.id === clientId && c.organization_id === auth.organization.id)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Select a valid financial client.');
    }
    if (rows.length === 0) {
      return sendError(res, 422, 'EMPTY_IMPORT', 'Uploaded file contains no data rows.');
    }

    const fileHash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    const dupBatch = store.importBatches.find(
      (b) =>
        b.organization_id === auth.organization.id &&
        b.client_id === clientId &&
        b.file_hash === fileHash &&
        (b.status === 'COMPLETED' || b.status === 'COMPLETED_WITH_ERRORS')
    );
    if (dupBatch && (!allowDuplicate || !overrideReason)) {
      return sendError(
        res,
        409,
        'DUPLICATE_FILE_DETECTED',
        'This exact file was already imported for this client. Provide an override reason to continue.'
      );
    }

    const batchId = store.nextImportBatchId++;
    const batch = {
      id: batchId,
      organization_id: auth.organization.id,
      client_id: clientId,
      import_type: 'MASTER_ALLOCATION' as const,
      original_filename: fileName.slice(0, 255),
      file_hash: fileHash,
      duplicate_override_reason: overrideReason || null,
      status: 'UPLOADED' as const,
      column_mapping: {},
      total_rows: rows.length,
      valid_rows: 0,
      error_rows: 0,
      duplicate_rows: 0,
      new_cases_count: 0,
      updated_cases_count: 0,
      skipped_unchanged_count: 0,
      uploaded_by: auth.user.id,
      confirmed_by: null,
      confirmed_at: null,
      completed_at: null,
      created_at: nowIso(),
    };
    store.importBatches.push(batch);

    rows.forEach((raw, idx) => {
      store.importRows.push({
        id: store.nextImportRowId++,
        batch_id: batchId,
        row_number: idx + 1,
        agreement_id: null,
        row_hash: null,
        action_type: 'INSERT',
        raw_json: raw,
        diff_json: null,
      });
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'MASTER_IMPORT_UPLOADED',
      entity_type: 'import_batch',
      entity_id: String(batchId),
      before_json: null,
      after_json: { file_name: fileName, total_rows: rows.length },
    });

    return sendOk(
      res,
      {
        batch_id: batchId,
        detected_headers: Object.keys(rows[0] ?? {}),
        total_rows: rows.length,
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/imports/:id/validate', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.importBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Import batch not found.');

    const mapping = (req.body?.mapping ?? {}) as Record<string, string>;
    batch.column_mapping = mapping;

    // Clear prior validation errors
    store.importErrors = store.importErrors.filter((e) => e.batch_id !== batchId);

    const rows = store.importRows.filter((r) => r.batch_id === batchId);
    const clientRec = store.clients.find((c) => c.id === batch.client_id && c.organization_id === auth.organization.id);
    const uploadedHeaders = Array.from(new Set(rows.flatMap((r) => Object.keys(r.raw_json ?? {})))).filter(Boolean);
    batch.source_headers = uploadedHeaders;
    const expectedBaseline = clientRec?.expected_master_headers ?? [];
    const missingExpectedColumns =
      expectedBaseline.length > 0
        ? expectedBaseline.filter((eh) => {
            const lowerEh = eh.trim().toLowerCase();
            if (uploadedHeaders.some((uh) => uh.trim().toLowerCase() === lowerEh)) return false;
            return !mapping[eh];
          })
        : [];
    batch.missing_expected_columns = missingExpectedColumns.length > 0 ? missingExpectedColumns : null;

    const seenIds = new Set<string>();
    let newCount = 0;
    let updateCount = 0;
    let skipCount = 0;
    let dupCount = 0;
    let errCount = 0;

    for (const row of rows) {
      const getVal = (field: string) => {
        const mappedKey = mapping[field];
        if (mappedKey) return String(row.raw_json[mappedKey] ?? '').trim();
        return String(row.raw_json[field] ?? '').trim();
      };
      const aid = getVal('agreement_id');
      const name = getVal('customer_name');
      const mobile = getVal('mobile_number').replace(/\D+/g, '');
      const ref1Name = getVal('ref1_name');
      const ref1Mobile = getVal('ref1_mobile').replace(/\D+/g, '');
      const ref2Name = getVal('ref2_name');
      const ref2Mobile = getVal('ref2_mobile').replace(/\D+/g, '');
      const city = getVal('city');
      const stateRaw = getVal('state');
      const resolvedState = inferStateFromCity(city, stateRaw || null) ?? '';
      const bucketRaw = getVal('bucket');
      const bucket = bucketRaw ? normalizeBucketCode(bucketRaw) : '';
      const emiRaw = getVal('emi_amount').replace(/,/g, '');
      const posRaw = getVal('principal_outstanding').replace(/,/g, '');
      const bccRaw = getVal('bcc_pending').replace(/,/g, '');
      const penalRaw = getVal('penal_pending').replace(/,/g, '');
      const fcRaw = getVal('approximate_foreclosure_amount').replace(/,/g, '');

      if (!aid) {
        errCount++;
        row.action_type = 'ERROR';
        row.agreement_id = null;
        store.importErrors.push({
          id: store.nextImportErrorId++,
          batch_id: batchId,
          row_number: row.row_number,
          agreement_id: null,
          field_name: 'agreement_id',
          error_code: 'MISSING_AGREEMENT_ID',
          error_message: 'Agreement ID is required.',
          raw_row_json: row.raw_json,
        });
        continue;
      }

      row.agreement_id = aid;
      if (seenIds.has(aid)) {
        dupCount++;
        row.action_type = 'DUPLICATE';
        store.importErrors.push({
          id: store.nextImportErrorId++,
          batch_id: batchId,
          row_number: row.row_number,
          agreement_id: aid,
          field_name: 'agreement_id',
          error_code: 'DUPLICATE_IN_FILE',
          error_message: `Duplicate Agreement ID ${aid} in uploaded file.`,
          raw_row_json: row.raw_json,
        });
        continue;
      }
      seenIds.add(aid);

      const existing = store.cases.find(
        (c) => c.organization_id === auth.organization.id && c.client_id === batch.client_id && c.agreement_id === aid
      );

      const isDec = (s: string) => /^\d+(\.\d{1,2})?$/.test(s);
      const bccValid = !bccRaw || isDec(bccRaw);
      const penalValid = !penalRaw || isDec(penalRaw);
      const fcValid = !fcRaw || isDec(fcRaw);
      const ref1Valid = !ref1Mobile || ref1Mobile.length === 10;
      const ref2Valid = !ref2Mobile || ref2Mobile.length === 10;

      if (!existing) {
        if (!name || mobile.length !== 10 || !ref1Valid || !ref2Valid || !city || !bucket || !isDec(emiRaw) || !isDec(posRaw) || !bccValid || !penalValid || !fcValid) {
          errCount++;
          row.action_type = 'ERROR';
          store.importErrors.push({
            id: store.nextImportErrorId++,
            batch_id: batchId,
            row_number: row.row_number,
            agreement_id: aid,
            field_name: 'row',
            error_code: 'INVALID_ROW_DATA',
            error_message: 'Required fields missing for new case, mobile (or REF mobile) not 10 digits, or invalid decimal amount.',
            raw_row_json: row.raw_json,
          });
          continue;
        }

        const emiNorm = toDecimalString(emiRaw);
        const posNorm = toDecimalString(posRaw);
        const bccNorm = bccRaw ? toDecimalString(bccRaw) : '0.00';
        const penalNorm = penalRaw ? toDecimalString(penalRaw) : '0.00';
        const fcNorm = fcRaw
          ? toDecimalString(fcRaw)
          : computeApproxForeclosure(posNorm, bccNorm, penalNorm);
        row.row_hash = crypto
          .createHash('sha256')
          .update([aid, name, mobile, ref1Name, ref1Mobile, ref2Name, ref2Mobile, city, resolvedState, bucket, emiNorm, posNorm, bccNorm, penalNorm, fcNorm].join('|'))
          .digest('hex');

        newCount++;
        row.action_type = 'INSERT';
        row.diff_json = null;
      } else {
        const mobValidIfProvided = !mobile || mobile.length === 10;
        const emiValidIfProvided = !emiRaw || isDec(emiRaw);
        const posValidIfProvided = !posRaw || isDec(posRaw);
        if (!mobValidIfProvided || !ref1Valid || !ref2Valid || !emiValidIfProvided || !posValidIfProvided || !bccValid || !penalValid || !fcValid) {
          errCount++;
          row.action_type = 'ERROR';
          store.importErrors.push({
            id: store.nextImportErrorId++,
            batch_id: batchId,
            row_number: row.row_number,
            agreement_id: aid,
            field_name: 'row',
            error_code: 'INVALID_ROW_DATA',
            error_message: 'Mobile (or REF mobile) not 10 digits, or invalid decimal amount in update row.',
            raw_row_json: row.raw_json,
          });
          continue;
        }

        const emiNorm = emiRaw ? toDecimalString(emiRaw) : existing.emi_amount;
        const posNorm = posRaw ? toDecimalString(posRaw) : existing.principal_outstanding;
        const bccNorm = bccRaw ? toDecimalString(bccRaw) : existing.bcc_pending;
        const penalNorm = penalRaw ? toDecimalString(penalRaw) : existing.penal_pending;
        const fcNorm = fcRaw
          ? toDecimalString(fcRaw)
          : (posRaw || bccRaw || penalRaw
            ? computeApproxForeclosure(posNorm, bccNorm, penalNorm)
            : (existing.approximate_foreclosure_amount ?? computeApproxForeclosure(posNorm, bccNorm, penalNorm)));

        row.row_hash = crypto
          .createHash('sha256')
          .update([aid, name || existing.customer_name, mobile || existing.mobile_number, ref1Name, ref1Mobile, ref2Name, ref2Mobile, city || existing.city, resolvedState || existing.state || '', bucket || existing.bucket, emiNorm, posNorm, bccNorm, penalNorm, fcNorm].join('|'))
          .digest('hex');

        const diffs: Record<string, { old: string; new: string }> = {};
        const compare: Array<[keyof CaseRecord, string]> = [
          ...(name ? [['customer_name', name] as [keyof CaseRecord, string]] : []),
          ...(mobile ? [['mobile_number', mobile] as [keyof CaseRecord, string]] : []),
          ...(ref1Name ? [['ref1_name', ref1Name] as [keyof CaseRecord, string]] : []),
          ...(ref1Mobile ? [['ref1_mobile', ref1Mobile] as [keyof CaseRecord, string]] : []),
          ...(ref2Name ? [['ref2_name', ref2Name] as [keyof CaseRecord, string]] : []),
          ...(ref2Mobile ? [['ref2_mobile', ref2Mobile] as [keyof CaseRecord, string]] : []),
          ...(city ? [['city', city] as [keyof CaseRecord, string]] : []),
          ...(stateRaw ? [['state', resolvedState] as [keyof CaseRecord, string]] : []),
          ...(bucket ? [['bucket', bucket] as [keyof CaseRecord, string]] : []),
          ...(emiRaw ? [['emi_amount', emiNorm] as [keyof CaseRecord, string]] : []),
          ...(posRaw ? [['principal_outstanding', posNorm] as [keyof CaseRecord, string]] : []),
          ...(bccRaw ? [['bcc_pending', bccNorm] as [keyof CaseRecord, string]] : []),
          ...(penalRaw ? [['penal_pending', penalNorm] as [keyof CaseRecord, string]] : []),
          ...(fcRaw || posRaw || bccRaw || penalRaw
            ? [['approximate_foreclosure_amount', fcNorm] as [keyof CaseRecord, string]]
            : []),
        ];
        for (const [fld, newVal] of compare) {
          const oldVal = existing[fld] === null || existing[fld] === undefined ? '' : String(existing[fld]);
          if (oldVal !== newVal) {
            diffs[fld] = { old: oldVal, new: newVal };
          }
        }
        // Check if any non-core unmapped or extended fields add new data
        const mappedHeaderSet = new Set(Object.values(mapping).filter(Boolean));
        const hasNewExtras = Object.entries(row.raw_json ?? {}).some(([k, v]) => {
          if (mappedHeaderSet.has(k)) return false;
          const s = String(v ?? '').trim();
          return s !== '' && (existing.extra_attributes_json?.[k] ?? '') !== s;
        });
        if (Object.keys(diffs).length === 0 && !hasNewExtras) {
          skipCount++;
          row.action_type = 'SKIP_UNCHANGED';
          row.diff_json = null;
        } else {
          updateCount++;
          row.action_type = 'UPDATE';
          row.diff_json = Object.keys(diffs).length > 0 ? diffs : { enriched_columns: { old: '—', new: 'Extra columns updated' } };
        }
      }
    }

    batch.status = 'PREVIEWED';
    batch.valid_rows = newCount + updateCount + skipCount;
    batch.error_rows = errCount;
    batch.duplicate_rows = dupCount;
    batch.new_cases_count = newCount;
    batch.updated_cases_count = updateCount;
    batch.skipped_unchanged_count = skipCount;

    return sendOk(res, {
      batch: {
        ...batch,
        client_name: clientRec?.name ?? 'Client',
      },
      errors: store.importErrors.filter((e) => e.batch_id === batchId).slice(0, 100),
      sample_changes: rows.filter((r) => r.action_type === 'INSERT' || r.action_type === 'UPDATE').slice(0, 50),
    });
  });

  app.get('/api/v1/imports/:id', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.importBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Import batch not found.');

    return sendOk(res, {
      batch: {
        ...batch,
        client_name: store.clients.find((c) => c.id === batch.client_id)?.name ?? 'Client',
      },
      errors: store.importErrors.filter((e) => e.batch_id === batchId).slice(0, 100),
      sample_changes: store.importRows
        .filter((r) => r.batch_id === batchId && (r.action_type === 'INSERT' || r.action_type === 'UPDATE'))
        .slice(0, 50),
    });
  });

  app.get('/api/v1/imports/:id/errors', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.importBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Import batch not found.');

    const errors = store.importErrors.filter((e) => e.batch_id === batchId);
    const lines = ['Row Number,Agreement ID,Field,Error Code,Error Message,Raw Data'];
    for (const e of errors) {
      lines.push(
        [e.row_number, e.agreement_id ?? '', e.field_name ?? '', e.error_code, e.error_message, JSON.stringify(e.raw_row_json)]
          .map(csvEscape)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="import_errors_batch_${batchId}.csv"`);
    return res.send(lines.join('\n'));
  });

  app.post('/api/v1/imports/:id/commit', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/imports/${batchId}/commit:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const batch = store.importBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch || batch.status !== 'PREVIEWED') {
      return sendError(res, 409, 'INVALID_BATCH_STATE', 'Import batch must be previewed before committing.');
    }

    const skipInvalid = Boolean(req.body?.skip_invalid_rows);
    if ((batch.error_rows > 0 || batch.duplicate_rows > 0) && !skipInvalid) {
      return sendError(res, 422, 'IMPORT_HAS_ERRORS', 'Batch has invalid or duplicate rows. Fix them or choose to skip invalid rows.');
    }

    const mapping = batch.column_mapping;
    const actionable = store.importRows.filter((r) => r.batch_id === batchId && (r.action_type === 'INSERT' || r.action_type === 'UPDATE'));
    const ts = nowIso();
    let inserted = 0;
    let updated = 0;

    const firstSampleRaw = store.importRows.find((r) => r.batch_id === batchId)?.raw_json ?? {};
    const fileHeaders = batch.source_headers?.length ? batch.source_headers : Object.keys(firstSampleRaw);
    batch.source_headers = fileHeaders;
    const clientObj = store.clients.find((cl) => cl.id === batch.client_id);
    if (clientObj && (!clientObj.expected_master_headers || clientObj.expected_master_headers.length === 0)) {
      clientObj.expected_master_headers = fileHeaders;
    }
    const baselineHeaders = clientObj?.expected_master_headers ?? [];
    const lowerFileHeaders = new Set(fileHeaders.map((h) => h.trim().toLowerCase()));
    const missingExpectedCols = baselineHeaders.filter((h) => !lowerFileHeaders.has(h.trim().toLowerCase()));
    batch.missing_expected_columns = missingExpectedCols;

    const EXTENDED_TEXT_FIELDS = [
      'father_or_spouse_name', 'alternate_mobile', 'email', 'current_address', 'permanent_address',
      'office_address', 'pincode', 'landmark', 'employer_name', 'co_borrower_name', 'co_borrower_mobile',
      'guarantor_name', 'guarantor_mobile', 'product_type', 'branch_name', 'disbursal_date',
      'first_emi_date', 'maturity_date', 'nach_status', 'last_bank_payment_date', 'allocation_month',
      'asset_description', 'registration_number', 'engine_number', 'chassis_number',
    ] as const;
    const EXTENDED_DEC_FIELDS = ['sanctioned_loan_amount', 'overdue_amount', 'last_bank_payment_amount'] as const;
    const EXTENDED_INT_FIELDS = ['tenure_months', 'emi_paid_count', 'emi_pending_count', 'dpd_days', 'emi_due_day'] as const;
    const mappedSourceSet = new Set(
      Object.values(mapping)
        .filter((v) => typeof v === 'string' && v.trim() !== '')
        .map((v) => v.trim().toLowerCase())
    );
    const CORE_HANDLED_LOWER = new Set([
      'agreement_id', 'customer_name', 'mobile_number', 'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
      'city', 'state', 'bucket', 'emi_amount', 'principal_outstanding', 'bcc_pending', 'penal_pending',
      'approximate_foreclosure_amount', ...EXTENDED_TEXT_FIELDS, ...EXTENDED_DEC_FIELDS, ...EXTENDED_INT_FIELDS,
    ]);

    const extractExtras = (raw: Record<string, string>) => {
      const extras: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        const cleanV = String(v ?? '').trim();
        if (!cleanV) continue;
        const kl = k.trim().toLowerCase();
        if (mappedSourceSet.has(kl) || CORE_HANDLED_LOWER.has(kl)) continue;
        extras[k.trim()] = cleanV;
      }
      return extras;
    };

    for (const r of actionable) {
      const getVal = (f: string) => {
        const mk = mapping[f];
        if (mk) return String(r.raw_json[mk] ?? '').trim();
        return String(r.raw_json[f] ?? '').trim();
      };
      const aid = r.agreement_id!;
      const name = getVal('customer_name');
      const mob = getVal('mobile_number').replace(/\D+/g, '');
      const ref1Name = getVal('ref1_name') || null;
      const ref1Mob = getVal('ref1_mobile').replace(/\D+/g, '') || null;
      const ref2Name = getVal('ref2_name') || null;
      const ref2Mob = getVal('ref2_mobile').replace(/\D+/g, '') || null;
      const city = getVal('city');
      const stateRaw = getVal('state');
      const resolvedState = inferStateFromCity(city, stateRaw || null);
      const bktRaw = getVal('bucket');
      const bkt = bktRaw ? normalizeBucketCode(bktRaw) : '';
      const emiRaw = getVal('emi_amount').replace(/,/g, '');
      const posRaw = getVal('principal_outstanding').replace(/,/g, '');
      const emi = emiRaw ? toDecimalString(emiRaw) : '0.00';
      const pos = posRaw ? toDecimalString(posRaw) : '0.00';
      const bccRaw = getVal('bcc_pending').replace(/,/g, '');
      const penalRaw = getVal('penal_pending').replace(/,/g, '');
      const bcc = bccRaw ? toDecimalString(bccRaw) : '0.00';
      const penal = penalRaw ? toDecimalString(penalRaw) : '0.00';
      const fcRaw = getVal('approximate_foreclosure_amount').replace(/,/g, '');
      const fc = fcRaw ? toDecimalString(fcRaw) : computeApproxForeclosure(pos, bcc, penal);
      const rowExtras = extractExtras(r.raw_json);

      if (r.action_type === 'INSERT') {
        const newRec: CaseRecord = {
          id: store.nextCaseId++,
          organization_id: auth.organization.id,
          client_id: batch.client_id,
          agreement_id: aid,
          customer_name: name,
          mobile_number: mob,
          ref1_name: ref1Name,
          ref1_mobile: ref1Mob,
          ref2_name: ref2Name,
          ref2_mobile: ref2Mob,
          city,
          state: resolvedState,
          bucket: bkt,
          emi_amount: emi,
          principal_outstanding: pos,
          bcc_pending: bcc,
          penal_pending: penal,
          approximate_foreclosure_amount: fc,
          extra_attributes_json: Object.keys(rowExtras).length > 0 ? rowExtras : null,
          missing_columns_json: missingExpectedCols.length > 0 ? [...missingExpectedCols] : null,
          last_enriched_at: null,
          current_owner_id: null,
          case_status: 'UNASSIGNED',
          settlement_status: 'UNSETTLED',
          is_locked: false,
          last_feedback_text: null,
          last_feedback_at: null,
          last_availability: null,
          last_standard_feedback: null,
          last_non_contactable_reason: null,
          last_feedback_type: null,
          last_ref1_availability: null,
          last_ref1_standard_feedback: null,
          last_ref1_non_contactable_reason: null,
          last_ref1_feedback: null,
          last_ref2_availability: null,
          last_ref2_standard_feedback: null,
          last_ref2_non_contactable_reason: null,
          last_ref2_feedback: null,
          import_batch_id: batchId,
          row_version: 1,
          created_at: ts,
          updated_at: ts,
        };
        for (const tf of EXTENDED_TEXT_FIELDS) {
          const val = getVal(tf);
          if (val) (newRec as unknown as Record<string, unknown>)[tf] = val;
        }
        for (const df of EXTENDED_DEC_FIELDS) {
          const val = getVal(df).replace(/,/g, '');
          if (val) (newRec as unknown as Record<string, unknown>)[df] = toDecimalString(val);
        }
        for (const nf of EXTENDED_INT_FIELDS) {
          const val = getVal(nf).replace(/,/g, '');
          if (val && Number.isFinite(Number(val))) (newRec as unknown as Record<string, unknown>)[nf] = Math.trunc(Number(val));
        }
        store.cases.push(newRec);
        inserted++;
      } else {
        const existing = store.cases.find(
          (c) => c.organization_id === auth.organization.id && c.client_id === batch.client_id && c.agreement_id === aid
        );
        if (existing) {
          // Preserves current_owner_id, case_status, and ownership history — and never blanks missing columns!
          if (name) existing.customer_name = name;
          if (mob.length === 10) existing.mobile_number = mob;
          if (mapping.ref1_name && ref1Name) existing.ref1_name = ref1Name;
          if (mapping.ref1_mobile && ref1Mob) existing.ref1_mobile = ref1Mob;
          if (mapping.ref2_name && ref2Name) existing.ref2_name = ref2Name;
          if (mapping.ref2_mobile && ref2Mob) existing.ref2_mobile = ref2Mob;
          if (city) existing.city = city;
          if (stateRaw) {
            existing.state = inferStateFromCity(city || existing.city, stateRaw);
          } else if (!existing.state && (city || existing.city)) {
            existing.state = inferStateFromCity(city || existing.city);
          }
          if (bkt) existing.bucket = bkt;
          if (emiRaw) existing.emi_amount = emi;
          if (posRaw) existing.principal_outstanding = pos;
          if (bccRaw) existing.bcc_pending = bcc;
          if (penalRaw) existing.penal_pending = penal;
          if (fcRaw) {
            existing.approximate_foreclosure_amount = fc;
          } else if (posRaw || bccRaw || penalRaw) {
            existing.approximate_foreclosure_amount = computeApproxForeclosure(
              existing.principal_outstanding,
              existing.bcc_pending,
              existing.penal_pending
            );
          }
          for (const tf of EXTENDED_TEXT_FIELDS) {
            const val = getVal(tf);
            if (val) (existing as unknown as Record<string, unknown>)[tf] = val;
          }
          for (const df of EXTENDED_DEC_FIELDS) {
            const val = getVal(df).replace(/,/g, '');
            if (val) (existing as unknown as Record<string, unknown>)[df] = toDecimalString(val);
          }
          for (const nf of EXTENDED_INT_FIELDS) {
            const val = getVal(nf).replace(/,/g, '');
            if (val && Number.isFinite(Number(val))) (existing as unknown as Record<string, unknown>)[nf] = Math.trunc(Number(val));
          }
          if (Object.keys(rowExtras).length > 0) {
            existing.extra_attributes_json = { ...(existing.extra_attributes_json ?? {}), ...rowExtras };
          }
          const missSet = new Set<string>(missingExpectedCols);
          for (const mk of Array.from(missSet)) {
            if ((existing as unknown as Record<string, unknown>)[mk] || existing.extra_attributes_json?.[mk]) {
              missSet.delete(mk);
            }
          }
          existing.missing_columns_json = missSet.size > 0 ? Array.from(missSet) : null;
          existing.import_batch_id = batchId;
          existing.row_version++;
          existing.updated_at = ts;

          if (r.diff_json) {
            for (const [fieldName, pair] of Object.entries(r.diff_json)) {
              store.attributeHistory.push({
                id: store.nextAttrHistoryId++,
                organization_id: auth.organization.id,
                client_id: batch.client_id,
                case_id: existing.id,
                import_batch_id: batchId,
                field_name: fieldName,
                old_value: pair.old,
                new_value: pair.new,
                changed_by: auth.user.id,
                effective_from: ts,
              });
            }
          }
          updated++;
        }
      }
    }

    batch.status = batch.error_rows > 0 || batch.duplicate_rows > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
    batch.confirmed_by = auth.user.id;
    batch.confirmed_at = ts;
    batch.completed_at = ts;

    const result = {
      batch_id: batchId,
      status: batch.status,
      inserted,
      updated,
      missing_expected_columns: missingExpectedCols,
    };
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: batch.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'MASTER_IMPORT_COMMITTED',
      entity_type: 'import_batch',
      entity_id: String(batchId),
      before_json: null,
      after_json: result,
    });

    const responseBody = { ok: true, data: result };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/imports/${batchId}/commit:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  // -------------------------------------------------------------------------
  // Phase 2: Saved Views
  // -------------------------------------------------------------------------
  app.get('/api/v1/saved-views', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const entity = String(req.query.entity_type ?? 'cases');
    const views = store.savedViews.filter(
      (v) =>
        v.organization_id === auth.organization.id &&
        v.entity_type === entity &&
        (v.user_id === auth.user.id || v.is_shared)
    );
    return sendOk(res, views);
  });

  app.post('/api/v1/saved-views', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const name = String(req.body?.name ?? '').trim();
    const entityType = String(req.body?.entity_type ?? 'cases');
    const isShared = auth.user.role === 'MANAGEMENT' && Boolean(req.body?.is_shared);
    const config = (req.body?.config ?? {}) as Record<string, string>;
    if (!name) return sendError(res, 422, 'VALIDATION_ERROR', 'View name is required.');

    const view = {
      id: store.nextSavedViewId++,
      organization_id: auth.organization.id,
      user_id: auth.user.id,
      entity_type: entityType,
      name: name.slice(0, 120),
      is_shared: isShared,
      config,
      created_at: nowIso(),
    };
    store.savedViews.push(view);
    return sendOk(res, view, undefined, 201);
  });

  app.delete('/api/v1/saved-views/:id', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const idx = store.savedViews.findIndex((v) => v.id === id && v.organization_id === auth.organization.id);
    if (idx === -1) return sendError(res, 404, 'VIEW_NOT_FOUND', 'Saved view not found.');
    if (store.savedViews[idx].user_id !== auth.user.id && auth.user.role !== 'MANAGEMENT') {
      return sendError(res, 403, 'FORBIDDEN', 'You can only delete your own saved views.');
    }
    store.savedViews.splice(idx, 1);
    return sendOk(res, { deleted: true });
  });

  // -------------------------------------------------------------------------
  // Phase 3: Smart Distribution Engine, Bulk Assignment & Saved Strategies
  // -------------------------------------------------------------------------
  app.get('/api/v1/allocations', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));

    const list = store.allocationBatches
      .filter((b) => b.organization_id === auth.organization.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((b) => ({
        ...b,
        client_name: b.client_id ? store.clients.find((c) => c.id === b.client_id)?.name ?? 'Client' : 'Multi-Client',
        created_by_name: store.users.find((u) => u.id === b.created_by)?.full_name ?? 'Manager',
      }));

    const total = list.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, list.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.get('/api/v1/allocations/date-ledger', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const istToday = formatIstDateTimeParts(nowIso()).dateIst;
    const shiftIstDate = (ymd: string, deltaDays: number): string => {
      const [y, m, d] = ymd.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
    };

    const rawPreset = String(req.query.date_preset ?? 'ALL').trim().toUpperCase();
    let dateFrom = String(req.query.date_from ?? '').trim() || null;
    let dateTo = String(req.query.date_to ?? '').trim() || null;
    let datePreset = rawPreset;

    if (dateFrom || dateTo) {
      datePreset = 'CUSTOM';
    } else if (rawPreset === 'TODAY') {
      dateFrom = istToday;
      dateTo = istToday;
    } else if (rawPreset === 'YESTERDAY') {
      const yest = shiftIstDate(istToday, -1);
      dateFrom = yest;
      dateTo = yest;
    } else if (rawPreset === 'LAST_7D') {
      dateFrom = shiftIstDate(istToday, -6);
      dateTo = istToday;
    } else if (rawPreset === 'LAST_30D') {
      dateFrom = shiftIstDate(istToday, -29);
      dateTo = istToday;
    } else {
      datePreset = 'ALL';
    }

    const clientFilter = new Set(
      [...parseMultiParam(req.query.client_ids), ...parseMultiParam(req.query.client_id)]
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0 && auth.authorizedClientIds.includes(n))
    );
    const bucketFilter = new Set([...parseMultiParam(req.query.buckets), ...parseMultiParam(req.query.bucket)]);
    const cityFilter = new Set([...parseMultiParam(req.query.cities), ...parseMultiParam(req.query.city)]);
    const stateFilter = new Set(
      [...parseMultiParam(req.query.states), ...parseMultiParam(req.query.state)].map((s) => s.toLowerCase())
    );
    const execFilter = new Set(
      [...parseMultiParam(req.query.executive_ids), ...parseMultiParam(req.query.executive_id)]
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    );
    const sourceModeFilter = String(req.query.source_mode ?? '').trim().toUpperCase();

    const caseById = new Map(store.cases.map((c) => [c.id, c]));
    const orgCases = store.cases.filter(
      (c) => c.organization_id === auth.organization.id && auth.authorizedClientIds.includes(c.client_id)
    );

    const committedBatches = store.allocationBatches
      .filter((b) => b.organization_id === auth.organization.id && b.status === 'COMMITTED')
      .sort((a, b) => (b.committed_at ?? b.created_at).localeCompare(a.committed_at ?? a.created_at));

    interface DayAcc {
      date_ist: string;
      batches_count: number;
      allocated_cases_count: number;
      allocated_pos_p: bigint;
      buckets: Set<string>;
      cities: Set<string>;
      states: Set<string>;
      source_modes: Set<string>;
      execMap: Map<number, { user_id: number; full_name: string; employee_code: string; count: number; pos_p: bigint }>;
      batches: Array<{
        id: number;
        method_code: AllocationMethodCode | 'BULK_DIRECT';
        source_mode: 'ENGINE' | 'BULK_UPLOAD' | 'BULK_PASTE' | 'MANUAL';
        status: AllocationBatchRecord['status'];
        client_id: number | null;
        client_name: string;
        total_selected_cases: number;
        allocated_cases_count: number;
        allocated_pos: string;
        imbalance_cv_pct: number;
        created_by_name: string;
        committed_at: string;
        committed_time_ist: string;
        buckets: string[];
        cities: string[];
        states: string[];
        executives: Array<{ user_id: number; full_name: string; employee_code: string; cases_count: number; pos: string }>;
      }>;
    }

    const dayMap = new Map<string, DayAcc>();
    let totalBatches = 0;
    let totalAllocatedCases = 0;
    let totalAllocatedPosP = 0n;
    const distinctExecIds = new Set<number>();

    for (const batch of committedBatches) {
      if (sourceModeFilter && batch.source_mode !== sourceModeFilter) continue;
      if (clientFilter.size > 0 && batch.client_id !== null && !clientFilter.has(batch.client_id)) {
        // Multi-client batches are filtered row-by-row below
      }
      const committedIso = batch.committed_at ?? batch.created_at;
      const { dateIst, timeIst } = formatIstDateTimeParts(committedIso);
      if (dateFrom && dateIst < dateFrom) continue;
      if (dateTo && dateIst > dateTo) continue;

      const allRows = store.allocationPreviewResults.get(batch.id) ?? [];
      const filteredRows = allRows.filter((r) => {
        const live = caseById.get(r.case_id);
        const rowClientId = r.client_id ?? live?.client_id ?? batch.client_id ?? 0;
        if (rowClientId > 0 && !auth.authorizedClientIds.includes(rowClientId)) return false;
        if (clientFilter.size > 0 && !clientFilter.has(rowClientId)) return false;
        if (bucketFilter.size > 0 && !bucketFilter.has(r.bucket)) return false;
        if (cityFilter.size > 0 && !cityFilter.has(r.city)) return false;
        const resolvedState = (live?.state ?? inferStateFromCity(r.city) ?? '').toLowerCase();
        if (stateFilter.size > 0 && !stateFilter.has(resolvedState)) return false;
        if (execFilter.size > 0 && !execFilter.has(r.executive_id)) return false;
        return true;
      });

      if (filteredRows.length === 0) continue;

      const batchBuckets = new Set<string>();
      const batchCities = new Set<string>();
      const batchStates = new Set<string>();
      const batchExecMap = new Map<
        number,
        { user_id: number; full_name: string; employee_code: string; count: number; pos_p: bigint }
      >();
      let batchPosP = 0n;

      for (const r of filteredRows) {
        const live = caseById.get(r.case_id);
        const posP = toPaise(r.principal_outstanding);
        batchPosP += posP;
        batchBuckets.add(r.bucket);
        batchCities.add(r.city);
        const st = live?.state ?? inferStateFromCity(r.city);
        if (st) batchStates.add(st);

        distinctExecIds.add(r.executive_id);
        const ex = batchExecMap.get(r.executive_id) ?? {
          user_id: r.executive_id,
          full_name: r.executive_name,
          employee_code: r.executive_code,
          count: 0,
          pos_p: 0n,
        };
        ex.count++;
        ex.pos_p += posP;
        batchExecMap.set(r.executive_id, ex);
      }

      const dayAcc: DayAcc = dayMap.get(dateIst) ?? {
        date_ist: dateIst,
        batches_count: 0,
        allocated_cases_count: 0,
        allocated_pos_p: 0n,
        buckets: new Set<string>(),
        cities: new Set<string>(),
        states: new Set<string>(),
        source_modes: new Set<string>(),
        execMap: new Map(),
        batches: [],
      };

      dayAcc.batches_count++;
      dayAcc.allocated_cases_count += filteredRows.length;
      dayAcc.allocated_pos_p += batchPosP;
      dayAcc.source_modes.add(batch.source_mode);
      for (const b of batchBuckets) dayAcc.buckets.add(b);
      for (const ct of batchCities) dayAcc.cities.add(ct);
      for (const st of batchStates) dayAcc.states.add(st);
      for (const [uid, ex] of batchExecMap.entries()) {
        const cur = dayAcc.execMap.get(uid) ?? {
          user_id: ex.user_id,
          full_name: ex.full_name,
          employee_code: ex.employee_code,
          count: 0,
          pos_p: 0n,
        };
        cur.count += ex.count;
        cur.pos_p += ex.pos_p;
        dayAcc.execMap.set(uid, cur);
      }

      dayAcc.batches.push({
        id: batch.id,
        method_code: batch.method_code,
        source_mode: batch.source_mode,
        status: batch.status,
        client_id: batch.client_id,
        client_name: batch.client_id
          ? store.clients.find((c) => c.id === batch.client_id)?.name ?? 'Client'
          : 'Multi-Client',
        total_selected_cases: batch.total_selected_cases,
        allocated_cases_count: filteredRows.length,
        allocated_pos: paiseToDecimal(batchPosP),
        imbalance_cv_pct: batch.imbalance_cv_pct,
        created_by_name: store.users.find((u) => u.id === batch.created_by)?.full_name ?? 'Manager',
        committed_at: committedIso,
        committed_time_ist: timeIst,
        buckets: Array.from(batchBuckets).sort(),
        cities: Array.from(batchCities).sort(),
        states: Array.from(batchStates).sort(),
        executives: Array.from(batchExecMap.values())
          .sort((a, b) => Number(b.pos_p - a.pos_p) || b.count - a.count)
          .map((ex) => ({
            user_id: ex.user_id,
            full_name: ex.full_name,
            employee_code: ex.employee_code,
            cases_count: ex.count,
            pos: paiseToDecimal(ex.pos_p),
          })),
      });

      dayMap.set(dateIst, dayAcc);
      totalBatches++;
      totalAllocatedCases += filteredRows.length;
      totalAllocatedPosP += batchPosP;
    }

    const days = Array.from(dayMap.values())
      .sort((a, b) => b.date_ist.localeCompare(a.date_ist))
      .map((d) => ({
        date_ist: d.date_ist,
        batches_count: d.batches_count,
        allocated_cases_count: d.allocated_cases_count,
        allocated_pos: paiseToDecimal(d.allocated_pos_p),
        buckets: Array.from(d.buckets).sort(),
        cities: Array.from(d.cities).sort(),
        states: Array.from(d.states).sort(),
        source_modes: Array.from(d.source_modes).sort(),
        executives: Array.from(d.execMap.values())
          .sort((a, b) => Number(b.pos_p - a.pos_p) || b.count - a.count)
          .map((ex) => ({
            user_id: ex.user_id,
            full_name: ex.full_name,
            employee_code: ex.employee_code,
            cases_count: ex.count,
            pos: paiseToDecimal(ex.pos_p),
          })),
        batches: d.batches.sort((a, b) => b.committed_at.localeCompare(a.committed_at)),
      }));

    // Unallocated remaining context (applying Client, Bucket, City, State scope)
    const scopedUnassigned = orgCases.filter((c) => {
      if (c.current_owner_id !== null) return false;
      if (clientFilter.size > 0 && !clientFilter.has(c.client_id)) return false;
      if (bucketFilter.size > 0 && !bucketFilter.has(c.bucket)) return false;
      if (cityFilter.size > 0 && !cityFilter.has(c.city)) return false;
      const st = (c.state ?? inferStateFromCity(c.city) ?? '').toLowerCase();
      if (stateFilter.size > 0 && !stateFilter.has(st)) return false;
      return true;
    });
    let stillUnassignedPosP = 0n;
    let readyCases = 0;
    let readyPosP = 0n;
    let unpaidUnassignedCases = 0;
    let unpaidUnassignedPosP = 0n;
    for (const c of scopedUnassigned) {
      const posP = toPaise(c.principal_outstanding);
      stillUnassignedPosP += posP;
      if (c.case_status === 'READY_TO_ASSIGN') {
        readyCases++;
        readyPosP += posP;
      }
      if (c.case_status !== 'ALREADY_PAID' && c.settlement_status !== 'CONFIRMED_SETTLED' && c.case_status !== 'RESTRICTED') {
        unpaidUnassignedCases++;
        unpaidUnassignedPosP += posP;
      }
    }

    return sendOk(res, {
      date_preset: datePreset,
      date_from: dateFrom,
      date_to: dateTo,
      ist_today: istToday,
      summary: {
        total_batches: totalBatches,
        total_allocated_cases: totalAllocatedCases,
        total_allocated_pos: paiseToDecimal(totalAllocatedPosP),
        distinct_dates_count: days.length,
        distinct_executives_count: distinctExecIds.size,
        still_unassigned_cases: scopedUnassigned.length,
        still_unassigned_pos: paiseToDecimal(stillUnassignedPosP),
        ready_to_assign_cases: readyCases,
        ready_to_assign_pos: paiseToDecimal(readyPosP),
        unpaid_unassigned_cases: unpaidUnassignedCases,
        unpaid_unassigned_pos: paiseToDecimal(unpaidUnassignedPosP),
      },
      days,
      facets: {
        clients: store.clients
          .filter((cl) => cl.organization_id === auth.organization.id && auth.authorizedClientIds.includes(cl.id))
          .map((cl) => ({ id: cl.id, name: cl.name, code: cl.code })),
        buckets: Array.from(new Set(orgCases.map((c) => c.bucket))).sort(),
        cities: Array.from(new Set(orgCases.map((c) => c.city))).sort(),
        states: Array.from(
          new Set(orgCases.map((c) => c.state ?? inferStateFromCity(c.city)).filter((v): v is string => Boolean(v)))
        ).sort(),
        executives: store.users
          .filter((u) => u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE')
          .map((u) => ({ id: u.id, full_name: u.full_name, employee_code: u.employee_code })),
      },
    });
  });

  app.get('/api/v1/allocations/:id', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.allocationBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'ALLOCATION_NOT_FOUND', 'Allocation batch not found.');

    return sendOk(res, {
      batch: {
        ...batch,
        client_name: batch.client_id ? store.clients.find((c) => c.id === batch.client_id)?.name ?? 'Client' : 'Multi-Client',
        created_by_name: store.users.find((u) => u.id === batch.created_by)?.full_name ?? 'Manager',
      },
      executives: store.allocationExecutives.get(batchId) ?? [],
      preview_results: store.allocationPreviewResults.get(batchId) ?? [],
      errors: store.allocationErrors.get(batchId) ?? [],
      audit: store.allocationAudit.filter((a) => a.batch_id === batchId),
    });
  });

  app.post('/api/v1/allocations/preview', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const method = String(req.body?.method_code ?? 'EQUAL').trim().toUpperCase() as AllocationMethodCode;
    if (!VALID_ALLOCATION_METHODS.includes(method)) {
      return sendError(res, 422, 'INVALID_ALLOCATION_METHOD', 'Unsupported allocation method.');
    }

    const caseIds: number[] = Array.isArray(req.body?.case_ids)
      ? Array.from(new Set(req.body.case_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)))
      : [];
    const execIds: number[] = Array.isArray(req.body?.executive_ids)
      ? Array.from(new Set(req.body.executive_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)))
      : [];
    const config = (req.body?.config ?? {}) as Record<string, unknown>;
    const clientId = req.body?.client_id ? Number(req.body.client_id) : null;
    const strategyId = req.body?.strategy_id ? Number(req.body.strategy_id) : null;

    if (caseIds.length === 0 || execIds.length === 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Select at least one case and one active executive.');
    }

    const cases = store.cases.filter((c) => c.organization_id === auth.organization.id && caseIds.includes(c.id));
    const execs = store.users.filter(
      (u) => u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE' && execIds.includes(u.id)
    );
    if (cases.length === 0 || execs.length === 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'No valid cases or active executives found in organization scope.');
    }

    const sim = simulateAllocation(method, cases, execs, config);

    // Validate ABC / Custom percentage totals when strictly configured
    if (method === 'ABC_RATIO' || (method === 'CUSTOM' && config.custom_mode === 'PERCENTAGE')) {
      const ratios = (config.ratios ?? {}) as Record<string, number>;
      const pctSum = execs.reduce((acc, e) => acc + (Number(ratios[String(e.id)]) || 0), 0);
      if (Math.abs(pctSum - 100) > 0.01) {
        return sendError(res, 422, 'INVALID_RATIO_SUM', `Executive percentages must total 100% (currently ${pctSum.toFixed(2)}%).`);
      }
    }
    if (method === 'LOWER_MIDDLE_UPPER' && config.lmu_mode === 'VALUE_RANGE') {
      const low = Number(config.lmu_threshold_low ?? 0);
      const mid = Number(config.lmu_threshold_mid ?? 0);
      if (!Number.isFinite(low) || !Number.isFinite(mid) || low >= mid) {
        return sendError(res, 422, 'INVALID_THRESHOLDS', 'Value-range Lower threshold must be strictly less than Middle threshold.');
      }
    }

    const batchId = store.nextAllocationBatchId++;
    const ts = nowIso();
    const totalPosPaise = cases.reduce((acc, c) => acc + toPaise(c.principal_outstanding), 0n);
    const versionsMap: Record<string, number> = {};
    for (const a of sim.assignments) versionsMap[String(a.case.id)] = a.case.row_version;

    const previewToken = computePreviewToken(
      batchId,
      sim.assignments.map((a) => ({ id: a.case.id, row_version: a.case.row_version })),
      { method, config }
    );

    const previewRows = sim.assignments.map((a, idx) => {
      const execUser = execs.find((u) => u.id === a.executive_id)!;
      const cl = store.clients.find((c) => c.id === a.case.client_id);
      return {
        batch_id: batchId,
        sequence_order: idx + 1,
        case_id: a.case.id,
        agreement_id: a.case.agreement_id,
        customer_name: a.case.customer_name,
        client_id: a.case.client_id,
        client_name: cl?.name ?? 'Client',
        executive_id: a.executive_id,
        executive_name: execUser.full_name,
        executive_code: execUser.employee_code,
        previous_owner_id: a.case.current_owner_id,
        group_label: a.group_label,
        bucket: a.case.bucket,
        city: a.case.city,
        principal_outstanding: a.case.principal_outstanding,
        case_row_version: a.case.row_version,
      };
    });

    const batch = {
      id: batchId,
      organization_id: auth.organization.id,
      client_id: clientId,
      strategy_id: strategyId,
      source_mode: (req.body?.source_mode === 'MANUAL' ? 'MANUAL' : 'ENGINE') as 'ENGINE' | 'MANUAL',
      method_code: method,
      original_filename: null,
      status: 'PREVIEWED' as const,
      config_json: config,
      filters_json: (req.body?.filters ?? null) as Record<string, unknown> | null,
      seed_hex: sim.seed_hex,
      preview_token: previewToken,
      case_versions_json: versionsMap,
      total_selected_cases: cases.length,
      total_selected_pos: paiseToDecimal(totalPosPaise),
      allocated_cases_count: previewRows.length,
      allocated_pos: sim.allocated_pos,
      unallocated_cases_count: sim.unallocated.length + sim.excluded.length,
      invalid_rows_count: sim.excluded.length,
      override_capacity_violations: Boolean(config.allow_capacity_override),
      allow_reassign_existing: Boolean(config.allow_reassign_existing),
      imbalance_spread_pos: sim.imbalance_spread_pos,
      imbalance_cv_pct: sim.imbalance_cv_pct,
      created_by: auth.user.id,
      committed_by: null,
      previewed_at: ts,
      committed_at: null,
      created_at: ts,
    };

    store.allocationBatches.push(batch);
    store.allocationExecutives.set(batchId, sim.executives);
    store.allocationPreviewResults.set(batchId, previewRows);
    store.allocationErrors.set(
      batchId,
      [...sim.excluded, ...sim.unallocated].map((x, idx) => ({
        row_number: idx + 1,
        agreement_id: x.agreement_id,
        executive_identifier: '',
        error_code: x.reason_code,
        error_message: x.reason,
      }))
    );

    return sendOk(
      res,
      {
        batch_id: batchId,
        preview_token: previewToken,
        seed_hex: sim.seed_hex,
        total_selected_cases: cases.length,
        total_selected_pos: batch.total_selected_pos,
        allocated_cases_count: previewRows.length,
        allocated_pos: sim.allocated_pos,
        skipped_paid_count: sim.skipped_paid_count,
        skipped_paid_pos: sim.skipped_paid_pos,
        executives: sim.executives,
        excluded: sim.excluded,
        unallocated: sim.unallocated,
        has_capacity_violation: sim.has_capacity_violation,
        imbalance_spread_pos: sim.imbalance_spread_pos,
        imbalance_cv_pct: sim.imbalance_cv_pct,
        bucket_matrix: sim.bucket_matrix,
        city_matrix: sim.city_matrix,
        lmu_breakdown: sim.lmu_breakdown,
        sample_assignments: previewRows.slice(0, 60),
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/allocations/bulk/preview', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const sourceMode = req.body?.source_mode === 'BULK_PASTE' ? 'BULK_PASTE' : 'BULK_UPLOAD';
    const fileName = req.body?.file_name ? String(req.body.file_name).trim().slice(0, 255) : null;
    const rows = Array.isArray(req.body?.rows)
      ? (req.body.rows as Array<{ agreement_id: string; executive_identifier?: string }>)
      : [];
    const defaultExecutiveId = req.body?.default_executive_id ? Number(req.body.default_executive_id) : null;
    const allowReassign = Boolean(req.body?.allow_reassign_existing);
    const allowCapacityOverride = Boolean(req.body?.allow_capacity_override);
    const excludeInvalidRows = Boolean(req.body?.exclude_invalid_rows);

    if (rows.length === 0) {
      return sendError(res, 422, 'EMPTY_BULK_INPUT', 'Provide at least one Agreement ID row.');
    }

    const { validAssignments, errors, executives } = validateBulkRows(
      auth.organization.id,
      rows,
      defaultExecutiveId,
      allowReassign,
      allowCapacityOverride
    );

    const batchId = store.nextAllocationBatchId++;
    const ts = nowIso();
    const effectiveAssignments = errors.length > 0 && !excludeInvalidRows ? [] : validAssignments;
    const allocPosPaise = effectiveAssignments.reduce((acc, a) => acc + toPaise(a.case.principal_outstanding), 0n);

    const versionsMap: Record<string, number> = {};
    for (const a of effectiveAssignments) versionsMap[String(a.case.id)] = a.case.row_version;

    const previewToken = computePreviewToken(
      batchId,
      effectiveAssignments.map((a) => ({ id: a.case.id, row_version: a.case.row_version })),
      { sourceMode, fileName, allowReassign, allowCapacityOverride }
    );

    const previewRows = effectiveAssignments.map((a, idx) => {
      const execUser = store.users.find((u) => u.id === a.executive_id)!;
      const cl = store.clients.find((c) => c.id === a.case.client_id);
      return {
        batch_id: batchId,
        sequence_order: idx + 1,
        case_id: a.case.id,
        agreement_id: a.case.agreement_id,
        customer_name: a.case.customer_name,
        client_id: a.case.client_id,
        client_name: cl?.name ?? 'Client',
        executive_id: a.executive_id,
        executive_name: execUser.full_name,
        executive_code: execUser.employee_code,
        previous_owner_id: a.case.current_owner_id,
        group_label: null,
        bucket: a.case.bucket,
        city: a.case.city,
        principal_outstanding: a.case.principal_outstanding,
        case_row_version: a.case.row_version,
      };
    });

    const batch = {
      id: batchId,
      organization_id: auth.organization.id,
      client_id: null,
      strategy_id: null,
      source_mode: sourceMode as 'BULK_UPLOAD' | 'BULK_PASTE',
      method_code: 'BULK_DIRECT' as const,
      original_filename: fileName,
      status: 'PREVIEWED' as const,
      config_json: { allow_reassign_existing: allowReassign, allow_capacity_override: allowCapacityOverride, exclude_invalid_rows: excludeInvalidRows },
      filters_json: null,
      seed_hex: null,
      preview_token: previewToken,
      case_versions_json: versionsMap,
      total_selected_cases: rows.length,
      total_selected_pos: paiseToDecimal(validAssignments.reduce((acc, a) => acc + toPaise(a.case.principal_outstanding), 0n)),
      allocated_cases_count: previewRows.length,
      allocated_pos: paiseToDecimal(allocPosPaise),
      unallocated_cases_count: errors.length,
      invalid_rows_count: errors.length,
      override_capacity_violations: allowCapacityOverride,
      allow_reassign_existing: allowReassign,
      imbalance_spread_pos: '0.00',
      imbalance_cv_pct: 0,
      created_by: auth.user.id,
      committed_by: null,
      previewed_at: ts,
      committed_at: null,
      created_at: ts,
    };

    store.allocationBatches.push(batch);
    store.allocationExecutives.set(batchId, executives);
    store.allocationPreviewResults.set(batchId, previewRows);
    store.allocationErrors.set(batchId, errors);

    return sendOk(
      res,
      {
        batch_id: batchId,
        preview_token: previewToken,
        total_selected_cases: rows.length,
        valid_cases_count: validAssignments.length,
        allocated_cases_count: previewRows.length,
        allocated_pos: batch.allocated_pos,
        invalid_rows_count: errors.length,
        can_commit: errors.length === 0 || (excludeInvalidRows && previewRows.length > 0),
        executives,
        errors,
        sample_assignments: previewRows.slice(0, 60),
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/allocations/:id/commit', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const previewToken = String(req.body?.preview_token ?? '');

    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/allocations/${batchId}/commit:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const batch = store.allocationBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch || batch.status !== 'PREVIEWED') {
      return sendError(res, 409, 'INVALID_BATCH_STATE', 'Batch must be in PREVIEWED state before committing.');
    }
    if (!batch.preview_token || batch.preview_token.length !== previewToken.length ||
        !crypto.timingSafeEqual(Buffer.from(batch.preview_token), Buffer.from(previewToken))) {
      return sendError(res, 409, 'PREVIEW_TOKEN_MISMATCH', 'Preview token mismatch. Please regenerate preview.');
    }

    const previewRows = store.allocationPreviewResults.get(batchId) ?? [];
    if (previewRows.length === 0) {
      return sendError(res, 422, 'EMPTY_ALLOCATION_PREVIEW', 'No valid assignments to commit. Resolve or exclude invalid rows first.');
    }

    // Revalidate every case row_version & eligibility immediately before atomic commit (Section 33.7)
    const staleAgreements: string[] = [];
    for (const pr of previewRows) {
      const live = store.cases.find((c) => c.id === pr.case_id && c.organization_id === auth.organization.id);
      if (!live || live.row_version !== pr.case_row_version) {
        staleAgreements.push(pr.agreement_id);
        continue;
      }
      if (live.is_locked || live.case_status === 'RESTRICTED' || live.case_status === 'RELEASE_REQUESTED' || live.case_status === 'ALREADY_PAID') {
        staleAgreements.push(pr.agreement_id);
      }
    }

    if (staleAgreements.length > 0) {
      batch.status = 'INVALIDATED';
      return sendError(
        res,
        409,
        'PREVIEW_STALE',
        'One or more selected cases changed since preview was generated. Regenerate preview before committing.',
        { changed_agreement_ids: staleAgreements.join(', ') }
      );
    }

    const execSnaps = store.allocationExecutives.get(batchId) ?? [];
    if (execSnaps.some((e) => e.capacity_violated) && !batch.override_capacity_violations && !req.body?.override_capacity_violations) {
      return sendError(res, 422, 'CAPACITY_VIOLATION', 'Capacity limit exceeded. Enable capacity override or adjust distribution.');
    }

    const ts = nowIso();
    const assignType: AssignmentType =
      batch.source_mode === 'BULK_UPLOAD'
        ? 'BULK_EXCEL'
        : batch.source_mode === 'BULK_PASTE'
          ? 'BULK_PASTE'
          : batch.source_mode === 'MANUAL'
            ? 'MANUAL_ASSIGN'
            : 'SMART_ALLOCATION';

    for (const pr of previewRows) {
      const live = store.cases.find((c) => c.id === pr.case_id)!;
      const openOh = store.ownershipHistory.find((oh) => oh.case_id === live.id && oh.released_at === null);
      if (openOh) openOh.released_at = ts;

      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: auth.organization.id,
        client_id: live.client_id,
        case_id: live.id,
        owner_id: pr.executive_id,
        assigned_at: ts,
        released_at: null,
        assignment_type: assignType,
        assigned_by: auth.user.id,
        assignment_batch_id: batchId,
        transfer_reference: null,
        release_reference: null,
      });

      live.current_owner_id = pr.executive_id;
      live.case_status = 'ACTIVE';
      live.row_version++;
      live.updated_at = ts;
    }

    batch.status = 'COMMITTED';
    batch.committed_by = auth.user.id;
    batch.committed_at = ts;

    const summary = {
      batch_id: batchId,
      status: 'COMMITTED',
      method_code: batch.method_code,
      source_mode: batch.source_mode,
      allocated_cases_count: previewRows.length,
      allocated_pos: batch.allocated_pos,
      seed_hex: batch.seed_hex,
    };

    store.allocationAudit.unshift({
      id: store.nextAllocationAuditId++,
      batch_id: batchId,
      organization_id: auth.organization.id,
      client_id: batch.client_id,
      operator_id: auth.user.id,
      action: 'ALLOCATION_COMMITTED',
      method_code: batch.method_code,
      source_mode: batch.source_mode,
      summary_json: summary,
      request_id: res.locals.requestId as string,
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: batch.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'ALLOCATION_BATCH_COMMITTED',
      entity_type: 'allocation_batch',
      entity_id: String(batchId),
      before_json: null,
      after_json: summary,
    });

    const responseBody = { ok: true, data: summary };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/allocations/${batchId}/commit:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.get('/api/v1/allocations/:id/sheet', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.allocationBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'ALLOCATION_NOT_FOUND', 'Allocation batch not found.');

    const rows = store.allocationPreviewResults.get(batchId) ?? [];
    const lines = ['Seq,Agreement ID,Customer Name,Client,City,Bucket,Principal Outstanding,Group,Assigned Executive,Employee Code'];
    for (const r of rows) {
      lines.push(
        [
          r.sequence_order,
          r.agreement_id,
          r.customer_name,
          r.client_name,
          r.city,
          r.bucket,
          r.principal_outstanding,
          r.group_label ?? '',
          r.executive_name,
          r.executive_code,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="allocation_sheet_batch_${batchId}.csv"`);
    return res.send(lines.join('\n'));
  });

  app.get('/api/v1/allocations/:id/errors', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.id);
    const batch = store.allocationBatches.find((b) => b.id === batchId && b.organization_id === auth.organization.id);
    if (!batch) return sendError(res, 404, 'ALLOCATION_NOT_FOUND', 'Allocation batch not found.');

    const errs = store.allocationErrors.get(batchId) ?? [];
    const lines = ['Row Number,Agreement ID,Executive Input,Error Code,Error Message'];
    for (const e of errs) {
      lines.push([e.row_number, e.agreement_id, e.executive_identifier, e.error_code, e.error_message].map(csvEscape).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="allocation_errors_batch_${batchId}.csv"`);
    return res.send(lines.join('\n'));
  });

  app.get('/api/v1/allocations/bulk/template', requireAuth(false), requireManagement, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bulk_allocation_template.csv"');
    const lines = [
      'agreement_id,executive_name',
      '180100731,Rahul Verma',
      '180101462,EMP-DEMO-02',
    ];
    return res.send(lines.join('\n'));
  });

  app.get('/api/v1/allocation-strategies', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const list = store.allocationStrategies
      .filter((s) => s.organization_id === auth.organization.id)
      .map((s) => ({
        ...s,
        created_by_name: store.users.find((u) => u.id === s.created_by)?.full_name ?? 'Manager',
      }));
    return sendOk(res, list);
  });

  app.post('/api/v1/allocation-strategies', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const name = String(req.body?.name ?? '').trim();
    const method = String(req.body?.method_code ?? '').trim().toUpperCase() as AllocationMethodCode;
    const config = (req.body?.config ?? {}) as Record<string, unknown>;
    const filters = (req.body?.filters ?? null) as Record<string, unknown> | null;

    if (!name || !VALID_ALLOCATION_METHODS.includes(method)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Strategy name and valid method_code are required.');
    }

    const created = {
      id: store.nextAllocationStrategyId++,
      organization_id: auth.organization.id,
      name: name.slice(0, 150),
      description: req.body?.description ? String(req.body.description).trim().slice(0, 255) : null,
      method_code: method,
      config,
      filters,
      is_shared: Boolean(req.body?.is_shared ?? true),
      is_demo: false,
      created_by: auth.user.id,
      created_at: nowIso(),
    };
    store.allocationStrategies.unshift(created);
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'ALLOCATION_STRATEGY_SAVED',
      entity_type: 'allocation_strategy',
      entity_id: String(created.id),
      before_json: null,
      after_json: { name: created.name, method_code: created.method_code },
    });
    return sendOk(res, created, undefined, 201);
  });

  app.delete('/api/v1/allocation-strategies/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const idx = store.allocationStrategies.findIndex((s) => s.id === id && s.organization_id === auth.organization.id);
    if (idx === -1) return sendError(res, 404, 'STRATEGY_NOT_FOUND', 'Saved strategy not found.');
    store.allocationStrategies.splice(idx, 1);
    return sendOk(res, { deleted: true });
  });

  // -------------------------------------------------------------------------
  // Phase 4: Release Requests, Ready-to-Assign Pool & Transfers
  // -------------------------------------------------------------------------
  function hydrateReleaseRequest(rr: ReleaseRequestRecord) {
    const c = store.cases.find((ca) => ca.id === rr.case_id);
    const cl = store.clients.find((cli) => cli.id === rr.client_id);
    const reqUser = store.users.find((u) => u.id === rr.requested_by);
    const decUser = rr.decision_by ? store.users.find((u) => u.id === rr.decision_by) : null;
    const openOh = store.ownershipHistory.find((oh) => oh.case_id === rr.case_id && oh.released_at === null);
    return {
      ...rr,
      agreement_id: c?.agreement_id ?? '',
      customer_name: c?.customer_name ?? '',
      mobile_number: maskPhoneNumber(c?.mobile_number) ?? '',
      city: c?.city ?? '',
      state: c ? (c.state ?? inferStateFromCity(c.city)) : null,
      bucket: c?.bucket ?? '',
      principal_outstanding: c?.principal_outstanding ?? '0.00',
      emi_amount: c?.emi_amount ?? '0.00',
      case_status: c?.case_status ?? 'ACTIVE',
      settlement_status: c?.settlement_status ?? 'UNSETTLED',
      last_feedback_at: c?.last_feedback_at ?? null,
      client_name: cl?.name ?? '',
      client_code: cl?.code ?? '',
      requested_by_name: reqUser?.full_name ?? 'User',
      requested_by_code: reqUser?.employee_code ?? '',
      decision_by_name: decUser?.full_name ?? null,
      current_assigned_at: openOh?.assigned_at ?? null,
    };
  }

  function approveReleaseInMemory(
    res: Response,
    auth: AuthContext,
    requestId: number,
    decisionReason: string | null,
    skipManagementNotification = false
  ) {
    const rr = store.releaseRequests.find((r) => r.id === requestId && r.organization_id === auth.organization.id);
    if (!rr) {
      return { error: [404, 'RELEASE_NOT_FOUND', `Release request #${requestId} not found.`] as const };
    }
    if (rr.requested_by === auth.user.id) {
      return { error: [403, 'SELF_APPROVAL_FORBIDDEN', 'Management cannot approve their own release request.'] as const };
    }
    if (rr.status !== 'PENDING' && rr.status !== 'NEEDS_CLARIFICATION') {
      return { error: [409, 'INVALID_STATE_TRANSITION', `Release request #${requestId} cannot be approved from status ${rr.status}.`] as const };
    }

    const c = store.cases.find((ca) => ca.id === rr.case_id && ca.organization_id === auth.organization.id);
    if (!c || c.case_status !== 'RELEASE_REQUESTED') {
      return { error: [409, 'CASE_STATE_CONFLICT', 'Case is no longer in RELEASE_REQUESTED status.'] as const };
    }
    if (c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED') {
      return { error: [409, 'CASE_LOCKED_OR_SETTLED', 'Locked or settled cases cannot move into Ready to Assign.'] as const };
    }

    const ts = nowIso();
    const prevOwner = c.current_owner_id;
    const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
    if (openOh) {
      openOh.released_at = ts;
      openOh.release_reference = rr.id;
    }

    c.current_owner_id = null;
    c.case_status = 'READY_TO_ASSIGN';
    c.row_version++;
    c.updated_at = ts;

    rr.status = 'APPROVED';
    rr.decision_by = auth.user.id;
    rr.decision_reason = decisionReason || 'Approved by management; moved to Ready to Assign.';
    rr.decided_at = ts;
    rr.updated_at = ts;

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rr.id,
      organization_id: auth.organization.id,
      actor_id: auth.user.id,
      event_type: 'APPROVED',
      message: rr.decision_reason,
      created_at: ts,
    });

    pushNotification({
      organization_id: auth.organization.id,
      user_id: rr.requested_by,
      type: 'RELEASE_APPROVED',
      title: `Release Approved: ${c.agreement_id}`,
      message: `Management approved release of ${c.agreement_id}. Case moved to Ready Pool.`,
      entity_type: 'release_request',
      entity_id: String(rr.id),
      route: '/releases',
    });

    if (!skipManagementNotification) {
      notifyManagementUsers({
        organization_id: auth.organization.id,
        type: 'READY_POOL_ENTRY',
        title: `${c.agreement_id} entered Ready-to-Assign`,
        message: `Release approved for ${c.agreement_id} (POS ₹${c.principal_outstanding}, ${c.city} · ${c.bucket}).`,
        entity_type: 'ready_pool',
        entity_id: String(c.id),
        route: '/releases?tab=ready',
      });
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: c.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_REQUEST_APPROVED',
      entity_type: 'release_request',
      entity_id: String(rr.id),
      before_json: { case_id: c.id, owner_id: prevOwner, case_status: 'RELEASE_REQUESTED' },
      after_json: { case_id: c.id, owner_id: null, case_status: 'READY_TO_ASSIGN' },
    });

    return {
      result: {
        id: rr.id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        principal_outstanding: c.principal_outstanding,
        status: 'APPROVED',
      },
    };
  }

  function hydrateTransferRequest(tr: TransferRequestRecord) {
    const reqUser = store.users.find((u) => u.id === tr.requesting_user_id);
    const recUser = store.users.find((u) => u.id === tr.receiving_user_id);
    const mgmtUser = tr.management_decision_by ? store.users.find((u) => u.id === tr.management_decision_by) : null;
    const items = store.transferItems
      .filter((it) => it.transfer_request_id === tr.id)
      .map((it) => {
        const c = store.cases.find((ca) => ca.id === it.case_id);
        const cl = store.clients.find((cli) => cli.id === it.client_id);
        return {
          ...it,
          customer_name: c?.customer_name ?? '',
          city: c?.city ?? '',
          bucket: c?.bucket ?? '',
          principal_outstanding: c?.principal_outstanding ?? '0.00',
          client_name: cl?.name ?? '',
        };
      });
    return {
      ...tr,
      requesting_user_name: reqUser?.full_name ?? 'User',
      requesting_user_code: reqUser?.employee_code ?? '',
      receiving_user_name: recUser?.full_name ?? 'User',
      receiving_user_code: recUser?.employee_code ?? '',
      management_decision_by_name: mgmtUser?.full_name ?? null,
      items,
    };
  }

  function executeAtomicBatchTransferInMemory(
    auth: AuthContext,
    tr: TransferRequestRecord
  ): { ok: true; caseIds: number[] } | { ok: false; ineligible: string[] } {
    const items = store.transferItems.filter((it) => it.transfer_request_id === tr.id);
    if (items.length === 0) {
      return { ok: false, ineligible: ['No items in batch'] };
    }

    const ineligible: string[] = [];
    for (const it of items) {
      const c = store.cases.find((ca) => ca.id === it.case_id && ca.organization_id === auth.organization.id);
      if (!c) {
        ineligible.push(`${it.agreement_id} (missing)`);
        continue;
      }
      if (c.current_owner_id !== tr.requesting_user_id) {
        ineligible.push(`${it.agreement_id} (ownership changed)`);
      } else if (c.case_status !== 'ACTIVE') {
        ineligible.push(`${it.agreement_id} (status ${c.case_status})`);
      } else if (c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED') {
        ineligible.push(`${it.agreement_id} (locked or settled)`);
      }
    }

    if (ineligible.length > 0) {
      return { ok: false, ineligible };
    }

    const ts = nowIso();
    for (const it of items) {
      const c = store.cases.find((ca) => ca.id === it.case_id)!;
      const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
      if (openOh) {
        openOh.released_at = ts;
        openOh.transfer_reference = tr.id;
      }
      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        owner_id: tr.receiving_user_id,
        assigned_at: ts,
        released_at: null,
        assignment_type: 'TRANSFER_ACCEPTED',
        assigned_by: auth.user.id,
        assignment_batch_id: null,
        transfer_reference: tr.id,
        release_reference: null,
      });
      c.current_owner_id = tr.receiving_user_id;
      c.row_version++;
      c.updated_at = ts;
      it.item_status = 'TRANSFERRED';
    }

    return { ok: true, caseIds: items.map((it) => it.case_id) };
  }

  app.get('/api/v1/queues/counts', requireAuth(false), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    if (auth.user.role === 'MANAGEMENT') {
      const pendingReleases = store.releaseRequests.filter(
        (rr) => rr.organization_id === auth.organization.id && (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
      ).length;
      const readyToAssign = store.cases.filter(
        (c) =>
          c.organization_id === auth.organization.id &&
          c.case_status === 'READY_TO_ASSIGN' &&
          !c.is_locked &&
          c.current_owner_id === null &&
          c.settlement_status !== 'CONFIRMED_SETTLED'
      ).length;
      const pendingMgmtTransfers = store.transferRequests.filter(
        (tr) => tr.organization_id === auth.organization.id && tr.status === 'PENDING_MANAGEMENT'
      ).length;
      const pendingRecipientTransfers = store.transferRequests.filter(
        (tr) => tr.organization_id === auth.organization.id && tr.status === 'PENDING_RECIPIENT'
      ).length;
      const pendingTransfers = pendingMgmtTransfers + pendingRecipientTransfers;
      const pendingPayments = store.paymentTransactions.filter(
        (pt) => pt.organization_id === auth.organization.id && pt.decision_status === 'PENDING_REVIEW'
      ).length;
      const unattributedPayments = store.paymentTransactions.filter(
        (pt) =>
          pt.organization_id === auth.organization.id &&
          pt.attribution_status.startsWith('EXCEPTION_')
      ).length;
      const reassignedPaidCases = new Set(
        store.paidCaseReassignments
          .filter((r) => r.organization_id === auth.organization.id)
          .map((r) => r.case_id)
      ).size;
      return sendOk(res, {
        pending_releases: pendingReleases,
        ready_to_assign: readyToAssign,
        pending_transfers: pendingTransfers,
        pending_mgmt_transfers: pendingMgmtTransfers,
        pending_recipient_transfers: pendingRecipientTransfers,
        pending_payments: pendingPayments,
        unattributed_payments: unattributedPayments,
        reassigned_paid_cases: reassignedPaidCases,
      });
    } else {
      const pendingReleases = store.releaseRequests.filter(
        (rr) =>
          rr.organization_id === auth.organization.id &&
          rr.requested_by === auth.user.id &&
          (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
      ).length;
      const pendingTransfers = store.transferRequests.filter(
        (tr) =>
          tr.organization_id === auth.organization.id &&
          tr.receiving_user_id === auth.user.id &&
          tr.status === 'PENDING_RECIPIENT'
      ).length;
      const reassignedPaidCases = store.cases.filter(
        (c) =>
          c.organization_id === auth.organization.id &&
          c.current_owner_id === auth.user.id &&
          c.case_status === 'ALREADY_PAID'
      ).length;
      return sendOk(res, {
        pending_releases: pendingReleases,
        ready_to_assign: 0,
        pending_transfers: pendingTransfers,
        pending_payments: 0,
        unattributed_payments: 0,
        reassigned_paid_cases: reassignedPaidCases,
      });
    }
  });

  app.get('/api/v1/release-reasons', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const includeInactive = auth.user.role === 'MANAGEMENT' && String(req.query.include_inactive ?? '') === '1';
    const rows = store.releaseReasons
      .filter((r) => r.organization_id === auth.organization.id && (includeInactive || r.is_active))
      .sort((a, b) => Number(b.is_system_default) - Number(a.is_system_default) || a.label.localeCompare(b.label));
    return sendOk(res, rows);
  });

  app.post('/api/v1/release-reasons', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const label = String(req.body?.label ?? '').trim();
    if (!label || label.length > 140) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Release reason label is required (max 140 characters).', {
        label: 'Enter a valid reason label.',
      });
    }
    if (store.releaseReasons.some((r) => r.organization_id === auth.organization.id && r.label.toLowerCase() === label.toLowerCase())) {
      return sendError(res, 409, 'DUPLICATE_REASON', 'This release reason already exists.');
    }
    const created = {
      id: store.nextReleaseReasonId++,
      organization_id: auth.organization.id,
      label,
      is_system_default: false,
      is_active: true,
      created_by: auth.user.id,
      created_at: nowIso(),
    };
    store.releaseReasons.push(created);
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_REASON_CREATED',
      entity_type: 'release_reason',
      entity_id: String(created.id),
      before_json: null,
      after_json: { label },
    });
    return sendOk(res, created, undefined, 201);
  });

  app.patch('/api/v1/release-reasons/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const existing = store.releaseReasons.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!existing) return sendError(res, 404, 'REASON_NOT_FOUND', 'Release reason not found.');

    const before = { label: existing.label, is_active: existing.is_active };
    const label = req.body?.label !== undefined ? String(req.body.label).trim() : existing.label;
    const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : existing.is_active;
    if (!label || label.length > 140) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Valid reason label is required.');
    }
    existing.label = label;
    existing.is_active = isActive;
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_REASON_UPDATED',
      entity_type: 'release_reason',
      entity_id: String(existing.id),
      before_json: before,
      after_json: { label, is_active: isActive },
    });
    return sendOk(res, existing);
  });

  app.get('/api/v1/releases', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 50) || 50));

    let list = store.releaseRequests.filter((rr) => rr.organization_id === auth.organization.id);
    if (auth.user.role !== 'MANAGEMENT') {
      list = list.filter((rr) => rr.requested_by === auth.user.id);
    } else {
      const clientIds = [
        ...parseMultiParam(req.query.client_ids),
        ...parseMultiParam(req.query.client_id),
      ]
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0);
      if (clientIds.length > 0) {
        const cSet = new Set(clientIds);
        list = list.filter((rr) => cSet.has(rr.client_id));
      }
      const execIds = [
        ...parseMultiParam(req.query.executive_ids),
        ...parseMultiParam(req.query.executive_id),
      ]
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0);
      if (execIds.length > 0) {
        const eSet = new Set(execIds);
        list = list.filter((rr) => eSet.has(rr.requested_by));
      }
    }

    const status = String(req.query.status ?? '').trim().toUpperCase();
    if (status === 'OPEN') {
      list = list.filter((rr) => rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION');
    } else if (status && status !== 'ALL') {
      list = list.filter((rr) => rr.status === status);
    }

    const reasons = [...parseMultiParam(req.query.reasons), ...parseMultiParam(req.query.reason)];
    if (reasons.length > 0) {
      const rSet = new Set(reasons);
      list = list.filter((rr) => rSet.has(rr.reason_text));
    }

    const caseId = Number(req.query.case_id ?? 0);
    if (caseId > 0) list = list.filter((rr) => rr.case_id === caseId);

    const q = String(req.query.q ?? '').trim().toLowerCase();
    let hydrated = list.map(hydrateReleaseRequest);

    const buckets = [...parseMultiParam(req.query.buckets), ...parseMultiParam(req.query.bucket)];
    if (buckets.length > 0) {
      const bSet = new Set(buckets);
      hydrated = hydrated.filter((r) => bSet.has(r.bucket));
    }
    const cities = [...parseMultiParam(req.query.cities), ...parseMultiParam(req.query.city)];
    if (cities.length > 0) {
      const cSet = new Set(cities);
      hydrated = hydrated.filter((r) => cSet.has(r.city));
    }
    const states = [...parseMultiParam(req.query.states), ...parseMultiParam(req.query.state)].map((s) =>
      s.toLowerCase()
    );
    if (states.length > 0) {
      const stSet = new Set(states);
      hydrated = hydrated.filter((r) => stSet.has((r.state ?? '').toLowerCase()));
    }
    const caseStatuses = [
      ...parseMultiParam(req.query.case_statuses),
      ...parseMultiParam(req.query.case_status),
    ].map((s) => s.toUpperCase());
    if (caseStatuses.length > 0) {
      const csSet = new Set(caseStatuses);
      hydrated = hydrated.filter((r) => csSet.has(r.case_status));
    }

    const filtered = q
      ? hydrated.filter(
          (r) =>
            r.agreement_id.toLowerCase().includes(q) ||
            r.customer_name.toLowerCase().includes(q) ||
            r.requested_by_name.toLowerCase().includes(q) ||
            (r.city ?? '').toLowerCase().includes(q)
        )
      : hydrated;

    const statusOrder: Record<string, number> = {
      PENDING: 1,
      NEEDS_CLARIFICATION: 2,
      APPROVED: 3,
      REJECTED: 4,
      WITHDRAWN: 5,
    };
    const sorted = [...filtered].sort(
      (a, b) => (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) || b.submitted_at.localeCompare(a.submitted_at)
    );
    const total = sorted.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, sorted.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.get('/api/v1/releases/hub', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const orgId = auth.organization.id;
    const rawTab = String(req.query.tab ?? 'RELEASE').trim().toUpperCase();
    const tab = (['PAID', 'HOLD', 'RELEASE', 'READY', 'NO_WORK_PAID'].includes(rawTab) ? rawTab : 'RELEASE') as
      | 'PAID'
      | 'HOLD'
      | 'RELEASE'
      | 'READY'
      | 'NO_WORK_PAID';
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 100) || 100));

    // Precompute payment totals by case_id (strictly isolated DAC, ECS, SPECIAL)
    const payMap = new Map<number, { dac: bigint; ecs: bigint; special: bigint }>();
    for (const pt of store.paymentTransactions) {
      if (pt.organization_id !== orgId || pt.decision_status !== 'PAID') continue;
      let agg = payMap.get(pt.case_id);
      if (!agg) {
        agg = { dac: 0n, ecs: 0n, special: 0n };
        payMap.set(pt.case_id, agg);
      }
      const p = toPaise(pt.amount);
      if (pt.payment_type === 'DAC') agg.dac += p;
      else if (pt.payment_type === 'ECS') agg.ecs += p;
      else if (pt.payment_type === 'SPECIAL') agg.special += p;
    }

    const orgCases = store.cases.filter(
      (c) => c.organization_id === orgId && auth.authorizedClientIds.includes(c.client_id)
    );
    const clientMap = new Map(store.clients.map((cl) => [cl.id, cl]));
    const userMap = new Map(store.users.map((u) => [u.id, u]));

    const openRelByCase = new Map<number, ReleaseRequestRecord>();
    const lastApprovedRelByCase = new Map<number, ReleaseRequestRecord>();
    for (const rr of store.releaseRequests) {
      if (rr.organization_id !== orgId) continue;
      if (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION') {
        const curr = openRelByCase.get(rr.case_id);
        if (!curr || rr.submitted_at > curr.submitted_at) openRelByCase.set(rr.case_id, rr);
      } else if (rr.status === 'APPROVED') {
        const curr = lastApprovedRelByCase.get(rr.case_id);
        if (!curr || (rr.decided_at ?? '') > (curr.decided_at ?? '')) lastApprovedRelByCase.set(rr.case_id, rr);
      }
    }

    const lastClosedOhByCase = new Map<number, (typeof store.ownershipHistory)[number]>();
    for (const oh of store.ownershipHistory) {
      if (oh.organization_id !== orgId || oh.released_at === null) continue;
      const curr = lastClosedOhByCase.get(oh.case_id);
      if (!curr || (oh.released_at ?? '') > (curr.released_at ?? '')) lastClosedOhByCase.set(oh.case_id, oh);
    }

    const isPaidTabCase = (c: CaseRecord) => {
      const openRel = openRelByCase.get(c.id);
      const openReasonPaid = Boolean(
        openRel && /(paid|settled)/i.test(openRel.reason_text)
      );
      const matchesDisposition =
        c.last_feedback_type === 'Paid' ||
        c.settlement_status === 'PENDING_CONFIRMATION' ||
        openReasonPaid;
      if (!matchesDisposition) return false;
      const explicitAlreadyPaid = parseMultiParam(req.query.case_statuses)
        .map((s) => s.toUpperCase())
        .includes('ALREADY_PAID');
      if (c.case_status === 'ALREADY_PAID' && c.settlement_status === 'CONFIRMED_SETTLED' && !openRel && !explicitAlreadyPaid) {
        return false;
      }
      return true;
    };

    const isHoldTabCase = (c: CaseRecord) => {
      if (c.case_status === 'ALREADY_PAID' && c.settlement_status === 'CONFIRMED_SETTLED') return false;
      const openRel = openRelByCase.get(c.id);
      return (
        c.last_feedback_type === 'Hold' ||
        c.case_status === 'RESTRICTED' ||
        openRel?.status === 'NEEDS_CLARIFICATION'
      );
    };

    const isReadyPoolCase = (c: CaseRecord) => {
      if (c.case_status !== 'READY_TO_ASSIGN') return false;
      if (c.is_locked || c.current_owner_id !== null || c.settlement_status === 'CONFIRMED_SETTLED') return false;
      if (store.ownershipHistory.some((oh) => oh.case_id === c.id && oh.released_at === null)) return false;
      if (openRelByCase.has(c.id)) return false;
      return true;
    };

    const isNoWorkAuditCase = (c: CaseRecord) => {
      if (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED' || c.is_locked) {
        return false;
      }
      const hasPaidTx = store.paymentTransactions.some(
        (pt) => pt.organization_id === orgId && pt.case_id === c.id && pt.decision_status === 'PAID'
      );
      if (hasPaidTx) return false;
      return c.last_availability === 'No' || c.last_standard_feedback === 'Non Contactable';
    };

    const paidAll = orgCases.filter(isPaidTabCase);
    const holdAll = orgCases.filter(isHoldTabCase);
    const openRelAll = store.releaseRequests.filter(
      (rr) => rr.organization_id === orgId && (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
    );
    const readyAll = orgCases.filter(isReadyPoolCase);
    const noWorkAll = orgCases.filter(isNoWorkAuditCase);

    // Live Ready Pool feed metrics (today IST & last 7 days)
    const istToday = formatIstDateTimeParts(nowIso()).dateIst;
    const sevenDaysAgoMs = Date.now() - 7 * 86400000;
    const readyTodayCases: CaseRecord[] = [];
    const ready7dCases: CaseRecord[] = [];
    const sourceMap = new Map<string, { executive_name: string; reason: string; count: number; posPaise: bigint }>();

    for (const c of readyAll) {
      const lastRel = lastApprovedRelByCase.get(c.id);
      const lastOh = lastClosedOhByCase.get(c.id);
      const approvedAt = lastRel?.decided_at ?? lastOh?.released_at ?? c.updated_at;
      const approvedIstDate = formatIstDateTimeParts(approvedAt).dateIst;
      const approvedMs = Date.parse(approvedAt);
      if (approvedIstDate === istToday) readyTodayCases.push(c);
      if (Number.isFinite(approvedMs) && approvedMs >= sevenDaysAgoMs) {
        ready7dCases.push(c);
        const prevOwner = lastOh ? userMap.get(lastOh.owner_id)?.full_name ?? 'System' : 'Unassigned';
        const reason = lastRel?.reason_text ?? 'Pool Release';
        const key = `${prevOwner}|||${reason}`;
        const existing = sourceMap.get(key) ?? { executive_name: prevOwner, reason, count: 0, posPaise: 0n };
        existing.count++;
        existing.posPaise += toPaise(c.principal_outstanding);
        sourceMap.set(key, existing);
      }
    }

    const readyRecentSources = Array.from(sourceMap.values())
      .sort((a, b) => b.count - a.count || Number(b.posPaise - a.posPaise))
      .slice(0, 5)
      .map((s) => ({
        executive_name: s.executive_name,
        reason: s.reason,
        count: s.count,
        pos: paiseToDecimal(s.posPaise),
      }));

    // Helper to build unified ReleaseHubItem
    const buildHubItem = (c: CaseRecord, rrOverride?: ReleaseRequestRecord | null) => {
      const cl = clientMap.get(c.client_id);
      const currOwner = c.current_owner_id ? userMap.get(c.current_owner_id) : null;
      const lastOh = lastClosedOhByCase.get(c.id);
      const prevOwner = lastOh ? userMap.get(lastOh.owner_id) : null;
      const rr = rrOverride ?? openRelByCase.get(c.id) ?? lastApprovedRelByCase.get(c.id) ?? null;
      const reqUser = rr ? userMap.get(rr.requested_by) : null;
      const payAgg = payMap.get(c.id) ?? { dac: 0n, ecs: 0n, special: 0n };
      const approvedAt = rr?.status === 'APPROVED' ? rr.decided_at : lastOh?.released_at ?? null;
      const poolAnchor = approvedAt ?? c.updated_at;
      const daysInPool =
        c.case_status === 'READY_TO_ASSIGN'
          ? Math.max(0, Math.floor((Date.now() - Date.parse(poolAnchor)) / 86400000))
          : null;

      return {
        case_id: c.id,
        agreement_id: c.agreement_id,
        client_id: c.client_id,
        client_name: cl?.name ?? '',
        client_code: cl?.code ?? '',
        customer_name: c.customer_name,
        mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
        city: c.city,
        state: c.state ?? inferStateFromCity(c.city),
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        emi_amount: c.emi_amount,
        case_status: c.case_status,
        settlement_status: c.settlement_status,
        is_locked: c.is_locked,
        current_owner_id: c.current_owner_id,
        current_owner_name: currOwner?.full_name ?? null,
        current_owner_code: currOwner?.employee_code ?? null,
        previous_owner_id: lastOh?.owner_id ?? null,
        previous_owner_name: prevOwner?.full_name ?? null,
        previous_owner_code: prevOwner?.employee_code ?? null,
        previous_assigned_at: lastOh?.assigned_at ?? null,
        last_feedback_type: c.last_feedback_type ?? null,
        last_standard_feedback: c.last_standard_feedback ?? null,
        last_non_contactable_reason: c.last_non_contactable_reason ?? null,
        last_availability: c.last_availability ?? null,
        last_feedback_text: c.last_feedback_text ?? null,
        last_feedback_at: c.last_feedback_at ?? null,
        last_ref1_standard_feedback: c.last_ref1_standard_feedback ?? null,
        last_ref2_standard_feedback: c.last_ref2_standard_feedback ?? null,
        release_request_id: rr?.id ?? null,
        release_status: rr?.status ?? null,
        release_reason: rr?.reason_text ?? (c.case_status === 'READY_TO_ASSIGN' ? 'Pool Release' : null),
        release_remarks: rr?.remarks ?? null,
        release_submitted_at: rr?.submitted_at ?? null,
        release_approved_at: approvedAt,
        requested_by: rr?.requested_by ?? null,
        requested_by_name: reqUser?.full_name ?? null,
        days_in_pool: daysInPool,
        dac_paid: paiseToDecimal(payAgg.dac),
        ecs_paid: paiseToDecimal(payAgg.ecs),
        special_paid: paiseToDecimal(payAgg.special),
        total_paid: paiseToDecimal(payAgg.dac + payAgg.ecs + payAgg.special),
        zero_credit_excluded: Boolean(c.zero_credit_excluded),
        zero_credit_reason: c.zero_credit_reason ?? null,
      };
    };

    let tabItems = [];
    if (tab === 'PAID') {
      tabItems = paidAll.map((c) => buildHubItem(c));
    } else if (tab === 'HOLD') {
      tabItems = holdAll.map((c) => buildHubItem(c));
    } else if (tab === 'READY') {
      tabItems = readyAll.map((c) => buildHubItem(c));
    } else if (tab === 'NO_WORK_PAID') {
      tabItems = noWorkAll.map((c) => buildHubItem(c));
    } else {
      const relStatusFilter = String(req.query.release_status ?? 'OPEN').trim().toUpperCase();
      let rels = store.releaseRequests.filter((rr) => rr.organization_id === orgId);
      if (relStatusFilter === 'OPEN') {
        rels = rels.filter((rr) => rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION');
      } else if (relStatusFilter && relStatusFilter !== 'ALL') {
        rels = rels.filter((rr) => rr.status === relStatusFilter);
      }
      const statusOrder: Record<string, number> = {
        PENDING: 1,
        NEEDS_CLARIFICATION: 2,
        APPROVED: 3,
        REJECTED: 4,
        WITHDRAWN: 5,
      };
      rels.sort(
        (a, b) => (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) || b.submitted_at.localeCompare(a.submitted_at)
      );
      tabItems = rels
        .map((rr) => {
          const c = store.cases.find((ca) => ca.id === rr.case_id && ca.organization_id === orgId);
          return c ? buildHubItem(c, rr) : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
    }

    // Apply shared Multi-Select Filters
    const clientIds = [...parseMultiParam(req.query.client_ids), ...parseMultiParam(req.query.client_id)]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (clientIds.length > 0) {
      const cSet = new Set(clientIds);
      tabItems = tabItems.filter((it) => cSet.has(it.client_id));
    }

    const buckets = [...parseMultiParam(req.query.buckets), ...parseMultiParam(req.query.bucket)];
    if (buckets.length > 0) {
      const bSet = new Set(buckets);
      tabItems = tabItems.filter((it) => bSet.has(it.bucket));
    }

    const states = [...parseMultiParam(req.query.states), ...parseMultiParam(req.query.state)].map((s) =>
      s.toLowerCase()
    );
    if (states.length > 0) {
      const sSet = new Set(states);
      tabItems = tabItems.filter((it) => sSet.has((it.state ?? '').toLowerCase()));
    }

    const cities = [...parseMultiParam(req.query.cities), ...parseMultiParam(req.query.city)];
    if (cities.length > 0) {
      const ciSet = new Set(cities);
      tabItems = tabItems.filter((it) => ciSet.has(it.city));
    }

    const caseStatuses = [
      ...parseMultiParam(req.query.case_statuses),
      ...parseMultiParam(req.query.case_status),
    ].map((s) => s.toUpperCase());
    if (caseStatuses.length > 0) {
      const csSet = new Set(caseStatuses);
      tabItems = tabItems.filter((it) => csSet.has(it.case_status));
    }

    const execIds = [
      ...parseMultiParam(req.query.executive_ids),
      ...parseMultiParam(req.query.executive_id),
      ...parseMultiParam(req.query.previous_owner_id),
    ]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (execIds.length > 0) {
      const eSet = new Set(execIds);
      tabItems = tabItems.filter(
        (it) =>
          (it.current_owner_id !== null && eSet.has(it.current_owner_id)) ||
          (it.requested_by !== null && eSet.has(it.requested_by)) ||
          (it.previous_owner_id !== null && eSet.has(it.previous_owner_id))
      );
    }

    const reasons = [...parseMultiParam(req.query.reasons), ...parseMultiParam(req.query.reason), ...parseMultiParam(req.query.release_reason)];
    if (reasons.length > 0) {
      const rSet = new Set(reasons);
      tabItems = tabItems.filter((it) => it.release_reason !== null && rSet.has(it.release_reason));
    }

    if (req.query.pos_min !== undefined && req.query.pos_min !== '') {
      const min = Number(req.query.pos_min);
      if (Number.isFinite(min)) tabItems = tabItems.filter((it) => Number(it.principal_outstanding) >= min);
    }
    if (req.query.pos_max !== undefined && req.query.pos_max !== '') {
      const max = Number(req.query.pos_max);
      if (Number.isFinite(max)) tabItems = tabItems.filter((it) => Number(it.principal_outstanding) <= max);
    }

    const q = String(req.query.q ?? '').trim().toLowerCase();
    if (q) {
      tabItems = tabItems.filter(
        (it) =>
          it.agreement_id.toLowerCase().includes(q) ||
          it.customer_name.toLowerCase().includes(q) ||
          (maskPhoneNumber(it.mobile_number) ?? '').toLowerCase().includes(q) ||
          it.city.toLowerCase().includes(q) ||
          (it.current_owner_name ?? '').toLowerCase().includes(q) ||
          (it.requested_by_name ?? '').toLowerCase().includes(q) ||
          (it.previous_owner_name ?? '').toLowerCase().includes(q)
      );
    }

    if (tab === 'READY') {
      tabItems.sort(
        (a, b) =>
          (b.days_in_pool ?? 0) - (a.days_in_pool ?? 0) ||
          Number(b.principal_outstanding) - Number(a.principal_outstanding)
      );
    } else if (tab !== 'RELEASE') {
      tabItems.sort((a, b) => Number(b.principal_outstanding) - Number(a.principal_outstanding));
    }

    const total = tabItems.length;
    const totalPos = sumDecimalStrings(tabItems.map((it) => it.principal_outstanding));
    const offset = (page - 1) * perPage;
    const itemCaseIds = new Set(tabItems.map((it) => it.case_id));
    const filterSummary = computeFilterSummary(
      orgId,
      store.cases.filter((c) => itemCaseIds.has(c.id))
    );

    const releaseUniqueCases = Array.from(
      new Set(openRelAll.map((rr) => rr.case_id))
    )
      .map((cid) => store.cases.find((c) => c.id === cid))
      .filter((c): c is CaseRecord => Boolean(c));

    const facetsBuckets = Array.from(new Set(orgCases.map((c) => c.bucket))).sort();
    const facetsStates = Array.from(
      new Set(
        orgCases
          .map((c) => c.state ?? inferStateFromCity(c.city))
          .filter((s): s is string => Boolean(s && s.trim()))
      )
    ).sort((a, b) => a.localeCompare(b));
    const facetsCities = Array.from(new Set(orgCases.map((c) => c.city))).sort();
    const facetsExecutives = store.users
      .filter((u) => u.organization_id === orgId && u.role === 'EMPLOYEE' && u.status === 'ACTIVE')
      .map((u) => ({ id: u.id, full_name: u.full_name, employee_code: u.employee_code }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
    const facetsReasons = Array.from(
      new Set([
        ...store.releaseReasons.filter((r) => r.organization_id === orgId && r.is_active).map((r) => r.label),
        ...store.releaseRequests.filter((rr) => rr.organization_id === orgId).map((rr) => rr.reason_text),
      ])
    ).sort((a, b) => a.localeCompare(b));

    return sendOk(
      res,
      {
        tab,
        summary: {
          paid_count: paidAll.length,
          paid_pos: sumDecimalStrings(paidAll.map((c) => c.principal_outstanding)),
          hold_count: holdAll.length,
          hold_pos: sumDecimalStrings(holdAll.map((c) => c.principal_outstanding)),
          release_count: openRelAll.length,
          release_pos: sumDecimalStrings(releaseUniqueCases.map((c) => c.principal_outstanding)),
          ready_count: readyAll.length,
          ready_pos: sumDecimalStrings(readyAll.map((c) => c.principal_outstanding)),
          ready_today_count: readyTodayCases.length,
          ready_today_pos: sumDecimalStrings(readyTodayCases.map((c) => c.principal_outstanding)),
          ready_recent_7d_count: ready7dCases.length,
          ready_recent_7d_pos: sumDecimalStrings(ready7dCases.map((c) => c.principal_outstanding)),
          ready_recent_sources: readyRecentSources,
          no_work_count: noWorkAll.length,
          no_work_pos: sumDecimalStrings(noWorkAll.map((c) => c.principal_outstanding)),
        },
        facets: {
          buckets: facetsBuckets,
          states: facetsStates,
          cities: facetsCities,
          case_statuses: ['ACTIVE', 'RELEASE_REQUESTED', 'READY_TO_ASSIGN', 'UNASSIGNED', 'RESTRICTED', 'ALREADY_PAID'],
          executives: facetsExecutives,
          reasons: facetsReasons,
        },
        items: tabItems.slice(offset, offset + perPage),
      },
      { page, per_page: perPage, total, total_pos: totalPos, filter_summary: filterSummary }
    );
  });

  app.get('/api/v1/releases/:id', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const rr = store.releaseRequests.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', 'Release request not found.');
    if (auth.user.role !== 'MANAGEMENT' && rr.requested_by !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'You may only view your own release requests.');
    }

    const c = store.cases.find((ca) => ca.id === rr.case_id);
    const reqUser = store.users.find((u) => u.id === rr.requested_by);
    const decUser = rr.decision_by ? store.users.find((u) => u.id === rr.decision_by) : null;
    const ownerUser = c?.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
    const cl = store.clients.find((cli) => cli.id === rr.client_id);

    const ownershipHistory = store.ownershipHistory
      .filter((oh) => oh.case_id === rr.case_id)
      .sort((a, b) => b.assigned_at.localeCompare(a.assigned_at))
      .map((oh) => ({
        ...oh,
        owner_name: store.users.find((u) => u.id === oh.owner_id)?.full_name ?? 'User',
        owner_code: store.users.find((u) => u.id === oh.owner_id)?.employee_code ?? '',
      }));

    const feedbackHistory = store.feedback
      .filter((fb) => fb.case_id === rr.case_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 15)
      .map((fb) => ({
        ...fb,
        user_name: store.users.find((u) => u.id === fb.user_id)?.full_name ?? 'User',
        employee_code: store.users.find((u) => u.id === fb.user_id)?.employee_code ?? '',
      }));

    const events = store.releaseEvents
      .filter((ev) => ev.release_request_id === rr.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((ev) => ({
        ...ev,
        actor_name: store.users.find((u) => u.id === ev.actor_id)?.full_name ?? 'User',
        actor_code: store.users.find((u) => u.id === ev.actor_id)?.employee_code ?? '',
      }));

    const releaseCasePayments = store.paymentTransactions
      .filter((pt) => pt.case_id === rr.case_id && pt.organization_id === auth.organization.id)
      .filter((pt) => auth.user.role === 'MANAGEMENT' || pt.attributed_owner_id === auth.user.id)
      .sort((a, b) => (b.payment_ts ?? b.created_at).localeCompare(a.payment_ts ?? a.created_at))
      .slice(0, 15)
      .map(hydratePaymentTx);

    return sendOk(res, {
      request: {
        ...rr,
        agreement_id: c?.agreement_id ?? '',
        customer_name: c?.customer_name ?? '',
        mobile_number: maskPhoneNumber(c?.mobile_number) ?? '',
        city: c?.city ?? '',
        bucket: c?.bucket ?? '',
        principal_outstanding: c?.principal_outstanding ?? '0.00',
        emi_amount: c?.emi_amount ?? '0.00',
        approximate_foreclosure_amount: c?.approximate_foreclosure_amount ?? '0.00',
        case_status: c?.case_status ?? 'ACTIVE',
        settlement_status: c?.settlement_status ?? 'UNSETTLED',
        last_feedback_text: c?.last_feedback_text ?? null,
        last_feedback_at: c?.last_feedback_at ?? null,
        client_name: cl?.name ?? '',
        client_code: cl?.code ?? '',
        requested_by_name: reqUser?.full_name ?? 'User',
        requested_by_code: reqUser?.employee_code ?? '',
        current_owner_name: ownerUser?.full_name ?? null,
        current_owner_code: ownerUser?.employee_code ?? null,
        decision_by_name: decUser?.full_name ?? null,
      },
      ownership_history: ownershipHistory,
      feedback_history: feedbackHistory,
      payment_summary: {
        payments: releaseCasePayments,
        note:
          releaseCasePayments.length > 0
            ? `${releaseCasePayments.length} payment record(s) matched to this agreement.`
            : 'No verified payments recorded yet.',
      },
      events,
    });
  });

  app.post('/api/v1/releases', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/releases:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const rawIds = Array.isArray(req.body?.case_ids)
      ? req.body.case_ids
      : req.body?.case_id
        ? [req.body.case_id]
        : [];
    const caseIds = Array.from(new Set(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)));
    const reasonId = req.body?.release_reason_id ? Number(req.body.release_reason_id) : null;
    let reasonText = String(req.body?.reason_text ?? '').trim();
    const remarks = String(req.body?.remarks ?? '').trim();
    const lastFeedback = String(req.body?.last_action_feedback ?? '').trim();

    const fields: Record<string, string> = {};
    if (caseIds.length === 0) fields.case_ids = 'Select at least one active case.';
    if (!reasonId && !reasonText) fields.release_reason = 'Release reason is mandatory.';
    if (!remarks) fields.remarks = 'Remarks are mandatory.';
    if (!lastFeedback) fields.last_action_feedback = 'Last action / feedback is mandatory.';
    if (Object.keys(fields).length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Please complete all mandatory release request fields.', fields);
    }

    if (reasonId) {
      const rRow = store.releaseReasons.find(
        (r) => r.id === reasonId && r.organization_id === auth.organization.id && r.is_active
      );
      if (!rRow) return sendError(res, 422, 'INVALID_RELEASE_REASON', 'Selected release reason is invalid or inactive.');
      reasonText = rRow.label;
    }

    const targetCases: CaseRecord[] = [];
    for (const cid of caseIds) {
      const c = store.cases.find((ca) => ca.id === cid && ca.organization_id === auth.organization.id);
      if (!c) return sendError(res, 404, 'CASE_NOT_FOUND', `Case #${cid} was not found.`);
      if (!auth.authorizedClientIds.includes(c.client_id)) {
        return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', `You do not have client access for Agreement ${c.agreement_id}.`);
      }
      if (c.current_owner_id !== auth.user.id) {
        return sendError(res, 403, 'NOT_CASE_OWNER', `Agreement ${c.agreement_id} is not currently assigned to you.`);
      }
      if (c.case_status !== 'ACTIVE') {
        return sendError(res, 409, 'INVALID_CASE_STATE', `Agreement ${c.agreement_id} must be ACTIVE to request release (current: ${c.case_status}).`);
      }
      if (c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED') {
        return sendError(res, 409, 'CASE_LOCKED_OR_SETTLED', `Agreement ${c.agreement_id} is locked or settled.`);
      }
      const inTransfer = store.transferItems.some((ti) => {
        if (ti.case_id !== c.id) return false;
        const tr = store.transferRequests.find((t) => t.id === ti.transfer_request_id);
        return tr && (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');
      });
      if (inTransfer) {
        return sendError(res, 409, 'CASE_IN_PENDING_TRANSFER', `Agreement ${c.agreement_id} already has an active pending transfer request.`);
      }
      targetCases.push(c);
    }

    const ts = nowIso();
    const createdIds: number[] = [];
    for (const c of targetCases) {
      const rrId = store.nextReleaseRequestId++;
      store.releaseRequests.push({
        id: rrId,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        requested_by: auth.user.id,
        current_owner_id: c.current_owner_id!,
        release_reason_id: reasonId,
        reason_text: reasonText,
        remarks,
        last_action_feedback: lastFeedback,
        status: 'PENDING',
        clarification_message: null,
        clarification_reply: null,
        decision_by: null,
        decision_reason: null,
        submitted_at: ts,
        decided_at: null,
        created_at: ts,
        updated_at: ts,
      });
      store.releaseEvents.push({
        id: store.nextReleaseEventId++,
        release_request_id: rrId,
        organization_id: auth.organization.id,
        actor_id: auth.user.id,
        event_type: 'SUBMITTED',
        message: `${reasonText} — ${remarks}`,
        created_at: ts,
      });
      c.case_status = 'RELEASE_REQUESTED';
      c.row_version++;
      c.updated_at = ts;
      createdIds.push(rrId);

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: c.client_id,
        user_id: auth.user.id,
        role_code: auth.user.role,
        action: 'RELEASE_REQUEST_SUBMITTED',
        entity_type: 'release_request',
        entity_id: String(rrId),
        before_json: { case_id: c.id, case_status: 'ACTIVE' },
        after_json: { case_id: c.id, case_status: 'RELEASE_REQUESTED', reason: reasonText },
      });
    }

    if (createdIds.length > 0) {
      const sampleAgreements = targetCases
        .slice(0, 3)
        .map((tc) => tc.agreement_id)
        .join(', ');
      notifyManagementUsers({
        organization_id: auth.organization.id,
        exclude_user_id: auth.user.id,
        type: 'RELEASE_REQUEST_SUBMITTED',
        title: `${createdIds.length} Release Request(s) from ${auth.user.full_name}`,
        message: `${sampleAgreements}${targetCases.length > 3 ? ` +${targetCases.length - 3} more` : ''} · Reason: ${reasonText}`,
        entity_type: 'release_request',
        entity_id: String(createdIds[0]),
        route: '/releases?tab=release',
      });
    }

    const responseBody = { ok: true, data: { created_ids: createdIds, count: createdIds.length } };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/releases:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 201,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(201).json(responseBody);
  });

  app.post('/api/v1/releases/bulk-approve', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/releases/bulk-approve:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const rawIds = Array.isArray(req.body?.request_ids) ? req.body.request_ids : [];
    const reqIds: number[] = Array.from(
      new Set<number>(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
    );
    if (reqIds.length === 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Select at least one release request to approve.');

    // Validate all before mutating any (atomic guarantee)
    for (const rid of reqIds) {
      const rr = store.releaseRequests.find((r) => r.id === rid && r.organization_id === auth.organization.id);
      if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', `Release request #${rid} not found.`);
      if (rr.requested_by === auth.user.id) return sendError(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Management cannot approve their own release request.');
      if (rr.status !== 'PENDING' && rr.status !== 'NEEDS_CLARIFICATION') {
        return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Release request #${rid} cannot be approved from status ${rr.status}.`);
      }
      const c = store.cases.find((ca) => ca.id === rr.case_id);
      if (!c || c.case_status !== 'RELEASE_REQUESTED' || c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED') {
        return sendError(res, 409, 'CASE_STATE_CONFLICT', `Case for release request #${rid} is no longer eligible.`);
      }
    }

    const reason = String(req.body?.decision_reason ?? 'Bulk approved by management.').trim();
    const items = [];
    for (const rid of reqIds) {
      const out = approveReleaseInMemory(res, auth, rid, reason, true);
      if ('result' in out && out.result) items.push(out.result);
    }

    if (items.length > 0) {
      const totalPos = sumDecimalStrings(items.map((it) => String(it?.principal_outstanding ?? '0.00')));
      notifyManagementUsers({
        organization_id: auth.organization.id,
        type: 'READY_POOL_ENTRY',
        title: `${items.length} case(s) moved to Ready-to-Assign`,
        message: `${auth.user.full_name} approved ${items.length} release(s) (POS ₹${totalPos}) into Ready Pool.`,
        entity_type: 'ready_pool',
        entity_id: String(items.length),
        route: '/releases?tab=ready',
      });
    }

    const responseBody = { ok: true, data: { approved_count: items.length, items } };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/releases/bulk-approve:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.post('/api/v1/releases/:id/approve', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reason = String(req.body?.decision_reason ?? '').trim() || null;
    const out = approveReleaseInMemory(res, auth, id, reason);
    if ('error' in out && out.error) {
      const [status, code, msg] = out.error;
      return sendError(res, status, code, msg);
    }
    return sendOk(res, out.result);
  });

  app.post('/api/v1/releases/:id/reject', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Rejection reason is mandatory.', {
        reason: 'Enter a clear reason for rejecting this release request.',
      });
    }
    const rr = store.releaseRequests.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', 'Release request not found.');
    if (rr.requested_by === auth.user.id) {
      return sendError(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Management cannot reject their own release request.');
    }
    if (rr.status !== 'PENDING' && rr.status !== 'NEEDS_CLARIFICATION') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Cannot reject release request from status ${rr.status}.`);
    }

    const ts = nowIso();
    const prevStatus = rr.status;
    const c = store.cases.find((ca) => ca.id === rr.case_id && ca.organization_id === auth.organization.id);
    if (c) {
      c.case_status = 'ACTIVE';
      c.row_version++;
      c.updated_at = ts;
    }

    rr.status = 'REJECTED';
    rr.decision_by = auth.user.id;
    rr.decision_reason = reason;
    rr.decided_at = ts;
    rr.updated_at = ts;

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rr.id,
      organization_id: auth.organization.id,
      actor_id: auth.user.id,
      event_type: 'REJECTED',
      message: reason,
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: rr.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_REQUEST_REJECTED',
      entity_type: 'release_request',
      entity_id: String(rr.id),
      before_json: { status: prevStatus, case_status: 'RELEASE_REQUESTED' },
      after_json: { status: 'REJECTED', case_status: 'ACTIVE', reason },
    });

    pushNotification({
      organization_id: auth.organization.id,
      user_id: rr.requested_by,
      type: 'RELEASE_REJECTED',
      title: `Release Rejected: ${c?.agreement_id ?? `Request #${rr.id}`}`,
      message: `Management rejected release request: ${reason}`,
      entity_type: 'release_request',
      entity_id: String(rr.id),
      route: '/releases',
    });

    return sendOk(res, { id: rr.id, status: 'REJECTED' });
  });

  app.post('/api/v1/releases/:id/clarify', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const message = String(req.body?.message ?? '').trim();
    if (!message) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Clarification message is required.', {
        message: 'Specify what clarification the executive needs to provide.',
      });
    }
    const rr = store.releaseRequests.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', 'Release request not found.');
    if (rr.status !== 'PENDING' && rr.status !== 'NEEDS_CLARIFICATION') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Cannot request clarification from status ${rr.status}.`);
    }

    const ts = nowIso();
    const prevStatus = rr.status;
    rr.status = 'NEEDS_CLARIFICATION';
    rr.clarification_message = message;
    rr.updated_at = ts;

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rr.id,
      organization_id: auth.organization.id,
      actor_id: auth.user.id,
      event_type: 'CLARIFICATION_REQUESTED',
      message,
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: rr.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_CLARIFICATION_REQUESTED',
      entity_type: 'release_request',
      entity_id: String(rr.id),
      before_json: { status: prevStatus },
      after_json: { status: 'NEEDS_CLARIFICATION', clarification_message: message },
    });

    const cRef = store.cases.find((ca) => ca.id === rr.case_id);
    pushNotification({
      organization_id: auth.organization.id,
      user_id: rr.requested_by,
      type: 'RELEASE_CLARIFICATION',
      title: `Clarification Requested: ${cRef?.agreement_id ?? `Request #${rr.id}`}`,
      message,
      entity_type: 'release_request',
      entity_id: String(rr.id),
      route: '/releases',
    });

    return sendOk(res, { id: rr.id, status: 'NEEDS_CLARIFICATION' });
  });

  app.post('/api/v1/releases/:id/reply', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reply = String(req.body?.reply ?? '').trim();
    if (!reply) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Clarification reply is mandatory.', {
        reply: 'Provide your clarification response.',
      });
    }
    const rr = store.releaseRequests.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', 'Release request not found.');
    if (rr.requested_by !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'Only the requesting employee may reply to this clarification.');
    }
    if (rr.status !== 'NEEDS_CLARIFICATION') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', 'This release request is not awaiting clarification.');
    }

    const ts = nowIso();
    rr.status = 'PENDING';
    rr.clarification_reply = reply;
    rr.updated_at = ts;

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rr.id,
      organization_id: auth.organization.id,
      actor_id: auth.user.id,
      event_type: 'CLARIFICATION_REPLIED',
      message: reply,
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: rr.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_CLARIFICATION_REPLIED',
      entity_type: 'release_request',
      entity_id: String(rr.id),
      before_json: { status: 'NEEDS_CLARIFICATION' },
      after_json: { status: 'PENDING', clarification_reply: reply },
    });

    const cRef = store.cases.find((ca) => ca.id === rr.case_id);
    notifyManagementUsers({
      organization_id: auth.organization.id,
      exclude_user_id: auth.user.id,
      type: 'RELEASE_CLARIFICATION_REPLIED',
      title: `Clarification Reply: ${cRef?.agreement_id ?? `Request #${rr.id}`}`,
      message: `${auth.user.full_name} replied: ${reply}`,
      entity_type: 'release_request',
      entity_id: String(rr.id),
      route: '/releases?tab=release',
    });

    return sendOk(res, { id: rr.id, status: 'PENDING' });
  });

  app.post('/api/v1/releases/:id/withdraw', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const rr = store.releaseRequests.find((r) => r.id === id && r.organization_id === auth.organization.id);
    if (!rr) return sendError(res, 404, 'RELEASE_NOT_FOUND', 'Release request not found.');
    if (rr.requested_by !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'Only the requesting employee may withdraw this release request.');
    }
    if (rr.status !== 'PENDING' && rr.status !== 'NEEDS_CLARIFICATION') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Cannot withdraw release request from status ${rr.status}.`);
    }

    const ts = nowIso();
    const prevStatus = rr.status;
    const c = store.cases.find((ca) => ca.id === rr.case_id && ca.organization_id === auth.organization.id);
    if (c) {
      c.case_status = 'ACTIVE';
      c.row_version++;
      c.updated_at = ts;
    }
    rr.status = 'WITHDRAWN';
    rr.decided_at = ts;
    rr.updated_at = ts;

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rr.id,
      organization_id: auth.organization.id,
      actor_id: auth.user.id,
      event_type: 'WITHDRAWN',
      message: 'Withdrawn by requesting executive.',
      created_at: ts,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: rr.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'RELEASE_REQUEST_WITHDRAWN',
      entity_type: 'release_request',
      entity_id: String(rr.id),
      before_json: { status: prevStatus, case_status: 'RELEASE_REQUESTED' },
      after_json: { status: 'WITHDRAWN', case_status: 'ACTIVE' },
    });
    return sendOk(res, { id: rr.id, status: 'WITHDRAWN' });
  });

  app.get('/api/v1/ready-to-assign', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));

    const eligibleCases = store.cases.filter((c) => {
      if (c.organization_id !== auth.organization.id) return false;
      if (c.case_status !== 'READY_TO_ASSIGN') return false;
      if (c.is_locked || c.current_owner_id !== null || c.settlement_status === 'CONFIRMED_SETTLED') return false;
      const hasOpenOh = store.ownershipHistory.some((oh) => oh.case_id === c.id && oh.released_at === null);
      if (hasOpenOh) return false;
      const hasOpenRel = store.releaseRequests.some(
        (rr) => rr.case_id === c.id && (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
      );
      if (hasOpenRel) return false;
      return true;
    });

    let rows = eligibleCases.map((c) => {
      const cl = store.clients.find((cli) => cli.id === c.client_id);
      const closedOvs = store.ownershipHistory
        .filter((oh) => oh.case_id === c.id && oh.released_at !== null)
        .sort((a, b) => (b.released_at ?? '').localeCompare(a.released_at ?? ''));
      const lastOh = closedOvs[0] ?? null;
      const prevOwner = lastOh ? store.users.find((u) => u.id === lastOh.owner_id) : null;
      const approvedRels = store.releaseRequests
        .filter((rr) => rr.case_id === c.id && rr.status === 'APPROVED')
        .sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''));
      const lastRel = approvedRels[0] ?? null;
      const approvedAt = lastRel?.decided_at ?? lastOh?.released_at ?? c.updated_at;
      const daysInPool = Math.max(0, Math.floor((Date.now() - Date.parse(approvedAt)) / 86400000));

      return {
        id: c.id,
        agreement_id: c.agreement_id,
        client_id: c.client_id,
        client_name: cl?.name ?? '',
        client_code: cl?.code ?? '',
        customer_name: c.customer_name,
        city: c.city,
        state: c.state ?? inferStateFromCity(c.city),
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        emi_amount: c.emi_amount,
        previous_owner_id: lastOh?.owner_id ?? null,
        previous_owner_name: prevOwner?.full_name ?? null,
        previous_owner_code: prevOwner?.employee_code ?? null,
        previous_assigned_at: lastOh?.assigned_at ?? null,
        release_reason: lastRel?.reason_text ?? 'Deactivation / Pool Release',
        release_approved_at: approvedAt,
        days_in_pool: daysInPool,
      };
    });

    const clientIds = [...parseMultiParam(req.query.client_ids), ...parseMultiParam(req.query.client_id)]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (clientIds.length > 0) {
      const cSet = new Set(clientIds);
      rows = rows.filter((r) => cSet.has(r.client_id));
    }
    const cities = [...parseMultiParam(req.query.cities), ...parseMultiParam(req.query.city)];
    if (cities.length > 0) {
      const ciSet = new Set(cities);
      rows = rows.filter((r) => ciSet.has(r.city));
    }
    const states = [...parseMultiParam(req.query.states), ...parseMultiParam(req.query.state)].map((s) =>
      s.toLowerCase()
    );
    if (states.length > 0) {
      const stSet = new Set(states);
      rows = rows.filter((r) => stSet.has((r.state ?? '').toLowerCase()));
    }
    const buckets = [...parseMultiParam(req.query.buckets), ...parseMultiParam(req.query.bucket)];
    if (buckets.length > 0) {
      const bSet = new Set(buckets);
      rows = rows.filter((r) => bSet.has(r.bucket));
    }
    if (req.query.pos_min !== undefined && req.query.pos_min !== '') {
      const min = Number(req.query.pos_min);
      if (Number.isFinite(min)) rows = rows.filter((r) => Number(r.principal_outstanding) >= min);
    }
    if (req.query.pos_max !== undefined && req.query.pos_max !== '') {
      const max = Number(req.query.pos_max);
      if (Number.isFinite(max)) rows = rows.filter((r) => Number(r.principal_outstanding) <= max);
    }
    const prevOwnerIds = [
      ...parseMultiParam(req.query.executive_ids),
      ...parseMultiParam(req.query.previous_owner_id),
    ]
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    if (prevOwnerIds.length > 0) {
      const pSet = new Set(prevOwnerIds);
      rows = rows.filter((r) => r.previous_owner_id !== null && pSet.has(r.previous_owner_id));
    }
    const relReasons = [
      ...parseMultiParam(req.query.reasons),
      ...parseMultiParam(req.query.release_reason),
    ];
    if (relReasons.length > 0) {
      const rSet = new Set(relReasons);
      rows = rows.filter((r) => rSet.has(r.release_reason));
    }
    const relFrom = String(req.query.released_from ?? '').trim();
    if (relFrom) {
      const ms = Date.parse(`${relFrom}T00:00:00.000Z`);
      if (Number.isFinite(ms)) rows = rows.filter((r) => Date.parse(r.release_approved_at) >= ms);
    }
    const relTo = String(req.query.released_to ?? '').trim();
    if (relTo) {
      const ms = Date.parse(`${relTo}T23:59:59.999Z`);
      if (Number.isFinite(ms)) rows = rows.filter((r) => Date.parse(r.release_approved_at) <= ms);
    }
    const q = String(req.query.q ?? '').trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.agreement_id.toLowerCase().includes(q) ||
          r.customer_name.toLowerCase().includes(q) ||
          (r.previous_owner_name ?? '').toLowerCase().includes(q)
      );
    }

    rows.sort((a, b) => b.days_in_pool - a.days_in_pool || Number(b.principal_outstanding) - Number(a.principal_outstanding));
    const total = rows.length;
    const totalPos = sumDecimalStrings(rows.map((r) => r.principal_outstanding));
    const offset = (page - 1) * perPage;
    return sendOk(res, rows.slice(offset, offset + perPage), {
      page,
      per_page: perPage,
      total,
      total_pos: totalPos,
    });
  });

  app.get('/api/v1/transfers/recipients', requireAuth(false), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    const rows = store.users
      .filter(
        (u) =>
          u.organization_id === auth.organization.id &&
          u.status === 'ACTIVE' &&
          u.role === 'EMPLOYEE' &&
          u.id !== auth.user.id
      )
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
      .map((u) => ({
        id: u.id,
        employee_code: u.employee_code,
        full_name: u.full_name,
        city: u.city,
        role: u.role,
        authorized_client_ids: u.authorized_client_ids,
      }));
    return sendOk(res, rows);
  });

  app.get('/api/v1/transfers', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 50) || 50));
    const scope = String(req.query.scope ?? (auth.user.role === 'MANAGEMENT' ? 'all' : 'incoming')).toLowerCase();
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const caseId = Number(req.query.case_id ?? 0);

    let list = store.transferRequests.filter((tr) => tr.organization_id === auth.organization.id);
    if (auth.user.role !== 'MANAGEMENT') {
      if (scope === 'incoming') {
        list = list.filter((tr) => tr.receiving_user_id === auth.user.id);
      } else if (scope === 'outgoing') {
        list = list.filter((tr) => tr.requesting_user_id === auth.user.id);
      } else {
        list = list.filter((tr) => tr.receiving_user_id === auth.user.id || tr.requesting_user_id === auth.user.id);
      }
    } else {
      if (scope === 'incoming') list = list.filter((tr) => tr.receiving_user_id === auth.user.id);
      else if (scope === 'outgoing') list = list.filter((tr) => tr.requesting_user_id === auth.user.id);
    }

    if (status) list = list.filter((tr) => tr.status === status);
    if (caseId > 0) {
      const trIds = new Set(store.transferItems.filter((it) => it.case_id === caseId).map((it) => it.transfer_request_id));
      list = list.filter((tr) => trIds.has(tr.id));
    }

    const sorted = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(hydrateTransferRequest);
    const total = sorted.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, sorted.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.post('/api/v1/transfers', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/transfers:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const receivingUserId = Number(req.body?.receiving_user_id ?? 0);
    const reason = String(req.body?.reason ?? '').trim();
    const rawIds = Array.isArray(req.body?.case_ids) ? req.body.case_ids : [];
    const caseIds = Array.from(new Set(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)));

    const fields: Record<string, string> = {};
    if (receivingUserId <= 0 || receivingUserId === auth.user.id) fields.receiving_user_id = 'Select a valid receiving colleague.';
    if (caseIds.length === 0) fields.case_ids = 'Select at least one active case to transfer.';
    if (!reason) fields.reason = 'Transfer reason is mandatory.';
    if (Object.keys(fields).length > 0) return sendError(res, 422, 'VALIDATION_ERROR', 'Please complete all transfer details.', fields);

    const recipient = store.users.find(
      (u) => u.id === receivingUserId && u.organization_id === auth.organization.id && u.status === 'ACTIVE' && u.role === 'EMPLOYEE'
    );
    if (!recipient) return sendError(res, 422, 'INVALID_RECIPIENT', 'Receiving employee must be an ACTIVE EMPLOYEE in your organization.');

    const selectedCases: CaseRecord[] = [];
    const involvedClientIds = new Set<number>();
    for (const cid of caseIds) {
      const c = store.cases.find((ca) => ca.id === cid && ca.organization_id === auth.organization.id);
      if (!c) return sendError(res, 404, 'CASE_NOT_FOUND', `Case #${cid} was not found.`);
      if (c.current_owner_id !== auth.user.id) {
        return sendError(res, 403, 'NOT_CASE_OWNER', `Agreement ${c.agreement_id} is not assigned to you.`);
      }
      if (c.case_status !== 'ACTIVE' || c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED') {
        return sendError(res, 409, 'CASE_INELIGIBLE_FOR_TRANSFER', `Agreement ${c.agreement_id} is locked, settled, or not ACTIVE.`);
      }
      if (!recipient.authorized_client_ids.includes(c.client_id)) {
        return sendError(
          res,
          422,
          'RECIPIENT_CLIENT_UNAUTHORIZED',
          `Receiving employee ${recipient.full_name} does not have client authorization for Agreement ${c.agreement_id}.`
        );
      }
      selectedCases.push(c);
      involvedClientIds.add(c.client_id);
    }

    const requiresMgmt = Array.from(involvedClientIds).some(
      (cid) => store.clients.find((cl) => cl.id === cid)?.transfer_requires_management_approval === true
    );

    const ts = nowIso();
    const trId = store.nextTransferRequestId++;
    store.transferRequests.push({
      id: trId,
      organization_id: auth.organization.id,
      requesting_user_id: auth.user.id,
      receiving_user_id: receivingUserId,
      reason,
      status: 'PENDING_RECIPIENT',
      requires_management_approval: requiresMgmt,
      recipient_decision_reason: null,
      recipient_decided_at: null,
      management_decision_by: null,
      management_decision_reason: null,
      management_decided_at: null,
      final_ownership_at: null,
      created_at: ts,
      updated_at: ts,
    });

    for (const c of selectedCases) {
      store.transferItems.push({
        id: store.nextTransferItemId++,
        transfer_request_id: trId,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        case_row_version: c.row_version,
        item_status: 'PENDING',
        ineligible_reason: null,
        created_at: ts,
      });
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'TRANSFER_REQUEST_CREATED',
      entity_type: 'transfer_request',
      entity_id: String(trId),
      before_json: null,
      after_json: {
        receiving_user_id: receivingUserId,
        case_count: selectedCases.length,
        requires_management_approval: requiresMgmt,
      },
    });

    pushNotification({
      organization_id: auth.organization.id,
      user_id: receivingUserId,
      type: 'TRANSFER_REQUEST_INCOMING',
      title: `New Peer Transfer #${trId} (${selectedCases.length} Cases)`,
      message: `${auth.user.full_name} wants to transfer ${selectedCases.length} case(s) to you. Review and Accept/Reject on Transfers page.`,
      entity_type: 'transfer_request',
      entity_id: String(trId),
      route: '/transfers',
    });

    const responseBody = {
      ok: true,
      data: {
        id: trId,
        status: 'PENDING_RECIPIENT',
        requires_management_approval: requiresMgmt,
        cases_count: selectedCases.length,
      },
    };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/transfers:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 201,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(201).json(responseBody);
  });

  app.post('/api/v1/transfers/:id/accept', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reason = String(req.body?.reason ?? 'Accepted by receiving executive.').trim();
    const tr = store.transferRequests.find((t) => t.id === id && t.organization_id === auth.organization.id);
    if (!tr) return sendError(res, 404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
    if (tr.receiving_user_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'Only the designated receiving employee can accept this transfer.');
    }
    if (tr.status !== 'PENDING_RECIPIENT') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Transfer request is in status ${tr.status}.`);
    }

    const ts = nowIso();
    if (tr.requires_management_approval) {
      tr.status = 'PENDING_MANAGEMENT';
      tr.recipient_decision_reason = reason;
      tr.recipient_decided_at = ts;
      tr.updated_at = ts;

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: null,
        user_id: auth.user.id,
        role_code: auth.user.role,
        action: 'TRANSFER_RECIPIENT_ACCEPTED_PENDING_MGMT',
        entity_type: 'transfer_request',
        entity_id: String(tr.id),
        before_json: { status: 'PENDING_RECIPIENT' },
        after_json: { status: 'PENDING_MANAGEMENT' },
      });
      pushNotification({
        organization_id: auth.organization.id,
        user_id: tr.requesting_user_id,
        type: 'TRANSFER_PENDING_MGMT',
        title: `Transfer #${tr.id} Accepted — Awaiting Mgmt Approval`,
        message: `${auth.user.full_name} accepted your transfer request. Pending Management sign-off.`,
        entity_type: 'transfer_request',
        entity_id: String(tr.id),
        route: '/transfers',
      });
      notifyManagementUsers({
        organization_id: auth.organization.id,
        type: 'TRANSFER_APPROVAL_NEEDED',
        title: `Peer Transfer #${tr.id} Needs Sign-Off`,
        message: `${auth.user.full_name} accepted a transfer from ${store.users.find((u) => u.id === tr.requesting_user_id)?.full_name ?? 'Executive'}. Approve to move ownership.`,
        entity_type: 'transfer_request',
        entity_id: String(tr.id),
        route: '/transfers',
      });
      return sendOk(res, { id: tr.id, status: 'PENDING_MANAGEMENT' });
    }

    const exec = executeAtomicBatchTransferInMemory(auth, tr);
    if (!exec.ok) {
      return sendError(
        res,
        409,
        'TRANSFER_ITEMS_INELIGIBLE',
        'Atomic batch transfer failed because one or more cases are no longer eligible. Resubmit without the listed agreements.',
        { ineligible_agreements: exec.ineligible.join(', ') }
      );
    }

    tr.status = 'ACCEPTED';
    tr.recipient_decision_reason = reason;
    tr.recipient_decided_at = ts;
    tr.final_ownership_at = ts;
    tr.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'TRANSFER_ACCEPTED_OWNERSHIP_MOVED',
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      before_json: { status: 'PENDING_RECIPIENT', owner_id: tr.requesting_user_id },
      after_json: { status: 'ACCEPTED', owner_id: tr.receiving_user_id, case_ids: exec.caseIds },
    });
    pushNotification({
      organization_id: auth.organization.id,
      user_id: tr.requesting_user_id,
      type: 'TRANSFER_ACCEPTED',
      title: `Transfer #${tr.id} Completed (${exec.caseIds.length} Cases)`,
      message: `${auth.user.full_name} accepted your peer transfer. Ownership moved immediately.`,
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      route: '/transfers',
    });
    return sendOk(res, { id: tr.id, status: 'ACCEPTED', transferred_count: exec.caseIds.length });
  });

  app.post('/api/v1/transfers/:id/approve', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reason = String(req.body?.reason ?? 'Approved by management.').trim();
    const tr = store.transferRequests.find((t) => t.id === id && t.organization_id === auth.organization.id);
    if (!tr) return sendError(res, 404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
    if (tr.status !== 'PENDING_MANAGEMENT') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Transfer request must be PENDING_MANAGEMENT (current: ${tr.status}).`);
    }

    const exec = executeAtomicBatchTransferInMemory(auth, tr);
    if (!exec.ok) {
      return sendError(
        res,
        409,
        'TRANSFER_ITEMS_INELIGIBLE',
        'Atomic batch transfer failed because one or more cases are no longer eligible. Resubmit without the listed agreements.',
        { ineligible_agreements: exec.ineligible.join(', ') }
      );
    }

    const ts = nowIso();
    tr.status = 'APPROVED';
    tr.management_decision_by = auth.user.id;
    tr.management_decision_reason = reason;
    tr.management_decided_at = ts;
    tr.final_ownership_at = ts;
    tr.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'TRANSFER_MANAGEMENT_APPROVED',
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      before_json: { status: 'PENDING_MANAGEMENT', owner_id: tr.requesting_user_id },
      after_json: { status: 'APPROVED', owner_id: tr.receiving_user_id, case_ids: exec.caseIds },
    });
    for (const targetUid of Array.from(new Set([tr.requesting_user_id, tr.receiving_user_id]))) {
      pushNotification({
        organization_id: auth.organization.id,
        user_id: targetUid,
        type: 'TRANSFER_APPROVED',
        title: `Transfer #${tr.id} Approved by Management`,
        message: `${auth.user.full_name} approved Transfer #${tr.id} (${exec.caseIds.length} cases). Ownership updated.`,
        entity_type: 'transfer_request',
        entity_id: String(tr.id),
        route: '/transfers',
      });
    }
    return sendOk(res, { id: tr.id, status: 'APPROVED', transferred_count: exec.caseIds.length });
  });

  app.post('/api/v1/transfers/:id/reject', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Rejection reason is mandatory.', {
        reason: 'Enter a clear reason for rejecting this transfer.',
      });
    }
    const tr = store.transferRequests.find((t) => t.id === id && t.organization_id === auth.organization.id);
    if (!tr) return sendError(res, 404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');

    const prevStatus = tr.status;
    const ts = nowIso();
    if (tr.status === 'PENDING_RECIPIENT') {
      if (tr.receiving_user_id !== auth.user.id && auth.user.role !== 'MANAGEMENT') {
        return sendError(res, 403, 'FORBIDDEN_ROLE', 'Only the recipient or management may reject this transfer.');
      }
      tr.recipient_decision_reason = reason;
      tr.recipient_decided_at = ts;
    } else if (tr.status === 'PENDING_MANAGEMENT') {
      if (auth.user.role !== 'MANAGEMENT') {
        return sendError(res, 403, 'FORBIDDEN_ROLE', 'Management authorization required.');
      }
      tr.management_decision_by = auth.user.id;
      tr.management_decision_reason = reason;
      tr.management_decided_at = ts;
    } else {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Cannot reject transfer from status ${tr.status}.`);
    }

    tr.status = 'REJECTED';
    tr.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'TRANSFER_REJECTED',
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      before_json: { status: prevStatus },
      after_json: { status: 'REJECTED', reason },
    });
    for (const targetUid of Array.from(new Set([tr.requesting_user_id, tr.receiving_user_id]))) {
      if (targetUid === auth.user.id) continue;
      pushNotification({
        organization_id: auth.organization.id,
        user_id: targetUid,
        type: 'TRANSFER_REJECTED',
        title: `Transfer #${tr.id} Rejected`,
        message: `${auth.user.full_name} rejected Transfer #${tr.id}. Reason: ${reason}`,
        entity_type: 'transfer_request',
        entity_id: String(tr.id),
        route: '/transfers',
      });
    }
    return sendOk(res, { id: tr.id, status: 'REJECTED' });
  });

  app.post('/api/v1/transfers/:id/cancel', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const id = Number(req.params.id);
    const tr = store.transferRequests.find((t) => t.id === id && t.organization_id === auth.organization.id);
    if (!tr) return sendError(res, 404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
    if (tr.requesting_user_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'Only the requesting employee may cancel this transfer.');
    }
    if (tr.status !== 'PENDING_RECIPIENT' && tr.status !== 'PENDING_MANAGEMENT') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', `Cannot cancel transfer from status ${tr.status}.`);
    }

    const prevStatus = tr.status;
    tr.status = 'CANCELLED';
    tr.updated_at = nowIso();
    for (const it of store.transferItems) {
      if (it.transfer_request_id === tr.id) it.item_status = 'CANCELLED';
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'TRANSFER_CANCELLED',
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      before_json: { status: prevStatus },
      after_json: { status: 'CANCELLED' },
    });
    pushNotification({
      organization_id: auth.organization.id,
      user_id: tr.receiving_user_id,
      type: 'TRANSFER_CANCELLED',
      title: `Transfer #${tr.id} Withdrawn`,
      message: `${auth.user.full_name} cancelled Transfer #${tr.id}.`,
      entity_type: 'transfer_request',
      entity_id: String(tr.id),
      route: '/transfers',
    });
    return sendOk(res, { id: tr.id, status: 'CANCELLED' });
  });

  app.post('/api/v1/transfers/direct-reassign', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    if (idemHeader) {
      const existing = store.idempotencyStore.get(`${auth.organization.id}:POST /api/v1/transfers/direct-reassign:${idemHeader}`);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const targetUserId = Number(req.body?.target_user_id ?? 0);
    const reason = String(req.body?.reason ?? '').trim();
    const rawIds = Array.isArray(req.body?.case_ids) ? req.body.case_ids : [];
    const caseIds = Array.from(new Set(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)));
    if (targetUserId <= 0 || caseIds.length === 0 || !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Target executive, case_ids, and reason are required.');
    }

    const targetUser = store.users.find(
      (u) =>
        u.id === targetUserId &&
        u.organization_id === auth.organization.id &&
        u.status === 'ACTIVE' &&
        (u.role === 'EMPLOYEE' || u.role === 'MANAGEMENT')
    );
    if (!targetUser) return sendError(res, 422, 'INVALID_TARGET_EXECUTIVE', 'Target owner must be an active employee or management user.');

    const selectedCases: CaseRecord[] = [];
    for (const cid of caseIds) {
      const c = store.cases.find((ca) => ca.id === cid && ca.organization_id === auth.organization.id);
      if (!c) return sendError(res, 404, 'CASE_NOT_FOUND', `Case #${cid} was not found.`);
      if (!targetUser.authorized_client_ids.includes(c.client_id)) {
        return sendError(
          res,
          403,
          'RECIPIENT_CLIENT_UNAUTHORIZED',
          `Target executive lacks permission for client on agreement ${c.agreement_id}.`
        );
      }
      if (c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED' || c.case_status === 'RELEASE_REQUESTED') {
        return sendError(res, 409, 'CASE_INELIGIBLE', `Agreement ${c.agreement_id} is locked, settled, or pending release.`);
      }
      selectedCases.push(c);
    }

    const ts = nowIso();
    const trId = store.nextTransferRequestId++;
    store.transferRequests.push({
      id: trId,
      organization_id: auth.organization.id,
      requesting_user_id: auth.user.id,
      receiving_user_id: targetUserId,
      request_kind: 'MANAGEMENT_DIRECT_REASSIGN',
      reason,
      status: 'APPROVED',
      requires_management_approval: false,
      recipient_decision_reason: null,
      recipient_decided_at: null,
      management_decision_by: auth.user.id,
      management_decision_reason: reason,
      management_decided_at: ts,
      final_ownership_at: ts,
      created_at: ts,
      updated_at: ts,
    });

    for (const c of selectedCases) {
      const prevOwner = c.current_owner_id;
      const prevStatus = c.case_status;
      const openOh = store.ownershipHistory.find((oh) => oh.case_id === c.id && oh.released_at === null);
      if (openOh) openOh.released_at = ts;

      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        owner_id: targetUserId,
        assigned_at: ts,
        released_at: null,
        assignment_type: 'MANAGEMENT_REASSIGN',
        assigned_by: auth.user.id,
        assignment_batch_id: null,
        transfer_reference: trId,
        release_reference: null,
      });

      store.transferItems.push({
        id: store.nextTransferItemId++,
        transfer_request_id: trId,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        case_row_version: c.row_version,
        item_status: 'TRANSFERRED',
        ineligible_reason: null,
        created_at: ts,
      });

      c.current_owner_id = targetUserId;
      c.case_status = 'ACTIVE';
      c.row_version++;
      c.updated_at = ts;

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: c.client_id,
        user_id: auth.user.id,
        role_code: auth.user.role,
        action: 'CASE_MANAGEMENT_DIRECT_REASSIGN',
        entity_type: 'case',
        entity_id: String(c.id),
        before_json: { owner_id: prevOwner, case_status: prevStatus },
        after_json: { owner_id: targetUserId, case_status: 'ACTIVE', reason, transfer_request_id: trId },
      });
    }

    pushNotification({
      organization_id: auth.organization.id,
      user_id: targetUserId,
      type: 'TRANSFER_DIRECT_REASSIGN',
      title: `${selectedCases.length} Case${selectedCases.length === 1 ? '' : 's'} Directly Assigned to You`,
      message: `${auth.user.full_name} reassigned ${selectedCases.length} case(s) to you. Reason: ${reason}`,
      entity_type: 'transfer_request',
      entity_id: String(trId),
      route: '/transfers',
    });

    const responseBody = { ok: true, data: { reassigned_count: selectedCases.length, target_user_id: targetUserId, transfer_request_id: trId } };
    if (idemHeader) {
      store.idempotencyStore.set(`${auth.organization.id}:POST /api/v1/transfers/direct-reassign:${idemHeader}`, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  // -------------------------------------------------------------------------
  // Employee -> Ping Management (Attention Needed without changing ownership)
  // -------------------------------------------------------------------------
  app.post('/api/v1/cases/:id/ping-management', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const caseId = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === caseId && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only ping Management on cases assigned to you.');
    }

    const rawCategory = String(req.body?.category ?? 'ATTENTION_NEEDED').trim().toUpperCase();
    const category = (
      ['ATTENTION_NEEDED', 'PAID_VERIFICATION', 'ESCALATION', 'DISPUTE', 'OTHER'].includes(rawCategory)
        ? rawCategory
        : 'ATTENTION_NEEDED'
    ) as 'ATTENTION_NEEDED' | 'PAID_VERIFICATION' | 'ESCALATION' | 'DISPUTE' | 'OTHER';
    const note = String(req.body?.note ?? '').trim();
    if (!note) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Please enter a short message explaining what Management needs to check.', {
        note: 'Message is required.',
      });
    }

    const ts = nowIso();
    const ping = {
      id: store.nextManagementPingId++,
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      agreement_id: caseRec.agreement_id,
      from_user_id: auth.user.id,
      category,
      note: note.slice(0, 600),
      status: 'OPEN' as const,
      resolved_by: null,
      resolution_note: null,
      resolved_at: null,
      created_at: ts,
    };
    store.managementPings.push(ping);

    notifyManagementUsers({
      organization_id: auth.organization.id,
      exclude_user_id: auth.user.id,
      type: 'CASE_MANAGEMENT_PING',
      title: `Ping on ${caseRec.agreement_id} (${category.replace(/_/g, ' ')})`,
      message: `${auth.user.full_name} (${auth.user.employee_code}): ${note.slice(0, 140)}`,
      entity_type: 'case',
      entity_id: String(caseRec.id),
      route: `/telecalling?case_id=${caseRec.id}`,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_MANAGEMENT_PING_CREATED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: null,
      after_json: { ping_id: ping.id, category, note: ping.note },
    });

    return sendOk(
      res,
      {
        ...ping,
        from_user_name: auth.user.full_name,
        from_employee_code: auth.user.employee_code,
      },
      undefined,
      201
    );
  });

  app.get('/api/v1/management-pings', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const statusFilter = String(req.query.status ?? '').trim().toUpperCase();
    const caseIdFilter = Number(req.query.case_id ?? 0);

    let list = store.managementPings.filter((p) => p.organization_id === auth.organization.id);
    if (auth.user.role !== 'MANAGEMENT') {
      list = list.filter((p) => p.from_user_id === auth.user.id);
    }
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'ACTIVE') {
        list = list.filter((p) => p.status === 'OPEN' || p.status === 'ACKNOWLEDGED');
      } else {
        list = list.filter((p) => p.status === statusFilter);
      }
    }
    if (caseIdFilter > 0) {
      list = list.filter((p) => p.case_id === caseIdFilter);
    }

    const hydrated = [...list]
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
      .map((p) => {
        const c = store.cases.find((cs) => cs.id === p.case_id);
        const sender = store.users.find((u) => u.id === p.from_user_id);
        const resolver = p.resolved_by ? store.users.find((u) => u.id === p.resolved_by) : null;
        return {
          ...p,
          customer_name: c?.customer_name ?? '',
          city: c?.city ?? '',
          bucket: c?.bucket ?? '',
          principal_outstanding: c?.principal_outstanding ?? '0.00',
          from_user_name: sender?.full_name ?? 'User',
          from_employee_code: sender?.employee_code ?? '',
          resolved_by_name: resolver?.full_name ?? null,
        };
      });

    return sendOk(res, hydrated);
  });

  app.post('/api/v1/management-pings/:id/resolve', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const pingId = Number(req.params.id);
    const ping = store.managementPings.find((p) => p.id === pingId && p.organization_id === auth.organization.id);
    if (!ping) return sendError(res, 404, 'PING_NOT_FOUND', 'Management ping not found.');

    const nextStatusRaw = String(req.body?.status ?? 'RESOLVED').trim().toUpperCase();
    const nextStatus: 'ACKNOWLEDGED' | 'RESOLVED' =
      nextStatusRaw === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'RESOLVED';
    const resolutionNote = String(req.body?.resolution_note ?? '').trim() || null;
    const ts = nowIso();

    ping.status = nextStatus;
    ping.resolved_by = auth.user.id;
    ping.resolution_note = resolutionNote;
    ping.resolved_at = nextStatus === 'RESOLVED' ? ts : ping.resolved_at;

    pushNotification({
      organization_id: auth.organization.id,
      user_id: ping.from_user_id,
      type: 'MANAGEMENT_PING_UPDATED',
      title: `Management ${nextStatus === 'RESOLVED' ? 'Resolved' : 'Acknowledged'} Ping on ${ping.agreement_id}`,
      message: `${auth.user.full_name}: ${resolutionNote ?? (nextStatus === 'RESOLVED' ? 'Checked and closed.' : 'Under review.')}`,
      entity_type: 'case',
      entity_id: String(ping.case_id),
      route: `/telecalling?case_id=${ping.case_id}`,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: ping.client_id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: `CASE_MANAGEMENT_PING_${nextStatus}`,
      entity_type: 'management_ping',
      entity_id: String(ping.id),
      before_json: null,
      after_json: { status: nextStatus, resolution_note: resolutionNote },
    });

    return sendOk(res, {
      ...ping,
      resolved_by_name: auth.user.full_name,
    });
  });

  // -------------------------------------------------------------------------
  // Phase 5: Payments, Timestamp Attribution, Reversals & Explicit Settlement
  // -------------------------------------------------------------------------
  app.get('/api/v1/collections/summary', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    let txs = store.paymentTransactions.filter((pt) => pt.organization_id === auth.organization.id);

    if (auth.user.role !== 'MANAGEMENT') {
      txs = txs.filter((pt) => pt.attributed_owner_id === auth.user.id);
    } else {
      const execId = Number(req.query.executive_id ?? 0);
      if (execId > 0) txs = txs.filter((pt) => pt.attributed_owner_id === execId);
      const clientId = Number(req.query.client_id ?? 0);
      if (clientId > 0) txs = txs.filter((pt) => pt.client_id === clientId);
    }

    const month = String(req.query.month ?? '').trim();
    if (/^\d{4}-\d{2}$/.test(month)) {
      txs = txs.filter((pt) => getIstYearMonth(pt.payment_ts) === month);
    }

    const summarizeType = (ptype: PaymentType) => {
      const subset = txs.filter((pt) => pt.payment_type === ptype);
      const paid = subset.filter((pt) => pt.decision_status === 'PAID');
      const pending = subset.filter((pt) => pt.decision_status === 'PENDING_REVIEW');
      const unpaid = subset.filter((pt) => pt.decision_status === 'UNPAID');
      const reversed = subset.filter((pt) => pt.decision_status === 'REVERSED');
      return {
        paid_total: sumDecimalStrings(paid.map((p) => p.amount)),
        paid_count: paid.length,
        pending_total: sumDecimalStrings(pending.map((p) => p.amount)),
        pending_count: pending.length,
        unpaid_total: sumDecimalStrings(unpaid.map((p) => p.amount)),
        reversed_total: sumDecimalStrings(reversed.map((p) => p.amount)),
      };
    };

    const pendingReviewCount = txs.filter((pt) => pt.decision_status === 'PENDING_REVIEW').length;
    const exceptionsCount = txs.filter((pt) => pt.attribution_status.startsWith('EXCEPTION_')).length;
    const alreadyPaidNoOwnerCount = txs.filter(
      (pt) => pt.attribution_status === 'ALREADY_PAID_NO_OWNER'
    ).length;

    return sendOk(res, {
      dac: summarizeType('DAC'),
      ecs: summarizeType('ECS'),
      special: summarizeType('SPECIAL'),
      pending_review_count: pendingReviewCount,
      exceptions_count: exceptionsCount,
      already_paid_no_owner_count: alreadyPaidNoOwnerCount,
    });
  });

  app.get('/api/v1/settlements/candidates', requireAuth(false), requireManagement, (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    const caseIdsWithPaid = new Set<number>(
      store.paymentTransactions
        .filter((pt) => pt.organization_id === auth.organization.id && pt.decision_status === 'PAID')
        .map((pt) => pt.case_id)
    );
    const activeSettledIds = new Set<number>(
      store.caseSettlements
        .filter((s) => s.organization_id === auth.organization.id && s.is_active)
        .map((s) => s.case_id)
    );

    const candidateCaseIds = new Set<number>([...caseIdsWithPaid, ...activeSettledIds]);
    const rows = Array.from(candidateCaseIds)
      .map((cid) => store.cases.find((c) => c.id === cid && c.organization_id === auth.organization.id))
      .filter((c): c is CaseRecord => Boolean(c))
      .map((c) => {
        const cl = store.clients.find((cli) => cli.id === c.client_id);
        const owner = c.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
        const paidTxs = store.paymentTransactions.filter(
          (pt) => pt.case_id === c.id && pt.decision_status === 'PAID'
        );
        const settlement = store.caseSettlements.find((s) => s.case_id === c.id && s.is_active);
        const settledBy = settlement ? store.users.find((u) => u.id === settlement.confirmed_by) : null;
        return {
          case_id: c.id,
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          city: c.city,
          bucket: c.bucket,
          principal_outstanding: c.principal_outstanding,
          approximate_foreclosure_amount: c.approximate_foreclosure_amount,
          case_status: c.case_status,
          settlement_status: c.settlement_status,
          is_locked: c.is_locked,
          client_name: cl?.name ?? '',
          client_code: cl?.code ?? '',
          owner_name: owner?.full_name ?? null,
          paid_dac: sumDecimalStrings(paidTxs.filter((t) => t.payment_type === 'DAC').map((t) => t.amount)),
          paid_ecs: sumDecimalStrings(paidTxs.filter((t) => t.payment_type === 'ECS').map((t) => t.amount)),
          paid_special: sumDecimalStrings(
            paidTxs.filter((t) => t.payment_type === 'SPECIAL').map((t) => t.amount)
          ),
          total_paid_all_types: sumDecimalStrings(paidTxs.map((t) => t.amount)),
          tx_count: paidTxs.length,
          settled_at: settlement?.confirmed_at ?? null,
          settled_by_name: settledBy?.full_name ?? null,
        };
      });

    const statusOrder: Record<string, number> = {
      PENDING_CONFIRMATION: 1,
      PARTIAL_PAID: 2,
      CONFIRMED_SETTLED: 3,
      UNSETTLED: 4,
    };
    rows.sort(
      (a, b) =>
        (statusOrder[a.settlement_status] ?? 9) - (statusOrder[b.settlement_status] ?? 9) ||
        b.case_id - a.case_id
    );
    return sendOk(res, rows);
  });

  app.get('/api/v1/payments/batches', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 50) || 50));
    const list = store.paymentBatches
      .filter((b) => b.organization_id === auth.organization.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((b) => {
        const cl = store.clients.find((c) => c.id === b.client_id);
        const up = store.users.find((u) => u.id === b.uploaded_by);
        return {
          ...b,
          client_name: cl?.name ?? '',
          client_code: cl?.code ?? '',
          uploaded_by_name: up?.full_name ?? 'User',
        };
      });
    const total = list.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, list.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.get('/api/v1/payments/template', (_req, res) => {
    const sampleCases = store.cases.filter((c) => c.organization_id === 1).slice(0, 3);
    const a1 = sampleCases[0]?.agreement_id ?? '180100024';
    const a2 = sampleCases[1]?.agreement_id ?? '180100755';
    const a3 = sampleCases[2]?.agreement_id ?? '180101486';
    const lines = [
      'agreement_id,source_reference,amount,payment_type,payment_date,payment_time,decision',
      `${a1},UTR-2026-881201,12500.00,DAC,2026-12-18,14:25:00,PAID`,
      `${a2},NACH-ECS-55019,8400.00,ECS,2026-12-18,10:05:00,`,
      `${a3},SPL-OTS-91002,45000.00,SPECIAL,2026-12-18,16:40:00,PAID`,
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="payment_import_template.csv"');
    return res.send(lines.join('\n') + '\n');
  });

  app.post('/api/v1/payments/import/upload', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.body?.client_id ?? 0);
    const filename = String(req.body?.file_name ?? 'payments.csv').trim().slice(0, 255);
    const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Record<string, unknown>[]) : [];
    const allowDup = Boolean(req.body?.allow_duplicate_file);
    const overrideReason = String(req.body?.duplicate_override_reason ?? '').trim();

    if (clientId <= 0 || !store.clients.some((c) => c.id === clientId && c.organization_id === auth.organization.id)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Select a valid financial client before uploading.');
    }
    if (rows.length === 0) {
      return sendError(res, 422, 'EMPTY_IMPORT', 'Uploaded payment file contains no rows.');
    }

    const fileHash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    const existingDup = store.paymentBatches.find(
      (b) =>
        b.organization_id === auth.organization.id &&
        b.client_id === clientId &&
        b.file_hash === fileHash &&
        (b.status === 'COMPLETED' || b.status === 'COMPLETED_WITH_ERRORS')
    );
    if (existingDup && (!allowDup || !overrideReason)) {
      return sendError(
        res,
        409,
        'DUPLICATE_FILE_DETECTED',
        'This exact payment file was already uploaded for this client. Provide an override reason to proceed.'
      );
    }

    const headers = Object.keys(rows[0] ?? {});
    const batchId = store.nextPaymentBatchId++;
    const ts = nowIso();
    store.paymentBatches.push({
      id: batchId,
      organization_id: auth.organization.id,
      client_id: clientId,
      original_filename: filename || 'payments.csv',
      file_hash: fileHash,
      duplicate_override_reason: overrideReason || null,
      status: 'UPLOADED',
      column_mapping: {},
      total_rows: rows.length,
      valid_rows: 0,
      error_rows: 0,
      duplicate_rows: 0,
      attributed_rows: 0,
      exception_rows: 0,
      total_amount: '0.00',
      uploaded_by: auth.user.id,
      confirmed_by: null,
      confirmed_at: null,
      completed_at: null,
      created_at: ts,
    });

    rows.forEach((rawObj, idx) => {
      const normalizedRaw: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawObj)) {
        normalizedRaw[k] = String(v ?? '').trim();
      }
      store.paymentImportRows.push({
        id: store.nextPaymentImportRowId++,
        batch_id: batchId,
        row_number: idx + 1,
        agreement_id: null,
        case_id: null,
        source_reference: null,
        payment_type: null,
        amount: null,
        raw_decision: null,
        raw_payment_date: '',
        raw_payment_time: '',
        raw_timestamp_string: '',
        payment_ts: null,
        attribution_status: null,
        attributed_owner_id: null,
        ownership_history_id: null,
        payment_idempotency_key: null,
        action_type: 'IMPORT',
        raw_json: normalizedRaw,
      });
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PAYMENT_IMPORT_UPLOADED',
      entity_type: 'payment_upload_batch',
      entity_id: String(batchId),
      before_json: null,
      after_json: { file_name: filename, total_rows: rows.length },
    });

    return sendOk(res, { batch_id: batchId, detected_headers: headers, total_rows: rows.length }, undefined, 201);
  });

  app.post('/api/v1/payments/import/:batchId/validate', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.batchId);
    const batch = store.paymentBatches.find(
      (b) => b.id === batchId && b.organization_id === auth.organization.id
    );
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');

    const rawMap = (req.body?.mapping ?? {}) as Record<string, string>;
    const mapping: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawMap)) {
      mapping[k] = String(v ?? '').trim();
    }

    store.paymentImportErrors = store.paymentImportErrors.filter((e) => e.batch_id !== batchId);
    const rows = store.paymentImportRows
      .filter((r) => r.batch_id === batchId)
      .sort((a, b) => a.row_number - b.row_number);

    const seenKeys = new Set<string>();
    const existingKeys = new Set<string>(
      store.paymentTransactions
        .filter((pt) => pt.organization_id === auth.organization.id)
        .map((pt) => pt.payment_idempotency_key)
    );

    let validRows = 0;
    let errRows = 0;
    let dupRows = 0;
    let attrRows = 0;
    let excRows = 0;
    const validAmounts: string[] = [];

    for (const r of rows) {
      const getVal = (f: string) => String(r.raw_json[mapping[f] || f] ?? '').trim();
      const aid = getVal('agreement_id');
      const sref = getVal('source_reference');
      const amtClean = getVal('amount').replace(/[,₹\s]/g, '');
      const ptypeRaw = getVal('payment_type').toUpperCase();
      const pdate = getVal('payment_date');
      const ptime = getVal('payment_time');
      const rawDecVal = mapping.decision ? String(r.raw_json[mapping.decision] ?? '').trim().toUpperCase() : getVal('decision').toUpperCase();

      r.raw_payment_date = pdate;
      r.raw_payment_time = ptime;
      r.raw_decision = rawDecVal || null;

      if (!aid || !sref) {
        errRows++;
        r.action_type = 'ERROR';
        r.agreement_id = aid || null;
        r.source_reference = sref || null;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid || null,
          source_reference: sref || null,
          field_name: !aid ? 'agreement_id' : 'source_reference',
          error_code: 'MISSING_REQUIRED_FIELD',
          error_message: 'Agreement ID and Source Reference are mandatory.',
          raw_row_json: r.raw_json,
        });
        continue;
      }

      if (rawDecVal && rawDecVal !== 'PAID' && rawDecVal !== 'UNPAID') {
        errRows++;
        r.action_type = 'ERROR';
        r.agreement_id = aid;
        r.source_reference = sref;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'decision',
          error_code: 'INVALID_DECISION',
          error_message: `Decision column must be PAID, UNPAID, or blank (got '${rawDecVal}').`,
          raw_row_json: r.raw_json,
        });
        continue;
      }

      if (ptypeRaw !== 'DAC' && ptypeRaw !== 'ECS' && ptypeRaw !== 'SPECIAL') {
        errRows++;
        r.action_type = 'ERROR';
        r.agreement_id = aid;
        r.source_reference = sref;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'payment_type',
          error_code: 'INVALID_PAYMENT_TYPE',
          error_message: `Payment type must be DAC, ECS, or SPECIAL (got '${ptypeRaw}').`,
          raw_row_json: r.raw_json,
        });
        continue;
      }
      const ptype = ptypeRaw as PaymentType;

      if (!/^\d+(\.\d{1,2})?$/.test(amtClean) || toPaise(amtClean) <= 0n) {
        errRows++;
        r.action_type = 'ERROR';
        r.agreement_id = aid;
        r.source_reference = sref;
        r.payment_type = ptype;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'amount',
          error_code: 'INVALID_AMOUNT',
          error_message: 'Amount must be a positive decimal with up to 2 decimal places.',
          raw_row_json: r.raw_json,
        });
        continue;
      }
      const amtNorm = toDecimalString(amtClean);

      const caseRec = store.cases.find(
        (c) => c.organization_id === auth.organization.id && c.client_id === batch.client_id && c.agreement_id === aid
      );
      if (!caseRec) {
        errRows++;
        r.action_type = 'ERROR';
        r.agreement_id = aid;
        r.source_reference = sref;
        r.payment_type = ptype;
        r.amount = amtNorm;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'agreement_id',
          error_code: 'CASE_NOT_FOUND',
          error_message: `Agreement ID ${aid} does not exist under this client.`,
          raw_row_json: r.raw_json,
        });
        continue;
      }

      const parsedTs = parseIstTimestampToUtc(pdate, ptime);
      r.raw_timestamp_string = parsedTs.raw || 'MISSING_TIMESTAMP';
      const idemKey = crypto
        .createHash('sha256')
        .update(
          [String(batch.client_id), aid, parsedTs.utc ?? parsedTs.raw, amtNorm, ptype, sref].join('|')
        )
        .digest('hex');

      if (seenKeys.has(idemKey)) {
        dupRows++;
        r.action_type = 'DUPLICATE';
        r.agreement_id = aid;
        r.case_id = caseRec.id;
        r.source_reference = sref;
        r.payment_type = ptype;
        r.amount = amtNorm;
        r.payment_ts = parsedTs.utc;
        r.payment_idempotency_key = idemKey;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'source_reference',
          error_code: 'DUPLICATE_IN_FILE',
          error_message: `Duplicate payment transaction inside file (${sref}).`,
          raw_row_json: r.raw_json,
        });
        continue;
      }
      seenKeys.add(idemKey);

      if (existingKeys.has(idemKey)) {
        dupRows++;
        r.action_type = 'DUPLICATE';
        r.agreement_id = aid;
        r.case_id = caseRec.id;
        r.source_reference = sref;
        r.payment_type = ptype;
        r.amount = amtNorm;
        r.payment_ts = parsedTs.utc;
        r.payment_idempotency_key = idemKey;
        store.paymentImportErrors.push({
          id: store.nextPaymentImportErrorId++,
          batch_id: batchId,
          row_number: r.row_number,
          agreement_id: aid,
          source_reference: sref,
          field_name: 'source_reference',
          error_code: 'DUPLICATE_EXISTING_TRANSACTION',
          error_message: `Transaction ${sref} already exists in the ledger.`,
          raw_row_json: r.raw_json,
        });
        continue;
      }

      const decisionHint: PaymentDecisionStatus | null =
        rawDecVal === 'PAID' || rawDecVal === 'UNPAID' ? (rawDecVal as PaymentDecisionStatus) : null;
      const attr = resolveAttributionInMemory(caseRec.id, parsedTs.utc, decisionHint);
      if (
        attr.attribution_status === 'ATTRIBUTED' ||
        attr.attribution_status === 'ALREADY_PAID_NO_OWNER'
      ) {
        attrRows++;
      } else {
        excRows++;
      }

      validRows++;
      validAmounts.push(amtNorm);
      r.action_type = 'IMPORT';
      r.agreement_id = aid;
      r.case_id = caseRec.id;
      r.source_reference = sref;
      r.payment_type = ptype;
      r.amount = amtNorm;
      r.payment_ts = parsedTs.utc;
      r.attribution_status = attr.attribution_status;
      r.attributed_owner_id = attr.attributed_owner_id;
      r.ownership_history_id = attr.ownership_history_id;
      r.payment_idempotency_key = idemKey;
    }

    batch.status = 'PREVIEWED';
    batch.column_mapping = mapping;
    batch.valid_rows = validRows;
    batch.error_rows = errRows;
    batch.duplicate_rows = dupRows;
    batch.attributed_rows = attrRows;
    batch.exception_rows = excRows;
    batch.total_amount = sumDecimalStrings(validAmounts);

    const cl = store.clients.find((c) => c.id === batch.client_id);
    const errors = store.paymentImportErrors.filter((e) => e.batch_id === batchId).slice(0, 100);
    const sampleRows = rows
      .filter((r) => r.action_type === 'IMPORT')
      .slice(0, 50)
      .map((r) => ({
        ...r,
        attributed_owner_name: r.attributed_owner_id
          ? store.users.find((u) => u.id === r.attributed_owner_id)?.full_name ?? null
          : null,
      }));

    return sendOk(res, {
      batch: { ...batch, client_name: cl?.name ?? '' },
      errors,
      sample_rows: sampleRows,
    });
  });

  app.get('/api/v1/payments/import/:batchId', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.batchId);
    const batch = store.paymentBatches.find(
      (b) => b.id === batchId && b.organization_id === auth.organization.id
    );
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');
    const cl = store.clients.find((c) => c.id === batch.client_id);
    const errors = store.paymentImportErrors.filter((e) => e.batch_id === batchId).slice(0, 100);
    const sampleRows = store.paymentImportRows
      .filter((r) => r.batch_id === batchId && r.action_type === 'IMPORT')
      .sort((a, b) => a.row_number - b.row_number)
      .slice(0, 50)
      .map((r) => ({
        ...r,
        attributed_owner_name: r.attributed_owner_id
          ? store.users.find((u) => u.id === r.attributed_owner_id)?.full_name ?? null
          : null,
      }));
    return sendOk(res, {
      batch: { ...batch, client_name: cl?.name ?? '' },
      errors,
      sample_rows: sampleRows,
    });
  });

  app.post('/api/v1/payments/import/:batchId/commit', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.batchId);
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const idemStoreKey = `${auth.organization.id}:POST /api/v1/payments/import/${batchId}/commit:${idemHeader}`;
    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const batch = store.paymentBatches.find(
      (b) => b.id === batchId && b.organization_id === auth.organization.id
    );
    if (!batch || batch.status !== 'PREVIEWED') {
      return sendError(res, 409, 'INVALID_BATCH_STATE', 'Payment import batch must be previewed before committing.');
    }
    const skipInvalid = Boolean(req.body?.skip_invalid_rows);
    if ((batch.error_rows > 0 || batch.duplicate_rows > 0) && !skipInvalid) {
      return sendError(
        res,
        422,
        'IMPORT_HAS_ERRORS',
        'Payment batch contains errors or duplicates. Explicitly choose to skip invalid rows to continue.'
      );
    }

    const importRows = store.paymentImportRows
      .filter((r) => r.batch_id === batchId && r.action_type === 'IMPORT')
      .sort((a, b) => a.row_number - b.row_number);
    const ts = nowIso();
    let inserted = 0;

    for (const r of importRows) {
      if (!r.case_id || !r.agreement_id || !r.source_reference || !r.payment_type || !r.amount || !r.payment_idempotency_key) {
        continue;
      }
      const hasFileDecision = r.raw_decision === 'PAID' || r.raw_decision === 'UNPAID';
      const initialDecision: PaymentDecisionStatus = hasFileDecision
        ? (r.raw_decision as PaymentDecisionStatus)
        : 'PENDING_REVIEW';

      const txId = store.nextPaymentTxId++;
      const txCode = `PAY-${batchId}-${String(r.row_number).padStart(4, '0')}-${crypto.randomBytes(2).toString('hex')}`;
      const txRec: PaymentTransactionRecord = {
        id: txId,
        organization_id: auth.organization.id,
        client_id: batch.client_id,
        case_id: r.case_id,
        agreement_id: r.agreement_id,
        upload_batch_id: batchId,
        transaction_code: txCode,
        source_reference: r.source_reference,
        payment_idempotency_key: r.payment_idempotency_key,
        amount: r.amount,
        payment_type: r.payment_type,
        raw_payment_date: r.raw_payment_date,
        raw_payment_time: r.raw_payment_time || null,
        raw_timestamp_string: r.raw_timestamp_string || 'MISSING_TIMESTAMP',
        payment_ts: r.payment_ts,
        decision_status: initialDecision,
        decision_by: hasFileDecision ? auth.user.id : null,
        decision_at: hasFileDecision ? ts : null,
        decision_reason: hasFileDecision
          ? 'Decision supplied in payment upload Decision column (C2).'
          : null,
        attribution_status: r.attribution_status ?? 'EXCEPTION_NO_TIMESTAMP',
        attributed_owner_id: r.attributed_owner_id,
        ownership_history_id: r.ownership_history_id,
        created_at: ts,
        updated_at: ts,
      };
      store.paymentTransactions.push(txRec);

      store.paymentAttributions.push({
        id: store.nextPaymentAttributionId++,
        organization_id: auth.organization.id,
        payment_transaction_id: txId,
        case_id: r.case_id,
        previous_owner_id: null,
        attributed_owner_id: r.attributed_owner_id,
        ownership_history_id: r.ownership_history_id,
        attribution_status: r.attribution_status ?? 'EXCEPTION_NO_TIMESTAMP',
        resolution_reason:
          r.attribution_status === 'ALREADY_PAID_NO_OWNER'
            ? 'Automatic R2 Already Paid - No Owner (no executive credit)'
            : null,
        is_active: true,
        attributed_by: auth.user.id,
        attributed_at: ts,
      });

      if (hasFileDecision) {
        store.paymentDecisions.push({
          id: store.nextPaymentDecisionId++,
          organization_id: auth.organization.id,
          payment_transaction_id: txId,
          previous_decision: null,
          new_decision: initialDecision,
          reason: 'Decision supplied in payment upload Decision column (C2).',
          decided_by: auth.user.id,
          decided_at: ts,
        });
        const caseRec = store.cases.find((c) => c.id === r.case_id);
        if (caseRec) {
          if (txRec.attribution_status === 'ALREADY_PAID_NO_OWNER' && initialDecision === 'PAID') {
            handleAlreadyPaidNoOwnerTransition(caseRec, txRec, auth.user.id, ts);
          } else {
            recomputeCaseSettlementFlag(caseRec);
          }
        }
      }
      inserted++;
    }

    const finalStatus = batch.error_rows > 0 || batch.duplicate_rows > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
    batch.status = finalStatus;
    batch.confirmed_by = auth.user.id;
    batch.confirmed_at = ts;
    batch.completed_at = ts;

    const payload = { batch_id: batchId, status: finalStatus, inserted_transactions: inserted };
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: batch.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PAYMENT_IMPORT_COMMITTED',
      entity_type: 'payment_upload_batch',
      entity_id: String(batchId),
      before_json: { status: 'PREVIEWED' },
      after_json: payload,
    });

    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.get('/api/v1/payments/import/:batchId/errors', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const batchId = Number(req.params.batchId);
    const batch = store.paymentBatches.find(
      (b) => b.id === batchId && b.organization_id === auth.organization.id
    );
    if (!batch) return sendError(res, 404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');

    const errs = store.paymentImportErrors
      .filter((e) => e.batch_id === batchId)
      .sort((a, b) => a.row_number - b.row_number);
    const lines = [
      'Row Number,Agreement ID,Source Reference,Field,Error Code,Error Message,Raw Row',
      ...errs.map((e) =>
        [
          csvEscape(e.row_number),
          csvEscape(e.agreement_id ?? ''),
          csvEscape(e.source_reference ?? ''),
          csvEscape(e.field_name ?? ''),
          csvEscape(e.error_code),
          csvEscape(e.error_message),
          csvEscape(JSON.stringify(e.raw_row_json)),
        ].join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payment_import_errors_batch_${batchId}.csv"`);
    return res.send(lines.join('\n') + '\n');
  });

  app.post('/api/v1/payments/bulk-decide', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const idemStoreKey = `${auth.organization.id}:POST /api/v1/payments/bulk-decide:${idemHeader}`;
    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const rawIds = Array.isArray(req.body?.transaction_ids) ? req.body.transaction_ids : [];
    const ids = Array.from(
      new Set<number>(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
    ).sort((a, b) => a - b);
    const decisionRaw = String(req.body?.decision ?? '').trim().toUpperCase();
    const reason = String(req.body?.reason ?? '').trim();

    if (ids.length === 0 || (decisionRaw !== 'PAID' && decisionRaw !== 'UNPAID')) {
      return sendError(
        res,
        422,
        'VALIDATION_ERROR',
        'Select at least one transaction and a valid PAID/UNPAID decision.'
      );
    }
    const decision = decisionRaw as 'PAID' | 'UNPAID';

    // Atomic validation before mutating any row
    const targets: PaymentTransactionRecord[] = [];
    for (const id of ids) {
      const tx = store.paymentTransactions.find(
        (t) => t.id === id && t.organization_id === auth.organization.id
      );
      if (!tx) {
        return sendError(res, 404, 'PAYMENT_NOT_FOUND', `Payment transaction #${id} not found.`);
      }
      if (tx.decision_status === 'REVERSED') {
        return sendError(
          res,
          409,
          'INVALID_STATE_TRANSITION',
          `Transaction ${tx.transaction_code} has already been REVERSED and cannot be decided.`
        );
      }
      if (tx.decision_status !== 'PENDING_REVIEW' && !reason) {
        return sendError(
          res,
          422,
          'VALIDATION_ERROR',
          `Revising an existing decision for ${tx.transaction_code} requires an explicit reason.`
        );
      }
      targets.push(tx);
    }

    const ts = nowIso();
    const items: Array<{
      id: number;
      transaction_code: string;
      decision_status: PaymentDecisionStatus;
      payment_type: PaymentType;
      amount: string;
    }> = [];

    for (const tx of targets) {
      const prev = tx.decision_status;
      const effectiveReason = reason || `Confirmed ${decision} by management.`;
      tx.decision_status = decision;
      tx.decision_by = auth.user.id;
      tx.decision_at = ts;
      tx.decision_reason = effectiveReason;
      tx.updated_at = ts;

      store.paymentDecisions.push({
        id: store.nextPaymentDecisionId++,
        organization_id: auth.organization.id,
        payment_transaction_id: tx.id,
        previous_decision: prev,
        new_decision: decision,
        reason: effectiveReason,
        decided_by: auth.user.id,
        decided_at: ts,
      });

      const caseRec = store.cases.find((c) => c.id === tx.case_id);
      if (tx.attribution_status === 'EXCEPTION_NO_OWNER' && decision === 'PAID') {
        tx.attribution_status = 'ALREADY_PAID_NO_OWNER';
        if (caseRec) handleAlreadyPaidNoOwnerTransition(caseRec, tx, auth.user.id, ts);
      } else if (caseRec) {
        recomputeCaseSettlementFlag(caseRec);
      }

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: tx.client_id,
        user_id: auth.user.id,
        role_code: auth.user.role,
        action: 'PAYMENT_DECISION_RECORDED',
        entity_type: 'payment_transaction',
        entity_id: String(tx.id),
        before_json: { decision_status: prev },
        after_json: {
          decision_status: decision,
          payment_type: tx.payment_type,
          amount: tx.amount,
          reason: effectiveReason,
        },
      });

      items.push({
        id: tx.id,
        transaction_code: tx.transaction_code,
        decision_status: decision,
        payment_type: tx.payment_type,
        amount: tx.amount,
      });
    }

    const payload = { decided_count: items.length, decision, items };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.get('/api/v1/payments', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 50) || 50));

    let list = store.paymentTransactions.filter((pt) => pt.organization_id === auth.organization.id);
    if (auth.user.role !== 'MANAGEMENT') {
      list = list.filter((pt) => pt.attributed_owner_id === auth.user.id);
    } else {
      const clientId = Number(req.query.client_id ?? 0);
      if (clientId > 0) list = list.filter((pt) => pt.client_id === clientId);
      const execId = Number(req.query.executive_id ?? 0);
      if (execId > 0) list = list.filter((pt) => pt.attributed_owner_id === execId);
    }

    const queue = String(req.query.queue ?? '').trim().toUpperCase();
    if (queue === 'PENDING_REVIEW') {
      list = list.filter((pt) => pt.decision_status === 'PENDING_REVIEW');
    } else if (queue === 'PAID') {
      list = list.filter((pt) => pt.decision_status === 'PAID');
    } else if (queue === 'UNPAID') {
      list = list.filter((pt) => pt.decision_status === 'UNPAID');
    } else if (queue === 'REVERSED') {
      list = list.filter((pt) => pt.decision_status === 'REVERSED');
    } else if (queue === 'EXCEPTIONS') {
      list = list.filter((pt) => pt.attribution_status.startsWith('EXCEPTION_'));
    } else if (queue === 'ALREADY_PAID_NO_OWNER') {
      list = list.filter((pt) => pt.attribution_status === 'ALREADY_PAID_NO_OWNER');
    }

    const ptype = String(req.query.payment_type ?? '').trim().toUpperCase();
    if (ptype === 'DAC' || ptype === 'ECS' || ptype === 'SPECIAL') {
      list = list.filter((pt) => pt.payment_type === ptype);
    }

    const caseId = Number(req.query.case_id ?? 0);
    if (caseId > 0) list = list.filter((pt) => pt.case_id === caseId);

    const month = String(req.query.month ?? '').trim();
    if (/^\d{4}-\d{2}$/.test(month)) {
      list = list.filter((pt) => getIstYearMonth(pt.payment_ts) === month);
    }

    const hydrated = list.map(hydratePaymentTx);
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const filtered = q
      ? hydrated.filter(
          (r) =>
            r.agreement_id.toLowerCase().includes(q) ||
            r.source_reference.toLowerCase().includes(q) ||
            r.transaction_code.toLowerCase().includes(q) ||
            r.customer_name.toLowerCase().includes(q)
        )
      : hydrated;

    const sorted = [...filtered].sort((a, b) => {
      const ta = a.payment_ts ?? a.created_at;
      const tb = b.payment_ts ?? b.created_at;
      const cmp = tb.localeCompare(ta);
      return cmp !== 0 ? cmp : b.id - a.id;
    });

    const total = sorted.length;
    const offset = (page - 1) * perPage;
    return sendOk(res, sorted.slice(offset, offset + perPage), { page, per_page: perPage, total });
  });

  app.get('/api/v1/payments/:id', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const txId = Number(req.params.id);
    const tx = store.paymentTransactions.find(
      (pt) => pt.id === txId && pt.organization_id === auth.organization.id
    );
    if (!tx) return sendError(res, 404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
    if (auth.user.role !== 'MANAGEMENT' && tx.attributed_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_ROLE', 'Employees may only view payments attributed to them.');
    }

    const caseRec = store.cases.find((c) => c.id === tx.case_id);
    const txHydrated = {
      ...hydratePaymentTx(tx),
      mobile_number: maskPhoneNumber(caseRec?.mobile_number) ?? '',
      emi_amount: caseRec?.emi_amount ?? '0.00',
      is_locked: caseRec?.is_locked ?? false,
    };

    const ownershipHistory = store.ownershipHistory
      .filter((oh) => oh.case_id === tx.case_id)
      .sort((a, b) => b.assigned_at.localeCompare(a.assigned_at))
      .map((oh) => ({
        ...oh,
        owner_name: store.users.find((u) => u.id === oh.owner_id)?.full_name ?? 'User',
        owner_code: store.users.find((u) => u.id === oh.owner_id)?.employee_code ?? '',
      }));

    const decisions = store.paymentDecisions
      .filter((pd) => pd.payment_transaction_id === txId)
      .sort((a, b) => b.decided_at.localeCompare(a.decided_at))
      .map((pd) => ({
        ...pd,
        decided_by_name: store.users.find((u) => u.id === pd.decided_by)?.full_name ?? 'Management',
      }));

    const attributions = store.paymentAttributions
      .filter((pa) => pa.payment_transaction_id === txId)
      .sort((a, b) => b.attributed_at.localeCompare(a.attributed_at))
      .map((pa) => ({
        ...pa,
        attributed_owner_name: pa.attributed_owner_id
          ? store.users.find((u) => u.id === pa.attributed_owner_id)?.full_name ?? null
          : null,
        attributed_by_name: pa.attributed_by
          ? store.users.find((u) => u.id === pa.attributed_by)?.full_name ?? null
          : null,
      }));

    const rev = store.paymentReversals.find((pr) => pr.payment_transaction_id === txId);
    const reversal = rev
      ? {
          ...rev,
          reversed_by_name: store.users.find((u) => u.id === rev.reversed_by)?.full_name ?? 'Management',
        }
      : null;

    return sendOk(res, {
      transaction: txHydrated,
      ownership_history: ownershipHistory,
      decisions,
      attributions,
      reversal,
    });
  });

  app.post('/api/v1/payments/:id/decide', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const txId = Number(req.params.id);
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const idemStoreKey = `${auth.organization.id}:POST /api/v1/payments/${txId}/decide:${idemHeader}`;
    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const decisionRaw = String(req.body?.decision ?? '').trim().toUpperCase();
    const reason = String(req.body?.reason ?? '').trim();
    if (decisionRaw !== 'PAID' && decisionRaw !== 'UNPAID') {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Decision must be PAID or UNPAID.');
    }
    const decision = decisionRaw as 'PAID' | 'UNPAID';

    const tx = store.paymentTransactions.find(
      (t) => t.id === txId && t.organization_id === auth.organization.id
    );
    if (!tx) return sendError(res, 404, 'PAYMENT_NOT_FOUND', `Payment transaction #${txId} not found.`);
    if (tx.decision_status === 'REVERSED') {
      return sendError(
        res,
        409,
        'INVALID_STATE_TRANSITION',
        `Transaction ${tx.transaction_code} has already been REVERSED and cannot be decided.`
      );
    }
    if (tx.decision_status !== 'PENDING_REVIEW' && !reason) {
      return sendError(
        res,
        422,
        'VALIDATION_ERROR',
        `Revising an existing decision for ${tx.transaction_code} requires an explicit reason.`
      );
    }

    const prev = tx.decision_status;
    const ts = nowIso();
    const effectiveReason = reason || `Confirmed ${decision} by management.`;
    tx.decision_status = decision;
    tx.decision_by = auth.user.id;
    tx.decision_at = ts;
    tx.decision_reason = effectiveReason;
    tx.updated_at = ts;

    store.paymentDecisions.push({
      id: store.nextPaymentDecisionId++,
      organization_id: auth.organization.id,
      payment_transaction_id: txId,
      previous_decision: prev,
      new_decision: decision,
      reason: effectiveReason,
      decided_by: auth.user.id,
      decided_at: ts,
    });

    const caseRec = store.cases.find((c) => c.id === tx.case_id);
    if (tx.attribution_status === 'EXCEPTION_NO_OWNER' && decision === 'PAID') {
      tx.attribution_status = 'ALREADY_PAID_NO_OWNER';
      if (caseRec) handleAlreadyPaidNoOwnerTransition(caseRec, tx, auth.user.id, ts);
    } else if (caseRec) {
      recomputeCaseSettlementFlag(caseRec);
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: tx.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PAYMENT_DECISION_RECORDED',
      entity_type: 'payment_transaction',
      entity_id: String(txId),
      before_json: { decision_status: prev },
      after_json: {
        decision_status: decision,
        payment_type: tx.payment_type,
        amount: tx.amount,
        reason: effectiveReason,
      },
    });

    const payload = {
      id: txId,
      transaction_code: tx.transaction_code,
      decision_status: decision,
      payment_type: tx.payment_type,
      amount: tx.amount,
    };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.post('/api/v1/payments/:id/resolve-attribution', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const txId = Number(req.params.id);
    const ownerId = Number(req.body?.attributed_owner_id ?? 0);
    const ohId =
      req.body?.ownership_history_id && Number(req.body.ownership_history_id) > 0
        ? Number(req.body.ownership_history_id)
        : null;
    const reason = String(req.body?.reason ?? '').trim();

    if (ownerId <= 0 || !reason) {
      return sendError(
        res,
        422,
        'VALIDATION_ERROR',
        'Executive owner and resolution reason are mandatory.'
      );
    }

    const tx = store.paymentTransactions.find(
      (t) => t.id === txId && t.organization_id === auth.organization.id
    );
    if (!tx) return sendError(res, 404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
    if (!tx.attribution_status.startsWith('EXCEPTION_')) {
      return sendError(
        res,
        409,
        'INVALID_STATE_TRANSITION',
        'Only unattributed/exception transactions can be resolved through this flow.'
      );
    }

    const targetOwner = store.users.find(
      (u) => u.id === ownerId && u.organization_id === auth.organization.id
    );
    if (!targetOwner) {
      return sendError(res, 404, 'USER_NOT_FOUND', 'Target executive not found in this organization.');
    }

    const prevStatus = tx.attribution_status;
    const prevOwnerId = tx.attributed_owner_id;
    const ts = nowIso();

    for (const pa of store.paymentAttributions) {
      if (pa.payment_transaction_id === txId) pa.is_active = false;
    }

    store.paymentAttributions.push({
      id: store.nextPaymentAttributionId++,
      organization_id: auth.organization.id,
      payment_transaction_id: txId,
      case_id: tx.case_id,
      previous_owner_id: prevOwnerId,
      attributed_owner_id: ownerId,
      ownership_history_id: ohId,
      attribution_status: 'MANUAL_RESOLVED',
      resolution_reason: reason,
      is_active: true,
      attributed_by: auth.user.id,
      attributed_at: ts,
    });

    tx.attribution_status = 'MANUAL_RESOLVED';
    tx.attributed_owner_id = ownerId;
    tx.ownership_history_id = ohId;
    tx.updated_at = ts;

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: tx.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PAYMENT_ATTRIBUTION_RESOLVED',
      entity_type: 'payment_transaction',
      entity_id: String(txId),
      before_json: { attribution_status: prevStatus, attributed_owner_id: prevOwnerId },
      after_json: { attribution_status: 'MANUAL_RESOLVED', attributed_owner_id: ownerId, reason },
    });

    return sendOk(res, { id: txId, attribution_status: 'MANUAL_RESOLVED', attributed_owner_id: ownerId });
  });

  app.post('/api/v1/payments/:id/reverse', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const txId = Number(req.params.id);
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const idemStoreKey = `${auth.organization.id}:POST /api/v1/payments/${txId}/reverse:${idemHeader}`;
    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const revRef = String(req.body?.reversal_reference ?? '').trim();
    const reason = String(req.body?.reason ?? '').trim();
    if (!revRef || !reason) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Reversal reference and reason are mandatory.');
    }

    const tx = store.paymentTransactions.find(
      (t) => t.id === txId && t.organization_id === auth.organization.id
    );
    if (!tx) return sendError(res, 404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
    if (tx.decision_status !== 'PAID') {
      return sendError(res, 409, 'INVALID_STATE_TRANSITION', 'Only confirmed PAID transactions can be reversed.');
    }

    const ts = nowIso();
    store.paymentReversals.push({
      id: store.nextPaymentReversalId++,
      organization_id: auth.organization.id,
      client_id: tx.client_id,
      payment_transaction_id: txId,
      case_id: tx.case_id,
      reversal_reference: revRef,
      reversal_amount: tx.amount,
      reason,
      reversed_by: auth.user.id,
      reversed_at: ts,
    });

    tx.decision_status = 'REVERSED';
    tx.updated_at = ts;

    store.paymentDecisions.push({
      id: store.nextPaymentDecisionId++,
      organization_id: auth.organization.id,
      payment_transaction_id: txId,
      previous_decision: 'PAID',
      new_decision: 'REVERSED',
      reason: `Reversal ${revRef}: ${reason}`,
      decided_by: auth.user.id,
      decided_at: ts,
    });

    const caseRec = store.cases.find((c) => c.id === tx.case_id);
    if (caseRec) recomputeCaseSettlementFlag(caseRec);

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: tx.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PAYMENT_REVERSED',
      entity_type: 'payment_transaction',
      entity_id: String(txId),
      before_json: { decision_status: 'PAID' },
      after_json: { decision_status: 'REVERSED', reversal_reference: revRef, reason },
    });

    const payload = { id: txId, decision_status: 'REVERSED', reversal_reference: revRef };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  app.post('/api/v1/cases/:id/settle', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const caseId = Number(req.params.id);
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const idemStoreKey = `${auth.organization.id}:POST /api/v1/cases/${caseId}/settle:${idemHeader}`;
    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing && existing.expires_at > Date.now()) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const notes = String(req.body?.settlement_notes ?? '').trim();
    const settlementAmountRaw = req.body?.settlement_amount;
    if (!notes) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Settlement confirmation notes are mandatory.');
    }

    const caseRec = store.cases.find(
      (c) => c.id === caseId && c.organization_id === auth.organization.id
    );
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case not found.');
    if (caseRec.settlement_status === 'CONFIRMED_SETTLED' || caseRec.case_status === 'ALREADY_PAID') {
      return sendError(res, 409, 'ALREADY_SETTLED', 'Case settlement has already been confirmed.');
    }

    const paidTxs = store.paymentTransactions.filter(
      (pt) => pt.case_id === caseId && pt.decision_status === 'PAID'
    );
    const paidTotal = sumDecimalStrings(paidTxs.map((pt) => pt.amount));
    if (toPaise(paidTotal) <= 0n && !req.body?.override_zero_paid) {
      return sendError(
        res,
        422,
        'NO_PAID_TRANSACTIONS',
        'At least one confirmed PAID transaction is required before confirming full settlement.'
      );
    }

    const settledAmtNorm =
      settlementAmountRaw !== undefined && settlementAmountRaw !== null && Number.isFinite(Number(settlementAmountRaw))
        ? toDecimalString(Number(settlementAmountRaw))
        : paidTotal;

    const ts = nowIso();
    const prevCaseStatus = caseRec.case_status;
    const prevSettlementStatus = caseRec.settlement_status;

    const openOh = store.ownershipHistory.find((oh) => oh.case_id === caseId && oh.released_at === null);
    if (openOh) openOh.released_at = ts;

    caseRec.case_status = 'ALREADY_PAID';
    caseRec.settlement_status = 'CONFIRMED_SETTLED';
    caseRec.current_owner_id = null;
    caseRec.is_locked = true;
    caseRec.row_version++;
    caseRec.updated_at = ts;

    store.caseSettlements.push({
      id: store.nextSettlementId++,
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      case_id: caseId,
      confirmed_paid_total: paidTotal,
      foreclosure_amount: caseRec.approximate_foreclosure_amount,
      settlement_amount: settledAmtNorm,
      settlement_notes: notes,
      confirmed_by: auth.user.id,
      confirmed_at: ts,
      is_active: true,
    });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'CASE_SETTLEMENT_CONFIRMED',
      entity_type: 'case',
      entity_id: String(caseId),
      before_json: { case_status: prevCaseStatus, settlement_status: prevSettlementStatus },
      after_json: {
        case_status: 'ALREADY_PAID',
        settlement_status: 'CONFIRMED_SETTLED',
        confirmed_paid_total: paidTotal,
        notes,
      },
    });

    const payload = { case_id: caseId, case_status: 'ALREADY_PAID', settlement_status: 'CONFIRMED_SETTLED' };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  // -------------------------------------------------------------------------
  // Phase 6: Reassign Paid Cases (Management-Only, Immutable Attribution)
  // -------------------------------------------------------------------------
  function computeCasePaymentBreakdown(caseId: number, orgId: number) {
    const ownershipHistory = store.ownershipHistory
      .filter((oh) => oh.case_id === caseId)
      .sort((a, b) => a.assigned_at.localeCompare(b.assigned_at) || a.id - b.id)
      .map((oh) => {
        const owner = store.users.find((u) => u.id === oh.owner_id);
        return {
          ...oh,
          owner_name: owner?.full_name ?? 'Unknown',
          owner_code: owner?.employee_code ?? '',
          assigned_by_name: store.users.find((u) => u.id === oh.assigned_by)?.full_name ?? 'System',
        };
      });

    const payments = store.paymentTransactions
      .filter((pt) => pt.case_id === caseId && pt.organization_id === orgId)
      .sort((a, b) => (a.payment_ts ?? a.created_at).localeCompare(b.payment_ts ?? b.created_at) || a.id - b.id)
      .map(hydratePaymentTx);

    const paidTx = payments.filter((p) => p.decision_status === 'PAID');
    const dacPaidTotal = sumDecimalStrings(
      paidTx.filter((p) => p.payment_type === 'DAC').map((p) => p.amount)
    );
    const ecsPaidTotal = sumDecimalStrings(
      paidTx.filter((p) => p.payment_type === 'ECS').map((p) => p.amount)
    );
    const specialPaidTotal = sumDecimalStrings(
      paidTx.filter((p) => p.payment_type === 'SPECIAL').map((p) => p.amount)
    );
    const reversedTotal = sumDecimalStrings(
      payments.filter((p) => p.decision_status === 'REVERSED').map((p) => p.amount)
    );
    const totalPaidAllTypes = sumDecimalStrings([dacPaidTotal, ecsPaidTotal, specialPaidTotal]);

    const activeSettlement = store.caseSettlements.find(
      (cs) => cs.case_id === caseId && cs.organization_id === orgId && cs.is_active
    );
    const settlement = activeSettlement
      ? {
          ...activeSettlement,
          confirmed_by_name:
            store.users.find((u) => u.id === activeSettlement.confirmed_by)?.full_name ?? 'Management',
        }
      : null;

    const lastPaid = paidTx.length > 0 ? paidTx[paidTx.length - 1] : null;
    const openOh = ownershipHistory.find((oh) => oh.released_at === null) ?? null;
    const lastOh = ownershipHistory.length > 0 ? ownershipHistory[ownershipHistory.length - 1] : null;
    const previousOh = openOh ?? lastOh;

    return {
      ownership_history: ownershipHistory,
      payments,
      settlement,
      dac_paid_total: dacPaidTotal,
      ecs_paid_total: ecsPaidTotal,
      special_paid_total: specialPaidTotal,
      reversed_total: reversedTotal,
      total_paid_all_types: totalPaidAllTypes,
      last_paid_owner_id: lastPaid?.attributed_owner_id ?? null,
      last_paid_owner_name: lastPaid?.attributed_owner_name ?? null,
      last_paid_owner_code: lastPaid?.attributed_owner_code ?? null,
      open_oh: openOh,
      previous_oh: previousOh,
    };
  }

  function isEligiblePaidCase(c: CaseRecord): boolean {
    if (c.case_status === 'RESTRICTED' || c.case_status === 'RELEASE_REQUESTED') return false;
    return c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED';
  }

  function hydrateReassignmentRow(r: PaidCaseReassignmentRecord) {
    const c = store.cases.find((ca) => ca.id === r.case_id);
    const cl = store.clients.find((cli) => cli.id === r.client_id);
    const prevU = r.previous_executive_id
      ? store.users.find((u) => u.id === r.previous_executive_id)
      : null;
    const newU = store.users.find((u) => u.id === r.new_executive_id);
    const byU = store.users.find((u) => u.id === r.reassigned_by);

    const newOh = store.ownershipHistory.find((oh) => oh.id === r.new_ownership_history_id);
    const postDacTxs = store.paymentTransactions.filter((pt) => {
      if (pt.case_id !== r.case_id || pt.organization_id !== r.organization_id) return false;
      if (pt.decision_status !== 'PAID' || pt.payment_type !== 'DAC') return false;
      if (pt.ownership_history_id === r.new_ownership_history_id) return true;
      if (!pt.payment_ts) return false;
      const pMs = Date.parse(pt.payment_ts);
      const startMs = Date.parse(r.reassigned_at);
      const endMs = newOh?.released_at ? Date.parse(newOh.released_at) : Number.POSITIVE_INFINITY;
      return (
        Number.isFinite(pMs) &&
        Number.isFinite(startMs) &&
        pMs >= startMs &&
        pMs < endMs &&
        pt.attributed_owner_id === r.new_executive_id
      );
    });

    return {
      ...r,
      customer_name: c?.customer_name ?? '',
      city: c?.city ?? '',
      bucket: c?.bucket ?? '',
      principal_outstanding: c?.principal_outstanding ?? '0.00',
      client_name: cl?.name ?? '',
      client_code: cl?.code ?? '',
      previous_executive_name: prevU?.full_name ?? null,
      previous_executive_code: prevU?.employee_code ?? null,
      new_executive_name: newU?.full_name ?? 'Executive',
      new_executive_code: newU?.employee_code ?? '',
      reassigned_by_name: byU?.full_name ?? 'Management',
      reassigned_by_code: byU?.employee_code ?? '',
      post_reassignment_dac: sumDecimalStrings(postDacTxs.map((pt) => pt.amount)),
      post_reassignment_tx_count: postDacTxs.length,
    };
  }

  function validateReassignPaidCasesInput(
    orgId: number,
    authorizedClientIds: number[],
    body: Record<string, unknown> | undefined
  ) {
    const rawIds = body?.case_ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return {
        error: {
          status: 422,
          code: 'VALIDATION_ERROR',
          message: 'Select at least one previously Paid case to reassign.',
        },
      };
    }

    const caseIds = Array.from(
      new Set(rawIds.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v > 0))
    );
    const targetExecutiveId = Number(body?.target_executive_id ?? 0);
    const reason = String(body?.reason ?? '').trim();

    if (caseIds.length === 0 || targetExecutiveId <= 0 || reason.length < 5) {
      return {
        error: {
          status: 422,
          code: 'VALIDATION_ERROR',
          message: 'Target executive, valid Paid cases, and a reason (minimum 5 characters) are mandatory.',
        },
      };
    }

    const targetExec = store.users.find(
      (u) =>
        u.id === targetExecutiveId &&
        u.organization_id === orgId &&
        u.status === 'ACTIVE' &&
        u.role === 'EMPLOYEE'
    );
    if (!targetExec) {
      return {
        error: {
          status: 422,
          code: 'INVALID_EXECUTIVE',
          message: 'Target executive must be an active Employee.',
        },
      };
    }

    const selectedCases: CaseRecord[] = [];
    for (const cid of caseIds) {
      const c = store.cases.find((ca) => ca.id === cid && ca.organization_id === orgId);
      if (!c) {
        return {
          error: {
            status: 404,
            code: 'CASE_NOT_FOUND',
            message: `Case #${cid} was not found.`,
          },
        };
      }
      if (!authorizedClientIds.includes(c.client_id)) {
        return {
          error: {
            status: 403,
            code: 'FORBIDDEN_CLIENT_SCOPE',
            message: `You do not have access to client #${c.client_id}.`,
          },
        };
      }
      if (!isEligiblePaidCase(c)) {
        return {
          error: {
            status: 409,
            code: 'INVALID_CASE_STATE',
            message: `Agreement ${c.agreement_id} is not an eligible previously Paid case.`,
          },
        };
      }
      if (!targetExec.authorized_client_ids.includes(c.client_id)) {
        return {
          error: {
            status: 403,
            code: 'FORBIDDEN_CLIENT_SCOPE',
            message: `${targetExec.full_name} is not authorized for client #${c.client_id}.`,
          },
        };
      }
      selectedCases.push(c);
    }

    return { caseIds, targetExec, reason, selectedCases };
  }

  app.get('/api/v1/reassign-paid-cases/eligible', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const clientId = Number(req.query.client_id ?? 0) || 0;
    const ownerId = Number(req.query.owner_id ?? 0) || 0;
    const city = String(req.query.city ?? '').trim();
    const bucket = String(req.query.bucket ?? '').trim();
    const q = String(req.query.q ?? '').trim().toLowerCase();

    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const rows = store.cases
      .filter((c) => {
        if (c.organization_id !== auth.organization.id) return false;
        if (!auth.authorizedClientIds.includes(c.client_id)) return false;
        if (!isEligiblePaidCase(c)) return false;
        if (clientId > 0 && c.client_id !== clientId) return false;
        if (ownerId > 0 && c.current_owner_id !== ownerId) return false;
        if (city && c.city !== city) return false;
        if (bucket && c.bucket !== bucket) return false;
        if (q) {
          const maskedMob = maskPhoneNumber(c.mobile_number) ?? '';
          const hay = `${c.agreement_id} ${c.customer_name} ${maskedMob} ${c.city}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((c) => {
        const cl = store.clients.find((cli) => cli.id === c.client_id);
        const breakdown = computeCasePaymentBreakdown(c.id, auth.organization.id);
        const currentOwner = c.current_owner_id
          ? store.users.find((u) => u.id === c.current_owner_id)
          : null;
        const prevOwnerId =
          c.current_owner_id ??
          breakdown.previous_oh?.owner_id ??
          breakdown.last_paid_owner_id ??
          null;
        const prevOwner = prevOwnerId ? store.users.find((u) => u.id === prevOwnerId) : null;
        const reasForCase = store.paidCaseReassignments
          .filter((r) => r.case_id === c.id && r.organization_id === auth.organization.id)
          .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id);

        return {
          case_id: c.id,
          agreement_id: c.agreement_id,
          client_id: c.client_id,
          client_name: cl?.name ?? '',
          client_code: cl?.code ?? '',
          customer_name: c.customer_name,
          mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
          city: c.city,
          bucket: c.bucket,
          principal_outstanding: c.principal_outstanding,
          approximate_foreclosure_amount: c.approximate_foreclosure_amount,
          case_status: c.case_status,
          settlement_status: c.settlement_status,
          is_locked: c.is_locked,
          current_owner_id: c.current_owner_id,
          current_owner_name: currentOwner?.full_name ?? null,
          current_owner_code: currentOwner?.employee_code ?? null,
          previous_executive_id: prevOwnerId,
          previous_executive_name: prevOwner?.full_name ?? null,
          previous_executive_code: prevOwner?.employee_code ?? null,
          confirmed_paid_total:
            breakdown.settlement?.confirmed_paid_total ?? breakdown.total_paid_all_types,
          settlement_amount:
            breakdown.settlement?.settlement_amount ?? breakdown.total_paid_all_types,
          settled_at: breakdown.settlement?.confirmed_at ?? null,
          paid_dac: breakdown.dac_paid_total,
          paid_ecs: breakdown.ecs_paid_total,
          paid_special: breakdown.special_paid_total,
          reassignment_count: reasForCase.length,
          last_reassigned_at: reasForCase[0]?.reassigned_at ?? null,
        };
      })
      .sort(
        (a, b) =>
          (b.last_reassigned_at ?? b.settled_at ?? '').localeCompare(
            a.last_reassigned_at ?? a.settled_at ?? ''
          ) || b.case_id - a.case_id
      );

    const total = rows.length;
    const start = (page - 1) * perPage;
    return sendOk(res, rows.slice(start, start + perPage), {
      page,
      per_page: perPage,
      total,
      total_pos: sumDecimalStrings(rows.map((r) => r.principal_outstanding)),
    });
  });

  app.get('/api/v1/reassign-paid-cases/history', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const clientId = Number(req.query.client_id ?? 0) || 0;
    const prevExecId = Number(req.query.previous_executive_id ?? 0) || 0;
    const newExecId = Number(req.query.new_executive_id ?? 0) || 0;
    const dateFrom = String(req.query.date_from ?? '').trim();
    const dateTo = String(req.query.date_to ?? '').trim();
    const q = String(req.query.q ?? '').trim().toLowerCase();

    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const rows = store.paidCaseReassignments
      .filter((r) => {
        if (r.organization_id !== auth.organization.id) return false;
        if (!auth.authorizedClientIds.includes(r.client_id)) return false;
        if (clientId > 0 && r.client_id !== clientId) return false;
        if (prevExecId > 0 && r.previous_executive_id !== prevExecId) return false;
        if (newExecId > 0 && r.new_executive_id !== newExecId) return false;
        if (dateFrom && r.reassigned_date_ist < dateFrom) return false;
        if (dateTo && r.reassigned_date_ist > dateTo) return false;
        return true;
      })
      .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id)
      .map(hydrateReassignmentRow)
      .filter((row) => {
        if (!q) return true;
        const hay = `${row.reassignment_code} ${row.agreement_id} ${row.customer_name ?? ''} ${row.previous_executive_name ?? ''} ${row.new_executive_name ?? ''} ${row.reason}`.toLowerCase();
        return hay.includes(q);
      });

    const total = rows.length;
    const start = (page - 1) * perPage;
    return sendOk(res, rows.slice(start, start + perPage), {
      page,
      per_page: perPage,
      total,
      post_reassignment_dac_total: sumDecimalStrings(
        rows.map((r) => r.post_reassignment_dac ?? '0.00')
      ),
    });
  });

  app.get('/api/v1/reassign-paid-cases/history/export', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0) || 0;
    const dateFrom = String(req.query.date_from ?? '').trim();
    const dateTo = String(req.query.date_to ?? '').trim();
    const q = String(req.query.q ?? '').trim().toLowerCase();

    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const rows = store.paidCaseReassignments
      .filter((r) => {
        if (r.organization_id !== auth.organization.id) return false;
        if (!auth.authorizedClientIds.includes(r.client_id)) return false;
        if (clientId > 0 && r.client_id !== clientId) return false;
        if (dateFrom && r.reassigned_date_ist < dateFrom) return false;
        if (dateTo && r.reassigned_date_ist > dateTo) return false;
        return true;
      })
      .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id)
      .map(hydrateReassignmentRow)
      .filter((row) => {
        if (!q) return true;
        const hay = `${row.reassignment_code} ${row.agreement_id} ${row.customer_name ?? ''} ${row.previous_executive_name ?? ''} ${row.new_executive_name ?? ''} ${row.reason}`.toLowerCase();
        return hay.includes(q);
      });

    const headers = [
      'Reassignment ID',
      'Agreement ID',
      'Previous Executive',
      'New Executive',
      'Reassigned By',
      'Reassignment Date',
      'Reassignment Time',
      'Reason',
      'Previous Ownership Reference',
      'New Ownership Reference',
      'Post-Reassignment DAC',
    ];

    const lines = [
      headers.map(csvEscape).join(','),
      ...rows.map((r) =>
        [
          r.reassignment_code,
          r.agreement_id,
          r.previous_executive_name
            ? `${r.previous_executive_name} (${r.previous_executive_code ?? ''})`
            : 'No Previous Owner',
          `${r.new_executive_name ?? ''} (${r.new_executive_code ?? ''})`,
          `${r.reassigned_by_name ?? ''} (${r.reassigned_by_code ?? ''})`,
          r.reassigned_date_ist,
          r.reassigned_time_ist,
          r.reason,
          r.previous_ownership_history_id ? `OH-${r.previous_ownership_history_id}` : 'NONE',
          `OH-${r.new_ownership_history_id}`,
          r.post_reassignment_dac ?? '0.00',
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'REASSIGNMENT_HISTORY_EXPORTED',
      entity_type: 'paid_case_reassignment',
      entity_id: 'export',
      before_json: null,
      after_json: { row_count: rows.length },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="paid_case_reassignment_history_${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
  });

  app.post('/api/v1/reassign-paid-cases/preview', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const validated = validateReassignPaidCasesInput(
      auth.organization.id,
      auth.authorizedClientIds,
      req.body as Record<string, unknown>
    );
    if ('error' in validated && validated.error) {
      return sendError(res, validated.error.status, validated.error.code, validated.error.message);
    }

    const { targetExec, reason, selectedCases } = validated;
    const items = selectedCases.map((c) => {
      const cl = store.clients.find((cli) => cli.id === c.client_id);
      const breakdown = computeCasePaymentBreakdown(c.id, auth.organization.id);
      const prevId =
        c.current_owner_id ??
        breakdown.previous_oh?.owner_id ??
        breakdown.last_paid_owner_id ??
        null;
      const prevU = prevId ? store.users.find((u) => u.id === prevId) : null;
      return {
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        client_id: c.client_id,
        client_name: cl?.name ?? '',
        city: c.city,
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        case_status: c.case_status,
        settlement_status: c.settlement_status,
        previous_executive_id: prevId,
        previous_executive_name: prevU?.full_name ?? null,
        previous_executive_code: prevU?.employee_code ?? null,
        previous_ownership_history_id: breakdown.previous_oh?.id ?? null,
        will_close_open_interval: Boolean(breakdown.open_oh),
        historical_dac: breakdown.dac_paid_total,
        historical_ecs: breakdown.ecs_paid_total,
        historical_special: breakdown.special_paid_total,
      };
    });

    return sendOk(res, {
      target_executive: {
        id: targetExec.id,
        full_name: targetExec.full_name,
        employee_code: targetExec.employee_code,
        city: targetExec.city,
      },
      reason,
      summary: {
        case_count: items.length,
        total_pos: sumDecimalStrings(items.map((i) => i.principal_outstanding)),
        already_assigned_count: items.filter((i) => i.will_close_open_interval).length,
        currently_unassigned_count: items.filter((i) => !i.will_close_open_interval).length,
        confirmed_settled_count: items.filter((i) => i.settlement_status === 'CONFIRMED_SETTLED').length,
        historical_dac_total: sumDecimalStrings(items.map((i) => i.historical_dac)),
        historical_ecs_total: sumDecimalStrings(items.map((i) => i.historical_ecs)),
        historical_special_total: sumDecimalStrings(items.map((i) => i.historical_special)),
      },
      items,
      guarantees: [
        'Existing open ownership interval (if any) will be closed at the reassignment timestamp and a new REASSIGN_PAID_CASE ownership interval will be created.',
        'Historical payment transactions and previous executive DAC attribution remain completely unchanged.',
        'Future payments will be attributed strictly by actual payment timestamp using ownership intervals.',
        'Settlement status will remain unchanged and confirmed settled cases will not be reopened automatically.',
      ],
    });
  });

  app.post('/api/v1/reassign-paid-cases/commit', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const idemStoreKey = `POST:/api/v1/reassign-paid-cases/commit:${auth.user.id}:${idemHeader}`;
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    const validated = validateReassignPaidCasesInput(
      auth.organization.id,
      auth.authorizedClientIds,
      req.body as Record<string, unknown>
    );
    if ('error' in validated && validated.error) {
      return sendError(res, validated.error.status, validated.error.code, validated.error.message);
    }

    const { targetExec, reason, selectedCases } = validated;
    const ts = nowIso();
    const { dateIst, timeIst } = formatIstDateTimeParts(ts);
    const createdRecords: ReturnType<typeof hydrateReassignmentRow>[] = [];

    for (const c of selectedCases) {
      const breakdown = computeCasePaymentBreakdown(c.id, auth.organization.id);
      const openOhRecord = store.ownershipHistory.find(
        (oh) => oh.case_id === c.id && oh.released_at === null
      );
      const prevOhId = openOhRecord?.id ?? breakdown.previous_oh?.id ?? null;
      const prevOwnerId =
        openOhRecord?.owner_id ??
        c.current_owner_id ??
        breakdown.previous_oh?.owner_id ??
        breakdown.last_paid_owner_id ??
        null;

      // Close existing open ownership interval (never mutate historical rows beyond closing open released_at)
      if (openOhRecord) {
        openOhRecord.released_at = ts;
      }

      // Create new immutable ownership interval
      const newOhId = store.nextOwnershipId++;
      store.ownershipHistory.push({
        id: newOhId,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        owner_id: targetExec.id,
        assigned_by: auth.user.id,
        assigned_at: ts,
        released_at: null,
        assignment_type: 'REASSIGN_PAID_CASE',
        assignment_batch_id: null,
        transfer_reference: null,
        release_reference: null,
      });

      // Update current owner ONLY; do NOT alter settlement_status, is_locked, case_status, or old payment transactions
      const prevCaseOwner = c.current_owner_id;
      c.current_owner_id = targetExec.id;
      c.row_version++;
      c.updated_at = ts;

      const reasId = store.nextPaidCaseReassignmentId++;
      const reasCode = `REAS-${auth.organization.id}-${String(reasId).padStart(4, '0')}`;
      const record: PaidCaseReassignmentRecord = {
        id: reasId,
        reassignment_code: reasCode,
        organization_id: auth.organization.id,
        client_id: c.client_id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        previous_executive_id: prevOwnerId,
        new_executive_id: targetExec.id,
        reassigned_by: auth.user.id,
        reassigned_at: ts,
        reassigned_date_ist: dateIst,
        reassigned_time_ist: timeIst,
        reason,
        previous_ownership_history_id: prevOhId,
        new_ownership_history_id: newOhId,
        settlement_status_snapshot: c.settlement_status,
        case_status_snapshot: c.case_status,
        created_at: ts,
      };
      store.paidCaseReassignments.push(record);
      createdRecords.push(hydrateReassignmentRow(record));

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: c.client_id,
        user_id: auth.user.id,
        role_code: 'MANAGEMENT',
        action: 'PAID_CASE_REASSIGNED',
        entity_type: 'paid_case_reassignment',
        entity_id: String(reasId),
        before_json: {
          current_owner_id: prevCaseOwner,
          previous_executive_id: prevOwnerId,
          previous_ownership_history_id: prevOhId,
          settlement_status: c.settlement_status,
          case_status: c.case_status,
        },
        after_json: {
          reassignment_code: reasCode,
          current_owner_id: targetExec.id,
          new_executive_id: targetExec.id,
          new_ownership_history_id: newOhId,
          settlement_status: c.settlement_status,
          case_status: c.case_status,
          reason,
        },
      });
    }

    store.notifications.push({
      id: store.nextNotificationId++,
      organization_id: auth.organization.id,
      user_id: targetExec.id,
      type: 'PAID_CASE_REASSIGNED',
      title: `${createdRecords.length} Paid Case${createdRecords.length === 1 ? '' : 's'} Reassigned`,
      message: `Management assigned ${createdRecords.length} previously Paid case(s) to you for additional collection. Historical payments remain with original owners.`,
      entity_type: 'paid_case_reassignment',
      entity_id: String(createdRecords[0]?.id ?? ''),
      route: '/my-cases',
      is_read: false,
      read_at: null,
      created_at: ts,
    });

    const payload = {
      reassigned_count: createdRecords.length,
      target_executive_id: targetExec.id,
      target_executive_name: targetExec.full_name,
      reassignments: createdRecords,
    };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 201,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(201).json(responseBody);
  });

  app.post('/api/v1/cases/:id/reopen-settled', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const caseId = Number(req.params.id);
    const reason = String(req.body?.reason ?? '').trim();
    const idemHeader = String(req.headers['idempotency-key'] ?? '').trim();
    const idemStoreKey = `POST:/api/v1/cases/${caseId}/reopen-settled:${auth.user.id}:${idemHeader}`;
    const reqHash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    if (idemHeader) {
      const existing = store.idempotencyStore.get(idemStoreKey);
      if (existing) {
        if (existing.request_hash !== reqHash) {
          return sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with different payload.');
        }
        return res.status(existing.response_status).json(existing.response_body);
      }
    }

    if (reason.length < 5) {
      return sendError(
        res,
        422,
        'VALIDATION_ERROR',
        'A reopening reason (minimum 5 characters) is mandatory to reopen a confirmed settled case.'
      );
    }

    const caseRec = store.cases.find(
      (c) => c.id === caseId && c.organization_id === auth.organization.id
    );
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (caseRec.case_status !== 'ALREADY_PAID' && caseRec.settlement_status !== 'CONFIRMED_SETTLED') {
      return sendError(
        res,
        409,
        'INVALID_CASE_STATE',
        'Only ALREADY_PAID or CONFIRMED_SETTLED cases can be explicitly reopened.'
      );
    }

    const ts = nowIso();
    const prevCaseStatus = caseRec.case_status;
    const prevSettlementStatus = caseRec.settlement_status;
    const hadPriorOwnership = store.ownershipHistory.some((oh) => oh.case_id === caseId);

    for (const cs of store.caseSettlements) {
      if (cs.case_id === caseId && cs.is_active) {
        cs.is_active = false;
      }
    }

    caseRec.is_locked = false;
    caseRec.settlement_status = 'UNSETTLED';
    caseRec.case_status =
      caseRec.current_owner_id !== null
        ? 'ACTIVE'
        : hadPriorOwnership
          ? 'READY_TO_ASSIGN'
          : 'UNASSIGNED';
    caseRec.row_version++;
    caseRec.updated_at = ts;
    recomputeCaseSettlementFlag(caseRec);

    recordCaseStatusHistoryEntry(
      auth.organization.id,
      caseId,
      prevCaseStatus,
      caseRec.case_status,
      auth.user.id,
      'SETTLED_CASE_REOPENED',
      `Management reopened settled case: ${reason}`
    );

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'SETTLED_CASE_REOPENED',
      entity_type: 'case',
      entity_id: String(caseId),
      before_json: {
        case_status: prevCaseStatus,
        settlement_status: prevSettlementStatus,
        is_locked: true,
      },
      after_json: {
        case_status: caseRec.case_status,
        settlement_status: caseRec.settlement_status,
        is_locked: false,
        reason,
      },
    });

    const payload = {
      case_id: caseId,
      agreement_id: caseRec.agreement_id,
      case_status: caseRec.case_status,
      settlement_status: caseRec.settlement_status,
      is_locked: caseRec.is_locked,
      reopened_at: ts,
    };
    const responseBody = { ok: true, data: payload };
    if (idemHeader) {
      store.idempotencyStore.set(idemStoreKey, {
        request_hash: reqHash,
        response_status: 200,
        response_body: responseBody,
        expires_at: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return res.status(200).json(responseBody);
  });

  // -------------------------------------------------------------------------
  // Phase 7: Management Dashboard, Employee Dashboard, Intelligence & Reports
  // -------------------------------------------------------------------------
  app.get('/api/v1/dashboard/management', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    const data = buildManagementDashboard(auth.organization.id, auth.authorizedClientIds, {
      clientId: clientId > 0 ? clientId : undefined,
      assignmentState: String(req.query.assignment_state ?? 'ALL'),
      caseStatus: String(req.query.case_status ?? '').trim() || undefined,
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      state: String(req.query.state ?? '').trim() || undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      executiveId: Number(req.query.executive_id ?? 0) || undefined,
      paymentState: String(req.query.payment_state ?? 'ALL'),
      dateFrom: String(req.query.date_from ?? '').trim() || undefined,
      dateTo: String(req.query.date_to ?? '').trim() || undefined,
      targetMonth: String(req.query.target_month ?? '').trim() || undefined,
      drillLevel: String(req.query.drill_level ?? 'AUTO'),
      sortBy: String(req.query.sort_by ?? 'pos_desc').trim() || 'pos_desc',
    });
    return sendOk(res, data);
  });

  app.post('/api/v1/dashboard/reconcile', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.body?.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    const rec = computeReconciliation(auth.organization.id, clientId > 0 ? clientId : undefined);
    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'DASHBOARD_RECONCILED',
      entity_type: 'dashboard_reconciliation_log',
      entity_id: String(Date.now()),
      before_json: null,
      after_json: rec,
    });
    return sendOk(res, rec);
  });

  app.get('/api/v1/dashboard/employee', requireAuth(false), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    const data = buildEmployeeDashboard(
      auth.organization.id,
      auth.user.id,
      auth.authorizedClientIds
    );
    return sendOk(res, data);
  });

  // -------------------------------------------------------------------------
  // Client Bucket Rules (IDFC Defaults + Per-Client Configurable Rules)
  // -------------------------------------------------------------------------
  app.get('/api/v1/clients/:id/bucket-rules', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.params.id);
    const client = store.clients.find(
      (c) => c.id === clientId && c.organization_id === auth.organization.id
    );
    if (!client) {
      return sendError(res, 404, 'CLIENT_NOT_FOUND', 'Client record not found.');
    }
    const rules = seedDefaultBucketRulesForClient(auth.organization.id, client.id);
    const ordered = [...rules].sort((a, b) => {
      const idxA = IDFC_DEFAULT_BUCKETS.findIndex((d) => d.bucket_code === a.bucket_code);
      const idxB = IDFC_DEFAULT_BUCKETS.findIndex((d) => d.bucket_code === b.bucket_code);
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB) || a.bucket_code.localeCompare(b.bucket_code);
    });
    return sendOk(res, {
      client: { id: client.id, name: client.name, code: client.code },
      rules: ordered,
    });
  });

  app.put('/api/v1/clients/:id/bucket-rules', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.params.id);
    const client = store.clients.find(
      (c) => c.id === clientId && c.organization_id === auth.organization.id
    );
    if (!client) {
      return sendError(res, 404, 'CLIENT_NOT_FOUND', 'Client record not found.');
    }
    const incoming = Array.isArray(req.body?.rules) ? (req.body.rules as Array<Record<string, unknown>>) : [];
    if (incoming.length === 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Provide at least one bucket rule to save.');
    }

    const existing = seedDefaultBucketRulesForClient(auth.organization.id, client.id);
    const beforeSnapshot = existing.map((r) => ({ ...r }));
    const ts = nowIso();

    for (const item of incoming) {
      const code = normalizeBucketCode(String(item.bucket_code ?? ''));
      if (!code) continue;
      const reqEmis = Math.max(1, Math.min(24, Math.floor(Number(item.required_emis ?? 1) || 1)));
      const mainMin = Math.max(1, Math.min(24, Math.floor(Number(item.main_min_emis ?? 1) || 1)));
      const teamMin = Math.max(1, Math.min(24, Math.floor(Number(item.team_min_emis ?? 1) || 1)));
      const rbMin = Math.max(1, Math.min(24, Math.floor(Number(item.rollback_min_emis ?? 2) || 2)));
      const displayLabel = String(item.display_label ?? code).trim().slice(0, 60) || code;

      let target = store.clientBucketRules.find(
        (r) => r.organization_id === auth.organization.id && r.client_id === client.id && r.bucket_code === code
      );
      if (!target) {
        target = {
          id: store.nextBucketRuleId++,
          organization_id: auth.organization.id,
          client_id: client.id,
          bucket_code: code,
          display_label: displayLabel,
          required_emis: reqEmis,
          main_min_emis: mainMin,
          team_min_emis: teamMin,
          rollback_min_emis: rbMin,
          main_allows_pos_clear: item.main_allows_pos_clear !== undefined ? Boolean(item.main_allows_pos_clear) : true,
          team_allows_pos_clear: item.team_allows_pos_clear !== undefined ? Boolean(item.team_allows_pos_clear) : false,
          main_rollback_allows_pos_clear: item.main_rollback_allows_pos_clear !== undefined ? Boolean(item.main_rollback_allows_pos_clear) : true,
          team_rollback_allows_pos_clear: item.team_rollback_allows_pos_clear !== undefined ? Boolean(item.team_rollback_allows_pos_clear) : false,
          settlement_counts_for_main: item.settlement_counts_for_main !== undefined ? Boolean(item.settlement_counts_for_main) : true,
          settlement_counts_for_team: item.settlement_counts_for_team !== undefined ? Boolean(item.settlement_counts_for_team) : true,
          rollback_excludes_settlement: item.rollback_excludes_settlement !== undefined ? Boolean(item.rollback_excludes_settlement) : true,
          foreclosure_counts_for_main: item.foreclosure_counts_for_main !== undefined ? Boolean(item.foreclosure_counts_for_main) : true,
          foreclosure_counts_for_team: item.foreclosure_counts_for_team !== undefined ? Boolean(item.foreclosure_counts_for_team) : true,
          is_active: item.is_active !== undefined ? Boolean(item.is_active) : true,
          created_at: ts,
          updated_at: ts,
        };
        store.clientBucketRules.push(target);
      } else {
        target.display_label = displayLabel;
        target.required_emis = reqEmis;
        target.main_min_emis = mainMin;
        target.team_min_emis = teamMin;
        target.rollback_min_emis = rbMin;
        if (item.main_allows_pos_clear !== undefined) target.main_allows_pos_clear = Boolean(item.main_allows_pos_clear);
        if (item.team_allows_pos_clear !== undefined) target.team_allows_pos_clear = Boolean(item.team_allows_pos_clear);
        if (item.main_rollback_allows_pos_clear !== undefined) target.main_rollback_allows_pos_clear = Boolean(item.main_rollback_allows_pos_clear);
        if (item.team_rollback_allows_pos_clear !== undefined) target.team_rollback_allows_pos_clear = Boolean(item.team_rollback_allows_pos_clear);
        if (item.settlement_counts_for_main !== undefined) target.settlement_counts_for_main = Boolean(item.settlement_counts_for_main);
        if (item.settlement_counts_for_team !== undefined) target.settlement_counts_for_team = Boolean(item.settlement_counts_for_team);
        if (item.rollback_excludes_settlement !== undefined) target.rollback_excludes_settlement = Boolean(item.rollback_excludes_settlement);
        if (item.foreclosure_counts_for_main !== undefined) target.foreclosure_counts_for_main = Boolean(item.foreclosure_counts_for_main);
        if (item.foreclosure_counts_for_team !== undefined) target.foreclosure_counts_for_team = Boolean(item.foreclosure_counts_for_team);
        if (item.is_active !== undefined) target.is_active = Boolean(item.is_active);
        target.updated_at = ts;
      }
    }

    const updatedRules = store.clientBucketRules
      .filter((r) => r.organization_id === auth.organization.id && r.client_id === client.id)
      .sort((a, b) => {
        const idxA = IDFC_DEFAULT_BUCKETS.findIndex((d) => d.bucket_code === a.bucket_code);
        const idxB = IDFC_DEFAULT_BUCKETS.findIndex((d) => d.bucket_code === b.bucket_code);
        return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB) || a.bucket_code.localeCompare(b.bucket_code);
      });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: client.id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'CLIENT_BUCKET_RULES_UPDATED',
      entity_type: 'client_bucket_rule',
      entity_id: String(client.id),
      before_json: beforeSnapshot,
      after_json: updatedRules,
    });

    return sendOk(res, {
      client: { id: client.id, name: client.name, code: client.code },
      rules: updatedRules,
    });
  });

  // -------------------------------------------------------------------------
  // Monthly Collection Targets & DRR CRUD (Management Only, incl. Per-Executive)
  // -------------------------------------------------------------------------
  app.get('/api/v1/targets', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const monthFilter = String(req.query.month ?? '').trim();
    const clientFilter = Number(req.query.client_id ?? 0);
    const execFilter = Number(req.query.executive_id ?? 0);
    const istToday = formatIstDateTimeParts(new Date().toISOString()).dateIst;

    const list = store.monthlyTargets
      .filter((t) => {
        if (t.organization_id !== auth.organization.id) return false;
        if (monthFilter && t.target_month !== monthFilter) return false;
        if (clientFilter > 0 && t.client_id !== clientFilter) return false;
        if (execFilter > 0 && t.executive_id !== execFilter) return false;
        return true;
      })
      .sort((a, b) => a.end_date.localeCompare(b.end_date) || a.id - b.id)
      .map((t) => {
        const startMs = Date.parse(`${istToday}T00:00:00Z`);
        const endMs = Date.parse(`${t.end_date}T00:00:00Z`);
        const remainingDays =
          Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(1, Math.floor((endMs - startMs) / 86400000) + 1)
            : 1;
        const exec = t.executive_id ? store.users.find((u) => u.id === t.executive_id) : null;
        return {
          ...t,
          client_name: t.client_id ? store.clients.find((c) => c.id === t.client_id)?.name ?? 'Client' : 'All Clients',
          executive_name: exec?.full_name ?? null,
          employee_code: exec?.employee_code ?? null,
          remaining_days: remainingDays,
        };
      });
    return sendOk(res, list);
  });

  app.post('/api/v1/targets', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const targetName = String(req.body?.target_name ?? '').trim();
    const targetMonth = String(req.body?.target_month ?? '').trim();
    const pctNum = Number(req.body?.target_percentage ?? 0);
    const startDate = String(req.body?.start_date ?? '').trim();
    const endDate = String(req.body?.end_date ?? '').trim();
    const clientIdRaw = req.body?.client_id ? Number(req.body.client_id) : null;
    const execIdRaw = req.body?.executive_id ? Number(req.body.executive_id) : null;
    const bucketRaw = String(req.body?.bucket_code ?? '').trim();
    const bucketCode = bucketRaw ? normalizeBucketCode(bucketRaw) : null;
    const scopeRaw = String(req.body?.target_scope ?? 'BOTH').trim().toUpperCase();
    const targetScope: MonthlyTargetRecord['target_scope'] =
      scopeRaw === 'MAIN' || scopeRaw === 'TEAM' ? scopeRaw : 'BOTH';

    const fields: Record<string, string> = {};
    if (!targetName) fields.target_name = 'Target name is required.';
    if (!/^\d{4}-\d{2}$/.test(targetMonth)) fields.target_month = 'Target month must be YYYY-MM.';
    if (!Number.isFinite(pctNum) || pctNum <= 0 || pctNum > 100) {
      fields.target_percentage = 'Target percentage must be between 0.01 and 100.00.';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) fields.start_date = 'Start date must be YYYY-MM-DD.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) fields.end_date = 'End date must be YYYY-MM-DD.';
    if (startDate && endDate && endDate < startDate) {
      fields.end_date = 'End date must be on or after start date.';
    }
    if (clientIdRaw !== null && !store.clients.some((c) => c.id === clientIdRaw && c.organization_id === auth.organization.id)) {
      fields.client_id = 'Invalid client selected.';
    }
    if (
      execIdRaw !== null &&
      !store.users.some(
        (u) => u.id === execIdRaw && u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE'
      )
    ) {
      fields.executive_id = 'Invalid active executive selected.';
    }
    if (Object.keys(fields).length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Please provide valid monthly target details.', fields);
    }

    const ts = nowIso();
    const created: MonthlyTargetRecord = {
      id: store.nextTargetId++,
      organization_id: auth.organization.id,
      client_id: clientIdRaw,
      executive_id: execIdRaw,
      bucket_code: bucketCode,
      target_month: targetMonth,
      target_name: targetName.slice(0, 120),
      target_percentage: pctNum.toFixed(2),
      start_date: startDate,
      end_date: endDate,
      target_scope: execIdRaw ? 'TEAM' : targetScope,
      is_active: req.body?.is_active !== undefined ? Boolean(req.body.is_active) : true,
      created_by: auth.user.id,
      created_at: ts,
      updated_at: ts,
    };
    store.monthlyTargets.push(created);

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: created.client_id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'COLLECTION_TARGET_CREATED',
      entity_type: 'monthly_collection_target',
      entity_id: String(created.id),
      before_json: null,
      after_json: created,
    });

    const exec = created.executive_id ? store.users.find((u) => u.id === created.executive_id) : null;
    return sendOk(
      res,
      {
        ...created,
        client_name: created.client_id ? store.clients.find((c) => c.id === created.client_id)?.name ?? 'Client' : 'All Clients',
        executive_name: exec?.full_name ?? null,
        employee_code: exec?.employee_code ?? null,
      },
      undefined,
      201
    );
  });

  app.post('/api/v1/targets/batch', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const rows = Array.isArray(req.body?.targets) ? (req.body.targets as Array<Record<string, unknown>>) : [];
    if (rows.length === 0 || rows.length > 50) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Provide between 1 and 50 targets in a batch.');
    }

    const validated: Array<{
      targetName: string;
      targetMonth: string;
      pctNum: number;
      startDate: string;
      endDate: string;
      clientIdRaw: number | null;
      execIdRaw: number | null;
      bucketCode: string | null;
      targetScope: MonthlyTargetRecord['target_scope'];
      isActive: boolean;
    }> = [];
    const errors: Array<{ row_index: number; field: string; message: string }> = [];

    rows.forEach((r, idx) => {
      const targetName = String(r.target_name ?? '').trim();
      const targetMonth = String(r.target_month ?? '').trim();
      const pctNum = Number(r.target_percentage ?? 0);
      const startDate = String(r.start_date ?? '').trim();
      const endDate = String(r.end_date ?? '').trim();
      const clientIdRaw = r.client_id ? Number(r.client_id) : null;
      const execIdRaw = r.executive_id ? Number(r.executive_id) : null;
      const bucketRaw = String(r.bucket_code ?? '').trim();
      const bucketCode = bucketRaw ? normalizeBucketCode(bucketRaw) : null;
      const scopeRaw = String(r.target_scope ?? 'BOTH').trim().toUpperCase();
      const targetScope: MonthlyTargetRecord['target_scope'] =
        scopeRaw === 'MAIN' || scopeRaw === 'TEAM' ? scopeRaw : 'BOTH';

      if (!targetName) errors.push({ row_index: idx, field: 'target_name', message: 'Target name required.' });
      if (!/^\d{4}-\d{2}$/.test(targetMonth)) errors.push({ row_index: idx, field: 'target_month', message: 'Invalid YYYY-MM.' });
      if (!Number.isFinite(pctNum) || pctNum <= 0 || pctNum > 100) {
        errors.push({ row_index: idx, field: 'target_percentage', message: 'Target % must be 0.01 - 100.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) errors.push({ row_index: idx, field: 'start_date', message: 'Invalid start date.' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) errors.push({ row_index: idx, field: 'end_date', message: 'Invalid achievement date.' });
      if (startDate && endDate && endDate < startDate) {
        errors.push({ row_index: idx, field: 'end_date', message: 'Achievement date cannot precede start date.' });
      }
      if (clientIdRaw !== null && !store.clients.some((c) => c.id === clientIdRaw && c.organization_id === auth.organization.id)) {
        errors.push({ row_index: idx, field: 'client_id', message: 'Invalid client.' });
      }
      if (
        execIdRaw !== null &&
        !store.users.some((u) => u.id === execIdRaw && u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE')
      ) {
        errors.push({ row_index: idx, field: 'executive_id', message: 'Invalid executive.' });
      }

      validated.push({
        targetName,
        targetMonth,
        pctNum,
        startDate,
        endDate,
        clientIdRaw,
        execIdRaw,
        bucketCode,
        targetScope: execIdRaw ? 'TEAM' : targetScope,
        isActive: r.is_active !== undefined ? Boolean(r.is_active) : true,
      });
    });

    if (errors.length > 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', `Row ${errors[0].row_index + 1}: ${errors[0].message}`, {
        batch_errors: JSON.stringify(errors),
      });
    }

    const ts = nowIso();
    const createdList: MonthlyTargetRecord[] = [];
    for (const v of validated) {
      const created: MonthlyTargetRecord = {
        id: store.nextTargetId++,
        organization_id: auth.organization.id,
        client_id: v.clientIdRaw,
        executive_id: v.execIdRaw,
        bucket_code: v.bucketCode,
        target_month: v.targetMonth,
        target_name: v.targetName.slice(0, 120),
        target_percentage: v.pctNum.toFixed(2),
        start_date: v.startDate,
        end_date: v.endDate,
        target_scope: v.targetScope,
        is_active: v.isActive,
        created_by: auth.user.id,
        created_at: ts,
        updated_at: ts,
      };
      store.monthlyTargets.push(created);
      createdList.push(created);
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'COLLECTION_TARGETS_BATCH_CREATED',
      entity_type: 'monthly_collection_target',
      entity_id: createdList.map((t) => t.id).join(','),
      before_json: null,
      after_json: { created_count: createdList.length, targets: createdList },
    });

    return sendOk(res, { created_count: createdList.length, targets: createdList }, undefined, 201);
  });

  app.patch('/api/v1/targets/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const targetId = Number(req.params.id);
    const target = store.monthlyTargets.find(
      (t) => t.id === targetId && t.organization_id === auth.organization.id
    );
    if (!target) {
      return sendError(res, 404, 'TARGET_NOT_FOUND', 'Monthly target not found.');
    }
    const before = { ...target };

    if (req.body?.target_name !== undefined) {
      const n = String(req.body.target_name).trim();
      if (!n) return sendError(res, 422, 'VALIDATION_ERROR', 'Target name cannot be empty.');
      target.target_name = n.slice(0, 120);
    }
    if (req.body?.target_month !== undefined) {
      const m = String(req.body.target_month).trim();
      if (!/^\d{4}-\d{2}$/.test(m)) return sendError(res, 422, 'VALIDATION_ERROR', 'Target month must be YYYY-MM.');
      target.target_month = m;
    }
    if (req.body?.target_percentage !== undefined) {
      const pct = Number(req.body.target_percentage);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Target percentage must be between 0.01 and 100.00.');
      }
      target.target_percentage = pct.toFixed(2);
    }
    if (req.body?.start_date !== undefined) {
      const sd = String(req.body.start_date).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(sd)) return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid start_date.');
      target.start_date = sd;
    }
    if (req.body?.end_date !== undefined) {
      const ed = String(req.body.end_date).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ed)) return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid end_date.');
      target.end_date = ed;
    }
    if (target.end_date < target.start_date) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'End date must be on or after start date.');
    }
    if (req.body?.executive_id !== undefined) {
      const exId = req.body.executive_id ? Number(req.body.executive_id) : null;
      if (
        exId !== null &&
        !store.users.some(
          (u) => u.id === exId && u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE'
        )
      ) {
        return sendError(res, 422, 'VALIDATION_ERROR', 'Invalid active executive selected.');
      }
      target.executive_id = exId;
    }
    if (req.body?.target_scope !== undefined) {
      const sc = String(req.body.target_scope).trim().toUpperCase();
      if (sc === 'MAIN' || sc === 'TEAM' || sc === 'BOTH') target.target_scope = sc;
    }
    if (req.body?.is_active !== undefined) {
      target.is_active = Boolean(req.body.is_active);
    }
    target.updated_at = nowIso();

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: target.client_id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'COLLECTION_TARGET_UPDATED',
      entity_type: 'monthly_collection_target',
      entity_id: String(target.id),
      before_json: before,
      after_json: target,
    });

    const exec = target.executive_id ? store.users.find((u) => u.id === target.executive_id) : null;
    return sendOk(res, {
      ...target,
      executive_name: exec?.full_name ?? null,
      employee_code: exec?.employee_code ?? null,
    });
  });

  app.delete('/api/v1/targets/:id', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const targetId = Number(req.params.id);
    const idx = store.monthlyTargets.findIndex(
      (t) => t.id === targetId && t.organization_id === auth.organization.id
    );
    if (idx === -1) {
      return sendError(res, 404, 'TARGET_NOT_FOUND', 'Monthly target not found.');
    }
    const [removed] = store.monthlyTargets.splice(idx, 1);

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: removed.client_id,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'COLLECTION_TARGET_DELETED',
      entity_type: 'monthly_collection_target',
      entity_id: String(removed.id),
      before_json: removed,
      after_json: null,
    });

    return sendOk(res, { deleted: true, id: removed.id });
  });

  app.get('/api/v1/intelligence', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    const data = buildIntelligenceFeed(
      auth.organization.id,
      auth.authorizedClientIds,
      clientId > 0 ? clientId : undefined
    );
    return sendOk(res, data);
  });

  app.get('/api/v1/reports/catalog', requireAuth(false), requireManagement, (_req, res) => {
    return sendOk(res, REPORT_CATALOG);
  });

  app.get('/api/v1/reports/:reportKey/export', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const reportKey = String(req.params.reportKey ?? '').trim();
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    const data = generateReportData(auth.organization.id, auth.authorizedClientIds, reportKey, {
      clientId: clientId > 0 ? clientId : undefined,
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      dateFrom: String(req.query.date_from ?? '').trim() || undefined,
      dateTo: String(req.query.date_to ?? '').trim() || undefined,
      sortBy: String(req.query.sort_by ?? 'pos_desc').trim() || 'pos_desc',
    });
    if (!data) {
      return sendError(res, 404, 'REPORT_NOT_FOUND', 'Unknown report key.');
    }

    const filename = `mahavtaar_report_${reportKey}_${new Date().toISOString().slice(0, 10)}.csv`;
    const lines = [data.columns.map((c) => csvEscape(c.label)).join(',')];
    for (const r of data.rows as Array<Record<string, unknown>>) {
      lines.push(data.columns.map((c) => csvEscape(r[c.key] ?? '')).join(','));
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'REPORT_EXPORTED',
      entity_type: 'report',
      entity_id: reportKey,
      before_json: null,
      after_json: { file_name: filename, row_count: data.rows.length },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(lines.join('\r\n'));
  });

  app.get('/api/v1/reports/:reportKey', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const reportKey = String(req.params.reportKey ?? '').trim();
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    const data = generateReportData(auth.organization.id, auth.authorizedClientIds, reportKey, {
      clientId: clientId > 0 ? clientId : undefined,
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      dateFrom: String(req.query.date_from ?? '').trim() || undefined,
      dateTo: String(req.query.date_to ?? '').trim() || undefined,
      sortBy: String(req.query.sort_by ?? 'pos_desc').trim() || 'pos_desc',
    });
    if (!data) {
      return sendError(res, 404, 'REPORT_NOT_FOUND', 'Unknown report key.');
    }

    const q = String(req.query.q ?? '').trim().toLowerCase();
    let rows = data.rows as Array<Record<string, unknown>>;
    if (q) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q))
      );
    }

    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const total = rows.length;
    const pagedRows = rows.slice((page - 1) * perPage, page * perPage);

    return sendOk(
      res,
      {
        report: data.report,
        columns: data.columns,
        rows: pagedRows,
        summary: data.summary,
        chart: data.chart,
      },
      { page, per_page: perPage, total }
    );
  });

  // -------------------------------------------------------------------------
  // Case Ownership Ledger & Flat Excel Pivot-Ready Master Export
  // -------------------------------------------------------------------------
  app.get('/api/v1/ownership/ledger', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const result = computeOwnershipLedger(auth.organization.id, auth.authorizedClientIds, {
      view: String(req.query.view ?? 'cases'),
      ownership_filter: String(req.query.ownership_filter ?? 'ALL'),
      client_id: clientId > 0 ? clientId : undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      executive_id: Number(req.query.executive_id ?? 0) || undefined,
      assignment_type: String(req.query.assignment_type ?? '').trim() || undefined,
      date_from: String(req.query.date_from ?? '').trim() || undefined,
      date_to: String(req.query.date_to ?? '').trim() || undefined,
      q: String(req.query.q ?? '').trim() || undefined,
    });

    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page ?? 25) || 25));
    const allRows = result.view === 'intervals' ? result.interval_rows : result.case_rows;
    const total = allRows.length;
    const pagedRows = allRows.slice((page - 1) * perPage, page * perPage);

    return sendOk(
      res,
      {
        view: result.view,
        summary: result.summary,
        facets: result.facets,
        rows: pagedRows,
      },
      { page, per_page: perPage, total }
    );
  });

  app.get('/api/v1/ownership/ledger/export', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const result = computeOwnershipLedger(auth.organization.id, auth.authorizedClientIds, {
      view: String(req.query.view ?? 'cases'),
      ownership_filter: String(req.query.ownership_filter ?? 'ALL'),
      client_id: clientId > 0 ? clientId : undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      executive_id: Number(req.query.executive_id ?? 0) || undefined,
      assignment_type: String(req.query.assignment_type ?? '').trim() || undefined,
      date_from: String(req.query.date_from ?? '').trim() || undefined,
      date_to: String(req.query.date_to ?? '').trim() || undefined,
      q: String(req.query.q ?? '').trim() || undefined,
    });

    const filename = `mahavtaar_ownership_${result.view}_${new Date().toISOString().slice(0, 10)}.csv`;
    const lines: string[] = [];

    if (result.view === 'intervals') {
      lines.push(
        [
          'Interval Ref', 'Agreement ID', 'Customer Name', 'Client', 'City', 'Bucket',
          'Executive Name', 'Employee Code', 'Assignment Type', 'Held From (IST)',
          'Held To (IST)', 'Days Held', 'Interval DAC', 'Interval ECS', 'Interval SPECIAL',
          'Interval Total Paid', 'State',
        ]
          .map(csvEscape)
          .join(',')
      );
      for (const r of result.interval_rows) {
        lines.push(
          [
            r.interval_ref, r.agreement_id, r.customer_name, r.client_name, r.city, r.bucket,
            r.executive_name, r.employee_code, r.assignment_type, r.assigned_ist,
            r.released_ist, r.duration_days, r.interval_dac, r.interval_ecs, r.interval_special,
            r.interval_total_paid, r.state,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    } else {
      lines.push(
        [
          'Agreement ID', 'Customer Name', 'Mobile Number', 'Client', 'City', 'Bucket',
          'Case Status', 'Settlement Status', 'Owners Count', 'Never Assigned',
          'Current Owner', 'Current Owner Code', 'First Assigned (UTC)', 'Current Since (UTC)',
          'Days With Current Owner', 'Prior Owners Chain', 'Principal Outstanding', 'EMI Amount', 'Total Paid',
        ]
          .map(csvEscape)
          .join(',')
      );
      for (const r of result.case_rows) {
        lines.push(
          [
            r.agreement_id, r.customer_name, r.mobile_number, r.client_name, r.city, r.bucket,
            r.case_status, r.settlement_status, r.owner_count, r.never_assigned ? 'YES' : 'NO',
            r.current_owner_name ?? 'Unassigned', r.current_owner_code ?? '', r.first_assigned_at ?? '',
            r.current_assigned_at ?? '', r.days_with_current_owner, r.prior_owners_chain,
            r.principal_outstanding, r.emi_amount, r.total_paid,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'OWNERSHIP_LEDGER_EXPORTED',
      entity_type: 'ownership_ledger',
      entity_id: result.view,
      before_json: null,
      after_json: { file_name: filename, row_count: lines.length - 1 },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send('\uFEFF' + lines.join('\r\n'));
  });

  app.get('/api/v1/exports/pivot-master.csv', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const rows = buildPivotMasterRows(auth.organization.id, auth.authorizedClientIds, {
      clientId: clientId > 0 ? clientId : undefined,
      assignmentState: String(req.query.assignment_state ?? 'ALL'),
      bucket: String(req.query.bucket ?? '').trim() || undefined,
      city: String(req.query.city ?? '').trim() || undefined,
      executiveId: Number(req.query.executive_id ?? 0) || undefined,
      paymentState: String(req.query.payment_state ?? 'ALL'),
      dateFrom: String(req.query.date_from ?? '').trim() || undefined,
      dateTo: String(req.query.date_to ?? '').trim() || undefined,
      standardFeedback: String(req.query.standard_feedback ?? '').trim() || undefined,
      nonContactableReason: String(req.query.non_contactable_reason ?? '').trim() || undefined,
      availability: String(req.query.availability ?? '').trim() || undefined,
      feedbackType: String(req.query.feedback_type ?? '').trim() || undefined,
      ref1StandardFeedback: String(req.query.ref1_standard_feedback ?? '').trim() || undefined,
      ref2StandardFeedback: String(req.query.ref2_standard_feedback ?? '').trim() || undefined,
      reachabilityCombo: String(req.query.reachability_combo ?? '').trim() || undefined,
    });

    const filename = `mahavtaar_pivot_master_${new Date().toISOString().slice(0, 10)}.csv`;
    const headers = [
      'agreement_id', 'client_name', 'customer_name', 'mobile_number', 'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
      'city', 'bucket', 'assignment_status', 'current_owner_name', 'current_owner_code', 'owner_count', 'never_assigned_flag',
      'first_assigned_date_ist', 'current_since_date_ist', 'prior_owners_chain',
      'payment_state', 'case_status', 'settlement_status',
      'availability', 'standard_feedback', 'non_contactable_reason', 'detailed_feedback',
      'ref1_availability', 'ref1_standard_feedback', 'ref1_non_contactable_reason', 'ref1_detailed_feedback',
      'ref2_availability', 'ref2_standard_feedback', 'ref2_non_contactable_reason', 'ref2_detailed_feedback',
      'feedback_type', 'reachability_combo', 'last_feedback_ist',
      'pos_range_band', 'emi_range_band',
      'emi_amount', 'principal_outstanding', 'approximate_foreclosure_amount',
      'dac_paid', 'ecs_paid', 'special_paid', 'total_paid', 'remaining_pos', 'remaining_foreclosure',
      'total_emis', 'qualifies_main_paid', 'qualifies_team_paid', 'qualifies_main_rollback', 'qualifies_team_rollback',
    ];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push(headers.map((h) => csvEscape((r as Record<string, unknown>)[h] ?? '')).join(','));
    }

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: clientId > 0 ? clientId : null,
      user_id: auth.user.id,
      role_code: 'MANAGEMENT',
      action: 'PIVOT_MASTER_EXPORTED',
      entity_type: 'pivot_export',
      entity_id: filename,
      before_json: null,
      after_json: { row_count: rows.length },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send('\uFEFF' + lines.join('\r\n'));
  });

  // -------------------------------------------------------------------------
  // M4 Notifications Endpoints
  // -------------------------------------------------------------------------
  app.get('/api/v1/notifications', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const allUserNotifs = store.notifications
      .filter((n) => n.organization_id === auth.organization.id && n.user_id === auth.user.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const unreadCount = allUserNotifs.filter((n) => !n.is_read).length;
    return sendOk(res, allUserNotifs.slice(0, 40), {
      page: 1,
      per_page: 40,
      total: allUserNotifs.length,
      unread_count: unreadCount,
    });
  });

  app.post('/api/v1/notifications/read-all', requireAuth(true), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    const ts = nowIso();
    let updated = 0;
    for (const n of store.notifications) {
      if (n.organization_id === auth.organization.id && n.user_id === auth.user.id && !n.is_read) {
        n.is_read = true;
        n.read_at = ts;
        updated++;
      }
    }
    return sendOk(res, { updated_count: updated });
  });

  app.post('/api/v1/notifications/:id/read', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const nid = Number(req.params.id);
    const n = store.notifications.find(
      (x) => x.id === nid && x.organization_id === auth.organization.id && x.user_id === auth.user.id
    );
    if (!n) return sendError(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    n.is_read = true;
    n.read_at = nowIso();
    return sendOk(res, n);
  });

  // -------------------------------------------------------------------------
  // Global Search & Audit
  // -------------------------------------------------------------------------
  app.get('/api/v1/search', requireAuth(false), (req, res) => {
    const { user, organization, authorizedClientIds } = res.locals.auth as AuthContext;
    const q = String(req.query.q ?? '').trim().toLowerCase();
    if (!q) return sendOk(res, { cases: [], clients: [], users: [] });

    const matchedCases = store.cases
      .filter(
        (c) =>
          c.organization_id === organization.id &&
          (user.role === 'MANAGEMENT' ||
            (authorizedClientIds.includes(c.client_id) && c.current_owner_id === user.id)) &&
          (c.agreement_id.toLowerCase().includes(q) ||
            c.customer_name.toLowerCase().includes(q) ||
            (maskPhoneNumber(c.mobile_number) ?? '').toLowerCase().includes(q))
      )
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
        city: c.city,
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        case_status: c.case_status,
      }));

    const matchedClients = store.clients
      .filter(
        (c) =>
          c.organization_id === organization.id &&
          (user.role === 'MANAGEMENT' || authorizedClientIds.includes(c.id)) &&
          (c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
      )
      .slice(0, 5)
      .map((c) => ({ id: c.id, name: c.name, code: c.code, status: c.status }));

    const matchedUsers =
      user.role === 'MANAGEMENT'
        ? store.users
            .filter(
              (u) =>
                u.organization_id === organization.id &&
                (u.full_name.toLowerCase().includes(q) ||
                  u.employee_code.toLowerCase().includes(q) ||
                  u.mobile_number.includes(q))
            )
            .slice(0, 5)
            .map((u) => ({
              id: u.id,
              full_name: u.full_name,
              employee_code: u.employee_code,
              city: u.city,
              role: u.role,
              status: u.status,
            }))
        : [];

    return sendOk(res, { cases: matchedCases, clients: matchedClients, users: matchedUsers });
  });

  app.get('/api/v1/audit', requireAuth(false), requireManagement, (req, res) => {
    const { organization } = res.locals.auth as AuthContext;
    const rows = store.auditLogs.filter((a) => a.organization_id === organization.id).slice(0, 80);
    return sendOk(res, rows, { page: 1, per_page: 80, total: rows.length });
  });

  app.post('/api/v1/cases/:id/reveal-phone', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const caseId = Number(req.params.id);
    const caseRec = store.cases.find((c) => c.id === caseId && c.organization_id === auth.organization.id);
    if (!caseRec) return sendError(res, 404, 'CASE_NOT_FOUND', 'Case record not found.');
    if (!auth.authorizedClientIds.includes(caseRec.client_id)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (auth.user.role !== 'MANAGEMENT' && caseRec.current_owner_id !== auth.user.id) {
      return sendError(res, 403, 'FORBIDDEN_CASE_ACCESS', 'You can only reveal numbers for cases assigned to you.');
    }

    const rawSlot = String(req.body?.slot ?? 'MAIN').trim().toUpperCase();
    const slot: 'MAIN' | 'REF1' | 'REF2' | 'ALT' =
      rawSlot === 'REF1' || rawSlot === 'REF2' || rawSlot === 'ALT' ? rawSlot : 'MAIN';
    const phoneNumber =
      slot === 'REF1'
        ? caseRec.ref1_mobile
        : slot === 'REF2'
        ? caseRec.ref2_mobile
        : slot === 'ALT'
        ? caseRec.alternate_mobile ?? null
        : caseRec.mobile_number;
    if (!phoneNumber || !String(phoneNumber).trim()) {
      return sendError(res, 422, 'NO_NUMBER_ON_SLOT', `No mobile number stored for slot ${slot}.`);
    }

    const masked = maskPhoneNumber(phoneNumber) ?? 'XXXX';
    const ts = nowIso();
    const session: CaseCallSessionRecord = {
      id: store.nextCallSessionId++,
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      user_id: auth.user.id,
      phone_slot: slot,
      masked_number: masked,
      started_at: ts,
      ended_at: null,
      duration_seconds: null,
      feedback_id: null,
      status: 'OPEN',
    };
    store.callSessions.push(session);
    store.activeUserCaseMap.set(auth.user.id, { case_id: caseRec.id, opened_at: ts });

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: caseRec.client_id,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'PHONE_NUMBER_REVEALED_CALL_STARTED',
      entity_type: 'case',
      entity_id: String(caseRec.id),
      before_json: null,
      after_json: { session_id: session.id, slot, masked_number: masked },
    });

    return res.status(201).json({
      ok: true,
      data: {
        session_id: session.id,
        case_id: caseRec.id,
        slot,
        phone_number: String(phoneNumber),
        masked_number: masked,
        started_at: ts,
      },
    });
  });

  app.get('/api/v1/work-mode', requireAuth(false), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    let current = store.workSessions
      .filter((s) => s.organization_id === auth.organization.id && s.user_id === auth.user.id && s.ended_at === null)
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];

    if (!current) {
      const ts = nowIso();
      current = {
        id: store.nextWorkSessionId++,
        organization_id: auth.organization.id,
        user_id: auth.user.id,
        state: 'WORKING',
        reason: 'Shift Started',
        started_at: ts,
        ended_at: null,
        duration_seconds: null,
        last_heartbeat_at: ts,
      };
      store.workSessions.push(current);
    }

    const todayIst = formatIstDateTimeParts(nowIso()).dateIst;
    const nowMs = Date.now();
    let workingSec = 0;
    let breakSec = 0;
    let idleSec = 0;
    for (const s of store.workSessions) {
      if (s.organization_id !== auth.organization.id || s.user_id !== auth.user.id) continue;
      if (formatIstDateTimeParts(s.started_at).dateIst !== todayIst) continue;
      const dur = s.duration_seconds !== null ? s.duration_seconds : Math.max(0, Math.round((nowMs - Date.parse(s.started_at)) / 1000));
      if (s.state === 'WORKING') workingSec += dur;
      else if (s.state === 'ON_BREAK') breakSec += dur;
      else if (s.state === 'IDLE') idleSec += dur;
    }

    const callsToday = store.callSessions.filter(
      (cs) =>
        cs.organization_id === auth.organization.id &&
        cs.user_id === auth.user.id &&
        formatIstDateTimeParts(cs.started_at).dateIst === todayIst
    ).length;

    const fbToday = store.feedback.filter(
      (f) =>
        f.organization_id === auth.organization.id &&
        f.user_id === auth.user.id &&
        formatIstDateTimeParts(f.created_at).dateIst === todayIst
    );
    const callDurs = fbToday.map((f) => f.call_duration_seconds).filter((n): n is number => typeof n === 'number' && n > 0);
    const gapDurs = fbToday.map((f) => f.feedback_gap_seconds).filter((n): n is number => typeof n === 'number' && n > 0);

    return sendOk(res, {
      state: current.state,
      current_session: current,
      today: {
        working_seconds: workingSec,
        break_seconds: breakSec,
        idle_seconds: idleSec,
        calls_revealed_today: callsToday,
        feedback_submitted_today: fbToday.length,
        avg_call_duration_seconds: callDurs.length > 0 ? Math.round(callDurs.reduce((a, b) => a + b, 0) / callDurs.length) : null,
        avg_feedback_gap_seconds: gapDurs.length > 0 ? Math.round(gapDurs.reduce((a, b) => a + b, 0) / gapDurs.length) : null,
      },
    });
  });

  app.post('/api/v1/work-mode', requireAuth(true), (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const rawState = String(req.body?.state ?? 'WORKING').trim().toUpperCase();
    if (rawState !== 'WORKING' && rawState !== 'ON_BREAK' && rawState !== 'IDLE') {
      return sendError(res, 422, 'VALIDATION_ERROR', 'State must be WORKING, ON_BREAK, or IDLE.');
    }
    const state = rawState as WorkStateCode;
    const reason = String(req.body?.reason ?? '').trim();
    const heartbeat = Boolean(req.body?.heartbeat);
    const ts = nowIso();

    const current = store.workSessions
      .filter((s) => s.organization_id === auth.organization.id && s.user_id === auth.user.id && s.ended_at === null)
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];

    const activeCaseIdParam = req.body?.active_case_id;
    if (activeCaseIdParam === null) {
      store.activeUserCaseMap.delete(auth.user.id);
    } else if (activeCaseIdParam !== undefined && Number(activeCaseIdParam) > 0) {
      const cid = Number(activeCaseIdParam);
      const caseMatch = store.cases.find((c) => c.id === cid && c.organization_id === auth.organization.id);
      if (caseMatch && (auth.user.role === 'MANAGEMENT' || caseMatch.current_owner_id === auth.user.id)) {
        store.activeUserCaseMap.set(auth.user.id, { case_id: caseMatch.id, opened_at: ts });
      }
    }

    if (heartbeat && current && current.state === state) {
      current.last_heartbeat_at = ts;
      return sendOk(res, { state, session: current });
    }
    if (current && current.state === state && (!reason || reason === (current.reason ?? ''))) {
      current.last_heartbeat_at = ts;
      return sendOk(res, { state, session: current });
    }

    if (current) {
      current.ended_at = ts;
      current.duration_seconds = Math.max(1, Math.round((Date.parse(ts) - Date.parse(current.started_at)) / 1000));
    }

    const finalReason =
      reason ||
      (state === 'ON_BREAK'
        ? 'Tea / Short Break'
        : state === 'IDLE'
        ? 'No user activity detected (Auto-Idle)'
        : 'Active Work Resumed');

    const created: UserWorkSessionRecord = {
      id: store.nextWorkSessionId++,
      organization_id: auth.organization.id,
      user_id: auth.user.id,
      state,
      reason: finalReason,
      started_at: ts,
      ended_at: null,
      duration_seconds: null,
      last_heartbeat_at: ts,
    };
    store.workSessions.push(created);

    recordAudit(res, {
      organization_id: auth.organization.id,
      client_id: null,
      user_id: auth.user.id,
      role_code: auth.user.role,
      action: 'USER_WORK_STATE_CHANGED',
      entity_type: 'user_work_session',
      entity_id: String(created.id),
      before_json: current ? { state: current.state } : null,
      after_json: { state, reason: finalReason },
    });

    return sendOk(res, { state, session: created });
  });

  app.get('/api/v1/work-mode/monitor', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const todayIst = formatIstDateTimeParts(nowIso()).dateIst;
    const nowMs = Date.now();
    const employees = store.users
      .filter((u) => u.organization_id === auth.organization.id && u.role === 'EMPLOYEE' && u.status === 'ACTIVE')
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    const executives = employees.map((emp) => {
      const cur = store.workSessions
        .filter((s) => s.organization_id === auth.organization.id && s.user_id === emp.id && s.ended_at === null)
        .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];

      let workingSec = 0;
      let breakSec = 0;
      let idleSec = 0;
      for (const s of store.workSessions) {
        if (s.organization_id !== auth.organization.id || s.user_id !== emp.id) continue;
        if (formatIstDateTimeParts(s.started_at).dateIst !== todayIst) continue;
        const dur = s.duration_seconds !== null ? s.duration_seconds : Math.max(0, Math.round((nowMs - Date.parse(s.started_at)) / 1000));
        if (s.state === 'WORKING') workingSec += dur;
        else if (s.state === 'ON_BREAK') breakSec += dur;
        else if (s.state === 'IDLE') idleSec += dur;
      }

      const callsToday = store.callSessions.filter(
        (cs) =>
          cs.organization_id === auth.organization.id &&
          cs.user_id === emp.id &&
          formatIstDateTimeParts(cs.started_at).dateIst === todayIst
      ).length;

      const fbToday = store.feedback
        .filter(
          (f) =>
            f.organization_id === auth.organization.id &&
            f.user_id === emp.id &&
            formatIstDateTimeParts(f.created_at).dateIst === todayIst
        )
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      const callDurs = fbToday.map((f) => f.call_duration_seconds).filter((n): n is number => typeof n === 'number' && n > 0);
      const gapDurs = fbToday.map((f) => f.feedback_gap_seconds).filter((n): n is number => typeof n === 'number' && n > 0);

      const openCall = store.callSessions
        .filter((cs) => cs.organization_id === auth.organization.id && cs.user_id === emp.id && cs.status === 'OPEN')
        .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];
      const openCallCase = openCall ? store.cases.find((c) => c.id === openCall.case_id) : null;
      const mappedActive = store.activeUserCaseMap.get(emp.id);
      const mappedCase = mappedActive ? store.cases.find((c) => c.id === mappedActive.case_id) : null;
      const activeCaseObj = openCallCase
        ? {
            case_id: openCallCase.id,
            agreement_id: openCallCase.agreement_id,
            customer_name: openCallCase.customer_name,
            city: openCallCase.city,
            bucket: openCallCase.bucket,
            principal_outstanding: openCallCase.principal_outstanding,
            opened_at: openCall!.started_at,
          }
        : mappedCase
        ? {
            case_id: mappedCase.id,
            agreement_id: mappedCase.agreement_id,
            customer_name: mappedCase.customer_name,
            city: mappedCase.city,
            bucket: mappedCase.bucket,
            principal_outstanding: mappedCase.principal_outstanding,
            opened_at: mappedActive!.opened_at,
          }
        : null;

      const openPingsCount = store.managementPings.filter(
        (p) =>
          p.organization_id === auth.organization.id &&
          p.from_user_id === emp.id &&
          (p.status === 'OPEN' || p.status === 'ACKNOWLEDGED')
      ).length;

      return {
        user_id: emp.id,
        full_name: emp.full_name,
        employee_code: emp.employee_code,
        city: emp.city,
        current_state: cur?.state ?? 'OFFLINE',
        current_reason: cur?.reason ?? null,
        state_since: cur?.started_at ?? null,
        working_seconds_today: workingSec,
        break_seconds_today: breakSec,
        idle_seconds_today: idleSec,
        calls_revealed_today: callsToday,
        feedback_count_today: fbToday.length,
        last_feedback_at: fbToday[0]?.created_at ?? null,
        avg_call_duration_seconds: callDurs.length > 0 ? Math.round(callDurs.reduce((a, b) => a + b, 0) / callDurs.length) : null,
        avg_feedback_gap_seconds: gapDurs.length > 0 ? Math.round(gapDurs.reduce((a, b) => a + b, 0) / gapDurs.length) : null,
        active_case: activeCaseObj,
        active_call:
          openCall && openCallCase
            ? {
                session_id: openCall.id,
                case_id: openCallCase.id,
                agreement_id: openCallCase.agreement_id,
                customer_name: openCallCase.customer_name,
                slot: openCall.phone_slot,
                started_at: openCall.started_at,
                elapsed_seconds: Math.max(0, Math.round((nowMs - Date.parse(openCall.started_at)) / 1000)),
              }
            : null,
        open_pings_count: openPingsCount,
      };
    });

    const openPings = store.managementPings
      .filter((p) => p.organization_id === auth.organization.id && p.status !== 'RESOLVED')
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
      .slice(0, 30)
      .map((p) => {
        const c = store.cases.find((cs) => cs.id === p.case_id);
        const u = store.users.find((usr) => usr.id === p.from_user_id);
        return {
          ...p,
          customer_name: c?.customer_name ?? '',
          city: c?.city ?? '',
          bucket: c?.bucket ?? '',
          principal_outstanding: c?.principal_outstanding ?? '0.00',
          from_user_name: u?.full_name ?? 'User',
          from_employee_code: u?.employee_code ?? '',
        };
      });

    // Unified Movement & Incident Timeline (Ownership changes, Releases, Statuses, Calls, Pings, Work states)
    const userById = new Map(store.users.map((u) => [u.id, u]));
    const caseById = new Map(store.cases.map((c) => [c.id, c]));
    const movementEvents: Array<{
      id: string;
      event_type: string;
      actor_name: string;
      case_id: number | null;
      agreement_id: string | null;
      summary: string;
      created_at: string;
    }> = [];

    for (const sh of store.caseStatusHistory) {
      if (sh.organization_id !== auth.organization.id) continue;
      const c = caseById.get(sh.case_id);
      const u = userById.get(sh.changed_by);
      movementEvents.push({
        id: `sh-${sh.id}`,
        event_type: sh.source_event,
        actor_name: u?.full_name ?? 'System',
        case_id: sh.case_id,
        agreement_id: c?.agreement_id ?? null,
        summary: `${c?.agreement_id ?? `Case #${sh.case_id}`}: ${sh.from_status ?? 'NEW'} → ${sh.to_status}${sh.remarks ? ` (${sh.remarks})` : ''}`,
        created_at: sh.created_at,
      });
    }
    for (const cs of store.callSessions.slice(-60)) {
      if (cs.organization_id !== auth.organization.id) continue;
      const c = caseById.get(cs.case_id);
      const u = userById.get(cs.user_id);
      movementEvents.push({
        id: `cs-${cs.id}`,
        event_type: `CALL_${cs.phone_slot}_${cs.status}`,
        actor_name: u?.full_name ?? 'Executive',
        case_id: cs.case_id,
        agreement_id: c?.agreement_id ?? null,
        summary: `Dialed ${cs.phone_slot} (${cs.masked_number}) on ${c?.agreement_id ?? `Case #${cs.case_id}`}${cs.duration_seconds ? ` · ${cs.duration_seconds}s` : ' · Live'}`,
        created_at: cs.started_at,
      });
    }
    for (const p of store.managementPings) {
      if (p.organization_id !== auth.organization.id) continue;
      const u = userById.get(p.from_user_id);
      movementEvents.push({
        id: `ping-${p.id}`,
        event_type: `PING_${p.status}`,
        actor_name: u?.full_name ?? 'Executive',
        case_id: p.case_id,
        agreement_id: p.agreement_id,
        summary: `[${p.category}] ${p.agreement_id}: ${p.note}`,
        created_at: p.created_at,
      });
    }
    for (const ws of store.workSessions.slice(-60)) {
      if (ws.organization_id !== auth.organization.id) continue;
      const u = userById.get(ws.user_id);
      if (!u || u.role !== 'EMPLOYEE') continue;
      movementEvents.push({
        id: `ws-${ws.id}`,
        event_type: `WORK_${ws.state}`,
        actor_name: u.full_name,
        case_id: null,
        agreement_id: null,
        summary: `${u.full_name} → ${ws.state}${ws.reason ? ` (${ws.reason})` : ''}`,
        created_at: ws.started_at,
      });
    }

    movementEvents.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

    return sendOk(res, {
      executives,
      open_pings: openPings,
      movement_timeline: movementEvents.slice(0, 60),
    });
  });

  app.get('/api/v1/dashboard/master-pivot', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.query.client_id ?? 0);
    if (clientId > 0 && !auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }

    const bucketFilter = String(req.query.bucket ?? '').trim();
    const sizeFilter = String(req.query.size_class ?? 'ALL').trim().toUpperCase();
    const rangeFilter = String(req.query.pos_range ?? 'ALL').trim().toUpperCase();

    const clientsById = new Map(store.clients.map((cl) => [cl.id, cl]));
    const { paidCaseIds } = getCasePaymentFlags(auth.organization.id);

    const getRangeKey = (pos: number): string => {
      if (pos <= 10000) return '0_10K';
      if (pos <= 25000) return '10K_25K';
      if (pos <= 50000) return '25K_50K';
      if (pos <= 100000) return '50K_1L';
      if (pos <= 500000) return '1L_5L';
      return '5L_PLUS';
    };

    const baseCases = store.cases.filter((c) => {
      if (c.organization_id !== auth.organization.id) return false;
      if (!auth.authorizedClientIds.includes(c.client_id)) return false;
      if (clientId > 0 && c.client_id !== clientId) return false;
      if (bucketFilter && c.bucket !== bucketFilter) return false;
      const cl = clientsById.get(c.client_id);
      const small = isSmallCase(c, cl);
      if (sizeFilter === 'SMALL' && !small) return false;
      if (sizeFilter === 'LARGE' && small) return false;
      if (rangeFilter !== 'ALL' && rangeFilter !== '' && getRangeKey(Number(c.principal_outstanding)) !== rangeFilter) {
        return false;
      }
      return true;
    });

    const isPaidClosed = (c: CaseRecord) =>
      paidCaseIds.has(c.id) || c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED';

    const assignedActive = baseCases.filter((c) => c.current_owner_id !== null && !isPaidClosed(c));
    const unassignedRem = baseCases.filter((c) => c.current_owner_id === null && !isPaidClosed(c));
    const freshUnassigned = unassignedRem.filter((c) => c.case_status === 'UNASSIGNED');
    const readyPool = unassignedRem.filter((c) => c.case_status === 'READY_TO_ASSIGN');
    const releaseReq = baseCases.filter((c) => c.case_status === 'RELEASE_REQUESTED');
    const paidClosed = baseCases.filter(isPaidClosed);
    const smallList = baseCases.filter((c) => isSmallCase(c, clientsById.get(c.client_id)));
    const largeList = baseCases.filter((c) => !isSmallCase(c, clientsById.get(c.client_id)));

    const activeClient = clientId > 0 ? clientsById.get(clientId) : clientsById.get(auth.authorizedClientIds[0] ?? 1);
    const smallRuleSummary = activeClient
      ? `POS ≤ ₹${Number(activeClient.small_case_pos_limit ?? '25000').toLocaleString('en-IN')} ${activeClient.small_case_rule_mode ?? 'AND'} EMI ≤ ₹${Number(activeClient.small_case_emi_limit ?? '5000').toLocaleString('en-IN')}`
      : 'POS ≤ ₹25,000 AND EMI ≤ ₹5,000';

    const bucketMap = new Map<string, CaseRecord[]>();
    for (const c of baseCases) {
      const arr = bucketMap.get(c.bucket) ?? [];
      arr.push(c);
      bucketMap.set(c.bucket, arr);
    }
    const bucketPivot = Array.from(bucketMap.entries())
      .map(([bucket, list]) => {
        const closed = list.filter(isPaidClosed);
        const unassigned = list.filter((c) => c.current_owner_id === null && !isPaidClosed(c));
        const pending = list.filter((c) => c.current_owner_id !== null && !isPaidClosed(c));
        const small = list.filter((c) => isSmallCase(c, clientsById.get(c.client_id)));
        return {
          bucket,
          total_cases: list.length,
          total_pos: sumDecimalStrings(list.map((c) => c.principal_outstanding)),
          unassigned_cases: unassigned.filter((c) => c.case_status === 'UNASSIGNED').length,
          ready_pool_cases: unassigned.filter((c) => c.case_status === 'READY_TO_ASSIGN').length,
          active_pending_cases: pending.length,
          release_requested_cases: list.filter((c) => c.case_status === 'RELEASE_REQUESTED').length,
          closed_paid_cases: closed.length,
          small_cases: small.length,
          large_cases: list.length - small.length,
        };
      })
      .sort((a, b) => a.bucket.localeCompare(b.bucket));

    const rangeDefs = [
      { range_key: '0_10K', label: '₹0 – ₹10,000 (Micro)' },
      { range_key: '10K_25K', label: '₹10,001 – ₹25,000 (Small)' },
      { range_key: '25K_50K', label: '₹25,001 – ₹50,000 (Lower-Mid)' },
      { range_key: '50K_1L', label: '₹50,001 – ₹1,00,000 (Mid)' },
      { range_key: '1L_5L', label: '₹1,00,001 – ₹5,00,000 (High Value)' },
      { range_key: '5L_PLUS', label: '> ₹5,00,000 (Top Value / HNI)' },
    ];
    const sizeRanges = rangeDefs.map((def) => {
      const list = baseCases.filter((c) => getRangeKey(Number(c.principal_outstanding)) === def.range_key);
      return {
        range_key: def.range_key,
        label: def.label,
        case_count: list.length,
        total_pos: sumDecimalStrings(list.map((c) => c.principal_outstanding)),
        pending_count: list.filter((c) => c.current_owner_id !== null && !isPaidClosed(c)).length,
        closed_paid_count: list.filter(isPaidClosed).length,
        unassigned_count: list.filter((c) => c.current_owner_id === null && !isPaidClosed(c)).length,
        small_rule_matched_count: list.filter((c) => isSmallCase(c, clientsById.get(c.client_id))).length,
      };
    });

    const caseIdSet = new Set(baseCases.map((c) => c.id));
    const dateMap = new Map<string, { cases: Set<number>; posList: string[]; batches: Set<number>; execs: Set<number> }>();
    for (const oh of store.ownershipHistory) {
      if (oh.organization_id !== auth.organization.id || !caseIdSet.has(oh.case_id)) continue;
      const dateIst = formatIstDateTimeParts(oh.assigned_at).dateIst;
      let entry = dateMap.get(dateIst);
      if (!entry) {
        entry = { cases: new Set(), posList: [], batches: new Set(), execs: new Set() };
        dateMap.set(dateIst, entry);
      }
      if (!entry.cases.has(oh.case_id)) {
        entry.cases.add(oh.case_id);
        const c = baseCases.find((ca) => ca.id === oh.case_id);
        if (c) entry.posList.push(c.principal_outstanding);
      }
      if (oh.assignment_batch_id) entry.batches.add(oh.assignment_batch_id);
      entry.execs.add(oh.owner_id);
    }
    const dateAssignments = Array.from(dateMap.entries())
      .map(([date_ist, e]) => ({
        date_ist,
        assigned_cases: e.cases.size,
        assigned_pos: sumDecimalStrings(e.posList),
        batches_count: e.batches.size,
        executives_count: e.execs.size,
      }))
      .sort((a, b) => b.date_ist.localeCompare(a.date_ist))
      .slice(0, 30);

    return sendOk(res, {
      funnel: {
        total_uploaded: baseCases.length,
        total_uploaded_pos: sumDecimalStrings(baseCases.map((c) => c.principal_outstanding)),
        assigned_active: assignedActive.length,
        assigned_active_pos: sumDecimalStrings(assignedActive.map((c) => c.principal_outstanding)),
        unassigned_remaining: unassignedRem.length,
        unassigned_remaining_pos: sumDecimalStrings(unassignedRem.map((c) => c.principal_outstanding)),
        fresh_unassigned: freshUnassigned.length,
        ready_to_assign: readyPool.length,
        release_requested: releaseReq.length,
        already_paid_or_settled: paidClosed.length,
        already_paid_pos: sumDecimalStrings(paidClosed.map((c) => c.principal_outstanding)),
        small_cases_count: smallList.length,
        small_cases_pos: sumDecimalStrings(smallList.map((c) => c.principal_outstanding)),
        large_cases_count: largeList.length,
        large_cases_pos: sumDecimalStrings(largeList.map((c) => c.principal_outstanding)),
      },
      small_rule_summary: smallRuleSummary,
      bucket_pivot: bucketPivot,
      size_ranges: sizeRanges,
      date_assignments: dateAssignments,
    });
  });

  app.get('/api/v1/imports/client-schema/:clientId', requireAuth(false), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const clientId = Number(req.params.clientId);
    const client = store.clients.find((c) => c.id === clientId && c.organization_id === auth.organization.id);
    if (!client) return sendError(res, 404, 'CLIENT_NOT_FOUND', 'Client not found.');

    const clientBatches = store.importBatches
      .filter((b) => b.organization_id === auth.organization.id && b.client_id === clientId && b.import_type === 'MASTER_ALLOCATION')
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    const firstBatch = clientBatches[0] ?? null;
    const expectedHeaders =
      client.expected_master_headers ??
      firstBatch?.source_headers ??
      (firstBatch ? Object.keys(firstBatch.column_mapping ?? {}) : [
        'agreement_id', 'customer_name', 'mobile_number', 'city', 'state', 'bucket',
        'emi_amount', 'principal_outstanding', 'bcc_pending', 'penal_pending', 'approximate_foreclosure_amount',
        'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
      ]);

    const casesForClient = store.cases.filter((c) => c.organization_id === auth.organization.id && c.client_id === clientId);
    const missingSummaryMap = new Map<string, number>();
    for (const c of casesForClient) {
      for (const col of c.missing_columns_json ?? []) {
        missingSummaryMap.set(col, (missingSummaryMap.get(col) ?? 0) + 1);
      }
    }

    return sendOk(res, {
      client_id: clientId,
      client_name: client.name,
      expected_headers: expectedHeaders,
      baseline_batch_id: firstBatch?.id ?? null,
      baseline_filename: firstBatch?.original_filename ?? null,
      total_client_cases: casesForClient.length,
      missing_field_counts: Array.from(missingSummaryMap.entries())
        .map(([field, count]) => ({ field, missing_cases: count }))
        .sort((a, b) => b.missing_cases - a.missing_cases),
    });
  });

  app.post('/api/v1/imports/vlookup-enrich', requireAuth(true), requireManagement, (req, res) => {
    const auth = res.locals.auth as AuthContext;
    const mode = String(req.body?.mode ?? 'PREVIEW').trim().toUpperCase();
    const clientId = Number(req.body?.client_id ?? 0);
    const fileName = String(req.body?.file_name ?? 'supplementary_enrich.xlsx').trim();
    const keyColumn = String(req.body?.key_column ?? 'agreement_id').trim();
    const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Array<Record<string, unknown>>) : [];
    const columnMapping = (req.body?.column_mapping ?? {}) as Record<string, string>;

    const client = store.clients.find((c) => c.id === clientId && c.organization_id === auth.organization.id);
    if (!client) return sendError(res, 404, 'CLIENT_NOT_FOUND', 'Select a valid client before enrichment.');
    if (!auth.authorizedClientIds.includes(clientId)) {
      return sendError(res, 403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
    }
    if (!keyColumn || rows.length === 0) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Key column and non-empty rows are required.');
    }

    const STANDARD_CASE_FIELDS = new Set<string>([
      'customer_name', 'father_or_spouse_name', 'mobile_number', 'alternate_mobile', 'email',
      'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile', 'co_borrower_name', 'co_borrower_mobile',
      'guarantor_name', 'guarantor_mobile', 'city', 'state', 'current_address', 'permanent_address',
      'office_address', 'pincode', 'landmark', 'employer_name', 'bucket', 'product_type', 'branch_name',
      'sanctioned_loan_amount', 'tenure_months', 'emi_paid_count', 'emi_pending_count', 'dpd_days',
      'emi_due_day', 'overdue_amount', 'disbursal_date', 'first_emi_date', 'maturity_date', 'nach_status',
      'last_bank_payment_date', 'last_bank_payment_amount', 'allocation_month', 'asset_description',
      'registration_number', 'engine_number', 'chassis_number',
    ]);

    const rawHeaders = Array.from(new Set(rows.flatMap((r) => Object.keys(r ?? {})))).filter(Boolean);
    const clientBaseline = client.expected_master_headers ?? [];
    const missingFromBaseline = clientBaseline.filter(
      (h) => !rawHeaders.some((rh) => rh.trim().toLowerCase() === h.trim().toLowerCase())
    );

    const caseByAgreement = new Map<string, CaseRecord>();
    for (const c of store.cases) {
      if (c.organization_id === auth.organization.id && c.client_id === clientId) {
        caseByAgreement.set(c.agreement_id.trim().toLowerCase(), c);
      }
    }

    let matchedCount = 0;
    let unmatchedCount = 0;
    let enrichedFieldOps = 0;
    const unmatchedSamples: Array<{ row_number: number; agreement_id: string; reason: string }> = [];
    const previewRows: Array<{
      row_number: number;
      agreement_id: string;
      case_id: number | null;
      customer_name: string | null;
      status: 'MATCHED' | 'UNMATCHED';
      changes: Record<string, { old: string | null; new: string; target: 'standard' | 'extra' }>;
      missing_in_row: string[];
    }> = [];

    const ts = nowIso();
    const numericFields = new Set(['tenure_months', 'emi_paid_count', 'emi_pending_count', 'dpd_days', 'emi_due_day']);
    const decimalFields = new Set(['sanctioned_loan_amount', 'overdue_amount', 'last_bank_payment_amount']);

    rows.forEach((rawRow, idx) => {
      const rowNum = idx + 1;
      const aidRaw = String(rawRow?.[keyColumn] ?? rawRow?.agreement_id ?? '').trim();
      if (!aidRaw) {
        unmatchedCount++;
        if (unmatchedSamples.length < 25) {
          unmatchedSamples.push({ row_number: rowNum, agreement_id: '', reason: `Missing ${keyColumn}` });
        }
        return;
      }

      const targetCase = caseByAgreement.get(aidRaw.toLowerCase());
      if (!targetCase) {
        unmatchedCount++;
        if (unmatchedSamples.length < 25) {
          unmatchedSamples.push({ row_number: rowNum, agreement_id: aidRaw, reason: 'Agreement ID not found in client master DB' });
        }
        if (previewRows.length < 25) {
          previewRows.push({
            row_number: rowNum,
            agreement_id: aidRaw,
            case_id: null,
            customer_name: null,
            status: 'UNMATCHED',
            changes: {},
            missing_in_row: [],
          });
        }
        return;
      }

      matchedCount++;
      const changes: Record<string, { old: string | null; new: string; target: 'standard' | 'extra' }> = {};
      const missingInRow: string[] = [];

      for (const srcCol of rawHeaders) {
        if (srcCol === keyColumn) continue;
        const val = String(rawRow?.[srcCol] ?? '').trim();
        const mappedTarget = columnMapping[srcCol] ?? srcCol;
        if (!mappedTarget || mappedTarget === '__IGNORE__') continue;

        if (!val) {
          missingInRow.push(mappedTarget);
          continue;
        }

        if (STANDARD_CASE_FIELDS.has(mappedTarget)) {
          const curVal = (targetCase as unknown as Record<string, unknown>)[mappedTarget];
          const oldStr = curVal !== undefined && curVal !== null ? String(curVal) : null;
          let normalizedNew = val;
          if (decimalFields.has(mappedTarget)) {
            normalizedNew = toDecimalString(val);
          } else if (numericFields.has(mappedTarget)) {
            const parsedNum = Number(val.replace(/,/g, ''));
            if (!Number.isFinite(parsedNum)) continue;
            normalizedNew = String(Math.trunc(parsedNum));
          } else if (mappedTarget.includes('mobile')) {
            const digits = val.replace(/\D+/g, '');
            if (digits.length === 10) normalizedNew = digits;
          }
          if ((oldStr ?? '') !== normalizedNew) {
            changes[mappedTarget] = { old: oldStr, new: normalizedNew, target: 'standard' };
            enrichedFieldOps++;
            if (mode === 'COMMIT') {
              if (numericFields.has(mappedTarget)) {
                (targetCase as unknown as Record<string, unknown>)[mappedTarget] = Number(normalizedNew);
              } else {
                (targetCase as unknown as Record<string, unknown>)[mappedTarget] = normalizedNew;
              }
              store.attributeHistory.push({
                id: store.nextAttrHistoryId++,
                organization_id: auth.organization.id,
                client_id: targetCase.client_id,
                case_id: targetCase.id,
                import_batch_id: null,
                field_name: mappedTarget,
                old_value: oldStr,
                new_value: normalizedNew,
                changed_by: auth.user.id,
                effective_from: ts,
              });
            }
          }
        } else {
          const curExtra = targetCase.extra_attributes_json ?? {};
          const oldStr = curExtra[mappedTarget] ?? null;
          if ((oldStr ?? '') !== val) {
            changes[mappedTarget] = { old: oldStr, new: val, target: 'extra' };
            enrichedFieldOps++;
            if (mode === 'COMMIT') {
              targetCase.extra_attributes_json = { ...curExtra, [mappedTarget]: val };
              store.attributeHistory.push({
                id: store.nextAttrHistoryId++,
                organization_id: auth.organization.id,
                client_id: targetCase.client_id,
                case_id: targetCase.id,
                import_batch_id: null,
                field_name: `extra:${mappedTarget}`,
                old_value: oldStr,
                new_value: val,
                changed_by: auth.user.id,
                effective_from: ts,
              });
            }
          }
        }
      }

      if (mode === 'COMMIT') {
        const appliedKeys = new Set(Object.keys(changes));
        const prevMissing = new Set(targetCase.missing_columns_json ?? []);
        for (const k of appliedKeys) prevMissing.delete(k);
        for (const m of missingInRow) {
          const existingVal = (targetCase as unknown as Record<string, unknown>)[m] ?? targetCase.extra_attributes_json?.[m];
          if (!existingVal) prevMissing.add(m);
        }
        targetCase.missing_columns_json = prevMissing.size > 0 ? Array.from(prevMissing) : null;
        if (appliedKeys.size > 0) {
          targetCase.last_enriched_at = ts;
          targetCase.updated_at = ts;
        }
      }

      if (previewRows.length < 25) {
        previewRows.push({
          row_number: rowNum,
          agreement_id: targetCase.agreement_id,
          case_id: targetCase.id,
          customer_name: targetCase.customer_name,
          status: 'MATCHED',
          changes,
          missing_in_row: missingInRow,
        });
      }
    });

    if (mode === 'COMMIT') {
      const batchId = store.nextImportBatchId++;
      store.importBatches.push({
        id: batchId,
        organization_id: auth.organization.id,
        client_id: clientId,
        import_type: 'MASTER_ALLOCATION',
        import_mode: 'VLOOKUP_ENRICH',
        original_filename: fileName,
        file_hash: crypto.createHash('sha256').update(`${clientId}:${fileName}:${ts}`).digest('hex'),
        duplicate_override_reason: null,
        status: unmatchedCount > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED',
        column_mapping: columnMapping,
        source_headers: rawHeaders,
        missing_expected_columns: missingFromBaseline,
        total_rows: rows.length,
        valid_rows: matchedCount,
        error_rows: 0,
        duplicate_rows: 0,
        new_cases_count: 0,
        updated_cases_count: matchedCount,
        skipped_unchanged_count: 0,
        enriched_cases_count: matchedCount,
        unmatched_rows_count: unmatchedCount,
        uploaded_by: auth.user.id,
        confirmed_by: auth.user.id,
        confirmed_at: ts,
        completed_at: ts,
        created_at: ts,
      });

      recordAudit(res, {
        organization_id: auth.organization.id,
        client_id: clientId,
        user_id: auth.user.id,
        role_code: auth.user.role,
        action: 'MASTER_VLOOKUP_ENRICHMENT_COMMITTED',
        entity_type: 'import_batch',
        entity_id: String(batchId),
        before_json: null,
        after_json: { file_name: fileName, matched_cases: matchedCount, unmatched_rows: unmatchedCount, enriched_fields: enrichedFieldOps },
      });
    }

    return sendOk(res, {
      mode,
      client_id: clientId,
      total_rows: rows.length,
      matched_cases: matchedCount,
      unmatched_rows: unmatchedCount,
      enriched_field_updates: enrichedFieldOps,
      detected_headers: rawHeaders,
      missing_from_baseline: missingFromBaseline,
      unmatched_samples: unmatchedSamples,
      preview_rows: previewRows,
    });
  });

  app.use('/api', (req, res) => {
    return sendError(res, 404, 'ROUTE_NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} was not found.`);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT ?? 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Mahavtaar Intelligent Case Manager listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
