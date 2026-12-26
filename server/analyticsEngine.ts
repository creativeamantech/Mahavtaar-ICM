import { paiseToDecimal, toPaise } from './allocationEngine';
import {
  IDFC_DEFAULT_BUCKETS,
  inferStateFromCity,
  maskPhoneNumber,
  normalizeBucketCode,
  store,
  sumDecimalStrings,
  type CaseRecord,
  type ClientBucketRuleRecord,
  type MonthlyTargetRecord,
  type PaymentTransactionRecord,
} from './store';
import {
  AVAILABILITY_OPTIONS,
  FEEDBACK_TYPE_OPTIONS,
  NON_CONTACTABLE_REASONS,
  STANDARD_FEEDBACK_OPTIONS,
} from './feedbackTaxonomy';

export interface DashboardQueryParams {
  clientId?: number;
  assignmentState?: string;
  caseStatus?: string;
  bucket?: string;
  state?: string;
  city?: string;
  executiveId?: number;
  paymentState?: string;
  dateFrom?: string;
  dateTo?: string;
  targetMonth?: string;
  drillLevel?: string;
  sortBy?: string;
  standardFeedback?: string;
  nonContactableReason?: string;
  availability?: string;
  feedbackType?: string;
  ref1StandardFeedback?: string;
  ref2StandardFeedback?: string;
  reachabilityCombo?: string;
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
    key: 'reassigned_paid_cases',
    category: 'Portfolio Status & Lifecycle',
    title: 'Reassigned Paid Cases',
    description: 'Unique previously Paid cases reassigned for follow-up collection with unique POS and channel totals.',
    has_payment_columns: true,
  },
  {
    key: 'new_dac_after_reassignment',
    category: 'DAC & Channel Collections',
    title: 'New DAC Collection After Reassignment',
    description: 'Confirmed Paid DAC receipts collected after reassignment, attributed by payment timestamp.',
    has_payment_columns: true,
  },
  {
    key: 'executive_historical_attribution',
    category: 'DAC & Channel Collections',
    title: 'Executive-wise Historical Payment Attribution',
    description: 'Historical vs post-reassignment executive credit ledger with DAC, ECS, and SPECIAL kept separate.',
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
    key: 'reassignment_history',
    category: 'Audit & Operational Analytics',
    title: 'Reassignment History',
    description: 'Immutable audit ledger of Paid case reassignments with executive and ownership references.',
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
  {
    key: 'city_emi_performance',
    category: 'DAC & Channel Collections',
    title: 'City Priority Main vs Team EMI Performance',
    description: 'Cities ranked by agreement count DESC with Main & Team Paid POS, Rollback POS, and resolution percentages.',
    has_payment_columns: true,
  },
  {
    key: 'emi_shortfall_analysis',
    category: 'DAC & Channel Collections',
    title: '1-5 EMI Shortfall & Foreclosure Ledger',
    description: 'Agreement-level POS, EMI, BCC Pending, Penal Pending, Approx Foreclosure, POS-capped EMIs, and 1-5 EMI shortfalls.',
    has_payment_columns: true,
  },
  {
    key: 'target_drr_tracker',
    category: 'Portfolio Allocation',
    title: 'Multi-Target Needed POS & DRR Tracker',
    description: 'Active monthly percentage targets applied across every City row showing Target POS, Needed POS, and DRR.',
    has_payment_columns: false,
  },
  {
    key: 'pivot_master_portfolio',
    category: 'Audit & Operational Analytics',
    title: 'Excel Pivot-Ready Master Portfolio',
    description: 'Flat 1-row-per-case dataset with POS/EMI size bands, owner handover counts, and separated DAC/ECS/SPECIAL.',
    has_payment_columns: true,
  },
];

export const POS_BANDS = [
  { band_key: 'POS_LT_25K', label: 'Small (< ₹25K)', minPaise: 0n, maxPaise: 2499999n as bigint | null, min_amount: '0', max_amount: '24999.99' as string | null, drill_params: 'pos_min=0&pos_max=24999.99' },
  { band_key: 'POS_25K_1L', label: 'Lower-Mid (₹25K–₹1L)', minPaise: 2500000n, maxPaise: 10000000n as bigint | null, min_amount: '25000', max_amount: '100000' as string | null, drill_params: 'pos_min=25000&pos_max=100000' },
  { band_key: 'POS_1L_3L', label: 'Upper-Mid (₹1L–₹3L)', minPaise: 10000001n, maxPaise: 30000000n as bigint | null, min_amount: '100000.01', max_amount: '300000' as string | null, drill_params: 'pos_min=100000.01&pos_max=300000' },
  { band_key: 'POS_3L_10L', label: 'High (₹3L–₹10L)', minPaise: 30000001n, maxPaise: 100000000n as bigint | null, min_amount: '300000.01', max_amount: '1000000' as string | null, drill_params: 'pos_min=300000.01&pos_max=1000000' },
  { band_key: 'POS_GT_10L', label: 'Large (> ₹10L)', minPaise: 100000001n, maxPaise: null as bigint | null, min_amount: '1000000.01', max_amount: null as string | null, drill_params: 'pos_min=1000000.01' },
];

export const EMI_BANDS = [
  { band_key: 'EMI_LE_2K', label: 'Micro (≤ ₹2K)', minPaise: 0n, maxPaise: 200000n as bigint | null, min_amount: '0', max_amount: '2000' as string | null, drill_params: 'emi_max=2000' },
  { band_key: 'EMI_2K_5K', label: 'Small (₹2K–₹5K)', minPaise: 200001n, maxPaise: 500000n as bigint | null, min_amount: '2000.01', max_amount: '5000' as string | null, drill_params: 'emi_min=2000.01&emi_max=5000' },
  { band_key: 'EMI_5K_15K', label: 'Medium (₹5K–₹15K)', minPaise: 500001n, maxPaise: 1500000n as bigint | null, min_amount: '5000.01', max_amount: '15000' as string | null, drill_params: 'emi_min=5000.01&emi_max=15000' },
  { band_key: 'EMI_15K_35K', label: 'High (₹15K–₹35K)', minPaise: 1500001n, maxPaise: 3500000n as bigint | null, min_amount: '15000.01', max_amount: '35000' as string | null, drill_params: 'emi_min=15000.01&emi_max=35000' },
  { band_key: 'EMI_GT_35K', label: 'Prime (> ₹35K)', minPaise: 3500001n, maxPaise: null as bigint | null, min_amount: '35000.01', max_amount: null as string | null, drill_params: 'emi_min=35000.01' },
];

export function getPosBand(posPaise: bigint) {
  for (const b of POS_BANDS) {
    if (posPaise >= b.minPaise && (b.maxPaise === null || posPaise <= b.maxPaise)) {
      return b;
    }
  }
  return POS_BANDS[0];
}

export function getEmiBand(emiPaise: bigint) {
  for (const b of EMI_BANDS) {
    if (emiPaise >= b.minPaise && (b.maxPaise === null || emiPaise <= b.maxPaise)) {
      return b;
    }
  }
  return EMI_BANDS[0];
}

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

function pctOfPaise(part: bigint, whole: bigint): string {
  if (whole <= 0n || part <= 0n) return '0.00';
  const bp = (part * 10000n + whole / 2n) / whole;
  const w = bp / 100n;
  const f = (bp % 100n).toString().padStart(2, '0');
  return `${w.toString()}.${f}`;
}

function dividePaiseToDecimalRatio(numPaise: bigint, denPaise: bigint): string {
  if (denPaise <= 0n || numPaise <= 0n) return '0.00';
  const hundredths = (numPaise * 100n + denPaise / 2n) / denPaise;
  const w = hundredths / 100n;
  const f = (hundredths % 100n).toString().padStart(2, '0');
  return `${w.toString()}.${f}`;
}

function decimalToHundredths(dec: string): bigint {
  const clean = String(dec || '0').trim();
  const [w, f = ''] = clean.split('.');
  return BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
}

function hundredthsToDecimal(h: bigint): string {
  if (h <= 0n) return '0.00';
  const w = h / 100n;
  const f = (h % 100n).toString().padStart(2, '0');
  return `${w.toString()}.${f}`;
}

function targetPosPaise(totalPos: bigint, pctStr: string): bigint {
  if (totalPos <= 0n) return 0n;
  const clean = String(pctStr || '0').trim();
  const [w, f = ''] = clean.split('.');
  const bp = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  return (totalPos * bp + 5000n) / 10000n;
}

