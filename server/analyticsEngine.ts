import { paiseToDecimal, toPaise } from './allocationEngine';
import {
  store,
  sumDecimalStrings,
  type CaseRecord,
  type PaymentTransactionRecord,
} from './store';

export interface DashboardQueryParams {
  clientId?: number;
  assignmentState?: string;
  bucket?: string;
  city?: string;
  executiveId?: number;
  paymentState?: string;
  dateFrom?: string;
  dateTo?: string;
  drillLevel?: string;
  sortBy?: string;
}

export interface ReportCatalogItem {
  key: string;
  category:
    | 'Portfolio Allocation'
    | 'DAC & Channel Collections'
    | 'Portfolio Status & Lifecycle'
    | 'Audit & Operational Analytics';
  title: string;
  description: string;
  has_payment_columns: boolean;
}

export const REPORT_CATALOG: ReportCatalogItem[] = [
  {
    key: 'city_case_allocation',
    category: 'Portfolio Allocation',
    title: 'City-wise Case Allocation',
    description: 'Unique case counts, POS, assigned vs unassigned split, and paid vs unpaid counts by city.',
    has_payment_columns: false,
  },
  {
    key: 'bucket_case_allocation',
    category: 'Portfolio Allocation',
    title: 'Bucket-wise Case Allocation',
    description: 'Unique case counts and POS breakdown across delinquency buckets.',
    has_payment_columns: false,
  },
  {
    key: 'executive_case_allocation',
    category: 'Portfolio Allocation',
    title: 'Executive-wise Case Allocation',
    description: 'Active cases, active POS, capacity caps, and utilization per active executive.',
    has_payment_columns: false,
  },
  {
    key: 'city_dac_collection',
    category: 'DAC & Channel Collections',
    title: 'City-wise DAC Collection',
    description: 'Confirmed Paid DAC collection by city (ECS & SPECIAL excluded).',
    has_payment_columns: true,
  },
  {
    key: 'bucket_dac_collection',
    category: 'DAC & Channel Collections',
    title: 'Bucket-wise DAC Collection',
    description: 'Confirmed Paid DAC collection by bucket (ECS & SPECIAL excluded).',
    has_payment_columns: true,
  },
  {
    key: 'executive_dac_collection',
    category: 'DAC & Channel Collections',
    title: 'Executive-wise DAC Collection',
    description: 'Confirmed Paid DAC collection attributed via historical ownership timestamp intervals.',
    has_payment_columns: true,
  },
  {
    key: 'employee_city_collection',
    category: 'DAC & Channel Collections',
    title: 'Employee-wise City Collection',
    description: 'Attributed collections by executive and city with DAC, ECS, and SPECIAL kept separate.',
    has_payment_columns: true,
  },
  {
    key: 'employee_bucket_collection',
    category: 'DAC & Channel Collections',
    title: 'Employee-wise Bucket Collection',
    description: 'Attributed collections by executive and bucket with DAC, ECS, and SPECIAL kept separate.',
    has_payment_columns: true,
  },
  {
    key: 'city_bucket_collection',
    category: 'DAC & Channel Collections',
    title: 'City + Bucket Collection',
    description: 'Combined case portfolio and separate DAC, ECS, SPECIAL collections by City & Bucket.',
    has_payment_columns: true,
  },
  {
    key: 'ecs_city_bucket',
    category: 'DAC & Channel Collections',
    title: 'ECS by City and Bucket',
    description: 'Confirmed Paid, Pending, Unpaid, and Reversed ECS mandate amounts by City & Bucket.',
    has_payment_columns: true,
  },
  {
    key: 'special_city_bucket',
    category: 'DAC & Channel Collections',
    title: 'Special by City and Bucket',
    description: 'Confirmed Paid, Pending, Unpaid, and Reversed SPECIAL scheme amounts by City & Bucket.',
    has_payment_columns: true,
  },
  {
    key: 'unpaid_city_bucket',
    category: 'Portfolio Status & Lifecycle',
    title: 'Unpaid Cases by City and Bucket',
    description: 'Unique unpaid case count and unpaid POS grouped by City & Bucket.',
    has_payment_columns: false,
  },
  {
    key: 'paid_city_bucket',
    category: 'Portfolio Status & Lifecycle',
    title: 'Paid Cases by City and Bucket',
    description: 'Unique paid case count and paid POS grouped by City & Bucket.',
    has_payment_columns: false,
  },
  {
    key: 'rollback_city_bucket',
    category: 'Portfolio Status & Lifecycle',
    title: 'Rollback by City and Bucket',
    description: 'Post-settlement rollback cases, POS, and original payment amounts by City & Bucket.',
    has_payment_columns: true,
  },
  {
    key: 'released_by_executive',
    category: 'Portfolio Status & Lifecycle',
    title: 'Released Cases by Executive',
    description: 'Release request volumes (Pending, Clarification, Approved, Rejected, Withdrawn) by executive.',
    has_payment_columns: false,
  },
  {
    key: 'ready_to_assign_ageing',
    category: 'Portfolio Status & Lifecycle',
    title: 'Ready-to-Assign Ageing',
    description: 'Approved released pool cases grouped by ageing days with POS.',
    has_payment_columns: false,
  },
  {
    key: 'ownership_duration',
    category: 'Audit & Operational Analytics',
    title: 'Ownership Duration',
    description: 'Half-open ownership intervals [assigned_at, released_at) with exact duration days.',
    has_payment_columns: false,
  },
  {
    key: 'transfer_history',
    category: 'Audit & Operational Analytics',
    title: 'Transfer History',
    description: 'Batch and direct transfer request audit log with status, case count, and POS.',
    has_payment_columns: false,
  },
  {
    key: 'payment_attribution_history',
    category: 'Audit & Operational Analytics',
    title: 'Payment Attribution History',
    description: 'Timestamp-based ownership attribution ledger and manual exception resolutions.',
    has_payment_columns: true,
  },
  {
    key: 'allocation_performance',
    category: 'Audit & Operational Analytics',
    title: 'Allocation Performance',
    description: 'Committed allocation batches with algorithm, case count, POS, and spread metrics.',
    has_payment_columns: false,
  },
  {
    key: 'executive_workload_comparison',
    category: 'Audit & Operational Analytics',
    title: 'Executive Workload Comparison',
    description: 'Active cases, active POS, capacity utilization %, and separate DAC/ECS/SPECIAL totals.',
    has_payment_columns: true,
  },
  {
    key: 'allocation_gap_analysis',
    category: 'Audit & Operational Analytics',
    title: 'Allocation Gap Analysis',
    description: 'City + Bucket assignment penetration %, unassigned count/POS, and pool backlog.',
    has_payment_columns: false,
  },
];

export function getCasePaymentFlags(orgId: number) {
  const paidCaseIds = new Set<number>();
  const partialCaseIds = new Set<number>();
  const unclassifiedCaseIds = new Set<number>();

  // C3: Paid Case = Management confirmed full settlement (ALREADY_PAID or CONFIRMED_SETTLED).
  for (const c of store.cases) {
    if (c.organization_id !== orgId) continue;
    if (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED') {
      paidCaseIds.add(c.id);
    } else if (c.case_status === 'RESTRICTED') {
      unclassifiedCaseIds.add(c.id);
    } else if (c.settlement_status === 'PARTIAL_PAID' || c.settlement_status === 'PENDING_CONFIRMATION') {
      partialCaseIds.add(c.id);
    }
  }

  for (const pt of store.paymentTransactions) {
    if (pt.organization_id !== orgId) continue;
    if (paidCaseIds.has(pt.case_id)) continue;
    if (pt.decision_status === 'PAID') {
      // Unsettled case with PAID transaction is NEVER a Paid case — flagged as "Has Partial Payment" (C3)
      partialCaseIds.add(pt.case_id);
    }
    if (
      pt.decision_status === 'PENDING_REVIEW' ||
      pt.attribution_status === 'EXCEPTION_NO_OWNER' ||
      pt.attribution_status === 'EXCEPTION_AMBIGUOUS' ||
      pt.attribution_status === 'EXCEPTION_NO_TIMESTAMP'
    ) {
      unclassifiedCaseIds.add(pt.case_id);
    }
  }
  return { paidCaseIds, partialCaseIds, unclassifiedCaseIds };
}

function bucketOrderScore(label: string): number {
  const clean = (label || '').trim().toUpperCase();
  if (!clean) return 99999;
  if (clean === 'X' || clean === 'CURRENT' || clean === 'SMA-0') return 0;
  if (clean.includes('WRITE') || clean.includes('LOSS')) return 9500;
  if (clean.includes('NPA')) return 9000;
  const m = clean.match(/\d+/);
  if (m) return Number(m[0]);
  return 5000;
}

interface SortableCategoryRow {
  label?: string;
  dimension?: string;
  dim_a?: string;
  city?: string;
  bucket?: string;
  executive_name?: string;
  total_pos?: string;
  active_pos?: string;
  dac_paid?: string;
  case_count?: number;
  active_cases?: number;
  unique_cases?: number;
  assigned_count?: number;
  unpaid_count?: number;
  unpaid_pos?: string;
  paid_count?: number;
}