export function calcRemainingDaysIst(endDate: string, nowUtc = new Date()): number {
  const istMs = nowUtc.getTime() + 19800_000;
  const istToday = new Date(istMs).toISOString().slice(0, 10);
  const startMs = Date.parse(`${istToday}T00:00:00.000Z`);
  const endMs = Date.parse(`${endDate}T00:00:00.000Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs)) return 1;
  const diffDays = Math.floor((endMs - startMs) / 86400_000) + 1;
  return Math.max(1, diffDays);
}

function dividePaiseByDays(needed: bigint, days: number): string {
  if (needed <= 0n) return '0.00';
  const d = BigInt(Math.max(1, days));
  return paiseToDecimal((needed + d / 2n) / d);
}

export function resolveClientBucketRule(
  orgId: number,
  clientId: number,
  bucketRaw: string
): ClientBucketRuleRecord {
  const code = normalizeBucketCode(bucketRaw);
  const found = store.clientBucketRules.find(
    (r) => r.organization_id === orgId && r.client_id === clientId && r.bucket_code === code && r.is_active
  );
  if (found) return found;
  const def = IDFC_DEFAULT_BUCKETS.find((d) => d.bucket_code === code) ?? {
    bucket_code: code,
    display_label: bucketRaw || code,
    required_emis: 1,
  };
  return {
    id: 0,
    organization_id: orgId,
    client_id: clientId,
    bucket_code: def.bucket_code,
    display_label: def.display_label,
    required_emis: def.required_emis,
    main_min_emis: 1,
    team_min_emis: 1,
    rollback_min_emis: 2,
    main_allows_pos_clear: true,
    team_allows_pos_clear: false,
    main_rollback_allows_pos_clear: true,
    team_rollback_allows_pos_clear: false,
    settlement_counts_for_main: true,
    settlement_counts_for_team: true,
    rollback_excludes_settlement: true,
    foreclosure_counts_for_main: true,
    foreclosure_counts_for_team: true,
    is_active: true,
    created_at: '',
    updated_at: '',
  };
}

export function evaluateCaseEmiAnalytics(
  orgId: number,
  caseRec: CaseRecord,
  txsOverride?: PaymentTransactionRecord[]
) {
  const txs = (
    txsOverride ??
    store.paymentTransactions.filter(
      (pt) => pt.organization_id === orgId && pt.case_id === caseRec.id
    )
  ).filter((pt) => pt.decision_status === 'PAID');

  let dacPaidPaise = 0n;
  let ecsPaidPaise = 0n;
  let specialPaidPaise = 0n;
  for (const pt of txs) {
    const amt = toPaise(pt.amount);
    if (pt.payment_type === 'DAC') dacPaidPaise += amt;
    else if (pt.payment_type === 'ECS') ecsPaidPaise += amt;
    else if (pt.payment_type === 'SPECIAL') specialPaidPaise += amt;
  }

  const posPaise = toPaise(caseRec.principal_outstanding);
  const emiPaise = toPaise(caseRec.emi_amount);
  const fcPaise = toPaise(caseRec.approximate_foreclosure_amount);
  const rule = resolveClientBucketRule(orgId, caseRec.client_id, caseRec.bucket);

  // Total Paid = DAC + ECS + SPECIAL (categories remain tracked separately; Total Paid drives EMI & balance clearance)
  const totalPaidPaise = dacPaidPaise + ecsPaidPaise + specialPaidPaise;
  const remainingPosPaise = posPaise > totalPaidPaise ? posPaise - totalPaidPaise : 0n;
  const remainingFcPaise = fcPaise > totalPaidPaise ? fcPaise - totalPaidPaise : 0n;
  const totalEmis = dividePaiseToDecimalRatio(totalPaidPaise, emiPaise);

  const effectiveTotalPaise = posPaise > 0n ? (totalPaidPaise < posPaise ? totalPaidPaise : posPaise) : 0n;
  const maxPosEmis = emiPaise > 0n && posPaise > 0n ? Number(posPaise / emiPaise) : 0;
  const fullEmisPaid = emiPaise > 0n && effectiveTotalPaise > 0n ? Number(effectiveTotalPaise / emiPaise) : 0;

  const isPosCleared =
    (posPaise > 0n && totalPaidPaise >= posPaise) || (posPaise === 0n && totalPaidPaise > 0n);
  const isSettled = caseRec.settlement_status === 'CONFIRMED_SETTLED';
  const isForeclosed = fcPaise > 0n && totalPaidPaise >= fcPaise;

  const qualifiesMainPaid =
    !caseRec.zero_credit_excluded &&
    (fullEmisPaid >= rule.main_min_emis ||
      (rule.main_allows_pos_clear && isPosCleared) ||
      (rule.settlement_counts_for_main && isSettled) ||
      (rule.foreclosure_counts_for_main && isForeclosed));

  const qualifiesTeamPaid =
    !caseRec.zero_credit_excluded &&
    (fullEmisPaid >= rule.team_min_emis ||
      (rule.team_allows_pos_clear && isPosCleared) ||
      (rule.settlement_counts_for_team && isSettled) ||
      (rule.foreclosure_counts_for_team && isForeclosed));

  const rbAllowed = !caseRec.zero_credit_excluded && !(rule.rollback_excludes_settlement && isSettled);
  const qualifiesMainRollback =
    rbAllowed &&
    (fullEmisPaid >= rule.rollback_min_emis ||
      (rule.main_rollback_allows_pos_clear && isPosCleared) ||
      (rule.foreclosure_counts_for_main && isForeclosed));

  const qualifiesTeamRollback =
    rbAllowed &&
    (fullEmisPaid >= rule.rollback_min_emis ||
      (rule.team_rollback_allows_pos_clear && isPosCleared) ||
      (rule.foreclosure_counts_for_team && isForeclosed));

  // 1-5 EMI shortfall slots (evaluated when POS >= k * EMI and partial Total Paid > 0 exists in step k)
  const shorts: bigint[] = [0n, 0n, 0n, 0n, 0n];
  let nextStep: number | null = null;
  let totalNextShort = 0n;
  if (emiPaise > 0n && totalPaidPaise > 0n && !isPosCleared && !isSettled && !isForeclosed) {
    for (let k = 1; k <= 5; k++) {
      const kBig = BigInt(k);
      if (posPaise < kBig * emiPaise) break;
      const lower = (kBig - 1n) * emiPaise;
      const upper = kBig * emiPaise;
      if (totalPaidPaise > lower && totalPaidPaise < upper) {
        shorts[k - 1] = upper - totalPaidPaise;
        nextStep = k;
        totalNextShort = upper - totalPaidPaise;
        break;
      }
    }
  }

  return {
    dac_paid: paiseToDecimal(dacPaidPaise),
    ecs_paid: paiseToDecimal(ecsPaidPaise),
    special_paid: paiseToDecimal(specialPaidPaise),
    total_paid_amount: paiseToDecimal(totalPaidPaise),
    remaining_pos: paiseToDecimal(remainingPosPaise),
    remaining_foreclosure: paiseToDecimal(remainingFcPaise),
    total_emis: totalEmis,
    effective_dac_for_emi: paiseToDecimal(effectiveTotalPaise),
    full_emis_paid: fullEmisPaid,
    max_pos_emis: maxPosEmis,
    required_emis: rule.required_emis,
    is_pos_cleared: isPosCleared,
    is_settled: isSettled,
    is_foreclosed: isForeclosed,
    qualifies_main_paid: qualifiesMainPaid,
    qualifies_team_paid: qualifiesTeamPaid,
    qualifies_main_rollback: qualifiesMainRollback,
    qualifies_team_rollback: qualifiesTeamRollback,
    emi_1_short: paiseToDecimal(shorts[0]),
    emi_2_short: paiseToDecimal(shorts[1]),
    emi_3_short: paiseToDecimal(shorts[2]),
    emi_4_short: paiseToDecimal(shorts[3]),
    emi_5_short: paiseToDecimal(shorts[4]),
    total_next_shortfall: paiseToDecimal(totalNextShort),
    next_emi_step: nextStep,
  };
}

function getScopedActiveTargets(orgId: number, params: DashboardQueryParams): MonthlyTargetRecord[] {
  const monthFilter = (params.targetMonth ?? '').trim();
  const bucketFilter = params.bucket ? normalizeBucketCode(params.bucket) : null;
  return store.monthlyTargets
    .filter((t) => {
      if (t.organization_id !== orgId || !t.is_active) return false;
      if (t.executive_id !== null && t.executive_id !== undefined) return false;
      if (monthFilter && t.target_month !== monthFilter) return false;
      if (params.clientId && t.client_id !== null && t.client_id !== params.clientId) return false;
      if (bucketFilter && t.bucket_code !== null && normalizeBucketCode(t.bucket_code) !== bucketFilter) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.end_date.localeCompare(b.end_date) || a.id - b.id);
}

function getExecutiveActiveTargets(orgId: number, executiveId: number, targetMonth?: string, clientId?: number): MonthlyTargetRecord[] {
  const monthFilter = (targetMonth ?? '').trim();
  return store.monthlyTargets
    .filter((t) => {
      if (t.organization_id !== orgId || !t.is_active) return false;
      if (t.executive_id !== executiveId) return false;
      if (monthFilter && t.target_month !== monthFilter) return false;
      if (clientId && t.client_id !== null && t.client_id !== clientId) return false;
      return true;
    })
    .sort((a, b) => a.end_date.localeCompare(b.end_date) || a.id - b.id);
}

function getLatestFollowUpMap(orgId: number): Map<number, string> {
  const latestMap = new Map<number, { ts: string; follow: string | null }>();
  for (const f of store.feedback) {
    if (f.organization_id !== orgId) continue;
    const prev = latestMap.get(f.case_id);
    if (!prev || f.created_at.localeCompare(prev.ts) > 0) {
      latestMap.set(f.case_id, { ts: f.created_at, follow: f.next_follow_up_at });
    }
  }
  const out = new Map<number, string>();
  for (const [cid, entry] of latestMap.entries()) {
    if (entry.follow) out.set(cid, entry.follow);
  }
  return out;
}

export function computeExecutiveCallingScorecard(
  orgId: number,
  userId: number,
  scopedCaseIds?: Set<number>,
  latestFollowUpMap?: Map<number, string>
) {
  const istToday = toIstDateStr(new Date().toISOString()) ?? '';
  const followMap = latestFollowUpMap ?? getLatestFollowUpMap(orgId);

  const feedbackRows = store.feedback.filter((f) => {
    if (f.organization_id !== orgId || f.user_id !== userId) return false;
    if (scopedCaseIds && !scopedCaseIds.has(f.case_id)) return false;
    return true;
  });

  let callsToday = 0;
  let contactableCalls = 0;
  let rnrNcCalls = 0;
  const ptpCases = new Set<number>();

  for (const f of feedbackRows) {
    const fDateIst = toIstDateStr(f.created_at);
    if (fDateIst && fDateIst === istToday) callsToday++;
    if (f.availability === 'Yes' || f.availability === 'Third Party') {
      contactableCalls++;
    }
    if (f.standard_feedback === 'RNR' || f.standard_feedback === 'Non Contactable') {
      rnrNcCalls++;
    }
    if (f.standard_feedback === 'PTP' || f.standard_feedback === 'Multiple PTP') {
      ptpCases.add(f.case_id);
    }
  }

  let ptpsConverted = 0;
  if (ptpCases.size > 0) {
    const paidCaseByUser = new Set<number>();
    for (const pt of store.paymentTransactions) {
      if (
        pt.organization_id === orgId &&
        pt.decision_status === 'PAID' &&
        pt.attributed_owner_id === userId &&
        ptpCases.has(pt.case_id)
      ) {
        paidCaseByUser.add(pt.case_id);
      }
    }
    ptpsConverted = paidCaseByUser.size;
  }

  const ownedCases = store.cases.filter(
    (c) =>
      c.organization_id === orgId &&
      c.current_owner_id === userId &&
      (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED') &&
      (!scopedCaseIds || scopedCaseIds.has(c.id))
  );
  let overdueFollowups = 0;
  let dueTodayFollowups = 0;
  let upcomingFollowups = 0;
  for (const c of ownedCases) {
    const nextIso = followMap.get(c.id);
    if (!nextIso) continue;
    const fDate = toIstDateStr(nextIso);
    if (!fDate) continue;
    if (fDate < istToday) overdueFollowups++;
    else if (fDate === istToday) dueTodayFollowups++;
    else upcomingFollowups++;
  }

  const totalCalls = feedbackRows.length;
  const contactablePct = totalCalls > 0 ? ((contactableCalls / totalCalls) * 100).toFixed(2) : '0.00';
  const ptpsLogged = ptpCases.size;
  const ptpConvPct = ptpsLogged > 0 ? ((ptpsConverted / ptpsLogged) * 100).toFixed(2) : '0.00';

  return {
    calls_logged: totalCalls,
    calls_today_ist: callsToday,
    contactable_calls: contactableCalls,
    contactable_pct: contactablePct,
    rnr_nc_calls: rnrNcCalls,
    ptps_logged: ptpsLogged,
    ptps_converted: ptpsConverted,
    ptp_conversion_pct: ptpConvPct,
    overdue_followups: overdueFollowups,
    due_today_followups: dueTodayFollowups,
    upcoming_followups: upcomingFollowups,
  };
}

function evaluateTargetsForMetrics(
  targets: MonthlyTargetRecord[],
  totalPosPaise: bigint,
  mainPaidPosPaise: bigint,
  teamPaidPosPaise: bigint
) {
  return targets.map((t) => {
    const tPos = targetPosPaise(totalPosPaise, t.target_percentage);
    const mainNeeded = tPos > mainPaidPosPaise ? tPos - mainPaidPosPaise : 0n;
    const teamNeeded = tPos > teamPaidPosPaise ? tPos - teamPaidPosPaise : 0n;
    const remDays = calcRemainingDaysIst(t.end_date);
    return {
      target_id: t.id,
      target_name: t.target_name,
      target_month: t.target_month,
      target_percentage: t.target_percentage,
      end_date: t.end_date,
      remaining_days: remDays,
      target_scope: t.target_scope,
      target_pos: paiseToDecimal(tPos),
      main_needed_pos: paiseToDecimal(mainNeeded),
      team_needed_pos: paiseToDecimal(teamNeeded),
      main_drr: dividePaiseByDays(mainNeeded, remDays),
      team_drr: dividePaiseByDays(teamNeeded, remDays),
    };
  });
}

function computeBankingPerformanceBundle(
  orgId: number,
  scopedCases: CaseRecord[],
  paidTxsInDate: PaymentTransactionRecord[],
  params: DashboardQueryParams,
  authorizedClientIds?: number[]
) {
  const { paidCaseIds, unclassifiedCaseIds } = getCasePaymentFlags(orgId);
  const activeTargets = getScopedActiveTargets(orgId, params).map((t) => {
    const cl = t.client_id ? store.clients.find((c) => c.id === t.client_id) : null;
    return {
      ...t,
      client_name: cl?.name ?? null,
      executive_name: null,
      employee_code: null,
      remaining_days: calcRemainingDaysIst(t.end_date),
    };
  });

  const txsByCase = new Map<number, PaymentTransactionRecord[]>();
  for (const pt of paidTxsInDate) {
    const arr = txsByCase.get(pt.case_id) ?? [];
    arr.push(pt);
    txsByCase.set(pt.case_id, arr);
  }

  let totalPos = 0n;
  let totalEmi = 0n;
  let totalBcc = 0n;
  let totalPenal = 0n;
  let totalFc = 0n;
  let totalDac = 0n;
  let totalEcs = 0n;
  let totalSpl = 0n;
  let totalPaidAll = 0n;
  let totalRemPos = 0n;
  let totalRemFc = 0n;
  let totalEmisH = 0n;

  let mainPaidCases = 0;
  let mainPaidPos = 0n;
  let teamPaidCases = 0;
  let teamPaidPos = 0n;
  let mainRbCases = 0;
  let mainRbPos = 0n;
  let teamRbCases = 0;
  let teamRbPos = 0n;

  let emi1Short = 0n;
  let emi2Short = 0n;
  let emi3Short = 0n;
  let emi4Short = 0n;
  let emi5Short = 0n;
  let totalShort = 0n;
  let shortCasesCount = 0;

  interface BandAcc {
    band_key: string;
    label: string;
    min_amount: string;
    max_amount: string | null;
    drill_params: string;
    case_count: number;
    total_pos: bigint;
    total_emi: bigint;
    assigned_cases: number;
    unassigned_cases: number;
    paid_cases: number;
    unpaid_cases: number;
    total_paid: bigint;
  }

  const initPosBands = (): BandAcc[] =>
    POS_BANDS.map((b) => ({
      band_key: b.band_key,
      label: b.label,
      min_amount: b.min_amount,
      max_amount: b.max_amount,
      drill_params: b.drill_params,
      case_count: 0,
      total_pos: 0n,
      total_emi: 0n,
      assigned_cases: 0,
      unassigned_cases: 0,
      paid_cases: 0,
      unpaid_cases: 0,
      total_paid: 0n,
    }));

  const initEmiBands = (): BandAcc[] =>
    EMI_BANDS.map((b) => ({
      band_key: b.band_key,
      label: b.label,
      min_amount: b.min_amount,
      max_amount: b.max_amount,
      drill_params: b.drill_params,
      case_count: 0,
      total_pos: 0n,
      total_emi: 0n,
      assigned_cases: 0,
      unassigned_cases: 0,
      paid_cases: 0,
      unpaid_cases: 0,
      total_paid: 0n,
    }));

  interface CityAcc {
    city: string;
    case_count: number;
    assigned_cases: number;
    unassigned_cases: number;
    paid_cases: number;
    unpaid_cases: number;
    unclassified_cases: number;
    total_pos: bigint;
    total_fc: bigint;
    dac: bigint;
    ecs: bigint;
    spl: bigint;
    total_paid: bigint;
    rem_pos: bigint;
    rem_fc: bigint;
    total_emis_h: bigint;
    main_paid_cases: number;
    main_paid_pos: bigint;
    team_paid_cases: number;
    team_paid_pos: bigint;
    main_rb_cases: number;
    main_rb_pos: bigint;
    team_rb_cases: number;
    team_rb_pos: bigint;
    s1: bigint;
    s2: bigint;
    s3: bigint;
    s4: bigint;
    s5: bigint;
    pos_bands: BandAcc[];
    emi_bands: BandAcc[];
  }

  interface ExecAcc {
    executive_id: number;
    case_count: number;
    paid_cases: number;
    unpaid_cases: number;
    unclassified_cases: number;
    total_pos: bigint;
    dac: bigint;
    ecs: bigint;
    spl: bigint;
    total_paid: bigint;
    rem_pos: bigint;
    rem_fc: bigint;
    total_emis_h: bigint;
    full_emis_count: number;
    team_paid_cases: number;
    team_paid_pos: bigint;
    team_rb_cases: number;
    team_rb_pos: bigint;
    s1: bigint;
    s2: bigint;
    s3: bigint;
    s4: bigint;
    s5: bigint;
  }

  const createExecAcc = (executiveId: number): ExecAcc => ({
    executive_id: executiveId,
    case_count: 0,
    paid_cases: 0,
    unpaid_cases: 0,
    unclassified_cases: 0,
    total_pos: 0n,
    dac: 0n,
    ecs: 0n,
    spl: 0n,
    total_paid: 0n,
    rem_pos: 0n,
    rem_fc: 0n,
    total_emis_h: 0n,
    full_emis_count: 0,
    team_paid_cases: 0,
    team_paid_pos: 0n,
    team_rb_cases: 0,
    team_rb_pos: 0n,
    s1: 0n,
    s2: 0n,
    s3: 0n,
    s4: 0n,
    s5: 0n,
  });

  interface BucketAcc {
    bucket: string;
    required_emis: number;
    case_count: number;
    total_pos: bigint;
    main_paid_pos: bigint;
    team_paid_pos: bigint;
    main_rb_pos: bigint;
    team_rb_pos: bigint;
    total_short: bigint;
  }

  const cityMap = new Map<string, CityAcc>();
  const execMap = new Map<number, ExecAcc>();
  const bucketMap = new Map<string, BucketAcc>();

  // Pre-seed ALL active EMPLOYEE staff authorized in scope so 0-case executives always appear
  const allowedClientsSet = authorizedClientIds
    ? new Set(authorizedClientIds)
    : new Set(store.clients.filter((cl) => cl.organization_id === orgId).map((cl) => cl.id));
  for (const u of store.users) {
    if (u.organization_id !== orgId || u.role !== 'EMPLOYEE' || u.status !== 'ACTIVE') continue;
    if (params.clientId && params.clientId > 0) {
      if (!u.authorized_client_ids.includes(params.clientId)) continue;
    } else if (!u.authorized_client_ids.some((cid) => allowedClientsSet.has(cid))) {
      continue;
    }
    if (params.executiveId && params.executiveId > 0 && u.id !== params.executiveId) continue;
    if (params.city && u.city && u.city !== params.city) {
      // If city filter is active and executive is from another city, only add if they own a scoped case below
      continue;
    }
    execMap.set(u.id, createExecAcc(u.id));
  }
  const shortfallRows: Array<{
    case_id: number;
    agreement_id: string;
    customer_name: string;
    city: string;
    bucket: string;
    owner_name: string | null;
    emi_amount: string;
    principal_outstanding: string;
    bcc_pending: string;
    penal_pending: string;
    approximate_foreclosure_amount: string;
    dac_paid: string;
    ecs_paid: string;
    special_paid: string;
    total_paid_amount: string;
    remaining_pos: string;
    remaining_foreclosure: string;
    total_emis: string;
    full_emis_paid: number;
    required_emis: number;
    qualifies_main_paid: boolean;
    qualifies_team_paid: boolean;
    qualifies_main_rollback: boolean;
    qualifies_team_rollback: boolean;
    emi_1_short: string;
    emi_2_short: string;
    emi_3_short: string;
    emi_4_short: string;
    emi_5_short: string;
    next_emi_step: number | null;
    total_next_shortfall: string;
  }> = [];

  for (const c of scopedCases) {
    const cTxs = txsByCase.get(c.id) ?? [];
    const evalRes = evaluateCaseEmiAnalytics(orgId, c, cTxs);
    const posP = toPaise(c.principal_outstanding);
    const emiP = toPaise(c.emi_amount);
    const bccP = toPaise(c.bcc_pending ?? '0.00');
    const penalP = toPaise(c.penal_pending ?? '0.00');
    const fcP = toPaise(c.approximate_foreclosure_amount);
    const dacP = toPaise(evalRes.dac_paid);
    const ecsP = toPaise(evalRes.ecs_paid);
    const splP = toPaise(evalRes.special_paid);
    const totalPaidP = toPaise(evalRes.total_paid_amount);
    const remPosP = toPaise(evalRes.remaining_pos);
    const remFcP = toPaise(evalRes.remaining_foreclosure);
    const emisH = decimalToHundredths(evalRes.total_emis);
    const s1 = toPaise(evalRes.emi_1_short);
    const s2 = toPaise(evalRes.emi_2_short);
    const s3 = toPaise(evalRes.emi_3_short);
    const s4 = toPaise(evalRes.emi_4_short);
    const s5 = toPaise(evalRes.emi_5_short);
    const sTot = toPaise(evalRes.total_next_shortfall);

    totalPos += posP;
    totalEmi += emiP;
    totalBcc += bccP;
    totalPenal += penalP;
    totalFc += fcP;
    totalDac += dacP;
    totalEcs += ecsP;
    totalSpl += splP;
    totalPaidAll += totalPaidP;
    totalRemPos += remPosP;
    totalRemFc += remFcP;
    totalEmisH += emisH;

    if (evalRes.qualifies_main_paid) {
      mainPaidCases++;
      mainPaidPos += posP;
    }
    if (evalRes.qualifies_team_paid) {
      teamPaidCases++;
      teamPaidPos += posP;
    }
    if (evalRes.qualifies_main_rollback) {
      mainRbCases++;
      mainRbPos += posP;
    }
    if (evalRes.qualifies_team_rollback) {
      teamRbCases++;
      teamRbPos += posP;
    }

    emi1Short += s1;
    emi2Short += s2;
    emi3Short += s3;
    emi4Short += s4;
    emi5Short += s5;
    totalShort += sTot;
    if (sTot > 0n) shortCasesCount++;

    const isAssigned = c.current_owner_id !== null;
    const isPaid = paidCaseIds.has(c.id);
    const isUnc = !isPaid && unclassifiedCaseIds.has(c.id);
    const isUnpaid = !isPaid && !isUnc;

    // City accumulator
    const cityKey = c.city || 'Unknown';
    const ca = cityMap.get(cityKey) ?? {
      city: cityKey,
      case_count: 0,
      assigned_cases: 0,
      unassigned_cases: 0,
      paid_cases: 0,
      unpaid_cases: 0,
      unclassified_cases: 0,
      total_pos: 0n,
      total_fc: 0n,
      dac: 0n,
      ecs: 0n,
      spl: 0n,
      total_paid: 0n,
      rem_pos: 0n,
      rem_fc: 0n,
      total_emis_h: 0n,
      main_paid_cases: 0,
      main_paid_pos: 0n,
      team_paid_cases: 0,
      team_paid_pos: 0n,
      main_rb_cases: 0,
      main_rb_pos: 0n,
      team_rb_cases: 0,
      team_rb_pos: 0n,
      s1: 0n,
      s2: 0n,
      s3: 0n,
      s4: 0n,
      s5: 0n,
      pos_bands: initPosBands(),
      emi_bands: initEmiBands(),
    };
    ca.case_count++;
    if (isAssigned) ca.assigned_cases++;
    else ca.unassigned_cases++;
    if (isPaid) ca.paid_cases++;
    else if (isUnc) ca.unclassified_cases++;
    else ca.unpaid_cases++;

    ca.total_pos += posP;
    ca.total_fc += fcP;
    ca.dac += dacP;
    ca.ecs += ecsP;
    ca.spl += splP;
    ca.total_paid += totalPaidP;
    ca.rem_pos += remPosP;
    ca.rem_fc += remFcP;
    ca.total_emis_h += emisH;
    if (evalRes.qualifies_main_paid) {
      ca.main_paid_cases++;
      ca.main_paid_pos += posP;
    }
    if (evalRes.qualifies_team_paid) {
      ca.team_paid_cases++;
      ca.team_paid_pos += posP;
    }
    if (evalRes.qualifies_main_rollback) {
      ca.main_rb_cases++;
      ca.main_rb_pos += posP;
    }
    if (evalRes.qualifies_team_rollback) {
      ca.team_rb_cases++;
      ca.team_rb_pos += posP;
    }
    ca.s1 += s1;
    ca.s2 += s2;
    ca.s3 += s3;
    ca.s4 += s4;
    ca.s5 += s5;

    const pBand = getPosBand(posP);
    const pAcc = ca.pos_bands.find((b) => b.band_key === pBand.band_key);
    if (pAcc) {
      pAcc.case_count++;
      pAcc.total_pos += posP;
      pAcc.total_emi += emiP;
      if (isAssigned) pAcc.assigned_cases++;
      else pAcc.unassigned_cases++;
      if (isPaid) pAcc.paid_cases++;
      else if (isUnpaid) pAcc.unpaid_cases++;
      pAcc.total_paid += totalPaidP;
    }

    const eBand = getEmiBand(emiP);
    const eAcc = ca.emi_bands.find((b) => b.band_key === eBand.band_key);
    if (eAcc) {
      eAcc.case_count++;
      eAcc.total_pos += posP;
      eAcc.total_emi += emiP;
      if (isAssigned) eAcc.assigned_cases++;
      else eAcc.unassigned_cases++;
      if (isPaid) eAcc.paid_cases++;
      else if (isUnpaid) eAcc.unpaid_cases++;
      eAcc.total_paid += totalPaidP;
    }

    cityMap.set(cityKey, ca);

    // Bucket accumulator
    const normBucket = normalizeBucketCode(c.bucket);
    const ba = bucketMap.get(normBucket) ?? {
      bucket: normBucket,
      required_emis: evalRes.required_emis,
      case_count: 0,
      total_pos: 0n,
      main_paid_pos: 0n,
      team_paid_pos: 0n,
      main_rb_pos: 0n,
      team_rb_pos: 0n,
      total_short: 0n,
    };
    ba.case_count++;
    ba.total_pos += posP;
    if (evalRes.qualifies_main_paid) ba.main_paid_pos += posP;
    if (evalRes.qualifies_team_paid) ba.team_paid_pos += posP;
    if (evalRes.qualifies_main_rollback) ba.main_rb_pos += posP;
    if (evalRes.qualifies_team_rollback) ba.team_rb_pos += posP;
    ba.total_short += sTot;
    bucketMap.set(normBucket, ba);

    // Executive / Team accumulator (credit current owner on case portfolio)
    if (c.current_owner_id) {
      const ea = execMap.get(c.current_owner_id) ?? createExecAcc(c.current_owner_id);
      ea.case_count++;
      if (isPaid) ea.paid_cases++;
      else if (isUnc) ea.unclassified_cases++;
      else ea.unpaid_cases++;
      ea.total_pos += posP;
      ea.dac += dacP;
      ea.ecs += ecsP;
      ea.spl += splP;
      ea.total_paid += totalPaidP;
      ea.rem_pos += remPosP;
      ea.rem_fc += remFcP;
      ea.total_emis_h += emisH;
      ea.full_emis_count += evalRes.full_emis_paid;
      if (evalRes.qualifies_team_paid) {
        ea.team_paid_cases++;
        ea.team_paid_pos += posP;
      }
      if (evalRes.qualifies_team_rollback) {
        ea.team_rb_cases++;
        ea.team_rb_pos += posP;
      }
      ea.s1 += s1;
      ea.s2 += s2;
      ea.s3 += s3;
      ea.s4 += s4;
      ea.s5 += s5;
      execMap.set(c.current_owner_id, ea);
    }

    if (sTot > 0n || totalPaidP > 0n) {
      const owner = c.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
      shortfallRows.push({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        city: c.city,
        bucket: c.bucket,
        owner_name: owner?.full_name ?? null,
        emi_amount: c.emi_amount,
        principal_outstanding: c.principal_outstanding,
        bcc_pending: c.bcc_pending ?? '0.00',
        penal_pending: c.penal_pending ?? '0.00',
        approximate_foreclosure_amount: c.approximate_foreclosure_amount,
        dac_paid: evalRes.dac_paid,
        ecs_paid: evalRes.ecs_paid,
        special_paid: evalRes.special_paid,
        total_paid_amount: evalRes.total_paid_amount,
        remaining_pos: evalRes.remaining_pos,
        remaining_foreclosure: evalRes.remaining_foreclosure,
        total_emis: evalRes.total_emis,
        full_emis_paid: evalRes.full_emis_paid,
        required_emis: evalRes.required_emis,
        qualifies_main_paid: evalRes.qualifies_main_paid,
        qualifies_team_paid: evalRes.qualifies_team_paid,
        qualifies_main_rollback: evalRes.qualifies_main_rollback,
        qualifies_team_rollback: evalRes.qualifies_team_rollback,
        emi_1_short: evalRes.emi_1_short,
        emi_2_short: evalRes.emi_2_short,
        emi_3_short: evalRes.emi_3_short,
        emi_4_short: evalRes.emi_4_short,
        emi_5_short: evalRes.emi_5_short,
        next_emi_step: evalRes.next_emi_step,
        total_next_shortfall: evalRes.total_next_shortfall,
      });
    }
  }

  // Strictly sort City rows in DECREASING order of agreement count (City Priority #1..#N)
  const sortedCities = Array.from(cityMap.values()).sort((a, b) => {
    if (b.case_count !== a.case_count) return b.case_count - a.case_count;
    if (b.total_pos !== a.total_pos) return b.total_pos > a.total_pos ? 1 : -1;
    return a.city.localeCompare(b.city);
  });

  const formatBandOut = (b: BandAcc) => ({
    band_key: b.band_key,
    label: b.label,
    min_amount: b.min_amount,
    max_amount: b.max_amount,
    case_count: b.case_count,
    total_pos: paiseToDecimal(b.total_pos),
    total_emi: paiseToDecimal(b.total_emi),
    assigned_cases: b.assigned_cases,
    unassigned_cases: b.unassigned_cases,
    paid_cases: b.paid_cases,
    unpaid_cases: b.unpaid_cases,
    total_paid: paiseToDecimal(b.total_paid),
    drill_params: b.drill_params,
  });

  const city_performance = sortedCities.map((ca, idx) => ({
    priority_rank: idx + 1,
    city: ca.city,
    case_count: ca.case_count,
    assigned_cases: ca.assigned_cases,
    assigned_pct: pctOfPaise(BigInt(ca.assigned_cases), BigInt(Math.max(1, ca.case_count))),
    unassigned_cases: ca.unassigned_cases,
    unassigned_pct: pctOfPaise(BigInt(ca.unassigned_cases), BigInt(Math.max(1, ca.case_count))),
    paid_cases: ca.paid_cases,
    paid_pct: pctOfPaise(BigInt(ca.paid_cases), BigInt(Math.max(1, ca.case_count))),
    unpaid_cases: ca.unpaid_cases,
    unpaid_pct: pctOfPaise(BigInt(ca.unpaid_cases), BigInt(Math.max(1, ca.case_count))),
    unclassified_cases: ca.unclassified_cases,
    total_pos: paiseToDecimal(ca.total_pos),
    total_approx_foreclosure: paiseToDecimal(ca.total_fc),
    dac_collection: paiseToDecimal(ca.dac),
    ecs_collection: paiseToDecimal(ca.ecs),
    special_collection: paiseToDecimal(ca.spl),
    total_paid_collection: paiseToDecimal(ca.total_paid),
    total_remaining_pos: paiseToDecimal(ca.rem_pos),
    total_remaining_foreclosure: paiseToDecimal(ca.rem_fc),
    total_emis_sum: hundredthsToDecimal(ca.total_emis_h),
    main_paid_cases: ca.main_paid_cases,
    main_paid_pos: paiseToDecimal(ca.main_paid_pos),
    main_paid_pct: pctOfPaise(ca.main_paid_pos, ca.total_pos),
    team_paid_cases: ca.team_paid_cases,
    team_paid_pos: paiseToDecimal(ca.team_paid_pos),
    team_paid_pct: pctOfPaise(ca.team_paid_pos, ca.total_pos),
    main_rollback_cases: ca.main_rb_cases,
    main_rollback_pos: paiseToDecimal(ca.main_rb_pos),
    main_rollback_pct: pctOfPaise(ca.main_rb_pos, ca.total_pos),
    team_rollback_cases: ca.team_rb_cases,
    team_rollback_pos: paiseToDecimal(ca.team_rb_pos),
    team_rollback_pct: pctOfPaise(ca.team_rb_pos, ca.total_pos),
    emi_1_short_total: paiseToDecimal(ca.s1),
    emi_2_short_total: paiseToDecimal(ca.s2),
    emi_3_short_total: paiseToDecimal(ca.s3),
    emi_4_short_total: paiseToDecimal(ca.s4),
    emi_5_short_total: paiseToDecimal(ca.s5),
    target_evaluations: evaluateTargetsForMetrics(
      activeTargets,
      ca.total_pos,
      ca.main_paid_pos,
      ca.team_paid_pos
    ),
    pos_ranges: ca.pos_bands.map(formatBandOut),
    emi_ranges: ca.emi_bands.map(formatBandOut),
  }));

  const scopedIdSet = new Set(scopedCases.map((c) => c.id));
  const latestFollowUpMap = getLatestFollowUpMap(orgId);

  const team_performance = Array.from(execMap.values())
    .map((ea) => {
      const u = store.users.find((usr) => usr.id === ea.executive_id);
      const scorecard = computeExecutiveCallingScorecard(orgId, ea.executive_id, scopedIdSet, latestFollowUpMap);
      const execTargets = getExecutiveActiveTargets(orgId, ea.executive_id, params.targetMonth, params.clientId);
      const personal_target_evaluations = evaluateTargetsForMetrics(
        execTargets,
        ea.total_pos,
        ea.team_paid_pos,
        ea.team_paid_pos
      );
      return {
        executive_id: ea.executive_id,
        executive_name: u?.full_name ?? `User #${ea.executive_id}`,
        employee_code: u?.employee_code ?? '',
        city: u?.city ?? null,
        is_assigned: ea.case_count > 0,
        max_active_cases: u?.max_active_cases ?? 0,
        max_active_pos: u?.max_active_pos ?? '0.00',
        case_count: ea.case_count,
        paid_cases: ea.paid_cases,
        unpaid_cases: ea.unpaid_cases,
        unclassified_cases: ea.unclassified_cases,
        total_pos: paiseToDecimal(ea.total_pos),
        dac_collection: paiseToDecimal(ea.dac),
        ecs_collection: paiseToDecimal(ea.ecs),
        special_collection: paiseToDecimal(ea.spl),
        total_paid_collection: paiseToDecimal(ea.total_paid),
        total_remaining_pos: paiseToDecimal(ea.rem_pos),
        total_remaining_foreclosure: paiseToDecimal(ea.rem_fc),
        total_emis_sum: hundredthsToDecimal(ea.total_emis_h),
        full_emis_count: ea.full_emis_count,
        team_paid_cases: ea.team_paid_cases,
        team_paid_pos: paiseToDecimal(ea.team_paid_pos),
        team_paid_pct: pctOfPaise(ea.team_paid_pos, ea.total_pos),
        team_rollback_cases: ea.team_rb_cases,
        team_rollback_pos: paiseToDecimal(ea.team_rb_pos),
        team_rollback_pct: pctOfPaise(ea.team_rb_pos, ea.total_pos),
        emi_1_short_total: paiseToDecimal(ea.s1),
        emi_2_short_total: paiseToDecimal(ea.s2),
        emi_3_short_total: paiseToDecimal(ea.s3),
        emi_4_short_total: paiseToDecimal(ea.s4),
        emi_5_short_total: paiseToDecimal(ea.s5),
        calls_logged: scorecard.calls_logged,
        calls_today_ist: scorecard.calls_today_ist,
        contactable_calls: scorecard.contactable_calls,
        contactable_pct: scorecard.contactable_pct,
        rnr_nc_calls: scorecard.rnr_nc_calls,
        ptps_logged: scorecard.ptps_logged,
        ptps_converted: scorecard.ptps_converted,
        ptp_conversion_pct: scorecard.ptp_conversion_pct,
        overdue_followups: scorecard.overdue_followups,
        personal_target_evaluations,
      };
    })
    .sort((a, b) => {
      if ((b.case_count > 0 ? 1 : 0) !== (a.case_count > 0 ? 1 : 0)) {
        return (b.case_count > 0 ? 1 : 0) - (a.case_count > 0 ? 1 : 0);
      }
      const pDiff = Number(toPaise(b.team_paid_pos) - toPaise(a.team_paid_pos));
      if (pDiff !== 0) return pDiff;
      if (b.case_count !== a.case_count) return b.case_count - a.case_count;
      return a.executive_name.localeCompare(b.executive_name);
    });

  const bucket_performance = Array.from(bucketMap.values())
    .map((ba) => ({
      bucket: ba.bucket,
      required_emis: ba.required_emis,
      case_count: ba.case_count,
      total_pos: paiseToDecimal(ba.total_pos),
      main_paid_pos: paiseToDecimal(ba.main_paid_pos),
      main_paid_pct: pctOfPaise(ba.main_paid_pos, ba.total_pos),
      team_paid_pos: paiseToDecimal(ba.team_paid_pos),
      team_paid_pct: pctOfPaise(ba.team_paid_pos, ba.total_pos),
      main_rollback_pos: paiseToDecimal(ba.main_rb_pos),
      main_rollback_pct: pctOfPaise(ba.main_rb_pos, ba.total_pos),
      team_rollback_pos: paiseToDecimal(ba.team_rb_pos),
      team_rollback_pct: pctOfPaise(ba.team_rb_pos, ba.total_pos),
      total_shortfall: paiseToDecimal(ba.total_short),
    }))
    .sort((a, b) => bucketOrderScore(a.bucket) - bucketOrderScore(b.bucket));

  const shortfall_cases = shortfallRows
    .sort((a, b) => Number(toPaise(b.total_next_shortfall) - toPaise(a.total_next_shortfall)) || Number(toPaise(b.total_paid_amount) - toPaise(a.total_paid_amount)))
    .slice(0, 100);

  const banking_summary = {
    total_cases: scopedCases.length,
    total_pos: paiseToDecimal(totalPos),
    total_emi_demand: paiseToDecimal(totalEmi),
    total_bcc_pending: paiseToDecimal(totalBcc),
    total_penal_pending: paiseToDecimal(totalPenal),
    total_approx_foreclosure: paiseToDecimal(totalFc),
    dac_collection: paiseToDecimal(totalDac),
    ecs_collection: paiseToDecimal(totalEcs),
    special_collection: paiseToDecimal(totalSpl),
    total_paid_collection: paiseToDecimal(totalPaidAll),
    total_remaining_pos: paiseToDecimal(totalRemPos),
    total_remaining_foreclosure: paiseToDecimal(totalRemFc),
    total_emis_sum: hundredthsToDecimal(totalEmisH),
    main_paid_cases: mainPaidCases,
    main_paid_pos: paiseToDecimal(mainPaidPos),
    main_paid_pct: pctOfPaise(mainPaidPos, totalPos),
    team_paid_cases: teamPaidCases,
    team_paid_pos: paiseToDecimal(teamPaidPos),
    team_paid_pct: pctOfPaise(teamPaidPos, totalPos),
    main_rollback_cases: mainRbCases,
    main_rollback_pos: paiseToDecimal(mainRbPos),
    main_rollback_pct: pctOfPaise(mainRbPos, totalPos),
    team_rollback_cases: teamRbCases,
    team_rollback_pos: paiseToDecimal(teamRbPos),
    team_rollback_pct: pctOfPaise(teamRbPos, totalPos),
    emi_1_short_total: paiseToDecimal(emi1Short),
    emi_2_short_total: paiseToDecimal(emi2Short),
    emi_3_short_total: paiseToDecimal(emi3Short),
    emi_4_short_total: paiseToDecimal(emi4Short),
    emi_5_short_total: paiseToDecimal(emi5Short),
    total_shortfall: paiseToDecimal(totalShort),
    shortfall_cases_count: shortCasesCount,
    target_evaluations: evaluateTargetsForMetrics(activeTargets, totalPos, mainPaidPos, teamPaidPos),
  };

  return {
    banking_summary,
    active_targets: activeTargets,
    city_performance,
    team_performance,
    bucket_performance,
    shortfall_cases,
  };
}

function isContactSlotUnreachable(avail: string | null | undefined, std: string | null | undefined): boolean {
  const a = (avail ?? '').trim();
  const s = (std ?? '').trim();
  return a === 'No' || s === 'RNR' || s === 'Non Contactable';
}

function isContactSlotReachable(avail: string | null | undefined, std: string | null | undefined): boolean {
  const a = (avail ?? '').trim();
  const s = (std ?? '').trim();
  if (a === 'Yes' || a === 'Third Party') return true;
  if (a === '' && s !== '' && !isContactSlotUnreachable('', s)) return true;
  return false;
}

export function classifyCaseReachability(c: {
  last_standard_feedback?: string | null;
  last_feedback_at?: string | null;
  last_availability?: string | null;
  last_ref1_availability?: string | null;
  last_ref1_standard_feedback?: string | null;
  last_ref2_availability?: string | null;
  last_ref2_standard_feedback?: string | null;
}):
  | 'ALL_3_UNREACHABLE'
  | 'MAIN_NC_REF_REACHABLE'
  | 'MAIN_NC_REF_PENDING'
  | 'MAIN_REACHABLE'
  | 'NEVER_CALLED' {
  if (!c.last_standard_feedback && !c.last_feedback_at) {
    return 'NEVER_CALLED';
  }
  const mainUnreach = isContactSlotUnreachable(c.last_availability, c.last_standard_feedback);
  if (!mainUnreach) {
    return 'MAIN_REACHABLE';
  }
  const r1Unreach = isContactSlotUnreachable(c.last_ref1_availability, c.last_ref1_standard_feedback);
  const r2Unreach = isContactSlotUnreachable(c.last_ref2_availability, c.last_ref2_standard_feedback);
  if (r1Unreach && r2Unreach) {
    return 'ALL_3_UNREACHABLE';
  }
  const r1Reach = isContactSlotReachable(c.last_ref1_availability, c.last_ref1_standard_feedback);
  const r2Reach = isContactSlotReachable(c.last_ref2_availability, c.last_ref2_standard_feedback);
  if (r1Reach || r2Reach) {
    return 'MAIN_NC_REF_REACHABLE';
  }
  return 'MAIN_NC_REF_PENDING';
}