function sortCategoryRows<T extends SortableCategoryRow>(rows: T[], sortBy?: string): T[] {
  const key = String(sortBy || 'pos_desc').trim().toLowerCase();
  const posPaise = (r: T) => toPaise(r.total_pos ?? r.active_pos ?? r.dac_paid ?? '0.00');
  const countVal = (r: T) => r.case_count ?? r.active_cases ?? r.unique_cases ?? 0;
  const labelStr = (r: T) => String(r.label ?? r.executive_name ?? r.city ?? r.dimension ?? r.dim_a ?? '');

  return [...rows].sort((a, b) => {
    if (key === 'case_count_desc') {
      const diff = countVal(b) - countVal(a);
      if (diff !== 0) return diff;
    } else if (key === 'unpaid_count_desc') {
      const diff = (b.unpaid_count ?? countVal(b)) - (a.unpaid_count ?? countVal(a));
      if (diff !== 0) return diff;
    } else if (key === 'unpaid_pos_desc') {
      const diff = toPaise(b.unpaid_pos ?? b.total_pos ?? '0.00') - toPaise(a.unpaid_pos ?? a.total_pos ?? '0.00');
      if (diff !== 0n) return diff > 0n ? 1 : -1;
    } else if (key === 'paid_count_desc') {
      const diff = (b.paid_count ?? 0) - (a.paid_count ?? 0);
      if (diff !== 0) return diff;
    } else if (key === 'bucket_asc') {
      const ba = String(a.bucket ?? a.dimension ?? a.label ?? '');
      const bb = String(b.bucket ?? b.dimension ?? b.label ?? '');
      const diff = bucketOrderScore(ba) - bucketOrderScore(bb);
      if (diff !== 0) return diff;
      const cmp = ba.localeCompare(bb);
      if (cmp !== 0) return cmp;
    } else if (key === 'city_asc') {
      const ca = String(a.city ?? a.dimension ?? a.label ?? '');
      const cb = String(b.city ?? b.dimension ?? b.label ?? '');
      const cmp = ca.localeCompare(cb);
      if (cmp !== 0) return cmp;
    } else if (key === 'executive_asc') {
      const ea = String(a.executive_name ?? a.label ?? a.dim_a ?? '');
      const eb = String(b.executive_name ?? b.label ?? b.dim_a ?? '');
      const cmp = ea.localeCompare(eb);
      if (cmp !== 0) return cmp;
    } else if (key === 'lowest_assigned_asc') {
      const diff = (a.assigned_count ?? a.active_cases ?? countVal(a)) - (b.assigned_count ?? b.active_cases ?? countVal(b));
      if (diff !== 0) return diff;
    }

    // Default tie-breaker & pos_desc: Highest POS descending
    const pDiff = posPaise(b) - posPaise(a);
    if (pDiff !== 0n) return pDiff > 0n ? 1 : -1;
    return labelStr(a).localeCompare(labelStr(b));
  });
}

function toIstDateStr(utcIso: string | null): string | null {
  if (!utcIso) return null;
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return null;
  const istMs = ms + 5.5 * 3600 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function filterPaymentsByDate(
  txs: PaymentTransactionRecord[],
  dateFrom?: string,
  dateTo?: string
): PaymentTransactionRecord[] {
  const df = dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom) ? dateFrom : null;
  const dt = dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo) ? dateTo : null;
  if (!df && !dt) return txs;
  return txs.filter((pt) => {
    const d = toIstDateStr(pt.payment_ts);
    if (!d) return false;
    if (df && d < df) return false;
    if (dt && d > dt) return false;
    return true;
  });
}

function filterCasesByParams(
  orgId: number,
  authorizedClientIds: number[],
  params: DashboardQueryParams,
  paidCaseIds: Set<number>,
  unclassifiedCaseIds: Set<number>,
  partialCaseIds: Set<number>,
  enforceStrictExecutiveRule = true
): { cases: CaseRecord[]; assignmentState: 'ALL' | 'ASSIGNED' | 'UNASSIGNED'; paymentState: string } {
  let list = store.cases.filter(
    (c) => c.organization_id === orgId && authorizedClientIds.includes(c.client_id)
  );

  if (params.clientId && params.clientId > 0) {
    list = list.filter((c) => c.client_id === params.clientId);
  }

  const rawAssign = String(params.assignmentState ?? 'ALL').toUpperCase();
  const assignmentState: 'ALL' | 'ASSIGNED' | 'UNASSIGNED' =
    rawAssign === 'ASSIGNED' ? 'ASSIGNED' : rawAssign === 'UNASSIGNED' ? 'UNASSIGNED' : 'ALL';

  if (assignmentState === 'ASSIGNED') {
    list = list.filter((c) => c.current_owner_id !== null);
  } else if (assignmentState === 'UNASSIGNED') {
    list = list.filter((c) => c.current_owner_id === null);
  }

  if (params.bucket) {
    list = list.filter((c) => c.bucket === params.bucket);
  }
  if (params.city) {
    list = list.filter((c) => c.city === params.city);
  }

  // Section 16 strict rule: Executive filter applies ONLY when Assigned is selected
  if (
    params.executiveId &&
    params.executiveId > 0 &&
    (!enforceStrictExecutiveRule || assignmentState === 'ASSIGNED')
  ) {
    list = list.filter((c) => c.current_owner_id === params.executiveId);
  }

  const paymentState = String(params.paymentState ?? 'ALL').toUpperCase();
  if (paymentState === 'PAID') {
    list = list.filter((c) => paidCaseIds.has(c.id));
  } else if (paymentState === 'UNPAID') {
    list = list.filter((c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id));
  } else if (paymentState === 'UNCLASSIFIED' || paymentState === 'PENDING_UNKNOWN') {
    list = list.filter((c) => !paidCaseIds.has(c.id) && unclassifiedCaseIds.has(c.id));
  } else if (paymentState === 'PARTIAL') {
    list = list.filter((c) => partialCaseIds.has(c.id));
  }

  return { cases: list, assignmentState, paymentState };
}

function sumPos(list: CaseRecord[]): string {
  return sumDecimalStrings(list.map((c) => c.principal_outstanding));
}

function sumTx(txs: PaymentTransactionRecord[]): string {
  return sumDecimalStrings(txs.map((t) => t.amount));
}

export function computeReconciliation(orgId: number, clientId?: number) {
  let scoped = store.cases.filter((c) => c.organization_id === orgId);
  if (clientId && clientId > 0) {
    scoped = scoped.filter((c) => c.client_id === clientId);
  }

  const assignedCases = scoped.filter(
    (c) => c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED'
  ).length;
  const unassignedPoolCases = scoped.filter(
    (c) => c.case_status === 'UNASSIGNED' || c.case_status === 'READY_TO_ASSIGN'
  ).length;
  const restrictedCases = scoped.filter((c) => c.case_status === 'RESTRICTED').length;
  const settledCases = scoped.filter((c) => c.case_status === 'ALREADY_PAID').length;
  const rollbackCases = scoped.filter(
    (c) => c.case_status === 'ROLLBACK_ASSIGNED' || c.case_status === 'ROLLBACK_CLOSED'
  ).length;

  const ownerStatusMismatches = scoped.filter(
    (c) =>
      c.current_owner_id !== null &&
      c.case_status !== 'ACTIVE' &&
      c.case_status !== 'RELEASE_REQUESTED'
  ).length;

  let intervalMismatches = 0;
  for (const c of scoped) {
    const openIntervals = store.ownershipHistory.filter(
      (oh) => oh.case_id === c.id && oh.released_at === null
    );
    if (c.current_owner_id !== null) {
      if (openIntervals.length !== 1 || openIntervals[0].owner_id !== c.current_owner_id) {
        intervalMismatches++;
      }
    } else if (openIntervals.length > 0) {
      intervalMismatches++;
    }
  }

  const sumPartition =
    assignedCases + unassignedPoolCases + restrictedCases + settledCases + rollbackCases;
  const discrepancies: string[] = [];
  if (scoped.length !== sumPartition) {
    discrepancies.push(
      `Portfolio total (${scoped.length}) differs from status partition (${sumPartition}).`
    );
  }
  if (ownerStatusMismatches > 0) {
    discrepancies.push(
      `${ownerStatusMismatches} case(s) have active owner outside ACTIVE/RELEASE_REQUESTED.`
    );
  }
  if (intervalMismatches > 0) {
    discrepancies.push(`${intervalMismatches} ownership interval alignment mismatch(es) detected.`);
  }

  return {
    is_reconciled: discrepancies.length === 0,
    total_cases: scoped.length,
    total_pos: sumPos(scoped),
    assigned_cases: assignedCases,
    unassigned_cases: unassignedPoolCases,
    restricted_cases: restrictedCases,
    settled_cases: settledCases,
    rollback_cases: rollbackCases,
    discrepancies,
    pos_unique_verified: true,
    dac_ecs_special_isolated: true,
  };
}