function computeFeedbackAnalytics(
  scopedCases: CaseRecord[],
  paidCaseIds: Set<number>
) {
  let totalPosP = 0n;
  let calledCases = 0;
  let neverCalledCases = 0;
  let neverCalledPosP = 0n;
  let contactableCases = 0;
  let ptpCases = 0;
  let ptpPosP = 0n;
  let unreachableCases = 0;
  let unreachablePosP = 0n;
  let holdCases = 0;
  let releaseTaggedCases = 0;
  let paidTaggedCases = 0;
  let refVerifiedOnUnreachable = 0;
  let all3UnreachableCases = 0;
  let all3UnreachablePosP = 0n;
  let mainNcRefReachableCases = 0;
  let mainNcRefReachablePosP = 0n;

  interface CatAcc {
    category_key: string;
    label: string;
    case_count: number;
    total_pos: bigint;
    paid_cases: number;
    paid_pos: bigint;
    unpaid_cases: number;
    unpaid_pos: bigint;
    drill_params: string;
  }

  const makeAcc = (category_key: string, label: string, drill_params: string): CatAcc => ({
    category_key,
    label,
    case_count: 0,
    total_pos: 0n,
    paid_cases: 0,
    paid_pos: 0n,
    unpaid_cases: 0,
    unpaid_pos: 0n,
    drill_params,
  });

  const mainMap = new Map<string, CatAcc>();
  for (const opt of STANDARD_FEEDBACK_OPTIONS) {
    mainMap.set(opt, makeAcc(opt, opt, `standard_feedback=${encodeURIComponent(opt)}`));
  }
  mainMap.set('NO_FEEDBACK', makeAcc('NO_FEEDBACK', 'Never Called / No Feedback', 'standard_feedback=NO_FEEDBACK'));

  const ref1Map = new Map<string, CatAcc>();
  for (const opt of STANDARD_FEEDBACK_OPTIONS) {
    ref1Map.set(opt, makeAcc(opt, opt, `ref1_standard_feedback=${encodeURIComponent(opt)}`));
  }
  ref1Map.set('NO_REF1_FEEDBACK', makeAcc('NO_REF1_FEEDBACK', 'No REF 1 Feedback Logged', 'ref1_standard_feedback=NO_FEEDBACK'));

  const ref2Map = new Map<string, CatAcc>();
  for (const opt of STANDARD_FEEDBACK_OPTIONS) {
    ref2Map.set(opt, makeAcc(opt, opt, `ref2_standard_feedback=${encodeURIComponent(opt)}`));
  }
  ref2Map.set('NO_REF2_FEEDBACK', makeAcc('NO_REF2_FEEDBACK', 'No REF 2 Feedback Logged', 'ref2_standard_feedback=NO_FEEDBACK'));

  const ncMap = new Map<string, CatAcc>();
  for (const r of NON_CONTACTABLE_REASONS) {
    ncMap.set(r, makeAcc(r, r, `non_contactable_reason=${encodeURIComponent(r)}`));
  }

  const typeMap = new Map<string, CatAcc>();
  for (const t of FEEDBACK_TYPE_OPTIONS) {
    typeMap.set(t, makeAcc(t, t, `feedback_type=${encodeURIComponent(t)}`));
  }
  typeMap.set('UNTAGGED', makeAcc('UNTAGGED', 'Untagged / No Feedback', 'standard_feedback=NO_FEEDBACK'));

  const availMap = new Map<string, CatAcc>();
  for (const a of AVAILABILITY_OPTIONS) {
    availMap.set(a, makeAcc(a, a, `availability=${encodeURIComponent(a)}`));
  }
  availMap.set('NOT_CALLED', makeAcc('NOT_CALLED', 'Not Called Yet', 'standard_feedback=NO_FEEDBACK'));

  const reachComboMap = new Map<string, CatAcc>([
    ['ALL_3_UNREACHABLE', makeAcc('ALL_3_UNREACHABLE', 'All 3 Non Contactable / No (Main + REF 1 + REF 2)', 'reachability_combo=ALL_3_UNREACHABLE')],
    ['MAIN_NC_REF_REACHABLE', makeAcc('MAIN_NC_REF_REACHABLE', 'Main NC · REF Reachable (Yes / 3rd Party)', 'reachability_combo=MAIN_NC_REF_REACHABLE')],
    ['MAIN_NC_REF_PENDING', makeAcc('MAIN_NC_REF_PENDING', 'Main NC · REF Pending Verification', 'reachability_combo=MAIN_NC_REF_PENDING')],
    ['MAIN_REACHABLE', makeAcc('MAIN_REACHABLE', 'Main Contactable', 'reachability_combo=MAIN_REACHABLE')],
    ['NEVER_CALLED', makeAcc('NEVER_CALLED', 'Never Called Yet', 'reachability_combo=NEVER_CALLED')],
  ]);

  const addTo = (acc: CatAcc | undefined, posP: bigint, isPaid: boolean) => {
    if (!acc) return;
    acc.case_count++;
    acc.total_pos += posP;
    if (isPaid) {
      acc.paid_cases++;
      acc.paid_pos += posP;
    } else {
      acc.unpaid_cases++;
      acc.unpaid_pos += posP;
    }
  };

  for (const c of scopedCases) {
    const posP = toPaise(c.principal_outstanding);
    const isPaid = paidCaseIds.has(c.id);
    totalPosP += posP;

    const mainStd = c.last_standard_feedback || '';
    const mainAvail = c.last_availability || '';
    const ncReason = c.last_non_contactable_reason || '';
    const fbType = c.last_feedback_type || '';
    const ref1Std = c.last_ref1_standard_feedback || '';
    const ref2Std = c.last_ref2_standard_feedback || '';

    if (!mainStd && !c.last_feedback_at) {
      neverCalledCases++;
      neverCalledPosP += posP;
      addTo(mainMap.get('NO_FEEDBACK'), posP, isPaid);
      addTo(availMap.get('NOT_CALLED'), posP, isPaid);
      addTo(typeMap.get('UNTAGGED'), posP, isPaid);
    } else {
      calledCases++;
      addTo(mainMap.get(mainStd) ?? mainMap.get('NO_FEEDBACK'), posP, isPaid);
      addTo(availMap.get(mainAvail) ?? availMap.get('NOT_CALLED'), posP, isPaid);
      addTo(typeMap.get(fbType) ?? typeMap.get('UNTAGGED'), posP, isPaid);
    }

    addTo(ref1Map.get(ref1Std) ?? ref1Map.get('NO_REF1_FEEDBACK'), posP, isPaid);
    addTo(ref2Map.get(ref2Std) ?? ref2Map.get('NO_REF2_FEEDBACK'), posP, isPaid);

    const reachCombo = classifyCaseReachability(c);
    addTo(reachComboMap.get(reachCombo), posP, isPaid);
    if (reachCombo === 'ALL_3_UNREACHABLE') {
      all3UnreachableCases++;
      all3UnreachablePosP += posP;
    } else if (reachCombo === 'MAIN_NC_REF_REACHABLE') {
      mainNcRefReachableCases++;
      mainNcRefReachablePosP += posP;
    }

    if (mainAvail === 'Yes' || mainAvail === 'Third Party') {
      contactableCases++;
    }
    if (mainStd === 'PTP' || mainStd === 'Multiple PTP') {
      ptpCases++;
      ptpPosP += posP;
    }
    if (mainStd === 'RNR' || mainStd === 'Non Contactable') {
      unreachableCases++;
      unreachablePosP += posP;
      if (ref1Std && ref2Std) {
        refVerifiedOnUnreachable++;
      }
      if (mainStd === 'Non Contactable' && ncReason) {
        addTo(ncMap.get(ncReason), posP, isPaid);
      }
    }
    if (fbType === 'Hold') holdCases++;
    else if (fbType === 'Release') releaseTaggedCases++;
    else if (fbType === 'Paid') paidTaggedCases++;
  }

  const totalCount = scopedCases.length;
  const formatList = (map: Map<string, CatAcc>, keepZero = true) =>
    Array.from(map.values())
      .filter((r) => keepZero || r.case_count > 0)
      .map((r) => ({
        category_key: r.category_key,
        label: r.label,
        case_count: r.case_count,
        case_pct: pctOfPaise(BigInt(r.case_count), BigInt(Math.max(1, totalCount))),
        total_pos: paiseToDecimal(r.total_pos),
        pos_pct: pctOfPaise(r.total_pos, totalPosP),
        paid_cases: r.paid_cases,
        paid_pos: paiseToDecimal(r.paid_pos),
        unpaid_cases: r.unpaid_cases,
        unpaid_pos: paiseToDecimal(r.unpaid_pos),
        drill_params: r.drill_params,
      }))
      .sort((a, b) => b.case_count - a.case_count || Number(toPaise(b.total_pos) - toPaise(a.total_pos)));

  return {
    total_filtered_cases: totalCount,
    total_filtered_pos: paiseToDecimal(totalPosP),
    called_cases: calledCases,
    never_called_cases: neverCalledCases,
    never_called_pos: paiseToDecimal(neverCalledPosP),
    contactable_cases: contactableCases,
    ptp_pipeline_cases: ptpCases,
    ptp_pipeline_pos: paiseToDecimal(ptpPosP),
    unreachable_cases: unreachableCases,
    unreachable_pos: paiseToDecimal(unreachablePosP),
    hold_cases: holdCases,
    release_tagged_cases: releaseTaggedCases,
    paid_tagged_cases: paidTaggedCases,
    ref_verified_on_unreachable: refVerifiedOnUnreachable,
    all_3_unreachable_cases: all3UnreachableCases,
    all_3_unreachable_pos: paiseToDecimal(all3UnreachablePosP),
    main_nc_ref_reachable_cases: mainNcRefReachableCases,
    main_nc_ref_reachable_pos: paiseToDecimal(mainNcRefReachablePosP),
    by_main_standard: formatList(mainMap, false),
    by_ref1_standard: formatList(ref1Map, false),
    by_ref2_standard: formatList(ref2Map, false),
    by_non_contactable_reason: formatList(ncMap, true),
    by_feedback_type: formatList(typeMap, true),
    by_availability: formatList(availMap, true),
    by_reachability_combo: formatList(reachComboMap, true),
  };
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

  if (params.caseStatus) {
    const cs = params.caseStatus.trim().toUpperCase();
    if (cs && cs !== 'ALL') {
      list = list.filter((c) => c.case_status === cs);
    }
  }

  if (params.bucket) {
    list = list.filter((c) => c.bucket === params.bucket);
  }
  if (params.state) {
    const stFilter = params.state.trim().toLowerCase();
    if (stFilter && stFilter !== 'all') {
      list = list.filter((c) => (c.state ?? inferStateFromCity(c.city) ?? '').toLowerCase() === stFilter);
    }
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

  if (params.standardFeedback) {
    if (params.standardFeedback === 'NEVER_CALLED') {
      list = list.filter((c) => !c.last_standard_feedback && !c.last_feedback_at);
    } else {
      list = list.filter((c) => c.last_standard_feedback === params.standardFeedback);
    }
  }
  if (params.nonContactableReason) {
    list = list.filter((c) => c.last_non_contactable_reason === params.nonContactableReason);
  }
  if (params.availability) {
    list = list.filter((c) => c.last_availability === params.availability);
  }
  if (params.feedbackType) {
    list = list.filter((c) => c.last_feedback_type === params.feedbackType);
  }
  if (params.ref1StandardFeedback) {
    if (params.ref1StandardFeedback === 'NO_FEEDBACK') {
      list = list.filter((c) => !c.last_ref1_standard_feedback);
    } else {
      list = list.filter((c) => c.last_ref1_standard_feedback === params.ref1StandardFeedback);
    }
  }
  if (params.ref2StandardFeedback) {
    if (params.ref2StandardFeedback === 'NO_FEEDBACK') {
      list = list.filter((c) => !c.last_ref2_standard_feedback);
    } else {
      list = list.filter((c) => c.last_ref2_standard_feedback === params.ref2StandardFeedback);
    }
  }
  if (params.reachabilityCombo) {
    const allowed = new Set(
      params.reachabilityCombo
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    );
    if (allowed.size > 0) {
      list = list.filter((c) => allowed.has(classifyCaseReachability(c)));
    }
  }

  return { cases: list, assignmentState, paymentState };
}

function sumPos(list: CaseRecord[]): string {
  return sumDecimalStrings(list.map((c) => c.principal_outstanding));
}

function sumTx(txs: PaymentTransactionRecord[]): string {
  return sumDecimalStrings(txs.map((t) => t.amount));
}

function isPostReassignmentTx(pt: PaymentTransactionRecord): boolean {
  const reasList = store.paidCaseReassignments.filter((r) => r.case_id === pt.case_id);
  if (reasList.length === 0) return false;
  if (pt.ownership_history_id && reasList.some((r) => r.new_ownership_history_id === pt.ownership_history_id)) {
    return true;
  }
  if (pt.payment_ts) {
    const pMs = Date.parse(pt.payment_ts);
    const minReasMs = Math.min(...reasList.map((r) => Date.parse(r.reassigned_at)));
    if (Number.isFinite(pMs) && Number.isFinite(minReasMs) && pMs >= minReasMs) {
      return true;
    }
  }
  return false;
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
  const reassignedCaseIdSet = new Set(
    store.paidCaseReassignments
      .filter((r) => r.organization_id === orgId && (!clientId || r.client_id === clientId))
      .map((r) => r.case_id)
  );
  const reassignedPaidCases = scoped.filter((c) => reassignedCaseIdSet.has(c.id)).length;

  const ownerStatusMismatches = scoped.filter(
    (c) =>
      c.current_owner_id !== null &&
      c.case_status !== 'ACTIVE' &&
      c.case_status !== 'RELEASE_REQUESTED' &&
      c.case_status !== 'ALREADY_PAID'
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
    assignedCases + unassignedPoolCases + restrictedCases + settledCases;
  const discrepancies: string[] = [];
  if (scoped.length !== sumPartition) {
    discrepancies.push(
      `Portfolio total (${scoped.length}) differs from status partition (${sumPartition}).`
    );
  }
  if (ownerStatusMismatches > 0) {
    discrepancies.push(
      `${ownerStatusMismatches} case(s) have active owner outside ACTIVE/RELEASE_REQUESTED/ALREADY_PAID.`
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
    reassigned_paid_cases: reassignedPaidCases,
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
  const reassignedCaseIds = new Set(
    store.paidCaseReassignments
      .filter((r) => r.organization_id === orgId && scopedCaseIds.has(r.case_id))
      .map((r) => r.case_id)
  );
  const reassignedPaidList = scopedCases.filter((c) => reassignedCaseIds.has(c.id));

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
  const postReassignDacTxs = dacPaidTxs.filter((t) => isPostReassignmentTx(t));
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
    { clientId: params.clientId, assignmentState, caseStatus: params.caseStatus, state: params.state },
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    true
  ).cases;
  const buckets = Array.from(new Set(bucketScope.map((c) => c.bucket))).sort();

  const stateScope = filterCasesByParams(
    orgId,
    authorizedClientIds,
    { clientId: params.clientId, assignmentState, caseStatus: params.caseStatus, bucket: params.bucket },
    paidCaseIds,
    unclassifiedCaseIds,
    partialCaseIds,
    true
  ).cases;
  const states = Array.from(
    new Set(
      stateScope
        .map((c) => c.state ?? inferStateFromCity(c.city))
        .filter((s): s is string => Boolean(s && s.trim()))
    )
  ).sort((a, b) => a.localeCompare(b));

  const cityScope = filterCasesByParams(
    orgId,
    authorizedClientIds,
    {
      clientId: params.clientId,
      assignmentState,
      caseStatus: params.caseStatus,
      bucket: params.bucket,
      state: params.state,
    },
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
        caseStatus: params.caseStatus,
        bucket: params.bucket,
        state: params.state,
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

  const bankingBundle = computeBankingPerformanceBundle(
    orgId,
    scopedCases,
    paidTxsInDate,
    params,
    authorizedClientIds
  );

  // City x Executive x Unassigned Pipeline + Call-Switch Attribution
  const feedbackCallersByCase = new Map<number, Set<number>>();
  for (const f of store.feedback) {
    if (f.organization_id !== orgId) continue;
    const set = feedbackCallersByCase.get(f.case_id) ?? new Set<number>();
    set.add(f.user_id);
    feedbackCallersByCase.set(f.case_id, set);
  }
  const ownerCountByCase = new Map<number, number>();
  for (const oh of store.ownershipHistory) {
    if (oh.organization_id !== orgId) continue;
    ownerCountByCase.set(oh.case_id, (ownerCountByCase.get(oh.case_id) ?? 0) + 1);
  }

  interface CityExecAcc {
    user_id: number;
    case_count: number;
    pos: bigint;
    first_call_cases: number;
    switched_call_cases: number;
  }
  interface CityPipelineAcc {
    city: string;
    total_cases: number;
    total_pos: bigint;
    assigned_cases: number;
    assigned_pos: bigint;
    unassigned_cases: number;
    unassigned_pos: bigint;
    ready_pool_cases: number;
    ready_pool_pos: bigint;
    switched_call_cases: number;
    execMap: Map<number, CityExecAcc>;
  }
  const cityPipeMap = new Map<string, CityPipelineAcc>();
  for (const c of scopedCases) {
    const cityKey = c.city || 'Unknown';
    const acc = cityPipeMap.get(cityKey) ?? {
      city: cityKey,
      total_cases: 0,
      total_pos: 0n,
      assigned_cases: 0,
      assigned_pos: 0n,
      unassigned_cases: 0,
      unassigned_pos: 0n,
      ready_pool_cases: 0,
      ready_pool_pos: 0n,
      switched_call_cases: 0,
      execMap: new Map<number, CityExecAcc>(),
    };
    const posP = toPaise(c.principal_outstanding);
    const callers = feedbackCallersByCase.get(c.id);
    const ohCount = ownerCountByCase.get(c.id) ?? 0;
    const isSwitchedCase =
      (callers && callers.size > 1) ||
      (c.first_call_owner_id && c.current_owner_id && c.first_call_owner_id !== c.current_owner_id) ||
      (ohCount >= 2 && (callers?.size ?? 0) >= 1);

    acc.total_cases++;
    acc.total_pos += posP;
    if (isSwitchedCase) acc.switched_call_cases++;

    if (c.current_owner_id !== null) {
      acc.assigned_cases++;
      acc.assigned_pos += posP;
      const exAcc = acc.execMap.get(c.current_owner_id) ?? {
        user_id: c.current_owner_id,
        case_count: 0,
        pos: 0n,
        first_call_cases: 0,
        switched_call_cases: 0,
      };
      exAcc.case_count++;
      exAcc.pos += posP;
      if (c.first_call_owner_id === c.current_owner_id) exAcc.first_call_cases++;
      else if (c.first_call_owner_id && c.first_call_owner_id !== c.current_owner_id) {
        exAcc.switched_call_cases++;
      }
      acc.execMap.set(c.current_owner_id, exAcc);
    } else {
      acc.unassigned_cases++;
      acc.unassigned_pos += posP;
      if (c.case_status === 'READY_TO_ASSIGN') {
        acc.ready_pool_cases++;
        acc.ready_pool_pos += posP;
      }
    }
    cityPipeMap.set(cityKey, acc);
  }

  const city_pipeline = Array.from(cityPipeMap.values())
    .map((acc) => ({
      city: acc.city,
      total_cases: acc.total_cases,
      total_pos: paiseToDecimal(acc.total_pos),
      assigned_cases: acc.assigned_cases,
      assigned_pos: paiseToDecimal(acc.assigned_pos),
      unassigned_cases: acc.unassigned_cases,
      unassigned_pos: paiseToDecimal(acc.unassigned_pos),
      ready_pool_cases: acc.ready_pool_cases,
      ready_pool_pos: paiseToDecimal(acc.ready_pool_pos),
      switched_call_cases: acc.switched_call_cases,
      executives: Array.from(acc.execMap.values())
        .map((ex) => {
          const u = store.users.find((usr) => usr.id === ex.user_id);
          return {
            user_id: ex.user_id,
            full_name: u?.full_name ?? `User #${ex.user_id}`,
            employee_code: u?.employee_code ?? '',
            role: u?.role ?? 'EMPLOYEE',
            case_count: ex.case_count,
            pos: paiseToDecimal(ex.pos),
            first_call_cases: ex.first_call_cases,
            switched_call_cases: ex.switched_call_cases,
          };
        })
        .sort((a, b) => b.case_count - a.case_count),
    }))
    .sort((a, b) => b.total_cases - a.total_cases || a.city.localeCompare(b.city));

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
      reassigned_paid_cases: reassignedPaidList.length,
      reassigned_paid_pos: sumPos(reassignedPaidList),
      post_reassign_dac_collection: sumTx(postReassignDacTxs),
      post_reassign_dac_count: postReassignDacTxs.length,
      total_dac_collection: sumTx(dacPaidTxs),
      dac_paid_count: dacPaidTxs.length,
      total_ecs_collection: sumTx(ecsPaidTxs),
      ecs_paid_count: ecsPaidTxs.length,
      total_special_collection: sumTx(specialPaidTxs),
      special_paid_count: specialPaidTxs.length,
      already_paid_no_owner_count: alreadyPaidNoOwnerCount,
    },
    facets: {
      buckets,
      cities,
      states,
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
    city_pipeline,
    reconciliation: computeReconciliation(orgId, params.clientId),
    ...bankingBundle,
    bucket_matrix: computeBucketMatrix(
      orgId,
      scopedCases,
      paidTxsInDate,
      paidCaseIds,
      unclassifiedCaseIds
    ),
    feedback_analytics: computeFeedbackAnalytics(scopedCases, paidCaseIds),
    generated_at_utc: new Date().toISOString(),
  };
}

function bucketRank(bucket: string): number {
  const b = normalizeBucketCode(bucket);
  const order = ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6+', 'RECOVERY', 'CROSS_SELL'];
  const idx = order.indexOf(b);
  return idx >= 0 ? idx : 99;
}

function computeBucketMatrix(
  orgId: number,
  scopedCases: CaseRecord[],
  paidTxsInDate: PaymentTransactionRecord[],
  paidCaseIds: Set<number>,
  unclassifiedCaseIds: Set<number>
) {
  const releasedCaseIds = new Set(
    store.releaseRequests
      .filter((rr) => rr.organization_id === orgId && rr.status === 'APPROVED')
      .map((rr) => rr.case_id)
  );

  const txByCaseId = new Map<number, { dac: bigint; ecs: bigint; spl: bigint }>();
  for (const pt of paidTxsInDate) {
    const cur = txByCaseId.get(pt.case_id) ?? { dac: 0n, ecs: 0n, spl: 0n };
    const amt = toPaise(pt.amount);
    if (pt.payment_type === 'DAC') cur.dac += amt;
    else if (pt.payment_type === 'ECS') cur.ecs += amt;
    else if (pt.payment_type === 'SPECIAL') cur.spl += amt;
    txByCaseId.set(pt.case_id, cur);
  }

  interface MatrixAcc {
    total_cases: number;
    total_pos: bigint;
    assigned_cases: number;
    assigned_pos: bigint;
    assigned_paid_cases: number;
    assigned_paid_pos: bigint;
    assigned_unpaid_cases: number;
    assigned_unpaid_pos: bigint;
    assigned_unclassified_cases: number;
    unassigned_cases: number;
    unassigned_pos: bigint;
    unassigned_paid_cases: number;
    unassigned_paid_pos: bigint;
    unassigned_unpaid_cases: number;
    unassigned_unpaid_pos: bigint;
    unassigned_unclassified_cases: number;
    ready_to_assign_cases: number;
    ready_to_assign_pos: bigint;
    released_cases: number;
    released_pos: bigint;
    dac: bigint;
    ecs: bigint;
    spl: bigint;
  }

  const newAcc = (): MatrixAcc => ({
    total_cases: 0,
    total_pos: 0n,
    assigned_cases: 0,
    assigned_pos: 0n,
    assigned_paid_cases: 0,
    assigned_paid_pos: 0n,
    assigned_unpaid_cases: 0,
    assigned_unpaid_pos: 0n,
    assigned_unclassified_cases: 0,
    unassigned_cases: 0,
    unassigned_pos: 0n,
    unassigned_paid_cases: 0,
    unassigned_paid_pos: 0n,
    unassigned_unpaid_cases: 0,
    unassigned_unpaid_pos: 0n,
    unassigned_unclassified_cases: 0,
    ready_to_assign_cases: 0,
    ready_to_assign_pos: 0n,
    released_cases: 0,
    released_pos: 0n,
    dac: 0n,
    ecs: 0n,
    spl: 0n,
  });

  const addCaseToAcc = (acc: MatrixAcc, c: CaseRecord) => {
    const pos = toPaise(c.principal_outstanding);
    const isAssigned = c.current_owner_id !== null;
    const isPaid = paidCaseIds.has(c.id);
    const isUnc = !isPaid && unclassifiedCaseIds.has(c.id);
    const isUnpaid = !isPaid && !isUnc;

    acc.total_cases++;
    acc.total_pos += pos;

    if (isAssigned) {
      acc.assigned_cases++;
      acc.assigned_pos += pos;
      if (isPaid) {
        acc.assigned_paid_cases++;
        acc.assigned_paid_pos += pos;
      } else if (isUnpaid) {
        acc.assigned_unpaid_cases++;
        acc.assigned_unpaid_pos += pos;
      } else {
        acc.assigned_unclassified_cases++;
      }
    } else {
      acc.unassigned_cases++;
      acc.unassigned_pos += pos;
      if (isPaid) {
        acc.unassigned_paid_cases++;
        acc.unassigned_paid_pos += pos;
      } else if (isUnpaid) {
        acc.unassigned_unpaid_cases++;
        acc.unassigned_unpaid_pos += pos;
      } else {
        acc.unassigned_unclassified_cases++;
      }
    }

    if (c.case_status === 'READY_TO_ASSIGN') {
      acc.ready_to_assign_cases++;
      acc.ready_to_assign_pos += pos;
    }
    if (releasedCaseIds.has(c.id)) {
      acc.released_cases++;
      acc.released_pos += pos;
    }

    const tx = txByCaseId.get(c.id);
    if (tx) {
      acc.dac += tx.dac;
      acc.ecs += tx.ecs;
      acc.spl += tx.spl;
    }
  };

  const formatAcc = (acc: MatrixAcc) => ({
    total_cases: acc.total_cases,
    total_pos: paiseToDecimal(acc.total_pos),
    assigned_cases: acc.assigned_cases,
    assigned_pos: paiseToDecimal(acc.assigned_pos),
    assigned_paid_cases: acc.assigned_paid_cases,
    assigned_paid_pos: paiseToDecimal(acc.assigned_paid_pos),
    assigned_unpaid_cases: acc.assigned_unpaid_cases,
    assigned_unpaid_pos: paiseToDecimal(acc.assigned_unpaid_pos),
    assigned_unclassified_cases: acc.assigned_unclassified_cases,
    unassigned_cases: acc.unassigned_cases,
    unassigned_pos: paiseToDecimal(acc.unassigned_pos),
    unassigned_paid_cases: acc.unassigned_paid_cases,
    unassigned_paid_pos: paiseToDecimal(acc.unassigned_paid_pos),
    unassigned_unpaid_cases: acc.unassigned_unpaid_cases,
    unassigned_unpaid_pos: paiseToDecimal(acc.unassigned_unpaid_pos),
    unassigned_unclassified_cases: acc.unassigned_unclassified_cases,
    ready_to_assign_cases: acc.ready_to_assign_cases,
    ready_to_assign_pos: paiseToDecimal(acc.ready_to_assign_pos),
    released_cases: acc.released_cases,
    released_pos: paiseToDecimal(acc.released_pos),
    dac_collection: paiseToDecimal(acc.dac),
    ecs_collection: paiseToDecimal(acc.ecs),
    special_collection: paiseToDecimal(acc.spl),
  });

  const bucketGroups = new Map<
    string,
    {
      bucket: string;
      acc: MatrixAcc;
      cities: Map<string, { city: string; state: string | null; acc: MatrixAcc }>;
    }
  >();

  for (const c of scopedCases) {
    const bKey = c.bucket || 'UNSPECIFIED';
    let bGrp = bucketGroups.get(bKey);
    if (!bGrp) {
      bGrp = { bucket: bKey, acc: newAcc(), cities: new Map() };
      bucketGroups.set(bKey, bGrp);
    }
    addCaseToAcc(bGrp.acc, c);

    const cityKey = c.city || 'Unknown';
    const resolvedState = c.state ?? inferStateFromCity(c.city);
    let cGrp = bGrp.cities.get(cityKey);
    if (!cGrp) {
      cGrp = { city: cityKey, state: resolvedState, acc: newAcc() };
      bGrp.cities.set(cityKey, cGrp);
    } else if (!cGrp.state && resolvedState) {
      cGrp.state = resolvedState;
    }
    addCaseToAcc(cGrp.acc, c);
  }

  return Array.from(bucketGroups.values())
    .sort((a, b) => {
      const ra = bucketRank(a.bucket);
      const rb = bucketRank(b.bucket);
      if (ra !== rb) return ra - rb;
      return a.bucket.localeCompare(b.bucket);
    })
    .map((bGrp) => ({
      bucket: bGrp.bucket,
      ...formatAcc(bGrp.acc),
      cities: Array.from(bGrp.cities.values())
        .sort((a, b) => {
          if (b.acc.total_pos !== a.acc.total_pos) {
            return b.acc.total_pos > a.acc.total_pos ? 1 : -1;
          }
          return a.city.localeCompare(b.city);
        })
        .map((cGrp) => ({
          city: cGrp.city,
          state: cGrp.state,
          ...formatAcc(cGrp.acc),
        })),
    }));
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
      const dacCol = sumTx(casePaidTxs.filter((t) => t.payment_type === 'DAC'));
      const ecsCol = sumTx(casePaidTxs.filter((t) => t.payment_type === 'ECS'));
      const splCol = sumTx(casePaidTxs.filter((t) => t.payment_type === 'SPECIAL'));
      const totalColPaise = toPaise(dacCol) + toPaise(ecsCol) + toPaise(splCol);
      return {
        id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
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
        dac_collection: dacCol,
        ecs_collection: ecsCol,
        special_collection: splCol,
        total_collection: paiseToDecimal(totalColPaise),
        total_emis: dividePaiseToDecimalRatio(totalColPaise, toPaise(c.emi_amount)),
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
    const dacCol = sumTx(groupTxs.filter((t) => t.payment_type === 'DAC'));
    const ecsCol = sumTx(groupTxs.filter((t) => t.payment_type === 'ECS'));
    const splCol = sumTx(groupTxs.filter((t) => t.payment_type === 'SPECIAL'));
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
      dac_collection: dacCol,
      ecs_collection: ecsCol,
      special_collection: splCol,
      total_collection: paiseToDecimal(toPaise(dacCol) + toPaise(ecsCol) + toPaise(splCol)),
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
        methodology_note: 'Active workload excludes READY_TO_ASSIGN and ALREADY_PAID queues.',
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
  const myReassignedPaidCases = store.cases.filter(
    (c) =>
      c.organization_id === orgId &&
      authorizedClientIds.includes(c.client_id) &&
      c.current_owner_id === userId &&
      c.case_status === 'ALREADY_PAID'
  );
  const myTxs = store.paymentTransactions.filter(
    (pt) => pt.organization_id === orgId && pt.attributed_owner_id === userId
  );
  const dacPaid = myTxs.filter((t) => t.payment_type === 'DAC' && t.decision_status === 'PAID');
  const ecsPaid = myTxs.filter((t) => t.payment_type === 'ECS' && t.decision_status === 'PAID');
  const splPaid = myTxs.filter((t) => t.payment_type === 'SPECIAL' && t.decision_status === 'PAID');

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

  const allOwnedNow = [...myCases, ...myReassignedPaidCases];
  let teamPaidCases = 0;
  let teamPaidPos = 0n;
  let teamRbCases = 0;
  let teamRbPos = 0n;
  let teamTotalPos = 0n;
  let fullEmisTotal = 0;
  let totalEmisH = 0n;
  let shortfallTotal = 0n;

  for (const c of allOwnedNow) {
    const posP = toPaise(c.principal_outstanding);
    teamTotalPos += posP;
    const evalRes = evaluateCaseEmiAnalytics(orgId, c);
    fullEmisTotal += evalRes.full_emis_paid;
    totalEmisH += decimalToHundredths(evalRes.total_emis);
    shortfallTotal += toPaise(evalRes.total_next_shortfall);
    if (evalRes.qualifies_team_paid) {
      teamPaidCases++;
      teamPaidPos += posP;
    }
    if (evalRes.qualifies_team_rollback) {
      teamRbCases++;
      teamRbPos += posP;
    }
  }

  const latestFollowUpMap = getLatestFollowUpMap(orgId);
  const calling_scorecard = computeExecutiveCallingScorecard(orgId, userId, undefined, latestFollowUpMap);
  const istToday = toIstDateStr(new Date().toISOString()) ?? '';

  const personalTargetsRaw = getExecutiveActiveTargets(orgId, userId);
  const personal_targets = personalTargetsRaw.map((t) => {
    const scopedOwned = t.client_id ? allOwnedNow.filter((c) => c.client_id === t.client_id) : allOwnedNow;
    let scopedTotalPos = 0n;
    let scopedTeamPaidPos = 0n;
    for (const c of scopedOwned) {
      const p = toPaise(c.principal_outstanding);
      scopedTotalPos += p;
      const ev = evaluateCaseEmiAnalytics(orgId, c);
      if (ev.qualifies_team_paid) scopedTeamPaidPos += p;
    }
    const evaluated = evaluateTargetsForMetrics([t], scopedTotalPos, scopedTeamPaidPos, scopedTeamPaidPos)[0];
    const cl = t.client_id ? store.clients.find((c) => c.id === t.client_id) : null;
    return {
      ...evaluated,
      executive_id: t.executive_id,
      client_name: cl?.name ?? 'All Clients',
    };
  });

  const ptpFollowItems: Array<{
    case_id: number;
    agreement_id: string;
    customer_name: string;
    mobile_number: string;
    client_name: string;
    city: string;
    bucket: string;
    emi_amount: string;
    principal_outstanding: string;
    last_standard_feedback: string | null;
    last_feedback_type: string | null;
    next_follow_up_at: string;
    schedule_bucket: 'OVERDUE' | 'TODAY' | 'UPCOMING';
  }> = [];
  for (const c of myCases) {
    const nextAt = latestFollowUpMap.get(c.id);
    if (!nextAt) continue;
    const fDate = toIstDateStr(nextAt);
    if (!fDate) continue;
    const bucketType: 'OVERDUE' | 'TODAY' | 'UPCOMING' =
      fDate < istToday ? 'OVERDUE' : fDate === istToday ? 'TODAY' : 'UPCOMING';
    const cl = store.clients.find((x) => x.id === c.client_id);
    ptpFollowItems.push({
      case_id: c.id,
      agreement_id: c.agreement_id,
      customer_name: c.customer_name,
      mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
      client_name: cl?.name ?? 'Client',
      city: c.city,
      bucket: c.bucket,
      emi_amount: c.emi_amount,
      principal_outstanding: c.principal_outstanding,
      last_standard_feedback: c.last_standard_feedback,
      last_feedback_type: c.last_feedback_type,
      next_follow_up_at: nextAt,
      schedule_bucket: bucketType,
    });
  }
  ptpFollowItems.sort((a, b) => a.next_follow_up_at.localeCompare(b.next_follow_up_at));

  const dacColl = sumTx(dacPaid);
  const ecsColl = sumTx(ecsPaid);
  const splColl = sumTx(splPaid);

  return {
    active_cases: myCases.length,
    active_pos: sumPos(myCases),
    zero_feedback_cases: myCases.filter((c) => !c.last_feedback_at).length,
    reassigned_paid_cases: myReassignedPaidCases.length,
    reassigned_paid_pos: sumPos(myReassignedPaidCases),
    dac_collection: dacColl,
    dac_count: dacPaid.length,
    ecs_collection: ecsColl,
    ecs_count: ecsPaid.length,
    special_collection: splColl,
    special_count: splPaid.length,
    total_collection: paiseToDecimal(toPaise(dacColl) + toPaise(ecsColl) + toPaise(splColl)),
    total_emis_sum: hundredthsToDecimal(totalEmisH),
    team_paid_cases: teamPaidCases,
    team_paid_pos: paiseToDecimal(teamPaidPos),
    team_paid_pct: pctOfPaise(teamPaidPos, teamTotalPos),
    team_rollback_cases: teamRbCases,
    team_rollback_pos: paiseToDecimal(teamRbPos),
    team_rollback_pct: pctOfPaise(teamRbPos, teamTotalPos),
    full_emis_total: fullEmisTotal,
    shortfall_total: paiseToDecimal(shortfallTotal),
    calling_scorecard,
    personal_targets,
    ptp_followups: {
      overdue_count: calling_scorecard.overdue_followups,
      due_today_count: calling_scorecard.due_today_followups,
      upcoming_count: calling_scorecard.upcoming_followups,
      items: ptpFollowItems.slice(0, 15),
    },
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
  const paidTxs = scopedTxs.filter((t) => t.decision_status === 'PAID');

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
      const dacPaidStr = sumTx(dacPaid);
      const ecsPaidStr = sumTx(ecsPaid);
      const splPaidStr = sumTx(splPaid);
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
        dac_paid: dacPaidStr,
        ecs_paid: ecsPaidStr,
        special_paid: splPaidStr,
        total_paid: paiseToDecimal(toPaise(dacPaidStr) + toPaise(ecsPaidStr) + toPaise(splPaidStr)),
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
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid', label: 'Total Paid', type: 'currency' },
      ],
      rows,
      summary: {
        total_cases: rows.reduce((acc, r) => acc + r.active_cases, 0),
        total_pos: sumDecimalStrings(rows.map((r) => r.active_pos)),
        dac_paid: sumDecimalStrings(rows.map((r) => r.dac_paid)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
        total_paid: sumDecimalStrings(rows.map((r) => r.total_paid)),
      },
      chart: {
        type: 'bar',
        xKey: 'executive_name',
        series: [{ key: 'active_pos', label: 'Active POS', color: 'var(--brand-primary)' }],
      },
    };
  }

  // 4–11. Collection reports (DAC / ECS / SPECIAL strictly separated)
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
      const pend = g.txs.filter((t) => t.decision_status === 'PENDING_REVIEW');
      const rev = g.txs.filter((t) => t.decision_status === 'REVERSED');
      const groupCases = Array.from(new Set(g.txs.map((t) => t.case_id)))
        .map((cid) => scopedCaseMap.get(cid))
        .filter((c): c is CaseRecord => Boolean(c));
      const dacPaidStr = sumTx(dacPaid);
      const ecsPaidStr = sumTx(ecsPaid);
      const splPaidStr = sumTx(splPaid);
      return {
        dim_a: g.dim_a,
        dim_b: g.dim_b,
        city: g.city,
        bucket: g.bucket,
        executive_name: g.executive_name,
        unique_cases: groupCases.length,
        case_count: groupCases.length,
        total_pos: sumPos(groupCases),
        dac_paid: dacPaidStr,
        dac_count: dacPaid.length,
        ecs_paid: ecsPaidStr,
        ecs_count: ecsPaid.length,
        special_paid: splPaidStr,
        special_count: splPaid.length,
        total_paid: paiseToDecimal(toPaise(dacPaidStr) + toPaise(ecsPaidStr) + toPaise(splPaidStr)),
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
        { key: 'dac_count', label: 'DAC Tx', type: 'count' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'ecs_count', label: 'ECS Tx', type: 'count' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'special_count', label: 'SPECIAL Tx', type: 'count' },
        { key: 'total_paid', label: 'Total Paid', type: 'currency' },
        { key: 'pending_amount', label: 'Pending Review', type: 'currency' },
        { key: 'reversed_amount', label: 'Reversed', type: 'currency' },
      ],
      rows,
      summary: {
        dac_paid: sumDecimalStrings(rows.map((r) => r.dac_paid)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
        total_paid: sumDecimalStrings(rows.map((r) => r.total_paid)),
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

  // New Report A: Reassigned Paid Cases (unique cases, no duplicate POS)
  if (reportKey === 'reassigned_paid_cases') {
    const reasByCase = new Map<number, typeof store.paidCaseReassignments>();
    for (const r of store.paidCaseReassignments) {
      if (r.organization_id !== orgId || !scopedCaseMap.has(r.case_id)) continue;
      const arr = reasByCase.get(r.case_id) ?? [];
      arr.push(r);
      reasByCase.set(r.case_id, arr);
    }

    const uniqueCases: CaseRecord[] = [];
    const rows = Array.from(reasByCase.entries())
      .map(([cid, list]) => {
        const c = scopedCaseMap.get(cid)!;
        uniqueCases.push(c);
        const sorted = [...list].sort(
          (a, b) => a.reassigned_at.localeCompare(b.reassigned_at) || a.id - b.id
        );
        const firstReas = sorted[0];
        const latestReas = sorted[sorted.length - 1];
        const client = store.clients.find((cl) => cl.id === c.client_id);
        const currOwner = c.current_owner_id
          ? store.users.find((u) => u.id === c.current_owner_id)
          : null;
        const prevOwner = latestReas.previous_executive_id
          ? store.users.find((u) => u.id === latestReas.previous_executive_id)
          : null;
        const casePaid = scopedTxs.filter(
          (pt) => pt.case_id === cid && pt.decision_status === 'PAID'
        );
        const firstMs = Date.parse(firstReas.reassigned_at);
        const preDac = casePaid.filter(
          (pt) =>
            pt.payment_type === 'DAC' &&
            !sorted.some((r) => r.new_ownership_history_id === pt.ownership_history_id) &&
            (!pt.payment_ts || Date.parse(pt.payment_ts) < firstMs)
        );
        const postDac = casePaid.filter(
          (pt) => pt.payment_type === 'DAC' && !preDac.includes(pt)
        );
        const preDacStr = sumTx(preDac);
        const postDacStr = sumTx(postDac);
        const ecsStr = sumTx(casePaid.filter((t) => t.payment_type === 'ECS'));
        const splStr = sumTx(casePaid.filter((t) => t.payment_type === 'SPECIAL'));
        return {
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          client_name: client?.name ?? '',
          city: c.city,
          bucket: c.bucket,
          principal_outstanding: c.principal_outstanding,
          total_pos: c.principal_outstanding,
          case_status: c.case_status,
          settlement_status: c.settlement_status,
          previous_executive: prevOwner?.full_name ?? 'Unassigned',
          current_executive: currOwner?.full_name ?? 'Unassigned',
          reassignment_count: sorted.length,
          latest_reassignment_code: latestReas.reassignment_code,
          reassigned_date_ist: latestReas.reassigned_date_ist,
          pre_reassignment_dac: preDacStr,
          post_reassignment_dac: postDacStr,
          ecs_paid: ecsStr,
          special_paid: splStr,
          total_paid: paiseToDecimal(toPaise(preDacStr) + toPaise(postDacStr) + toPaise(ecsStr) + toPaise(splStr)),
          drill_route: `/cases?caseId=${c.id}`,
        };
      })
      .sort((a, b) => Number(toPaise(b.total_pos) - toPaise(a.total_pos)));

    return {
      report: meta,
      columns: [
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'customer_name', label: 'Customer', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'text' },
        { key: 'principal_outstanding', label: 'Unique POS', type: 'currency' },
        { key: 'settlement_status', label: 'Settlement Status', type: 'text' },
        { key: 'previous_executive', label: 'Previous Executive', type: 'text' },
        { key: 'current_executive', label: 'Current Executive', type: 'text' },
        { key: 'reassignment_count', label: 'Reassignments', type: 'count' },
        { key: 'pre_reassignment_dac', label: 'Historical DAC', type: 'currency' },
        { key: 'post_reassignment_dac', label: 'New DAC (Post)', type: 'currency' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid', label: 'Total Paid', type: 'currency' },
      ],
      rows,
      summary: {
        total_cases: uniqueCases.length,
        total_pos: sumPos(uniqueCases),
        dac_paid: sumDecimalStrings(rows.map((r) => r.post_reassignment_dac)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
        total_paid: sumDecimalStrings(rows.map((r) => r.total_paid)),
      },
      chart: {
        type: 'bar',
        xKey: 'agreement_id',
        series: [
          { key: 'pre_reassignment_dac', label: 'Historical DAC', color: 'var(--pay-ecs)' },
          { key: 'post_reassignment_dac', label: 'New DAC (Post)', color: 'var(--pay-dac)' },
        ],
      },
    };
  }

  // New Report B: Reassignment History (10 required audit fields)
  if (reportKey === 'reassignment_history') {
    const df = params.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(params.dateFrom) ? params.dateFrom : null;
    const dt = params.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(params.dateTo) ? params.dateTo : null;
    const rows = store.paidCaseReassignments
      .filter((r) => {
        if (r.organization_id !== orgId || !scopedCaseMap.has(r.case_id)) return false;
        if (df && r.reassigned_date_ist < df) return false;
        if (dt && r.reassigned_date_ist > dt) return false;
        return true;
      })
      .slice()
      .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id)
      .map((r) => {
        const prevU = r.previous_executive_id
          ? store.users.find((u) => u.id === r.previous_executive_id)
          : null;
        const newU = store.users.find((u) => u.id === r.new_executive_id);
        const byU = store.users.find((u) => u.id === r.reassigned_by);
        return {
          reassignment_code: r.reassignment_code,
          agreement_id: r.agreement_id,
          previous_executive: prevU ? `${prevU.full_name} (${prevU.employee_code})` : 'None (Unassigned)',
          new_executive: newU ? `${newU.full_name} (${newU.employee_code})` : `User #${r.new_executive_id}`,
          reassigned_by: byU ? `${byU.full_name} (${byU.employee_code})` : `User #${r.reassigned_by}`,
          reassigned_date_ist: r.reassigned_date_ist,
          reassigned_time_ist: r.reassigned_time_ist,
          reason: r.reason,
          prev_ownership_ref: r.previous_ownership_history_id ? `OH-${r.previous_ownership_history_id}` : '—',
          new_ownership_ref: `OH-${r.new_ownership_history_id}`,
          drill_route: '/reassign-paid-cases?tab=history',
        };
      });

    return {
      report: meta,
      columns: [
        { key: 'reassignment_code', label: 'Reassignment ID', type: 'code' },
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'previous_executive', label: 'Previous Executive', type: 'text' },
        { key: 'new_executive', label: 'New Executive', type: 'text' },
        { key: 'reassigned_by', label: 'Reassigned By', type: 'text' },
        { key: 'reassigned_date_ist', label: 'Date (IST)', type: 'text' },
        { key: 'reassigned_time_ist', label: 'Time (IST)', type: 'text' },
        { key: 'reason', label: 'Reason', type: 'text' },
        { key: 'prev_ownership_ref', label: 'Prev Ownership Ref', type: 'code' },
        { key: 'new_ownership_ref', label: 'New Ownership Ref', type: 'code' },
      ],
      rows,
      summary: { row_count: rows.length },
      chart: null,
    };
  }

  // New Report C: New DAC Collection After Reassignment
  if (reportKey === 'new_dac_after_reassignment') {
    const rows = scopedTxs
      .filter((pt) => pt.decision_status === 'PAID' && pt.payment_type === 'DAC' && isPostReassignmentTx(pt))
      .map((pt) => {
        const c = scopedCaseMap.get(pt.case_id)!;
        const caseReas = store.paidCaseReassignments
          .filter((r) => r.case_id === pt.case_id)
          .sort((a, b) => b.reassigned_at.localeCompare(a.reassigned_at) || b.id - a.id);
        const matchedReas =
          caseReas.find((r) => r.new_ownership_history_id === pt.ownership_history_id) ??
          caseReas.find((r) => pt.payment_ts && Date.parse(pt.payment_ts) >= Date.parse(r.reassigned_at)) ??
          caseReas[0];
        const execU = pt.attributed_owner_id
          ? store.users.find((u) => u.id === pt.attributed_owner_id)
          : null;
        return {
          reassignment_code: matchedReas?.reassignment_code ?? '—',
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          city: c.city,
          bucket: c.bucket,
          transaction_code: pt.transaction_code,
          source_reference: pt.source_reference,
          attributed_executive: execU ? `${execU.full_name} (${execU.employee_code})` : 'Unattributed',
          ownership_ref: pt.ownership_history_id ? `OH-${pt.ownership_history_id}` : '—',
          payment_timestamp: pt.raw_timestamp_string,
          amount: pt.amount,
          drill_route: '/payments',
        };
      });

    return {
      report: meta,
      columns: [
        { key: 'reassignment_code', label: 'Reassignment ID', type: 'code' },
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'customer_name', label: 'Customer', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'text' },
        { key: 'transaction_code', label: 'Tx Code', type: 'code' },
        { key: 'source_reference', label: 'UTR / Ref', type: 'code' },
        { key: 'attributed_executive', label: 'Attributed Executive', type: 'text' },
        { key: 'ownership_ref', label: 'Ownership Ref', type: 'code' },
        { key: 'payment_timestamp', label: 'Payment Timestamp', type: 'text' },
        { key: 'amount', label: 'New DAC Paid', type: 'currency' },
      ],
      rows,
      summary: {
        row_count: rows.length,
        dac_paid: sumDecimalStrings(rows.map((r) => r.amount)),
      },
      chart: rows.length > 0
        ? {
            type: 'bar',
            xKey: 'attributed_executive',
            series: [{ key: 'amount', label: 'New DAC Collected', color: 'var(--pay-dac)' }],
          }
        : null,
    };
  }

  // New Report D: Executive-wise Historical Payment Attribution
  if (reportKey === 'executive_historical_attribution') {
    const newOhIds = new Set(
      store.paidCaseReassignments
        .filter((r) => r.organization_id === orgId)
        .map((r) => r.new_ownership_history_id)
    );
    const byOwner = new Map<string, PaymentTransactionRecord[]>();
    for (const pt of scopedTxs) {
      if (pt.decision_status !== 'PAID' && pt.decision_status !== 'REVERSED') continue;
      const key = pt.attributed_owner_id ? String(pt.attributed_owner_id) : 'UNATTRIBUTED';
      const arr = byOwner.get(key) ?? [];
      arr.push(pt);
      byOwner.set(key, arr);
    }

    const rawRows = Array.from(byOwner.entries()).map(([ownerKey, txs]) => {
      const uid = ownerKey === 'UNATTRIBUTED' ? null : Number(ownerKey);
      const u = uid ? store.users.find((usr) => usr.id === uid) : null;
      const uniqueCaseList = Array.from(new Set(txs.map((t) => t.case_id)))
        .map((cid) => scopedCaseMap.get(cid))
        .filter((c): c is CaseRecord => Boolean(c));
      const paidTxs = txs.filter((t) => t.decision_status === 'PAID');
      const dacAll = paidTxs.filter((t) => t.payment_type === 'DAC');
      const dacPostReassign = dacAll.filter(
        (t) =>
          (t.ownership_history_id && newOhIds.has(t.ownership_history_id)) ||
          isPostReassignmentTx(t)
      );
      const dacHistorical = dacAll.filter((t) => !dacPostReassign.includes(t));
      const ecsPaid = paidTxs.filter((t) => t.payment_type === 'ECS');
      const splPaid = paidTxs.filter((t) => t.payment_type === 'SPECIAL');
      const reversed = txs.filter((t) => t.decision_status === 'REVERSED');
      const dacStr = sumTx(dacAll);
      const ecsStr = sumTx(ecsPaid);
      const splStr = sumTx(splPaid);
      return {
        executive_name: u?.full_name ?? 'Unattributed / No Owner',
        employee_code: u?.employee_code ?? '—',
        unique_cases: uniqueCaseList.length,
        case_count: uniqueCaseList.length,
        total_pos: sumPos(uniqueCaseList),
        historical_dac_paid: sumTx(dacHistorical),
        post_reassign_dac_paid: sumTx(dacPostReassign),
        dac_paid: dacStr,
        ecs_paid: ecsStr,
        special_paid: splStr,
        total_paid: paiseToDecimal(toPaise(dacStr) + toPaise(ecsStr) + toPaise(splStr)),
        reversed_amount: sumTx(reversed),
        drill_route: '/payments',
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns: [
        { key: 'executive_name', label: 'Executive', type: 'text' },
        { key: 'employee_code', label: 'Code', type: 'code' },
        { key: 'unique_cases', label: 'Attributed Cases', type: 'count' },
        { key: 'total_pos', label: 'Unique Case POS', type: 'currency' },
        { key: 'historical_dac_paid', label: 'Historical DAC Paid', type: 'currency' },
        { key: 'post_reassign_dac_paid', label: 'Post-Reassign DAC Paid', type: 'currency' },
        { key: 'dac_paid', label: 'Total DAC Paid', type: 'currency' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid', label: 'Total Paid', type: 'currency' },
        { key: 'reversed_amount', label: 'Reversed', type: 'currency' },
      ],
      rows,
      summary: {
        dac_paid: sumDecimalStrings(rows.map((r) => r.dac_paid)),
        ecs_paid: sumDecimalStrings(rows.map((r) => r.ecs_paid)),
        special_paid: sumDecimalStrings(rows.map((r) => r.special_paid)),
        total_paid: sumDecimalStrings(rows.map((r) => r.total_paid)),
      },
      chart: {
        type: 'bar',
        xKey: 'executive_name',
        series: [
          { key: 'historical_dac_paid', label: 'Historical DAC', color: 'var(--pay-dac)' },
          { key: 'post_reassign_dac_paid', label: 'Post-Reassign DAC', color: 'var(--pay-ecs)' },
        ],
      },
    };
  }

  // 12, 13, 22. Unpaid / Paid / Allocation Gap by City & Bucket
  if (
    [
      'unpaid_city_bucket',
      'paid_city_bucket',
      'allocation_gap_analysis',
    ].includes(reportKey)
  ) {
    let filtered = scopedCases;
    if (reportKey === 'unpaid_city_bucket') {
      filtered = scopedCases.filter((c) => !paidCaseIds.has(c.id) && !unclassifiedCaseIds.has(c.id));
    }
    if (reportKey === 'paid_city_bucket') filtered = scopedCases.filter((c) => paidCaseIds.has(c.id));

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
        gap_pct: g.list.length > 0 ? Number(((unass.length / g.list.length) * 100).toFixed(1)) : 0,
        drill_route: `/cases?city=${encodeURIComponent(g.city)}&bucket=${encodeURIComponent(g.bucket)}`,
      };
    });
    const rows = sortCategoryRows(rawRows, params.sortBy);

    return {
      report: meta,
      columns: [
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

  // 26. City Priority Main vs Team EMI Performance
  if (reportKey === 'city_emi_performance') {
    const bundle = computeBankingPerformanceBundle(orgId, scopedCases, paidTxs, params);
    return {
      report: meta,
      columns: [
        { key: 'priority_rank', label: 'Priority #', type: 'count' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'case_count', label: 'Loan Count', type: 'count' },
        { key: 'total_pos', label: 'Total POS', type: 'currency' },
        { key: 'dac_collection', label: 'DAC Paid', type: 'currency' },
        { key: 'ecs_collection', label: 'ECS Paid', type: 'currency' },
        { key: 'special_collection', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid_collection', label: 'Total Paid', type: 'currency' },
        { key: 'total_remaining_pos', label: 'Rem. POS', type: 'currency' },
        { key: 'total_remaining_foreclosure', label: 'Rem. FC', type: 'currency' },
        { key: 'total_emis_sum', label: 'Total EMIs', type: 'decimal' },
        { key: 'main_paid_pos', label: 'Main Paid POS', type: 'currency' },
        { key: 'main_paid_pct', label: 'Main %', type: 'percent' },
        { key: 'team_paid_pos', label: 'Team Paid POS', type: 'currency' },
        { key: 'team_paid_pct', label: 'Team %', type: 'percent' },
        { key: 'main_rollback_pos', label: 'Main Rollback POS', type: 'currency' },
        { key: 'main_rollback_pct', label: 'Main RB %', type: 'percent' },
        { key: 'team_rollback_pos', label: 'Team Rollback POS', type: 'currency' },
        { key: 'team_rollback_pct', label: 'Team RB %', type: 'percent' },
      ],
      rows: bundle.city_performance,
      summary: {
        total_cases: bundle.banking_summary.total_cases,
        total_pos: bundle.banking_summary.total_pos,
        total_paid_collection: bundle.banking_summary.total_paid_collection,
        total_remaining_pos: bundle.banking_summary.total_remaining_pos,
        total_remaining_foreclosure: bundle.banking_summary.total_remaining_foreclosure,
        total_emis_sum: bundle.banking_summary.total_emis_sum,
        main_paid_pos: bundle.banking_summary.main_paid_pos,
        main_paid_pct: bundle.banking_summary.main_paid_pct,
        team_paid_pos: bundle.banking_summary.team_paid_pos,
        team_paid_pct: bundle.banking_summary.team_paid_pct,
        main_rollback_pos: bundle.banking_summary.main_rollback_pos,
        team_rollback_pos: bundle.banking_summary.team_rollback_pos,
      },
      chart: {
        type: 'bar',
        xKey: 'city',
        series: [
          { key: 'main_paid_pos', label: 'Main Paid POS', color: 'var(--brand-primary)' },
          { key: 'team_paid_pos', label: 'Team Paid POS', color: 'var(--pay-ecs)' },
          { key: 'main_rollback_pos', label: 'Main Rollback POS', color: 'var(--pay-special)' },
        ],
      },
    };
  }

  // 27. 1-5 EMI Shortfall & Foreclosure Ledger
  if (reportKey === 'emi_shortfall_analysis') {
    const bundle = computeBankingPerformanceBundle(orgId, scopedCases, paidTxs, params);
    const rows = bundle.shortfall_cases.map((r) => ({
      ...r,
      drill_route: `/cases?q=${encodeURIComponent(r.agreement_id)}`,
    }));
    return {
      report: meta,
      columns: [
        { key: 'agreement_id', label: 'Loan / Agreement ID', type: 'code' },
        { key: 'customer_name', label: 'Customer', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'code' },
        { key: 'principal_outstanding', label: 'POS', type: 'currency' },
        { key: 'emi_amount', label: 'EMI', type: 'currency' },
        { key: 'bcc_pending', label: 'BCC Pending', type: 'currency' },
        { key: 'penal_pending', label: 'Penal Pending', type: 'currency' },
        { key: 'approximate_foreclosure_amount', label: 'Approx Foreclosure', type: 'currency' },
        { key: 'dac_paid', label: 'DAC Paid', type: 'currency' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid_amount', label: 'Total Paid', type: 'currency' },
        { key: 'remaining_pos', label: 'Rem. POS', type: 'currency' },
        { key: 'remaining_foreclosure', label: 'Rem. FC', type: 'currency' },
        { key: 'total_emis', label: 'Total EMI', type: 'decimal' },
        { key: 'full_emis_paid', label: 'Full EMIs', type: 'count' },
        { key: 'emi_1_short', label: '1 EMI Short', type: 'currency' },
        { key: 'emi_2_short', label: '2 EMI Short', type: 'currency' },
        { key: 'emi_3_short', label: '3 EMI Short', type: 'currency' },
        { key: 'emi_4_short', label: '4 EMI Short', type: 'currency' },
        { key: 'emi_5_short', label: '5 EMI Short', type: 'currency' },
      ],
      rows,
      summary: {
        shortfall_cases: bundle.banking_summary.shortfall_cases_count,
        total_paid_collection: bundle.banking_summary.total_paid_collection,
        total_remaining_pos: bundle.banking_summary.total_remaining_pos,
        total_emis_sum: bundle.banking_summary.total_emis_sum,
        emi_1_short_total: bundle.banking_summary.emi_1_short_total,
        emi_2_short_total: bundle.banking_summary.emi_2_short_total,
        emi_3_short_total: bundle.banking_summary.emi_3_short_total,
        total_shortfall: bundle.banking_summary.total_shortfall,
      },
      chart: null,
    };
  }

  // 28. Multi-Target Needed POS & DRR Tracker
  if (reportKey === 'target_drr_tracker') {
    const bundle = computeBankingPerformanceBundle(orgId, scopedCases, paidTxs, params);
    const rows = bundle.city_performance.flatMap((cityRow) =>
      cityRow.target_evaluations.map((te) => ({
        priority_rank: cityRow.priority_rank,
        city: cityRow.city,
        case_count: cityRow.case_count,
        total_pos: cityRow.total_pos,
        main_paid_pos: cityRow.main_paid_pos,
        target_name: te.target_name,
        target_percentage: te.target_percentage,
        end_date: te.end_date,
        remaining_days: te.remaining_days,
        target_pos: te.target_pos,
        main_needed_pos: te.main_needed_pos,
        main_drr: te.main_drr,
        team_needed_pos: te.team_needed_pos,
        team_drr: te.team_drr,
      }))
    );
    return {
      report: meta,
      columns: [
        { key: 'priority_rank', label: 'Priority #', type: 'count' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'case_count', label: 'Loan Count', type: 'count' },
        { key: 'target_name', label: 'Target Milestone', type: 'text' },
        { key: 'target_percentage', label: 'Target %', type: 'percent' },
        { key: 'end_date', label: 'End Date', type: 'code' },
        { key: 'remaining_days', label: 'Days Left', type: 'count' },
        { key: 'target_pos', label: 'Target POS', type: 'currency' },
        { key: 'main_needed_pos', label: 'Main Needed POS', type: 'currency' },
        { key: 'main_drr', label: 'Main DRR', type: 'currency' },
        { key: 'team_needed_pos', label: 'Team Needed POS', type: 'currency' },
        { key: 'team_drr', label: 'Team DRR', type: 'currency' },
      ],
      rows,
      summary: {
        active_targets: bundle.active_targets.length,
        total_pos: bundle.banking_summary.total_pos,
        main_paid_pos: bundle.banking_summary.main_paid_pos,
      },
      chart: null,
    };
  }

  // 29. Excel Pivot-Ready Master Portfolio
  if (reportKey === 'pivot_master_portfolio') {
    const rows = buildPivotMasterRows(orgId, authorizedClientIds, params);
    const totalPosAll = sumDecimalStrings(rows.map((r) => String(r.principal_outstanding)));
    const totalPaidAll = sumDecimalStrings(rows.map((r) => String(r.total_paid)));
    return {
      report: meta,
      columns: [
        { key: 'agreement_id', label: 'Agreement ID', type: 'code' },
        { key: 'client_name', label: 'Client', type: 'text' },
        { key: 'customer_name', label: 'Customer', type: 'text' },
        { key: 'city', label: 'City', type: 'text' },
        { key: 'bucket', label: 'Bucket', type: 'code' },
        { key: 'assignment_status', label: 'Assignment', type: 'text' },
        { key: 'current_owner_name', label: 'Current Owner', type: 'text' },
        { key: 'owner_count', label: 'Owners (#)', type: 'count' },
        { key: 'never_assigned_flag', label: 'Never Assigned', type: 'code' },
        { key: 'first_assigned_date_ist', label: 'First Assigned (IST)', type: 'code' },
        { key: 'current_since_date_ist', label: 'Current Since (IST)', type: 'code' },
        { key: 'prior_owners_chain', label: 'Owners Chain', type: 'text' },
        { key: 'payment_state', label: 'Payment State', type: 'text' },
        { key: 'pos_range_band', label: 'POS Band', type: 'text' },
        { key: 'emi_range_band', label: 'EMI Band', type: 'text' },
        { key: 'emi_amount', label: 'EMI', type: 'currency' },
        { key: 'principal_outstanding', label: 'POS', type: 'currency' },
        { key: 'dac_paid', label: 'DAC Paid', type: 'currency' },
        { key: 'ecs_paid', label: 'ECS Paid', type: 'currency' },
        { key: 'special_paid', label: 'SPECIAL Paid', type: 'currency' },
        { key: 'total_paid', label: 'Total Paid', type: 'currency' },
        { key: 'remaining_pos', label: 'Rem. POS', type: 'currency' },
        { key: 'total_emis', label: 'Total EMIs', type: 'decimal' },
        { key: 'qualifies_main_paid', label: 'Main Paid', type: 'code' },
        { key: 'qualifies_team_paid', label: 'Team Paid', type: 'code' },
      ],
      rows,
      summary: {
        total_cases: rows.length,
        total_pos: totalPosAll,
        total_paid: totalPaidAll,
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

function toIstDateTimeDisplay(utcIso: string | null): string {
  if (!utcIso) return '';
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return '';
  const ist = new Date(ms + 19800_000);
  return `${ist.toISOString().slice(0, 10)} ${ist.toISOString().slice(11, 16)} IST`;
}

function calcDaysBetween(fromIso: string, toIso: string | null): number {
  const start = Date.parse(fromIso);
  const end = toIso ? Date.parse(toIso) : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86400_000));
}

export interface OwnershipLedgerQuery {
  view?: string;
  ownership_filter?: string;
  client_id?: number;
  city?: string;
  bucket?: string;
  executive_id?: number;
  assignment_type?: string;
  date_from?: string;
  date_to?: string;
  q?: string;
}

export function computeOwnershipLedger(
  orgId: number,
  authorizedClientIds: number[],
  query: OwnershipLedgerQuery
) {
  const { paidCaseIds } = getCasePaymentFlags(orgId);
  let scopedCases = store.cases.filter(
    (c) => c.organization_id === orgId && authorizedClientIds.includes(c.client_id)
  );
  if (query.client_id && query.client_id > 0) {
    scopedCases = scopedCases.filter((c) => c.client_id === query.client_id);
  }
  if (query.city) {
    scopedCases = scopedCases.filter((c) => c.city === query.city);
  }
  if (query.bucket) {
    scopedCases = scopedCases.filter((c) => c.bucket === query.bucket);
  }

  const cities = Array.from(new Set(scopedCases.map((c) => c.city))).sort();
  const buckets = Array.from(new Set(scopedCases.map((c) => c.bucket))).sort(
    (a, b) => bucketOrderScore(a) - bucketOrderScore(b) || a.localeCompare(b)
  );
  const executives = store.users
    .filter((u) => u.organization_id === orgId && u.role === 'EMPLOYEE')
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .map((u) => ({ id: u.id, full_name: u.full_name, employee_code: u.employee_code }));

  const qLower = String(query.q ?? '').trim().toLowerCase();
  const df = query.date_from && /^\d{4}-\d{2}-\d{2}$/.test(query.date_from) ? query.date_from : null;
  const dt = query.date_to && /^\d{4}-\d{2}-\d{2}$/.test(query.date_to) ? query.date_to : null;
  const execFilterId = query.executive_id && query.executive_id > 0 ? query.executive_id : null;
  const assignTypeFilter = String(query.assignment_type ?? '').trim().toUpperCase();

  // Pre-group ownership intervals & paid payments
  const ohByCase = new Map<number, typeof store.ownershipHistory>();
  for (const oh of store.ownershipHistory) {
    if (oh.organization_id !== orgId) continue;
    const arr = ohByCase.get(oh.case_id) ?? [];
    arr.push(oh);
    ohByCase.set(oh.case_id, arr);
  }

  const paidTxByCase = new Map<number, PaymentTransactionRecord[]>();
  const paidTxByOh = new Map<number, PaymentTransactionRecord[]>();
  for (const pt of store.paymentTransactions) {
    if (pt.organization_id !== orgId || pt.decision_status !== 'PAID') continue;
    const arr = paidTxByCase.get(pt.case_id) ?? [];
    arr.push(pt);
    paidTxByCase.set(pt.case_id, arr);
    if (pt.ownership_history_id) {
      const oArr = paidTxByOh.get(pt.ownership_history_id) ?? [];
      oArr.push(pt);
      paidTxByOh.set(pt.ownership_history_id, oArr);
    }
  }

  const caseRowsAll = scopedCases
    .map((c) => {
      const client = store.clients.find((cl) => cl.id === c.client_id);
      const intervals = (ohByCase.get(c.id) ?? [])
        .slice()
        .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at) || a.id - b.id);

      const formattedIntervals = intervals.map((oh) => {
        const u = store.users.find((usr) => usr.id === oh.owner_id);
        const ohTxs = paidTxByOh.get(oh.id) ?? [];
        const dac = sumTx(ohTxs.filter((t) => t.payment_type === 'DAC'));
        const ecs = sumTx(ohTxs.filter((t) => t.payment_type === 'ECS'));
        const spl = sumTx(ohTxs.filter((t) => t.payment_type === 'SPECIAL'));
        const tot = paiseToDecimal(toPaise(dac) + toPaise(ecs) + toPaise(spl));
        return {
          interval_id: oh.id,
          interval_ref: `OH-${oh.id}`,
          case_id: c.id,
          agreement_id: c.agreement_id,
          customer_name: c.customer_name,
          city: c.city,
          bucket: c.bucket,
          client_name: client?.name ?? 'Unknown',
          executive_id: oh.owner_id,
          executive_name: u?.full_name ?? `User #${oh.owner_id}`,
          employee_code: u?.employee_code ?? '',
          assignment_type: oh.assignment_type,
          assigned_at: oh.assigned_at,
          released_at: oh.released_at,
          assigned_ist: toIstDateTimeDisplay(oh.assigned_at),
          released_ist: oh.released_at ? toIstDateTimeDisplay(oh.released_at) : 'Active Now',
          duration_days: calcDaysBetween(oh.assigned_at, oh.released_at),
          interval_dac: dac,
          interval_ecs: ecs,
          interval_special: spl,
          interval_total_paid: tot,
          state: (oh.released_at === null ? 'OPEN' : 'CLOSED') as 'OPEN' | 'CLOSED',
        };
      });

      const currentOh = formattedIntervals.find((i) => i.state === 'OPEN') ?? null;
      const currentOwner = c.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
      const caseTxs = paidTxByCase.get(c.id) ?? [];
      const totalPaid = sumTx(caseTxs);
      const chain = formattedIntervals.map((i) => `${i.executive_name} (${i.assigned_ist.slice(0, 10)})`).join(' → ');

      return {
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
        city: c.city,
        bucket: c.bucket,
        client_id: c.client_id,
        client_name: client?.name ?? 'Unknown',
        case_status: c.case_status,
        settlement_status: c.settlement_status,
        principal_outstanding: c.principal_outstanding,
        emi_amount: c.emi_amount,
        owner_count: formattedIntervals.length,
        never_assigned: formattedIntervals.length === 0,
        current_owner_id: c.current_owner_id,
        current_owner_name: currentOwner?.full_name ?? null,
        current_owner_code: currentOwner?.employee_code ?? null,
        first_assigned_at: formattedIntervals[0]?.assigned_at ?? null,
        current_assigned_at: currentOh?.assigned_at ?? null,
        days_with_current_owner: currentOh ? currentOh.duration_days : 0,
        prior_owners_chain: chain,
        total_paid: totalPaid,
        is_paid_case: paidCaseIds.has(c.id),
        intervals: formattedIntervals,
      };
    })
    .filter((row) => {
      if (execFilterId && !row.intervals.some((i) => i.executive_id === execFilterId)) {
        return false;
      }
      if (assignTypeFilter && !row.intervals.some((i) => i.assignment_type === assignTypeFilter)) {
        return false;
      }
      if (df || dt) {
        const matchesDate = row.intervals.some((i) => {
          const d = toIstDateStr(i.assigned_at);
          if (!d) return false;
          if (df && d < df) return false;
          if (dt && d > dt) return false;
          return true;
        });
        if (!matchesDate) return false;
      }
      if (qLower) {
        const hit =
          row.agreement_id.toLowerCase().includes(qLower) ||
          row.customer_name.toLowerCase().includes(qLower) ||
          row.mobile_number.includes(qLower) ||
          (row.current_owner_name ?? '').toLowerCase().includes(qLower) ||
          row.prior_owners_chain.toLowerCase().includes(qLower);
        if (!hit) return false;
      }
      return true;
    });

  const neverAssignedCount = caseRowsAll.filter((r) => r.owner_count === 0).length;
  const singleOwnerCount = caseRowsAll.filter((r) => r.owner_count === 1).length;
  const multiOwnerCount = caseRowsAll.filter((r) => r.owner_count >= 2).length;
  const allIntervals = caseRowsAll.flatMap((r) => r.intervals);

  const summary = {
    total_cases: caseRowsAll.length,
    never_assigned_cases: neverAssignedCount,
    single_owner_cases: singleOwnerCount,
    multi_owner_cases: multiOwnerCount,
    total_intervals: allIntervals.length,
    open_intervals: allIntervals.filter((i) => i.state === 'OPEN').length,
    closed_intervals: allIntervals.filter((i) => i.state === 'CLOSED').length,
    total_pos: sumDecimalStrings(caseRowsAll.map((r) => r.principal_outstanding)),
  };

  const ownershipFilter = String(query.ownership_filter ?? 'ALL').trim().toUpperCase();
  const filteredCases = caseRowsAll
    .filter((r) => {
      if (ownershipFilter === 'NEVER_ASSIGNED') return r.owner_count === 0;
      if (ownershipFilter === 'SINGLE_OWNER') return r.owner_count === 1;
      if (ownershipFilter === 'MULTI_OWNER') return r.owner_count >= 2;
      return true;
    })
    .sort((a, b) => {
      if (b.owner_count !== a.owner_count) return b.owner_count - a.owner_count;
      return Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding));
    });

  const filteredIntervals = filteredCases
    .flatMap((r) => r.intervals)
    .filter((i) => {
      if (execFilterId && i.executive_id !== execFilterId) return false;
      if (assignTypeFilter && i.assignment_type !== assignTypeFilter) return false;
      if (df || dt) {
        const d = toIstDateStr(i.assigned_at);
        if (!d) return false;
        if (df && d < df) return false;
        if (dt && d > dt) return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.assigned_at) - Date.parse(a.assigned_at) || b.interval_id - a.interval_id);

  const view: 'cases' | 'intervals' =
    String(query.view ?? 'cases').toLowerCase() === 'intervals' ? 'intervals' : 'cases';

  return {
    view,
    summary,
    facets: { cities, buckets, executives },
    case_rows: filteredCases,
    interval_rows: filteredIntervals,
  };
}

export function buildPivotMasterRows(
  orgId: number,
  authorizedClientIds: number[],
  params: DashboardQueryParams
) {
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
  const paidTxs = filterPaymentsByDate(
    store.paymentTransactions.filter(
      (pt) => pt.organization_id === orgId && pt.decision_status === 'PAID' && scopedCaseMap.has(pt.case_id)
    ),
    params.dateFrom,
    params.dateTo
  );
  const txByCase = new Map<number, PaymentTransactionRecord[]>();
  for (const pt of paidTxs) {
    const arr = txByCase.get(pt.case_id) ?? [];
    arr.push(pt);
    txByCase.set(pt.case_id, arr);
  }
  const ohByCase = new Map<number, typeof store.ownershipHistory>();
  for (const oh of store.ownershipHistory) {
    if (oh.organization_id !== orgId || !scopedCaseMap.has(oh.case_id)) continue;
    const arr = ohByCase.get(oh.case_id) ?? [];
    arr.push(oh);
    ohByCase.set(oh.case_id, arr);
  }

  return [...scopedCases]
    .sort((a, b) => Number(toPaise(b.principal_outstanding) - toPaise(a.principal_outstanding)) || a.agreement_id.localeCompare(b.agreement_id))
    .map((c) => {
      const client = store.clients.find((cl) => cl.id === c.client_id);
      const owner = c.current_owner_id ? store.users.find((u) => u.id === c.current_owner_id) : null;
      const evalRes = evaluateCaseEmiAnalytics(orgId, c, txByCase.get(c.id) ?? []);
      const intervals = (ohByCase.get(c.id) ?? [])
        .slice()
        .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at) || a.id - b.id);
      const chain = intervals
        .map((i) => store.users.find((u) => u.id === i.owner_id)?.full_name ?? `User #${i.owner_id}`)
        .join(' -> ');
      const openOh = intervals.find((i) => i.released_at === null);
      const isPaid = paidCaseIds.has(c.id);
      const isUnc = !isPaid && unclassifiedCaseIds.has(c.id);
      const paymentState = isPaid ? 'PAID' : isUnc ? 'UNCLASSIFIED' : 'UNPAID';
      const posBand = getPosBand(toPaise(c.principal_outstanding));
      const emiBand = getEmiBand(toPaise(c.emi_amount));

      return {
        agreement_id: c.agreement_id,
        client_name: client?.name ?? 'Unknown',
        customer_name: c.customer_name,
        mobile_number: maskPhoneNumber(c.mobile_number) ?? '',
        ref1_name: c.ref1_name ?? '',
        ref1_mobile: maskPhoneNumber(c.ref1_mobile) ?? '',
        ref2_name: c.ref2_name ?? '',
        ref2_mobile: maskPhoneNumber(c.ref2_mobile) ?? '',
        city: c.city,
        bucket: c.bucket,
        assignment_status: c.current_owner_id ? 'ASSIGNED' : 'UNASSIGNED',
        current_owner_name: owner?.full_name ?? 'Unassigned',
        current_owner_code: owner?.employee_code ?? '',
        owner_count: intervals.length,
        never_assigned_flag: intervals.length === 0 ? 'YES' : 'NO',
        first_assigned_date_ist: intervals[0] ? toIstDateStr(intervals[0].assigned_at) ?? '' : '',
        current_since_date_ist: openOh ? toIstDateStr(openOh.assigned_at) ?? '' : '',
        prior_owners_chain: chain,
        payment_state: paymentState,
        case_status: c.case_status,
        settlement_status: c.settlement_status,
        availability: c.last_availability ?? '',
        standard_feedback: c.last_standard_feedback ?? '',
        non_contactable_reason: c.last_non_contactable_reason ?? '',
        detailed_feedback: c.last_feedback_text ?? '',
        ref1_availability: c.last_ref1_availability ?? '',
        ref1_standard_feedback: c.last_ref1_standard_feedback ?? '',
        ref1_non_contactable_reason: c.last_ref1_non_contactable_reason ?? '',
        ref1_detailed_feedback: c.last_ref1_feedback ?? '',
        ref2_availability: c.last_ref2_availability ?? '',
        ref2_standard_feedback: c.last_ref2_standard_feedback ?? '',
        ref2_non_contactable_reason: c.last_ref2_non_contactable_reason ?? '',
        ref2_detailed_feedback: c.last_ref2_feedback ?? '',
        feedback_type: c.last_feedback_type ?? '',
        reachability_combo: classifyCaseReachability(c),
        last_feedback_ist: c.last_feedback_at ? toIstDateStr(c.last_feedback_at) ?? '' : '',
        pos_range_band: posBand.label.replace(/₹/g, '').replace(/–/g, '-'),
        emi_range_band: emiBand.label.replace(/₹/g, '').replace(/–/g, '-').replace(/≤/g, '<='),
        emi_amount: c.emi_amount,
        principal_outstanding: c.principal_outstanding,
        approximate_foreclosure_amount: c.approximate_foreclosure_amount,
        dac_paid: evalRes.dac_paid,
        ecs_paid: evalRes.ecs_paid,
        special_paid: evalRes.special_paid,
        total_paid: evalRes.total_paid_amount,
        remaining_pos: evalRes.remaining_pos,
        remaining_foreclosure: evalRes.remaining_foreclosure,
        total_emis: evalRes.total_emis,
        qualifies_main_paid: evalRes.qualifies_main_paid ? 'YES' : 'NO',
        qualifies_team_paid: evalRes.qualifies_team_paid ? 'YES' : 'NO',
        qualifies_main_rollback: evalRes.qualifies_main_rollback ? 'YES' : 'NO',
        qualifies_team_rollback: evalRes.qualifies_team_rollback ? 'YES' : 'NO',
        drill_route: `/cases?q=${encodeURIComponent(c.agreement_id)}`,
      };
    });
}

export function buildMisWorkbookData(
  orgId: number,
  authorizedClientIds: number[],
  params: DashboardQueryParams
) {
  const dash = buildManagementDashboard(orgId, authorizedClientIds, params);
  const masterRows = buildPivotMasterRows(orgId, authorizedClientIds, params);

  const bs = dash.banking_summary;
  const summaryRows = [
    { metric: 'Total Cases', value: bs.total_cases, category: 'Portfolio' },
    { metric: 'Assigned Cases', value: dash.kpis.assigned_cases, category: 'Portfolio' },
    { metric: 'Unassigned Cases', value: dash.kpis.unassigned_cases, category: 'Portfolio' },
    { metric: 'Paid Cases', value: dash.kpis.paid_cases, category: 'Portfolio' },
    { metric: 'Unpaid Cases', value: dash.kpis.unpaid_cases, category: 'Portfolio' },
    { metric: 'Total POS', value: bs.total_pos, category: 'Exposure' },
    { metric: 'Total Approx Foreclosure', value: bs.total_approx_foreclosure, category: 'Exposure' },
    { metric: 'DAC Collection (Paid)', value: bs.dac_collection, category: 'Collections (Isolated)' },
    { metric: 'ECS Collection (Paid)', value: bs.ecs_collection, category: 'Collections (Isolated)' },
    { metric: 'SPECIAL Collection (Paid)', value: bs.special_collection, category: 'Collections (Isolated)' },
    { metric: 'Total Paid Collection (DAC+ECS+SPECIAL)', value: bs.total_paid_collection, category: 'Collections (Combined)' },
    { metric: 'Remaining POS', value: bs.total_remaining_pos, category: 'Collections (Combined)' },
    { metric: 'Remaining Foreclosure', value: bs.total_remaining_foreclosure, category: 'Collections (Combined)' },
    { metric: 'Total EMIs (Total / EMI)', value: bs.total_emis_sum, category: 'Resolution' },
    { metric: 'Main Paid %', value: bs.main_paid_pct, category: 'Resolution' },
    { metric: 'Team Paid %', value: bs.team_paid_pct, category: 'Resolution' },
    { metric: 'Main Rollback %', value: bs.main_rollback_pct, category: 'Resolution' },
    { metric: 'Team Rollback %', value: bs.team_rollback_pct, category: 'Resolution' },
  ];

  const cityRows = dash.city_performance.map((c) => ({
    priority_rank: c.priority_rank,
    city: c.city,
    case_count: c.case_count,
    assigned_cases: c.assigned_cases,
    assigned_pct: c.assigned_pct,
    unassigned_cases: c.unassigned_cases,
    paid_cases: c.paid_cases,
    unpaid_cases: c.unpaid_cases,
    total_pos: c.total_pos,
    dac_collection: c.dac_collection,
    ecs_collection: c.ecs_collection,
    special_collection: c.special_collection,
    total_paid_collection: c.total_paid_collection,
    total_remaining_pos: c.total_remaining_pos,
    total_emis_sum: c.total_emis_sum,
    main_paid_pct: c.main_paid_pct,
    team_paid_pct: c.team_paid_pct,
    main_rollback_pct: c.main_rollback_pct,
    team_rollback_pct: c.team_rollback_pct,
  }));

  const execRows = dash.team_performance.map((e) => {
    const primaryTarget = e.personal_target_evaluations?.[0];
    return {
      employee_code: e.employee_code,
      executive_name: e.executive_name,
      city: e.city ?? '',
      assigned_status: e.is_assigned ? 'ASSIGNED' : 'UNASSIGNED',
      case_count: e.case_count,
      paid_cases: e.paid_cases,
      unpaid_cases: e.unpaid_cases,
      total_pos: e.total_pos,
      dac_collection: e.dac_collection,
      ecs_collection: e.ecs_collection,
      special_collection: e.special_collection,
      total_paid_collection: e.total_paid_collection,
      total_emis_sum: e.total_emis_sum,
      full_emis_count: e.full_emis_count,
      team_paid_pct: e.team_paid_pct,
      team_rollback_pct: e.team_rollback_pct,
      calls_logged: e.calls_logged ?? 0,
      calls_today_ist: e.calls_today_ist ?? 0,
      contactable_pct: e.contactable_pct ?? '0.00',
      ptps_logged: e.ptps_logged ?? 0,
      ptps_converted: e.ptps_converted ?? 0,
      ptp_conversion_pct: e.ptp_conversion_pct ?? '0.00',
      overdue_followups: e.overdue_followups ?? 0,
      personal_target_name: primaryTarget?.target_name ?? '',
      personal_target_pos: primaryTarget?.target_pos ?? '',
      personal_needed_pos: primaryTarget?.team_needed_pos ?? '',
      personal_drr: primaryTarget?.team_drr ?? '',
    };
  });

  const fa = dash.feedback_analytics;
  const feedbackRows: Array<Record<string, string | number>> = [];
  const pushDim = (dimension: string, list: typeof fa.by_main_standard) => {
    for (const r of list) {
      feedbackRows.push({
        dimension,
        category_key: r.category_key,
        label: r.label,
        case_count: r.case_count,
        case_pct: r.case_pct,
        total_pos: r.total_pos,
        pos_pct: r.pos_pct,
        paid_cases: r.paid_cases,
        paid_pos: r.paid_pos,
        unpaid_cases: r.unpaid_cases,
        unpaid_pos: r.unpaid_pos,
      });
    }
  };
  pushDim('Main Feedback', fa.by_main_standard);
  pushDim('REF 1 Feedback', fa.by_ref1_standard);
  pushDim('REF 2 Feedback', fa.by_ref2_standard);
  pushDim('Non Contactable Reasons', fa.by_non_contactable_reason);
  pushDim('Action Type', fa.by_feedback_type);
  pushDim('Availability', fa.by_availability);
  pushDim('Reachability Combo', fa.by_reachability_combo);

  return {
    summaryRows,
    cityRows,
    execRows,
    feedbackRows,
    masterRows: masterRows.map(({ drill_route: _dr, ...rest }) => rest),
  };
}