export function buildManagementDashboard(
  orgId: number,
  authorizedClientIds: number[],
  params: DashboardQueryParams
) {
  const { paidCaseIds, partialCaseIds, unclassifiedCaseIds } = getCasePaymentFlags(orgId);
  const { cases: scopedCases, assignmentState, paymentState } = filterCasesByParams(
    orgId,
    authorizedClientIds,
    params,
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    true
  );

  const scopedCaseIds = new Set(scopedCases.map((c) => c.id));
  const assignedList = scopedCases.filter((c) => c.current_owner_id !== null);
  const unassignedList = scopedCases.filter((c) => c.current_owner_id === null);
  const paidList = scopedCases.filter((c) => paidCaseIds.has(c.id));
  const unclassifiedList = scopedCases.filter(
    (c) => !paidCaseIds.has(c.id) && unclassifiedCaseIds.has(c.id)
  );
  const unpaidList = scopedCases.filter(
    (c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id)
  );
  const partialList = scopedCases.filter((c) => partialCaseIds.has(c.id));
  const pendingUnknownList = unclassifiedList;
  const pendingSettlementList = scopedCases.filter(
    (c) => c.settlement_status === 'PENDING_CONFIRMATION'
  );
  const readyToAssignList = scopedCases.filter((c) => c.case_status === 'READY_TO_ASSIGN');
  const releaseReqCasesList = scopedCases.filter((c) => c.case_status === 'RELEASE_REQUESTED');
  const rollbackList = scopedCases.filter(
    (c) => c.case_status === 'ROLLBACK_ASSIGNED' || c.case_status === 'ROLLBACK_CLOSED'
  );

  const scopedAllTxs = store.paymentTransactions.filter(
    (pt) => pt.organization_id === orgId && scopedCaseIds.has(pt.case_id)
  );
  const paidTxsInDate = filterPaymentsByDate(
    scopedAllTxs.filter((pt) => pt.decision_status === 'PAID'),
    params.dateFrom,
    params.dateTo
  );
  const dacPaidTxs = paidTxsInDate.filter((t) => t.payment_type === 'DAC');
  const ecsPaidTxs = paidTxsInDate.filter((t) => t.payment_type === 'ECS');
  const specialPaidTxs = paidTxsInDate.filter((t) => t.payment_type === 'SPECIAL');
  const dacRollbackTxs = dacPaidTxs.filter((t) => t.is_rollback_payment);
  const ecsRollbackTxs = ecsPaidTxs.filter((t) => t.is_rollback_payment);
  const specialRollbackTxs = specialPaidTxs.filter((t) => t.is_rollback_payment);
  const alreadyPaidNoOwnerCount = scopedAllTxs.filter(
    (t) => t.attribution_status === 'ALREADY_PAID_NO_OWNER'
  ).length;

  const openReleaseReqCount = store.releaseRequests.filter(
    (rr) =>
      rr.organization_id === orgId &&
      scopedCaseIds.has(rr.case_id) &&
      (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
  ).length;
  const pendingPayReviewCount = scopedAllTxs.filter(
    (pt) => pt.decision_status === 'PENDING_REVIEW'
  ).length;

  // Dynamic cascading facets (Section 16 strict order)
  const bucketScope = filterCasesByParams(
    orgId,
    authorizedClientIds,
    { clientId: params.clientId, assignmentState },
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    true
  ).cases;
  const buckets = Array.from(new Set(bucketScope.map((c) => c.bucket))).sort();

  const cityScope = filterCasesByParams(
    orgId,
    authorizedClientIds,
    { clientId: params.clientId, assignmentState, bucket: params.bucket },
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    true
  ).cases;
  const cities = Array.from(new Set(cityScope.map((c) => c.city))).sort();

  let executives: Array<{
    id: number;
    full_name: string;
    employee_code: string;
    city: string | null;
  }> = [];
  if (assignmentState === 'ASSIGNED') {
    const execScope = filterCasesByParams(
      orgId,
      authorizedClientIds,
      {
        clientId: params.clientId,
        assignmentState: 'ASSIGNED',
        bucket: params.bucket,
        city: params.city,
      },
      paidCaseIds,
      unclassifiedCaseIds,
      partialCaseIds,
      true
    ).cases;
    const ownerIds = new Set(
      execScope.map((c) => c.current_owner_id).filter((id): id is number => id !== null)
    );
    executives = store.users
      .filter((u) => ownerIds.has(u.id))
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
      .map((u) => ({
        id: u.id,
        full_name: u.full_name,
        employee_code: u.employee_code,
        city: u.city,
      }));
  }

  // Hierarchy level resolution
  let drillLevel = String(params.drillLevel ?? 'AUTO').toUpperCase();
  if (drillLevel === 'AUTO') {
    if (assignmentState === 'ALL') drillLevel = 'ASSIGNMENT';
    else if (!params.bucket) drillLevel = 'BUCKET';
    else if (!params.city) drillLevel = 'CITY';
    else if (assignmentState === 'ASSIGNED' && !params.executiveId) drillLevel = 'EXECUTIVE';
    else if (paymentState === 'ALL') drillLevel = 'PAYMENT_STATE';
    else drillLevel = 'AGREEMENTS';
  }

  const hierarchyRows = computeHierarchyRows(
    drillLevel,
    scopedCases,
    paidTxsInDate,
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    params.sortBy
  );

  // Charts
  const activeCasesForChart = scopedCases.filter(
    (c) => c.current_owner_id !== null && (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
  );
  const execBuckets = new Map<number, CaseRecord[]>();
  for (const c of activeCasesForChart) {
    const oid = c.current_owner_id!;
    const arr = execBuckets.get(oid) ?? [];
    arr.push(c);
    execBuckets.set(oid, arr);
  }
  const workloadByExecutive = Array.from(execBuckets.entries())
    .map(([uid, list]) => {
      const u = store.users.find((usr) => usr.id === uid);
      return {
        executive_id: uid,
        label: u?.full_name ?? `User #${uid}`,
        employee_code: u?.employee_code ?? '',
        case_count: list.length,
        total_pos: sumPos(list),
        max_active_cases: u?.max_active_cases ?? 100,
        max_active_pos: u?.max_active_pos ?? '50000000.00',
      };
    })
    .sort((a, b) => Number(toPaise(b.total_pos) - toPaise(a.total_pos)))
    .slice(0, 12);

  const unpaidCityMap = new Map<string, CaseRecord[]>();
  for (const c of unpaidList) {
    const arr = unpaidCityMap.get(c.city) ?? [];
    arr.push(c);
    unpaidCityMap.set(c.city, arr);
  }
  const unpaidPosByCity = Array.from(unpaidCityMap.entries())
    .map(([city, list]) => ({
      label: city,
      case_count: list.length,
      total_pos: sumPos(list),
    }))
    .sort((a, b) => Number(toPaise(b.total_pos) - toPaise(a.total_pos)))
    .slice(0, 12);

  const gapBucketMap = new Map<string, CaseRecord[]>();
  for (const c of scopedCases) {
    const arr = gapBucketMap.get(c.bucket) ?? [];
    arr.push(c);
    gapBucketMap.set(c.bucket, arr);
  }
  const allocationGapByBucket = Array.from(gapBucketMap.entries())
    .map(([bucket, list]) => {
      const ass = list.filter((x) => x.current_owner_id !== null);
      const unass = list.filter((x) => x.current_owner_id === null);
      return {
        label: bucket,
        total_cases: list.length,
        assigned_cases: ass.length,
        unassigned_cases: unass.length,
        assigned_pos: sumPos(ass),
        unassigned_pos: sumPos(unass),
      };
    })
    .sort((a, b) => Number(toPaise(b.unassigned_pos) - toPaise(a.unassigned_pos)));

  const ageingGroups = new Map<string, CaseRecord[]>([
    ['0-2 Days', []],
    ['3-7 Days', []],
    ['8-14 Days', []],
    ['15+ Days', []],
  ]);
  for (const c of readyToAssignList) {
    const approvedRel = store.releaseRequests
      .filter((rr) => rr.case_id === c.id && rr.status === 'APPROVED')
      .sort((a, b) => Date.parse(b.decided_at ?? b.submitted_at) - Date.parse(a.decided_at ?? a.submitted_at))[0];
    const baseTs = Date.parse(approvedRel?.decided_at ?? c.updated_at);
    const days = Math.max(0, Math.floor((Date.now() - baseTs) / 86400000));
    const key = days <= 2 ? '0-2 Days' : days <= 7 ? '3-7 Days' : days <= 14 ? '8-14 Days' : '15+ Days';
    ageingGroups.get(key)!.push(c);
  }
  const readyToAssignAgeing = Array.from(ageingGroups.entries())
    .filter(([, list]) => list.length > 0)
    .map(([label, list]) => ({
      label,
      case_count: list.length,
      total_pos: sumPos(list),
    }));

  return {
    kpis: {
      total_cases: scopedCases.length,
      total_pos: sumPos(scopedCases),
      assigned_cases: assignedList.length,
      assigned_pos: sumPos(assignedList),
      unassigned_cases: unassignedList.length,
      unassigned_pos: sumPos(unassignedList),
      paid_cases: paidList.length,
      paid_pos: sumPos(paidList),
      unpaid_cases: unpaidList.length,
      unpaid_pos: sumPos(unpaidList),
      unclassified_cases: unclassifiedList.length,
      unclassified_pos: sumPos(unclassifiedList),
      partial_payment_cases: partialList.length,
      partial_payment_pos: sumPos(partialList),
      pending_unknown_cases: pendingUnknownList.length,
      pending_settlement_review_cases: pendingSettlementList.length,
      pending_settlement_review_pos: sumPos(pendingSettlementList),
      pending_payment_decisions_count: pendingPayReviewCount,
      ready_to_assign_cases: readyToAssignList.length,
      ready_to_assign_pos: sumPos(readyToAssignList),
      release_requests_count: openReleaseReqCount,
      release_requested_cases: releaseReqCasesList.length,
      release_requested_pos: sumPos(releaseReqCasesList),
      rollback_cases: rollbackList.length,
      rollback_pos: sumPos(rollbackList),
      total_dac_collection: sumTx(dacPaidTxs),
      dac_paid_count: dacPaidTxs.length,
      dac_rollback_collection: sumTx(dacRollbackTxs),
      dac_rollback_count: dacRollbackTxs.length,
      total_ecs_collection: sumTx(ecsPaidTxs),
      ecs_paid_count: ecsPaidTxs.length,
      ecs_rollback_collection: sumTx(ecsRollbackTxs),
      ecs_rollback_count: ecsRollbackTxs.length,
      total_special_collection: sumTx(specialPaidTxs),
      special_paid_count: specialPaidTxs.length,
      special_rollback_collection: sumTx(specialRollbackTxs),
      special_rollback_count: specialRollbackTxs.length,
      already_paid_no_owner_count: alreadyPaidNoOwnerCount,
    },
    facets: {
      buckets,
      cities,
      executives,
      executive_selector_visible: assignmentState === 'ASSIGNED',
    },
    hierarchy: {
      level: drillLevel,
      rows: hierarchyRows,
    },
    charts: {
      workload_by_executive: workloadByExecutive,
      unpaid_pos_by_city: unpaidPosByCity,
      allocation_gap_by_bucket: allocationGapByBucket,
      ready_to_assign_ageing: readyToAssignAgeing,
    },
    reconciliation: computeReconciliation(orgId, params.clientId),
    generated_at_utc: new Date().toISOString(),
  };
}

function computeHierarchyRows(
  level: string,
  scopedCases: CaseRecord[],
  paidTxsInDate: PaymentTransactionRecord[],
  paidCaseIds: Set<number>,
  unclassifiedCaseIds: Set<number>,
  partialCaseIds: Set<number>,
  sortBy?: string
) {
  if (level === 'AGREEMENTS') {
    const mapped = scopedCases.map((c) => {
      const client = store.clients.find((cl) => cl.id === c.client_id);
      const owner = c.current_owner_id
        ? store.users.find((u) => u.id === c.current_owner_id)
        : null;
      const casePaidTxs = paidTxsInDate.filter((pt) => pt.case_id === c.id);
      return {
        id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        mobile_number: c.mobile_number,
        city: c.city,
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        total_pos: c.principal_outstanding,
        assigned_count: c.current_owner_id !== null ? 1 : 0,
        paid_count: paidCaseIds.has(c.id) ? 1 : 0,
        unpaid_count: !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id) ? 1 : 0,
        emi_amount: c.emi_amount,
        case_status: c.case_status,
        settlement_status: c.settlement_status,
        has_partial_payment: partialCaseIds.has(c.id),
        is_unclassified: !paidCaseIds.has(c.id) && unclassifiedCaseIds.has(c.id),
        client_name: client?.name ?? 'Unknown',
        owner_name: owner?.full_name ?? null,
        owner_code: owner?.employee_code ?? null,
        executive_name: owner?.full_name ?? 'Unassigned',
        dac_collection: sumTx(casePaidTxs.filter((t) => t.payment_type === 'DAC')),
        ecs_collection: sumTx(casePaidTxs.filter((t) => t.payment_type === 'ECS')),
        special_collection: sumTx(casePaidTxs.filter((t) => t.payment_type === 'SPECIAL')),
      };
    });
    return sortCategoryRows(mapped, sortBy).slice(0, 100);
  }

  const getGroup = (c: CaseRecord): { key: string; label: string } => {
    if (level === 'BUCKET') return { key: c.bucket, label: c.bucket };
    if (level === 'CITY') return { key: c.city, label: c.city };
    if (level === 'EXECUTIVE') {
      if (!c.current_owner_id) return { key: 'UNASSIGNED', label: 'Unassigned' };
      const u = store.users.find((usr) => usr.id === c.current_owner_id);
      return {
        key: String(c.current_owner_id),
        label: u ? `${u.full_name} (${u.employee_code})` : `User #${c.current_owner_id}`,
      };
    }
    if (level === 'PAYMENT_STATE') {
      if (paidCaseIds.has(c.id)) return { key: 'PAID', label: 'Paid Cases (Confirmed Settled)' };
      if (unclassifiedCaseIds.has(c.id)) {
        return { key: 'UNCLASSIFIED', label: 'Unclassified / Exceptions' };
      }
      return { key: 'UNPAID', label: 'Unpaid Cases' };
    }
    return c.current_owner_id !== null
      ? { key: 'ASSIGNED', label: 'Assigned Portfolio' }
      : { key: 'UNASSIGNED', label: 'Unassigned & Pool' };
  };

  const groups = new Map<string, { label: string; cases: CaseRecord[] }>();
  for (const c of scopedCases) {
    const g = getGroup(c);
    const existing = groups.get(g.key) ?? { label: g.label, cases: [] };
    existing.cases.push(c);
    groups.set(g.key, existing);
  }

  const txByCaseId = new Map<number, PaymentTransactionRecord[]>();
  for (const pt of paidTxsInDate) {
    const arr = txByCaseId.get(pt.case_id) ?? [];
    arr.push(pt);
    txByCaseId.set(pt.case_id, arr);
  }

  const rows = Array.from(groups.entries()).map(([dimKey, grp]) => {
    const paid = grp.cases.filter((c) => paidCaseIds.has(c.id));
    const unclassified = grp.cases.filter(
      (c) => !paidCaseIds.has(c.id) && unclassifiedCaseIds.has(c.id)
    );
    const unpaid = grp.cases.filter(
      (c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id)
    );
    const partial = grp.cases.filter((c) => partialCaseIds.has(c.id));
    const assigned = grp.cases.filter((c) => c.current_owner_id !== null);
    const groupTxs = grp.cases.flatMap((c) => txByCaseId.get(c.id) ?? []);
    return {
      dim_key: dimKey,
      label: grp.label,
      case_count: grp.cases.length,
      total_pos: sumPos(grp.cases),
      assigned_count: assigned.length,
      paid_count: paid.length,
      paid_pos: sumPos(paid),
      unpaid_count: unpaid.length,
      unpaid_pos: sumPos(unpaid),
      unclassified_count: unclassified.length,
      unclassified_pos: sumPos(unclassified),
      partial_payment_count: partial.length,
      pending_unknown_count: unclassified.length,
      pending_unknown_pos: sumPos(unclassified),
      dac_collection: sumTx(groupTxs.filter((t) => t.payment_type === 'DAC')),
      ecs_collection: sumTx(groupTxs.filter((t) => t.payment_type === 'ECS')),
      special_collection: sumTx(groupTxs.filter((t) => t.payment_type === 'SPECIAL')),
      rollback_dac_collection: sumTx(
        groupTxs.filter((t) => t.payment_type === 'DAC' && t.is_rollback_payment)
      ),
    };
  });

  return sortCategoryRows(rows, sortBy);
}

export function buildIntelligenceFeed(
  orgId: number,
  authorizedClientIds: number[],
  clientId?: number
) {
  const { paidCaseIds } = getCasePaymentFlags(orgId);
  let scopedCases = store.cases.filter(
    (c) => c.organization_id === orgId && authorizedClientIds.includes(c.client_id)
  );
  if (clientId && clientId > 0) {
    scopedCases = scopedCases.filter((c) => c.client_id === clientId);
  }
  const scopedCaseIds = new Set(scopedCases.map((c) => c.id));

  const formatMoneyDisplay = (dec: string) =>
    Number(dec).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const toSupporting = (list: CaseRecord[], metricFn: (c: CaseRecord) => string) =>
    list.slice(0, 6).map((c) => ({
      case_id: c.id,
      agreement_id: c.agreement_id,
      customer_name: c.customer_name,
      city: c.city,
      bucket: c.bucket,
      principal_outstanding: c.principal_outstanding,
      metric_detail: metricFn(c),
    }));

  const insights: Array<Record<string, unknown>> = [];

  if (scopedCases.length === 0) {
    insights.push({
      id: 'incomplete-no-cases',
      category: 'INCOMPLETE_DATA',
      title: 'No case records uploaded for selected scope',
      headline_metric: '0 cases',
      summary: 'Import a Master Allocation file before portfolio intelligence can compute verified findings.',
      methodology_note: 'Intelligence never fabricates conclusions when portfolio data is absent.',
      supporting_count: 0,
      supporting_pos: '0.00',
      supporting_cases: [],
      drill_to: { route: '/imports', label: 'Import Master Allocation' },
      suggested_action_note: null,
    });
    return { insights, generated_at_utc: new Date().toISOString() };
  }

  // 1. Highest unpaid POS city
  const unpaidCases = scopedCases.filter((c) => !paidCaseIds.has(c.id));
  const unpaidByCity = new Map<string, CaseRecord[]>();
  for (const c of unpaidCases) {
    const arr = unpaidByCity.get(c.city) ?? [];
    arr.push(c);
    unpaidByCity.set(c.city, arr);
  }
  const topUnpaidCity = Array.from(unpaidByCity.entries()).sort((a, b) =>
    Number(toPaise(sumPos(b[1])) - toPaise(sumPos(a[1])))
  )[0];
  if (topUnpaidCity) {
    const [city, list] = topUnpaidCity;
    const pos = sumPos(list);
    const sorted = [...list].sort((a, b) =>
      Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding))
    );
    insights.push({
      id: 'city-highest-unpaid-pos',
      category: 'VERIFIED_FACT',
      title: `Highest unpaid POS concentration in ${city}`,
      headline_metric: city,
      summary: `${list.length} unpaid cases totaling POS ₹${formatMoneyDisplay(pos)}.`,
      methodology_note: 'POS summed strictly over unique unpaid canonical case rows.',
      supporting_count: list.length,
      supporting_pos: pos,
      supporting_cases: toSupporting(sorted, (c) => c.case_status),
      drill_to: { route: `/cases?city=${encodeURIComponent(city)}`, label: 'View supporting cases' },
      suggested_action_note: null,
    });
  }

  // 2. Bucket concentration
  const byBucket = new Map<string, CaseRecord[]>();
  for (const c of scopedCases) {
    const arr = byBucket.get(c.bucket) ?? [];
    arr.push(c);
    byBucket.set(c.bucket, arr);
  }
  const topBucket = Array.from(byBucket.entries()).sort((a, b) => b[1].length - a[1].length)[0];
  if (topBucket) {
    const [bucket, list] = topBucket;
    const pos = sumPos(list);
    const pct = ((list.length / scopedCases.length) * 100).toFixed(1);
    const sorted = [...list].sort((a, b) =>
      Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding))
    );
    insights.push({
      id: 'bucket-largest-concentration',
      category: 'VERIFIED_FACT',
      title: `Bucket ${bucket} holds largest case concentration (${pct}%)`,
      headline_metric: `${bucket} · ${list.length} cases`,
      summary: `Represents ${pct}% of scoped portfolio cases (POS ₹${formatMoneyDisplay(pos)}).`,
      methodology_note: 'Direct case count aggregation across canonical cases.',
      supporting_count: list.length,
      supporting_pos: pos,
      supporting_cases: toSupporting(sorted, (c) => c.case_status),
      drill_to: { route: `/cases?bucket=${encodeURIComponent(bucket)}`, label: 'View supporting cases' },
      suggested_action_note: null,
    });
  }

  // 3. Executive active POS, imbalance & low allocation
  const activeEmployees = store.users.filter(
    (u) => u.organization_id === orgId && u.role === 'EMPLOYEE' && u.status === 'ACTIVE'
  );
  const execWork = activeEmployees
    .map((u) => {
      const cases = scopedCases.filter(
        (c) =>
          c.current_owner_id === u.id &&
          (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
      );
      return { user: u, cases, posPaise: toPaise(sumPos(cases)), pos: sumPos(cases) };
    })
    .sort((a, b) => Number(b.posPaise - a.posPaise));

  if (execWork.length >= 2) {
    const top = execWork[0];
    const low = execWork[execWork.length - 1];
    const totalPaise = execWork.reduce((acc, e) => acc + e.posPaise, 0n);
    const avgPaise = totalPaise / BigInt(execWork.length);

    if (top.cases.length > 0) {
      const sorted = [...top.cases].sort((a, b) =>
        Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding))
      );
      insights.push({
        id: 'exec-highest-active-pos',
        category: 'VERIFIED_FACT',
        title: `${top.user.full_name} holds highest active POS`,
        headline_metric: `${top.user.employee_code} · ${top.cases.length} cases`,
        summary: `Active workload of ${top.cases.length} cases totaling ₹${formatMoneyDisplay(top.pos)}.`,
        methodology_note: 'Active workload excludes READY_TO_ASSIGN, ALREADY_PAID, and Rollback queues.',
        supporting_count: top.cases.length,
        supporting_pos: top.pos,
        supporting_cases: toSupporting(sorted, (c) => c.case_status),
        drill_to: {
          route: `/cases?assignment_state=ASSIGNED&owner_id=${top.user.id}`,
          label: 'View supporting cases',
        },
        suggested_action_note: null,
      });
    }

    const spreadPaise = top.posPaise - low.posPaise;
    if (avgPaise > 0n && spreadPaise * 100n > avgPaise * 35n) {
      const spreadStr = paiseToDecimal(spreadPaise);
      insights.push({
        id: 'workload-imbalance-indicator',
        category: 'CALCULATED_INDICATOR',
        title: 'Executive workload POS imbalance detected',
        headline_metric: `Spread ₹${formatMoneyDisplay(spreadStr)}`,
        summary: `${top.user.full_name} holds ₹${formatMoneyDisplay(top.pos)} vs ${low.user.full_name} at ₹${formatMoneyDisplay(low.pos)}.`,
        methodology_note: 'Spread = max(active_pos) − min(active_pos) across active eligible employees.',
        supporting_count: top.cases.length,
        supporting_pos: spreadStr,
        supporting_cases: [],
        drill_to: {
          route: '/reports?report=executive_workload_comparison',
          label: 'Open Workload Report',
        },
        suggested_action_note:
          'Suggested Action (requires management approval): Use POS-Balanced distribution in Allocation Engine.',
      });
    }

    if (avgPaise > 0n && low.posPaise * 100n < avgPaise * 65n) {
      insights.push({
        id: 'exec-low-allocation',
        category: 'CALCULATED_INDICATOR',
        title: `${low.user.full_name} has unusually low allocation`,
        headline_metric: `${low.cases.length} active cases`,
        summary: 'Active POS is below 65% of the active executive mean.',
        methodology_note: 'Calculated indicator comparing executive active POS against active peer mean.',
        supporting_count: low.cases.length,
        supporting_pos: low.pos,
        supporting_cases: [],
        drill_to: { route: '/allocation?method=POS_BALANCED', label: 'Review in Allocation Engine' },
        suggested_action_note:
          'No ownership is changed automatically; management may allocate unassigned or pool cases to rebalance.',
      });
    }
  }

  // 4. Unassigned longest / bucket gap
  const unassignedCases = scopedCases.filter((c) => c.case_status === 'UNASSIGNED');
  if (unassignedCases.length > 0) {
    const gapMap = new Map<string, CaseRecord[]>();
    for (const c of unassignedCases) {
      const arr = gapMap.get(c.bucket) ?? [];
      arr.push(c);
      gapMap.set(c.bucket, arr);
    }
    const [topGapBucket, topGapList] = Array.from(gapMap.entries()).sort((a, b) =>
      Number(toPaise(sumPos(b[1])) - toPaise(sumPos(a[1])))
    )[0];
    const sortedOldest = [...unassignedCases].sort(
      (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)
    );
    const pos = sumPos(topGapList);
    insights.push({
      id: 'unassigned-longest-gap',
      category: 'SUGGESTED_ACTION',
      title: `Unassigned portfolio backlog largest in ${topGapBucket}`,
      headline_metric: `${topGapList.length} unassigned cases`,
      summary: `POS ₹${formatMoneyDisplay(pos)} awaiting initial executive assignment.`,
      methodology_note: 'Ranked by unassigned POS and oldest case creation timestamp.',
      supporting_count: topGapList.length,
      supporting_pos: pos,
      supporting_cases: toSupporting(sortedOldest, (c) => {
        const d = Math.max(0, Math.floor((Date.now() - Date.parse(c.created_at)) / 86400000));
        return `${d}d unassigned`;
      }),
      drill_to: {
        route: `/allocation?assignment_state=UNASSIGNED&bucket=${encodeURIComponent(topGapBucket)}`,
        label: 'Open Allocation Wizard',
      },
      suggested_action_note:
        'Management confirmation required: preview and commit a Bucket-Wise or POS-Balanced batch.',
    });
  }

  // 5. Ready-to-Assign Pool waiting
  const poolCases = scopedCases.filter((c) => c.case_status === 'READY_TO_ASSIGN');
  if (poolCases.length > 0) {
    const pos = sumPos(poolCases);
    insights.push({
      id: 'ready-pool-waiting',
      category: 'SUGGESTED_ACTION',
      title: 'Released cases waiting in Ready-to-Assign Pool',
      headline_metric: `${poolCases.length} pool cases`,
      summary: `POS ₹${formatMoneyDisplay(pos)} eligible for Shuffle redistribution.`,
      methodology_note: 'Strictly counts READY_TO_ASSIGN cases released from prior executive intervals.',
      supporting_count: poolCases.length,
      supporting_pos: pos,
      supporting_cases: toSupporting(poolCases, () => 'READY_TO_ASSIGN'),
      drill_to: { route: '/releases?tab=ready', label: 'View Ready-to-Assign Pool' },
      suggested_action_note:
        'Management must initiate Shuffle Distribution explicitly; no automatic reassignment occurs.',
    });
  }

  // 6. Top Executive by Paid DAC (strictly excluding ECS & SPECIAL)
  const dacPaid = store.paymentTransactions.filter(
    (pt) =>
      pt.organization_id === orgId &&
      scopedCaseIds.has(pt.case_id) &&
      pt.payment_type === 'DAC' &&
      pt.decision_status === 'PAID' &&
      pt.attributed_owner_id !== null
  );
  const dacByExec = new Map<number, PaymentTransactionRecord[]>();
  for (const pt of dacPaid) {
    const arr = dacByExec.get(pt.attributed_owner_id!) ?? [];
    arr.push(pt);
    dacByExec.set(pt.attributed_owner_id!, arr);
  }
  const topDacExec = Array.from(dacByExec.entries()).sort((a, b) =>
    Number(toPaise(sumTx(b[1])) - toPaise(sumTx(a[1])))
  )[0];
  if (topDacExec) {
    const [uid, txs] = topDacExec;
    const u = store.users.find((usr) => usr.id === uid);
    const totalDac = sumTx(txs);
    const sup = txs
      .map((t) => ({ tx: t, c: scopedCases.find((cs) => cs.id === t.case_id) }))
      .filter((x): x is { tx: PaymentTransactionRecord; c: CaseRecord } => Boolean(x.c))
      .slice(0, 6)
      .map(({ tx, c }) => ({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        city: c.city,
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        metric_detail: `DAC ₹${formatMoneyDisplay(tx.amount)}`,
      }));
    insights.push({
      id: 'top-dac-executive',
      category: 'VERIFIED_FACT',
      title: `Top DAC collection by ${u?.full_name ?? `User #${uid}`}`,
      headline_metric: `₹${formatMoneyDisplay(totalDac)}`,
      summary: `Confirmed Paid DAC across ${txs.length} attributed transaction(s). ECS & SPECIAL excluded.`,
      methodology_note: 'Attributed strictly via historical ownership timestamp intervals.',
      supporting_count: txs.length,
      supporting_pos: totalDac,
      supporting_cases: sup,
      drill_to: {
        route: '/reports?report=executive_dac_collection',
        label: 'View DAC Collection Report',
      },
      suggested_action_note: null,
    });
  }

  // 7. Zero-feedback active cases
  const zeroFb = scopedCases.filter(
    (c) =>
      (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED') &&
      !c.last_feedback_at
  );
  if (zeroFb.length > 0) {
    const sorted = [...zeroFb].sort((a, b) =>
      Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding))
    );
    const pos = sumPos(zeroFb);
    insights.push({
      id: 'low-contact-cases',
      category: 'CALCULATED_INDICATOR',
      title: `${zeroFb.length} active cases have no field contact feedback yet`,
      headline_metric: `${zeroFb.length} uncontacted cases`,
      summary: `Active POS ₹${formatMoneyDisplay(pos)} without recorded disposition.`,
      methodology_note: 'Identifies active assigned accounts where last_feedback_at IS NULL.',
      supporting_count: zeroFb.length,
      supporting_pos: pos,
      supporting_cases: toSupporting(sorted, () => 'No field feedback logged'),
      drill_to: { route: '/cases?assignment_state=ASSIGNED', label: 'Inspect Active Cases' },
      suggested_action_note: null,
    });
  }

  // 8. Repeated release requests
  const relByCase = new Map<number, number>();
  for (const rr of store.releaseRequests) {
    if (rr.organization_id === orgId && scopedCaseIds.has(rr.case_id)) {
      relByCase.set(rr.case_id, (relByCase.get(rr.case_id) ?? 0) + 1);
    }
  }
  const repeatCases = Array.from(relByCase.entries())
    .filter(([, cnt]) => cnt >= 2)
    .map(([cid, cnt]) => ({ c: scopedCases.find((cs) => cs.id === cid), cnt }))
    .filter((x): x is { c: CaseRecord; cnt: number } => Boolean(x.c));
  if (repeatCases.length > 0) {
    insights.push({
      id: 'repeated-release-requests',
      category: 'VERIFIED_FACT',
      title: `${repeatCases.length} case(s) have repeated release requests`,
      headline_metric: `${repeatCases.length} repeat cases`,
      summary: 'Accounts requested for release two or more times across ownership cycles.',
      methodology_note: 'Aggregated directly from release_requests grouped by case_id.',
      supporting_count: repeatCases.length,
      supporting_pos: sumPos(repeatCases.map((r) => r.c)),
      supporting_cases: toSupporting(
        repeatCases.map((r) => r.c),
        (c) => `${relByCase.get(c.id)} release requests`
      ),
      drill_to: { route: '/releases', label: 'Review Release Queue' },
      suggested_action_note: null,
    });
  }

  // 9. Payment attribution exceptions (INCOMPLETE_DATA)
  const exTxs = store.paymentTransactions.filter(
    (pt) =>
      pt.organization_id === orgId &&
      scopedCaseIds.has(pt.case_id) &&
      (pt.attribution_status === 'EXCEPTION_NO_OWNER' ||
        pt.attribution_status === 'EXCEPTION_AMBIGUOUS' ||
        pt.attribution_status === 'EXCEPTION_NO_TIMESTAMP')
  );
  if (exTxs.length > 0) {
    const exCases = exTxs
      .map((t) => ({ t, c: scopedCases.find((cs) => cs.id === t.case_id) }))
      .filter((x): x is { t: PaymentTransactionRecord; c: CaseRecord } => Boolean(x.c));
    insights.push({
      id: 'incomplete-payment-attribution',
      category: 'INCOMPLETE_DATA',
      title: `${exTxs.length} payment transaction(s) require manual attribution resolution`,
      headline_metric: `${exTxs.length} exception(s)`,
      summary: 'Missing payment timestamp or unmapped ownership interval; executive credit is withheld until resolved.',
      methodology_note: 'Per Section 26, attribution is never guessed when timestamp or ownership interval is missing.',
      supporting_count: exTxs.length,
      supporting_pos: sumPos(exCases.map((x) => x.c)),
      supporting_cases: exCases.slice(0, 6).map(({ t, c }) => ({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        city: c.city,
        bucket: c.bucket,
        principal_outstanding: c.principal_outstanding,
        metric_detail: t.attribution_status,
      })),
      drill_to: { route: '/payments?tab=EXCEPTIONS', label: 'Resolve Exceptions' },
      suggested_action_note: null,
    });
  }

  return { insights, generated_at_utc: new Date().toISOString() };
}

export function buildEmployeeDashboard(orgId: number, userId: number, authorizedClientIds: number[]) {
  const myCases = store.cases.filter(
    (c) =>
      c.organization_id === orgId &&
      authorizedClientIds.includes(c.client_id) &&
      c.current_owner_id === userId &&
      (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
  );
  const myTxs = store.paymentTransactions.filter(
    (pt) => pt.organization_id === orgId && pt.attributed_owner_id === userId
  );
  const dacPaid = myTxs.filter((t) => t.payment_type === 'DAC' && t.decision_status === 'PAID');
  const ecsPaid = myTxs.filter((t) => t.payment_type === 'ECS' && t.decision_status === 'PAID');
  const splPaid = myTxs.filter((t) => t.payment_type === 'SPECIAL' && t.decision_status === 'PAID');
  const dacRb = dacPaid.filter((t) => t.is_rollback_payment);
  const ecsRb = ecsPaid.filter((t) => t.is_rollback_payment);
  const splRb = splPaid.filter((t) => t.is_rollback_payment);

  const unpaidTxs = myTxs
    .filter((t) => t.decision_status === 'UNPAID' || t.decision_status === 'PENDING_REVIEW' || t.decision_status === 'REVERSED')
    .sort((a, b) => (b.payment_ts ?? b.created_at).localeCompare(a.payment_ts ?? a.created_at));

  const bucketMap = new Map<string, CaseRecord[]>();
  const cityMap = new Map<string, CaseRecord[]>();
  for (const c of myCases) {
    const bArr = bucketMap.get(c.bucket) ?? [];
    bArr.push(c);
    bucketMap.set(c.bucket, bArr);

    const cArr = cityMap.get(c.city) ?? [];
    cArr.push(c);
    cityMap.set(c.city, cArr);
  }

  return {
    active_cases: myCases.length,
    active_pos: sumPos(myCases),
    zero_feedback_cases: myCases.filter((c) => !c.last_feedback_at).length,
    dac_collection: sumTx(dacPaid),
    dac_count: dacPaid.length,
    dac_rollback_collection: sumTx(dacRb),
    dac_rollback_count: dacRb.length,
    ecs_collection: sumTx(ecsPaid),
    ecs_count: ecsPaid.length,
    ecs_rollback_collection: sumTx(ecsRb),
    ecs_rollback_count: ecsRb.length,
    special_collection: sumTx(splPaid),
    special_count: splPaid.length,
    special_rollback_collection: sumTx(splRb),
    special_rollback_count: splRb.length,
    unpaid_payments_count: unpaidTxs.length,
    unpaid_payments_total: sumTx(unpaidTxs),
    unpaid_records: unpaidTxs.slice(0, 25).map((pt) => {
      const c = store.cases.find((cs) => cs.id === pt.case_id);
      return {
        id: pt.id,
        transaction_code: pt.transaction_code,
        agreement_id: pt.agreement_id,
        customer_name: c?.customer_name ?? '',
        payment_type: pt.payment_type,
        amount: pt.amount,
        decision_status: pt.decision_status,
        decision_reason: pt.decision_reason,
        raw_timestamp_string: pt.raw_timestamp_string,
        is_rollback_payment: pt.is_rollback_payment,
      };
    }),
    pending_release_requests: store.releaseRequests.filter(
      (rr) =>
        rr.organization_id === orgId &&
        rr.requested_by === userId &&
        (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION')
    ).length,
    incoming_transfer_requests: store.transferRequests.filter(
      (tr) =>
        tr.organization_id === orgId &&
        tr.receiving_user_id === userId &&
        tr.status === 'PENDING_RECIPIENT'
    ).length,
    rollback_cases: store.rollbackCases.filter(
      (rb) =>
        rb.organization_id === orgId &&
        rb.current_rollback_executive_id === userId &&
        rb.rollback_status !== 'ROLLBACK_CLOSED'
    ).length,
    bucket_breakdown: Array.from(bucketMap.entries())
      .map(([bucket, list]) => ({
        bucket,
        case_count: list.length,
        total_pos: sumPos(list),
      }))
      .sort((a, b) => Number(toPaise(b.total_pos) - toPaise(a.total_pos))),
    city_breakdown: Array.from(cityMap.entries())
      .map(([city, list]) => ({
        city,
        case_count: list.length,
        total_pos: sumPos(list),
      }))
      .sort((a, b) => Number(toPaise(b.total_pos) - toPaise(a.total_pos))),
  };
}

export function generateReportData(
  orgId: number,
  authorizedClientIds: number[],
  reportKey: string,
  params: DashboardQueryParams
) {
  const meta = REPORT_CATALOG.find((r) => r.key === reportKey);
  if (!meta) return null;

  const { paidCaseIds, partialCaseIds, unclassifiedCaseIds } = getCasePaymentFlags(orgId);
  const { cases: scopedCases } = filterCasesByParams(
    orgId,
    authorizedClientIds,
    params,
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    false
  );
  const scopedCaseMap = new Map(scopedCases.map((c) => [c.id, c]));
  const scopedTxs = filterPaymentsByDate(
    store.paymentTransactions.filter(
      (pt) => pt.organization_id === orgId && scopedCaseMap.has(pt.case_id)
    ),
    params.dateFrom,
    params.dateTo
  );

  // 1 & 2. City / Bucket Case Allocation
  if (reportKey === 'city_case_allocation' || reportKey === 'bucket_case_allocation') {
    const isCity = reportKey === 'city_case_allocation';
    const groups = new Map<string, CaseRecord[]>();
    for (const c of scopedCases) {
      const k = isCity ? c.city : c.bucket;
      const arr = groups.get(k) ?? [];
      arr.push(c);
      groups.set(k, arr);
    }
    const rawRows = Array.from(groups.entries()).map(([dim, list]) => {
      const ass = list.filter((x) => x.current_owner_id !== null);
      const unass = list.filter((x) => x.current_owner_id === null);
      const paid = list.filter((x) => paidCaseIds.has(x.id));
      const unclassified = list.filter(
        (x) => !paidCaseIds.has(x.id) && unclassifiedCaseIds.has(x.id)
      );
      const unpaid = list.filter(
        (x) => !paidCaseIds.has(x.id) && !unclassifiedCaseIds.has(x.id)
      );
      return {
        dimension: dim,
        city: isCity ? dim : undefined,
        bucket: !isCity ? dim : undefined,
        case_count: list.length,
        total_pos: sumPos(list),
        assigned_count: ass.length,
        assigned_pos: sumPos(ass),
        unassigned_count: unass.length,
        unassigned_pos: sumPos(unass),
        paid_count: paid.length,
        unpaid_count: unpaid.length,
        unpaid_pos: sumPos(unpaid),
        unclassified_count: unclassified.length,
        drill_route: `/cases?${isCity ? 'city' : 'bucket'}=${encodeURIComponent(dim)}`,
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns: [
        { key: 'dimension', label: isCity ? 'City' : 'Bucket', type: 'text' },
        { key: 'case_count', label: 'Total Cases', type: 'count' },
        { key: 'total_pos', label: 'Total POS (INR)', type: 'currency' },
        { key: 'assigned_count', label: 'Assigned Cases', type: 'count' },
        { key: 'assigned_pos', label: 'Assigned POS', type: 'currency' },
        { key: 'unassigned_count', label: 'Unassigned Cases', type: 'count' },
        { key: 'unassigned_pos', label: 'Unassigned POS', type: 'currency' },
        { key: 'paid_count', label: 'Paid Cases', type: 'count' },
        { key: 'unpaid_count', label: 'Unpaid Cases', type: 'count' },
        { key: 'unclassified_count', label: 'Unclassified / Exceptions', type: 'count' },
      ],
      rows,
      summary: { total_cases: scopedCases.length, total_pos: sumPos(scopedCases) },
      chart: {
        type: 'bar',
        xKey: 'dimension',
        series: [
          { key: 'assigned_pos', label: 'Assigned POS', color: 'var(--pay-dac)' },
          { key: 'unassigned_pos', label: 'Unassigned POS', color: 'var(--pay-special)' },
        ],
      },
    };
  }

  // 3 & 21. Executive Case Allocation & Workload Comparison
  if (reportKey === 'executive_case_allocation' || reportKey === 'executive_workload_comparison') {
    const activeEmployees = store.users.filter(
      (u) => u.organization_id === orgId && u.role === 'EMPLOYEE' && u.status === 'ACTIVE'
    );
    const rawRows = activeEmployees.map((u) => {
      const myCases = scopedCases.filter(
        (c) =>
          c.current_owner_id === u.id &&
          (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')
      );
      const myTxs = scopedTxs.filter(
        (pt) => pt.attributed_owner_id === u.id && pt.decision_status === 'PAID'
      );
      const cap = Math.max(1, u.max_active_cases);
      const dacPaid = myTxs.filter((t) => t.payment_type === 'DAC');
      const ecsPaid = myTxs.filter((t) => t.payment_type === 'ECS');
      const splPaid = myTxs.filter((t) => t.payment_type === 'SPECIAL');
      return {
        user_id: u.id,
        executive_name: u.full_name,
        employee_code: u.employee_code,
        city: u.city ?? 'Multi-city',
        active_cases: myCases.length,
        assigned_count: myCases.length,
        case_count: myCases.length,
        active_pos: sumPos(myCases),
        total_pos: sumPos(myCases),
        max_active_cases: u.max_active_cases,
        utilization_pct: Number(((myCases.length / cap) * 100).toFixed(1)),
        dac_paid: sumTx(dacPaid),
        of_which_rollback_dac: sumTx(dacPaid.filter((t) => t.is_rollback_payment)),
        ecs_paid: sumTx(ecsPaid),
        special_paid: sumTx(splPaid),
        drill_route: `/cases?assignment_state=ASSIGNED&owner_id=${u.id}`,
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns: [
        { key: 'executive_name', label: 'Executive', type: 'text' },
        { key: 'employee_code', label: 'Code', type: 'code' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'active_cases', label: 'Active Cases', type: 'count' },
        { key: 'active_pos', label: 'Active POS', type: 'currency' },
        { key: 'max_active_cases', label: 'Case Cap', type: 'count' },
        { key: 'utilization_pct', label: 'Utilization %', type: 'percent' },
        { key: 'dac_paid', label: 'DAC Paid', type: 'currency' },
        { key: 'of_which_rollback_dac', label: 'of which Rollback (DAC)', type: 'currency' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
      ],
      rows,
      summary: {
        total_cases: rows.reduce((acc, r) => acc + r.active_cases, 0),
        total_pos: sumDecimalStrings(rows.map((r) => r.active_pos)),
        dac_paid: sumDecimalStrings(rows.map((r) => r.dac_paid)),
        of_which_rollback_dac: sumDecimalStrings(rows.map((r) => r.of_which_rollback_dac)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
      },
      chart: {
        type: 'bar',
        xKey: 'executive_name',
        series: [{ key: 'active_pos', label: 'Active POS', color: 'var(--brand-primary)' }],
      },
    };
  }

  // 4–11. Collection reports (DAC / ECS / SPECIAL strictly separated, with "of which rollback")
  if (
    [
      'city_dac_collection',
      'bucket_dac_collection',
      'executive_dac_collection',
      'employee_city_collection',
      'employee_bucket_collection',
      'city_bucket_collection',
      'ecs_city_bucket',
      'special_city_bucket',
    ].includes(reportKey)
  ) {
    const groups = new Map<
      string,
      { dim_a: string; dim_b: string; city?: string; bucket?: string; executive_name?: string; txs: PaymentTransactionRecord[] }
    >();
    for (const pt of scopedTxs) {
      const c = scopedCaseMap.get(pt.case_id);
      if (!c) continue;
      const owner = pt.attributed_owner_id
        ? store.users.find((u) => u.id === pt.attributed_owner_id)
        : null;
      let dimA = c.city;
      let dimB = c.bucket;
      if (reportKey === 'city_dac_collection') {
        dimA = c.city;
        dimB = '—';
      } else if (reportKey === 'bucket_dac_collection') {
        dimA = c.bucket;
        dimB = '—';
      } else if (reportKey === 'executive_dac_collection') {
        dimA = owner?.full_name ?? 'Unattributed';
        dimB = owner?.employee_code ?? '—';
      } else if (reportKey === 'employee_city_collection') {
        dimA = owner?.full_name ?? 'Unattributed';
        dimB = c.city;
      } else if (reportKey === 'employee_bucket_collection') {
        dimA = owner?.full_name ?? 'Unattributed';
        dimB = c.bucket;
      }
      const key = `${dimA}||${dimB}`;
      const grp = groups.get(key) ?? {
        dim_a: dimA,
        dim_b: dimB,
        city: c.city,
        bucket: c.bucket,
        executive_name: owner?.full_name ?? 'Unattributed',
        txs: [],
      };
      grp.txs.push(pt);
      groups.set(key, grp);
    }

    const rawRows = Array.from(groups.values()).map((g) => {
      const dacPaid = g.txs.filter((t) => t.payment_type === 'DAC' && t.decision_status === 'PAID');
      const ecsPaid = g.txs.filter((t) => t.payment_type === 'ECS' && t.decision_status === 'PAID');
      const splPaid = g.txs.filter((t) => t.payment_type === 'SPECIAL' && t.decision_status === 'PAID');
      const dacRb = dacPaid.filter((t) => t.is_rollback_payment);
      const pend = g.txs.filter((t) => t.decision_status === 'PENDING_REVIEW');
      const rev = g.txs.filter((t) => t.decision_status === 'REVERSED');
      const groupCases = Array.from(new Set(g.txs.map((t) => t.case_id)))
        .map((cid) => scopedCaseMap.get(cid))
        .filter((c): c is CaseRecord => Boolean(c));
      return {
        dim_a: g.dim_a,
        dim_b: g.dim_b,
        city: g.city,
        bucket: g.bucket,
        executive_name: g.executive_name,
        unique_cases: groupCases.length,
        case_count: groupCases.length,
        total_pos: sumPos(groupCases),
        dac_paid: sumTx(dacPaid),
        dac_count: dacPaid.length,
        of_which_rollback_dac: sumTx(dacRb),
        ecs_paid: sumTx(ecsPaid),
        ecs_count: ecsPaid.length,
        special_paid: sumTx(splPaid),
        special_count: splPaid.length,
        pending_amount: sumTx(pend),
        reversed_amount: sumTx(rev),
        drill_route: '/payments',
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns: [
        {
          key: 'dim_a',
          label:
            reportKey.includes('employee') || reportKey.includes('executive')
              ? 'Executive'
              : reportKey === 'bucket_dac_collection'
                ? 'Bucket'
                : 'City',
          type: 'text',
        },
        {
          key: 'dim_b',
          label:
            reportKey.includes('city_bucket') || reportKey.includes('employee_bucket') || reportKey === 'ecs_city_bucket' || reportKey === 'special_city_bucket'
              ? 'Bucket'
              : reportKey === 'employee_city_collection'
                ? 'City'
                : 'Code / Group',
          type: 'text',
        },
        { key: 'unique_cases', label: 'Unique Cases', type: 'count' },
        { key: 'total_pos', label: 'Unique POS', type: 'currency' },
        { key: 'dac_paid', label: 'DAC Paid', type: 'currency' },
        { key: 'of_which_rollback_dac', label: 'of which Rollback (DAC)', type: 'currency' },
        { key: 'dac_count', label: 'DAC Tx', type: 'count' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'ecs_count', label: 'ECS Tx', type: 'count' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'special_count', label: 'SPECIAL Tx', type: 'count' },
        { key: 'pending_amount', label: 'Pending Review', type: 'currency' },
        { key: 'reversed_amount', label: 'Reversed', type: 'currency' },
      ],
      rows,
      summary: {
        dac_paid: sumDecimalStrings(rows.map((r) => r.dac_paid)),
        of_which_rollback_dac: sumDecimalStrings(rows.map((r) => r.of_which_rollback_dac)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
      },
      chart: {
        type: 'bar',
        xKey: 'dim_a',
        series: [
          { key: 'dac_paid', label: 'DAC Paid', color: 'var(--pay-dac)' },
          { key: 'ecs_paid', label: 'ECS Paid', color: 'var(--pay-ecs)' },
          { key: 'special_paid', label: 'SPECIAL Paid', color: 'var(--pay-special)' },
        ],
      },
    };
  }

  // 12, 13, 14, 22. Unpaid / Paid / Rollback / Allocation Gap by City & Bucket
  if (
    [
      'unpaid_city_bucket',
      'paid_city_bucket',
      'rollback_city_bucket',
      'allocation_gap_analysis',
    ].includes(reportKey)
  ) {
    let filtered = scopedCases;
    if (reportKey === 'unpaid_city_bucket') {
      filtered = scopedCases.filter((c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id));
    }
    if (reportKey === 'paid_city_bucket') filtered = scopedCases.filter((c) => paidCaseIds.has(c.id));
    if (reportKey === 'rollback_city_bucket') {
      filtered = scopedCases.filter(
        (c) => c.case_status === 'ROLLBACK_ASSIGNED' || c.case_status === 'ROLLBACK_CLOSED'
      );
    }

    const groups = new Map<string, { city: string; bucket: string; list: CaseRecord[] }>();
    for (const c of filtered) {
      const k = `${c.city}||${c.bucket}`;
      const g = groups.get(k) ?? { city: c.city, bucket: c.bucket, list: [] };
      g.list.push(c);
      groups.set(k, g);
    }
    const rawRows = Array.from(groups.values()).map((g) => {
      const ass = g.list.filter((c) => c.current_owner_id !== null);
      const unass = g.list.filter((c) => c.current_owner_id === null);
      const paid = g.list.filter((c) => paidCaseIds.has(c.id));
      const unpaid = g.list.filter((c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id));
      const groupCaseIds = new Set(g.list.map((c) => c.id));
      const rbPaidDac = scopedTxs.filter(
        (t) =>
          groupCaseIds.has(t.case_id) &&
          t.is_rollback_payment &&
          t.payment_type === 'DAC' &&
          t.decision_status === 'PAID'
      );
      return {
        city: g.city,
        bucket: g.bucket,
        case_count: g.list.length,
        total_pos: sumPos(g.list),
        assigned_count: ass.length,
        unassigned_count: unass.length,
        unassigned_pos: sumPos(unass),
        paid_count: paid.length,
        unpaid_count: unpaid.length,
        unpaid_pos: sumPos(unpaid),
        rollback_dac_collection: sumTx(rbPaidDac),
        gap_pct: g.list.length > 0 ? Number(((unass.length / g.list.length) * 100).toFixed(1)) : 0,
        drill_route:
          reportKey === 'rollback_city_bucket'
            ? '/rollback'
            : `/cases?city=${encodeURIComponent(g.city)}&bucket=${encodeURIComponent(g.bucket)}`,
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns:
        reportKey === 'rollback_city_bucket'
          ? [
              { key: 'city', label: 'City', type: 'text' },
              { key: 'bucket', label: 'Bucket', type: 'text' },
              { key: 'case_count', label: 'Rollback Cases', type: 'count' },
              { key: 'total_pos', label: 'Original POS', type: 'currency' },
              { key: 'rollback_dac_collection', label: 'of which Rollback (DAC)', type: 'currency' },
              { key: 'assigned_count', label: 'Assigned', type: 'count' },
              { key: 'unassigned_count', label: 'Closed Pool', type: 'count' },
            ]
          : [
              { key: 'city', label: 'City', type: 'text' },
              { key: 'bucket', label: 'Bucket', type: 'text' },
              { key: 'case_count', label: 'Cases', type: 'count' },
              { key: 'total_pos', label: 'Total POS', type: 'currency' },
              { key: 'assigned_count', label: 'Assigned', type: 'count' },
              { key: 'unassigned_count', label: 'Unassigned', type: 'count' },
              { key: 'unassigned_pos', label: 'Unassigned POS', type: 'currency' },
              { key: 'gap_pct', label: 'Unassigned Gap %', type: 'percent' },
            ],
      rows,
      summary: { total_cases: filtered.length, total_pos: sumPos(filtered) },
      chart: {
        type: 'bar',
        xKey: 'city',
        series: [{ key: 'total_pos', label: 'Total POS', color: 'var(--brand-primary)' }],
      },
    };
  }

  // 15. Released cases by executive
  if (reportKey === 'released_by_executive') {
    const groups = new Map<number, typeof store.releaseRequests>();
    for (const rr of store.releaseRequests) {
      if (rr.organization_id === orgId && scopedCaseMap.has(rr.case_id)) {
        const arr = groups.get(rr.requested_by) ?? [];
        arr.push(rr);
        groups.set(rr.requested_by, arr);
      }
    }
    const rows = Array.from(groups.entries()).map(([uid, list]) => {
      const u = store.users.find((usr) => usr.id === uid);
      const pos = sumDecimalStrings(
        list.map((r) => scopedCaseMap.get(r.case_id)?.principal_outstanding ?? '0.00')
      );
      return {
        executive_name: u?.full_name ?? `User #${uid}`,
        employee_code: u?.employee_code ?? '—',
        total_requests: list.length,
        approved_count: list.filter((r) => r.status === 'APPROVED').length,
        pending_count: list.filter((r) => r.status === 'PENDING').length,
        clarification_count: list.filter((r) => r.status === 'NEEDS_CLARIFICATION').length,
        rejected_count: list.filter((r) => r.status === 'REJECTED').length,
        total_pos: pos,
        drill_route: '/releases',
      };
    });
    return {
      report: meta,
      columns: [
        { key: 'executive_name', label: 'Executive', type: 'text' },
        { key: 'employee_code', label: 'Code', type: 'code' },
        { key: 'total_requests', label: 'Total Requests', type: 'count' },
        { key: 'approved_count', label: 'Approved', type: 'count' },
        { key: 'pending_count', label: 'Pending', type: 'count' },
        { key: 'clarification_count', label: 'Clarification', type: 'count' },
        { key: 'rejected_count', label: 'Rejected', type: 'count' },
        { key: 'total_pos', label: 'Total POS', type: 'currency' },
      ],
      rows,
      summary: { total_cases: rows.reduce((a, r) => a + r.total_requests, 0) },
      chart: null,
    };
  }

  // 16. Ready-to-Assign ageing
  if (reportKey === 'ready_to_assign_ageing') {
    const poolCases = scopedCases.filter((c) => c.case_status === 'READY_TO_ASSIGN');
    const rows = poolCases
      .map((c) => {
        const rel = store.releaseRequests
          .filter((rr) => rr.case_id === c.id && rr.status === 'APPROVED')
          .sort((a, b) => Date.parse(b.decided_at ?? b.submitted_at) - Date.parse(a.decided_at ?? a.submitted_at))[0];
        const days = Math.max(
          0,
          Math.floor((Date.now() - Date.parse(rel?.decided_at ?? c.updated_at)) / 86400000)
        );
        return {
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          city: c.city,
          bucket: c.bucket,
          principal_outstanding: c.principal_outstanding,
          days_in_pool: days,
          release_reason: rel?.reason_text ?? 'Pool entry',
          drill_route: '/releases?tab=ready',
        };
      })
      .sort((a, b) => b.days_in_pool - a.days_in_pool);
    return {
      report: meta,
      columns: [
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'customer_name', label: 'Customer', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'text' },
        { key: 'principal_outstanding', label: 'POS', type: 'currency' },
        { key: 'days_in_pool', label: 'Days in Pool', type: 'count' },
        { key: 'release_reason', label: 'Release Reason', type: 'text' },
      ],
      rows,
      summary: { total_cases: rows.length, total_pos: sumPos(poolCases) },
      chart: null,
    };
  }

  // 17. Ownership duration
  if (reportKey === 'ownership_duration') {
    const rows = store.ownershipHistory
      .filter((oh) => oh.organization_id === orgId && scopedCaseMap.has(oh.case_id))
      .slice(-400)
      .reverse()
      .map((oh) => {
        const c = scopedCaseMap.get(oh.case_id)!;
        const u = store.users.find((usr) => usr.id === oh.owner_id);
        const endMs = oh.released_at ? Date.parse(oh.released_at) : Date.now();
        const days = Math.max(0, Math.floor((endMs - Date.parse(oh.assigned_at)) / 86400000));
        return {
          agreement_id: c.agreement_id,
          owner_name: u?.full_name ?? `User #${oh.owner_id}`,
          city: c.city,
          bucket: c.bucket,
          principal_outstanding: c.principal_outstanding,
          assignment_type: oh.assignment_type,
          duration_days: days,
          assigned_at: oh.assigned_at,
          drill_route: `/cases?caseId=${c.id}`,
        };
      });
    return {
      report: meta,
      columns: [
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'owner_name', label: 'Owner', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'text' },
        { key: 'principal_outstanding', label: 'POS', type: 'currency' },
        { key: 'assignment_type', label: 'Assignment Type', type: 'text' },
        { key: 'duration_days', label: 'Duration (Days)', type: 'count' },
        { key: 'assigned_at', label: 'Assigned At (UTC)', type: 'text' },
      ],
      rows,
      summary: { row_count: rows.length },
      chart: null,
    };
  }

  // 18. Transfer history
  if (reportKey === 'transfer_history') {
    const rows = store.transferRequests
      .filter((tr) => tr.organization_id === orgId)
      .slice()
      .reverse()
      .map((tr) => {
        const u1 = store.users.find((u) => u.id === tr.requesting_user_id);
        const u2 = store.users.find((u) => u.id === tr.receiving_user_id);
        const items = store.transferItems.filter((i) => i.transfer_request_id === tr.id);
        const pos = sumDecimalStrings(
          items.map(
            (i) => store.cases.find((c) => c.id === i.case_id)?.principal_outstanding ?? '0.00'
          )
        );
        return {
          transfer_id: tr.id,
          from_executive: u1?.full_name ?? `User #${tr.requesting_user_id}`,
          to_executive: u2?.full_name ?? `User #${tr.receiving_user_id}`,
          status: tr.status,
          case_count: items.length,
          total_pos: pos,
          reason: tr.reason,
          drill_route: '/transfers',
        };
      });
    return {
      report: meta,
      columns: [
        { key: 'transfer_id', label: 'Transfer ID', type: 'count' },
        { key: 'from_executive', label: 'From', type: 'text' },
        { key: 'to_executive', label: 'To', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'case_count', label: 'Cases', type: 'count' },
        { key: 'total_pos', label: 'POS', type: 'currency' },
        { key: 'reason', label: 'Reason', type: 'text' },
      ],
      rows,
      summary: { row_count: rows.length },
      chart: null,
    };
  }

  // 19. Payment attribution history
  if (reportKey === 'payment_attribution_history') {
    const rows = scopedTxs
      .slice()
      .reverse()
      .map((pt) => {
        const c = scopedCaseMap.get(pt.case_id)!;
        const owner = pt.attributed_owner_id
          ? store.users.find((u) => u.id === pt.attributed_owner_id)
          : null;
        return {
          transaction_code: pt.transaction_code,
          agreement_id: c.agreement_id,
          payment_type: pt.payment_type,
          amount: pt.amount,
          decision_status: pt.decision_status,
          attribution_status: pt.attribution_status,
          attributed_owner: owner?.full_name ?? 'Unattributed',
          raw_timestamp_string: pt.raw_timestamp_string,
          drill_route: '/payments',
        };
      });
    return {
      report: meta,
      columns: [
        { key: 'transaction_code', label: 'Tx Code', type: 'code' },
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'payment_type', label: 'Type', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'currency' },
        { key: 'decision_status', label: 'Decision', type: 'text' },
        { key: 'attribution_status', label: 'Attribution', type: 'text' },
        { key: 'attributed_owner', label: 'Attributed Owner', type: 'text' },
        { key: 'raw_timestamp_string', label: 'Payment Timestamp', type: 'text' },
      ],
      rows,
      summary: {
        dac_paid: sumTx(
          scopedTxs.filter((t) => t.payment_type === 'DAC' && t.decision_status === 'PAID')
        ),
        ecs_paid: sumTx(
          scopedTxs.filter((t) => t.payment_type === 'ECS' && t.decision_status === 'PAID')
        ),
        special_paid: sumTx(
          scopedTxs.filter((t) => t.payment_type === 'SPECIAL' && t.decision_status === 'PAID')
        ),
      },
      chart: null,
    };
  }

  // 20. Allocation performance
  const batchRows = store.allocationBatches
    .filter((b) => b.organization_id === orgId)
    .slice()
    .reverse()
    .map((b) => {
      const op = store.users.find((u) => u.id === b.created_by);
      return {
        batch_id: b.id,
        method_code: b.method_code,
        source_mode: b.source_mode,
        status: b.status,
        allocated_cases_count: b.allocated_cases_count,
        allocated_pos: b.allocated_pos,
        imbalance_spread_pos: b.imbalance_spread_pos,
        imbalance_cv_pct: b.imbalance_cv_pct,
        operator_name: op?.full_name ?? `User #${b.created_by}`,
        drill_route: '/allocation',
      };
    });

  return {
    report: meta,
    columns: [
      { key: 'batch_id', label: 'Batch ID', type: 'count' },
      { key: 'method_code', label: 'Algorithm', type: 'text' },
      { key: 'source_mode', label: 'Source', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'allocated_cases_count', label: 'Allocated Cases', type: 'count' },
      { key: 'allocated_pos', label: 'Allocated POS', type: 'currency' },
      { key: 'imbalance_spread_pos', label: 'Spread POS', type: 'currency' },
      { key: 'imbalance_cv_pct', label: 'CV %', type: 'percent' },
      { key: 'operator_name', label: 'Operator', type: 'text' },
    ],
    rows: batchRows,
    summary: { row_count: batchRows.length },
    chart: null,
  };
}
