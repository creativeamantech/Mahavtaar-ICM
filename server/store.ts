import crypto from 'node:crypto';

export type RoleCode = 'MANAGEMENT' | 'EMPLOYEE';
export type RecordStatus = 'ACTIVE' | 'INACTIVE';
export type ThemePref = 'light' | 'dark' | 'system';

export type CaseStatus =
  | 'UNASSIGNED'
  | 'ACTIVE'
  | 'RELEASE_REQUESTED'
  | 'READY_TO_ASSIGN'
  | 'ALREADY_PAID'
  | 'ROLLBACK_ASSIGNED'
  | 'ROLLBACK_CLOSED'
  | 'RESTRICTED';

export type SettlementStatus =
  | 'UNSETTLED'
  | 'PARTIAL_PAID'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED_SETTLED';

export type AssignmentType =
  | 'INITIAL_ASSIGN'
  | 'MANUAL_ASSIGN'
  | 'SMART_ALLOCATION'
  | 'BULK_EXCEL'
  | 'BULK_PASTE'
  | 'SHUFFLE_REDISTRIBUTION'
  | 'TRANSFER_ACCEPTED'
  | 'MANAGEMENT_REASSIGN'
  | 'ROLLBACK_ASSIGN';

export interface OrganizationRecord {
  id: number;
  name: string;
  code: string;
  brand_color: string;
  is_demo: boolean;
  status: 'ACTIVE' | 'SUSPENDED';
  created_at: string;
}

export interface ClientRecord {
  id: number;
  organization_id: number;
  name: string;
  code: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  status: RecordStatus;
  transfer_requires_management_approval: boolean;
  confirm_word_case_threshold: number;
  created_at: string;
  updated_at: string;
}

export interface UserRecord {
  id: number;
  organization_id: number;
  role: RoleCode;
  employee_code: string;
  full_name: string;
  email: string;
  mobile_number: string;
  city: string | null;
  password_hash: string;
  status: RecordStatus;
  is_demo: boolean;
  theme_preference: ThemePref;
  max_active_cases: number;
  max_active_pos: string;
  allocation_weight: string;
  authorized_client_ids: number[];
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaseRecord {
  id: number;
  organization_id: number;
  client_id: number;
  agreement_id: string;
  customer_name: string;
  mobile_number: string;
  city: string;
  bucket: string;
  emi_amount: string;
  principal_outstanding: string;
  approximate_foreclosure_amount: string;
  current_owner_id: number | null;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  last_feedback_text: string | null;
  last_feedback_at: string | null;
  import_batch_id: number | null;
  row_version: number;
  created_at: string;
  updated_at: string;
}

export interface OwnershipInterval {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  owner_id: number;
  assigned_at: string;
  released_at: string | null;
  assignment_type: AssignmentType;
  assigned_by: number;
  assignment_batch_id: number | null;
  transfer_reference: number | null;
  release_reference: number | null;
}

export interface AttributeHistoryRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  import_batch_id: number | null;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  changed_by: number;
  effective_from: string;
}

export interface CaseFeedbackRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  user_id: number;
  contact_status: string;
  feedback_code: string;
  remarks: string;
  next_follow_up_at: string | null;
  created_at: string;
}

export interface CaseNoteRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  user_id: number;
  visibility: 'ALL_AUTHORIZED' | 'MANAGEMENT_ONLY';
  note_text: string;
  created_at: string;
}

export interface ImportBatchRecord {
  id: number;
  organization_id: number;
  client_id: number;
  import_type: 'MASTER_ALLOCATION' | 'PAYMENT';
  original_filename: string;
  file_hash: string;
  duplicate_override_reason: string | null;
  status:
    | 'UPLOADED'
    | 'MAPPED'
    | 'VALIDATED'
    | 'PREVIEWED'
    | 'CONFIRMED'
    | 'PROCESSING'
    | 'COMPLETED'
    | 'COMPLETED_WITH_ERRORS'
    | 'FAILED'
    | 'CANCELLED';
  column_mapping: Record<string, string>;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  duplicate_rows: number;
  new_cases_count: number;
  updated_cases_count: number;
  skipped_unchanged_count: number;
  uploaded_by: number;
  confirmed_by: number | null;
  confirmed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface ImportRowRecord {
  id: number;
  batch_id: number;
  row_number: number;
  agreement_id: string | null;
  row_hash: string | null;
  action_type: 'INSERT' | 'UPDATE' | 'SKIP_UNCHANGED' | 'DUPLICATE' | 'ERROR';
  raw_json: Record<string, string>;
  diff_json: Record<string, { old: string; new: string }> | null;
}

export interface ImportErrorRecord {
  id: number;
  batch_id: number;
  row_number: number;
  agreement_id: string | null;
  field_name: string | null;
  error_code: string;
  error_message: string;
  raw_row_json: Record<string, string>;
}

export interface SavedViewRecord {
  id: number;
  organization_id: number;
  user_id: number;
  entity_type: string;
  name: string;
  is_shared: boolean;
  config: Record<string, string>;
  created_at: string;
}

export interface SessionRecord {
  id: number;
  user_id: number;
  organization_id: number;
  token_hash: string;
  csrf_token: string;
  expires_at: number;
  revoked_at: number | null;
}

export interface AuditRecord {
  id: number;
  organization_id: number;
  client_id: number | null;
  user_id: number | null;
  role_code: RoleCode | 'SYSTEM';
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_json: unknown;
  after_json: unknown;
  request_id: string;
  created_at: string;
}

export interface IdempotencyRecord {
  request_hash: string;
  response_status: number;
  response_body: unknown;
  expires_at: number;
}

export type AllocationMethodCode =
  | 'EQUAL'
  | 'ROUND_ROBIN'
  | 'ABC_RATIO'
  | 'LOWER_MIDDLE_UPPER'
  | 'POS_BALANCED'
  | 'WEIGHTED'
  | 'RANDOM_SHUFFLE'
  | 'BUCKET_WISE'
  | 'CITY_WISE'
  | 'CAPACITY_BASED'
  | 'CUSTOM'
  | 'HYBRID';

export interface AllocationBatchRecord {
  id: number;
  organization_id: number;
  client_id: number | null;
  strategy_id: number | null;
  source_mode: 'ENGINE' | 'BULK_UPLOAD' | 'BULK_PASTE' | 'MANUAL';
  method_code: AllocationMethodCode | 'BULK_DIRECT';
  original_filename: string | null;
  status: 'DRAFT' | 'PREVIEWED' | 'CONFIRMED' | 'EXECUTING' | 'COMMITTED' | 'FAILED' | 'INVALIDATED';
  config_json: Record<string, unknown>;
  filters_json: Record<string, unknown> | null;
  seed_hex: string | null;
  preview_token: string | null;
  case_versions_json: Record<string, number>;
  total_selected_cases: number;
  total_selected_pos: string;
  allocated_cases_count: number;
  allocated_pos: string;
  unallocated_cases_count: number;
  invalid_rows_count: number;
  override_capacity_violations: boolean;
  allow_reassign_existing: boolean;
  imbalance_spread_pos: string;
  imbalance_cv_pct: number;
  created_by: number;
  committed_by: number | null;
  previewed_at: string | null;
  committed_at: string | null;
  created_at: string;
}

export interface AllocationExecutiveSnapshot {
  user_id: number;
  full_name: string;
  employee_code: string;
  city: string | null;
  current_cases: number;
  new_cases: number;
  projected_cases: number;
  max_cases: number;
  current_pos: string;
  new_pos: string;
  projected_pos: string;
  max_pos: string;
  capacity_violated: boolean;
}

export interface AllocationPreviewRow {
  batch_id: number;
  sequence_order: number;
  case_id: number;
  agreement_id: string;
  customer_name: string;
  client_id: number;
  client_name: string;
  executive_id: number;
  executive_name: string;
  executive_code: string;
  previous_owner_id: number | null;
  group_label: string | null;
  bucket: string;
  city: string;
  principal_outstanding: string;
  case_row_version: number;
}

export interface AllocationBatchItemError {
  row_number: number;
  agreement_id: string;
  executive_identifier: string;
  error_code: string;
  error_message: string;
}

export interface AllocationStrategyRecord {
  id: number;
  organization_id: number;
  name: string;
  description: string | null;
  method_code: AllocationMethodCode;
  config: Record<string, unknown>;
  filters: Record<string, unknown> | null;
  is_shared: boolean;
  is_demo: boolean;
  created_by: number;
  created_at: string;
}

export interface AllocationAuditRecord {
  id: number;
  batch_id: number;
  organization_id: number;
  client_id: number | null;
  operator_id: number;
  action: string;
  method_code: string;
  source_mode: string;
  summary_json: Record<string, unknown>;
  request_id: string;
  created_at: string;
}

export type ReleaseRequestStatus =
  | 'PENDING'
  | 'NEEDS_CLARIFICATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN';

export interface ReleaseReasonRecord {
  id: number;
  organization_id: number;
  label: string;
  is_system_default: boolean;
  is_active: boolean;
  created_by: number | null;
  created_at: string;
}

export interface ReleaseRequestRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  requested_by: number;
  current_owner_id: number;
  release_reason_id: number | null;
  reason_text: string;
  remarks: string;
  last_action_feedback: string;
  status: ReleaseRequestStatus;
  clarification_message: string | null;
  clarification_reply: string | null;
  decision_by: number | null;
  decision_reason: string | null;
  submitted_at: string;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReleaseRequestEventRecord {
  id: number;
  release_request_id: number;
  organization_id: number;
  actor_id: number;
  event_type:
    | 'SUBMITTED'
    | 'CLARIFICATION_REQUESTED'
    | 'CLARIFICATION_REPLIED'
    | 'APPROVED'
    | 'REJECTED'
    | 'WITHDRAWN';
  message: string | null;
  created_at: string;
}

export type TransferRequestStatus =
  | 'PENDING_RECIPIENT'
  | 'PENDING_MANAGEMENT'
  | 'ACCEPTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export interface TransferRequestRecord {
  id: number;
  organization_id: number;
  requesting_user_id: number;
  receiving_user_id: number;
  reason: string;
  status: TransferRequestStatus;
  requires_management_approval: boolean;
  recipient_decision_reason: string | null;
  recipient_decided_at: string | null;
  management_decision_by: number | null;
  management_decision_reason: string | null;
  management_decided_at: string | null;
  final_ownership_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TransferRequestItemRecord {
  id: number;
  transfer_request_id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  case_row_version: number;
  item_status: 'PENDING' | 'TRANSFERRED' | 'FAILED_INELIGIBLE' | 'CANCELLED';
  ineligible_reason: string | null;
  created_at: string;
}

// Phase 5: Payments, Timestamp Attribution, Reversals & Explicit Settlement
export type PaymentType = 'DAC' | 'ECS' | 'SPECIAL';
export type PaymentDecisionStatus = 'PENDING_REVIEW' | 'PAID' | 'UNPAID' | 'REVERSED';
export type AttributionStatus =
  | 'ATTRIBUTED'
  | 'ATTRIBUTED_ROLLBACK'
  | 'ALREADY_PAID_NO_OWNER'
  | 'EXCEPTION_NO_OWNER'
  | 'EXCEPTION_AMBIGUOUS'
  | 'EXCEPTION_NO_TIMESTAMP'
  | 'MANUAL_RESOLVED';

export interface PaymentUploadBatchRecord {
  id: number;
  organization_id: number;
  client_id: number;
  original_filename: string;
  file_hash: string;
  duplicate_override_reason: string | null;
  status:
    | 'UPLOADED'
    | 'MAPPED'
    | 'VALIDATED'
    | 'PREVIEWED'
    | 'CONFIRMED'
    | 'PROCESSING'
    | 'COMPLETED'
    | 'COMPLETED_WITH_ERRORS'
    | 'FAILED'
    | 'CANCELLED';
  column_mapping: Record<string, string>;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  duplicate_rows: number;
  attributed_rows: number;
  exception_rows: number;
  total_amount: string;
  uploaded_by: number;
  confirmed_by: number | null;
  confirmed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface PaymentImportRowRecord {
  id: number;
  batch_id: number;
  row_number: number;
  agreement_id: string | null;
  case_id: number | null;
  source_reference: string | null;
  payment_type: PaymentType | null;
  amount: string | null;
  raw_decision: string | null;
  raw_payment_date: string;
  raw_payment_time: string;
  raw_timestamp_string: string;
  payment_ts: string | null;
  attribution_status: AttributionStatus | null;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
  is_rollback_payment: boolean;
  rollback_case_id: number | null;
  payment_idempotency_key: string | null;
  action_type: 'IMPORT' | 'DUPLICATE' | 'ERROR';
  raw_json: Record<string, string>;
}

export interface PaymentImportErrorRecord {
  id: number;
  batch_id: number;
  row_number: number;
  agreement_id: string | null;
  source_reference: string | null;
  field_name: string | null;
  error_code: string;
  error_message: string;
  raw_row_json: Record<string, string>;
}

export interface PaymentTransactionRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  upload_batch_id: number | null;
  transaction_code: string;
  source_reference: string;
  payment_idempotency_key: string;
  amount: string;
  payment_type: PaymentType;
  raw_payment_date: string;
  raw_payment_time: string | null;
  raw_timestamp_string: string;
  payment_ts: string | null;
  decision_status: PaymentDecisionStatus;
  decision_by: number | null;
  decision_at: string | null;
  decision_reason: string | null;
  attribution_status: AttributionStatus;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
  is_rollback_payment: boolean;
  rollback_case_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentAttributionRecord {
  id: number;
  organization_id: number;
  payment_transaction_id: number;
  case_id: number;
  previous_owner_id: number | null;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
  attribution_status: AttributionStatus;
  resolution_reason: string | null;
  is_active: boolean;
  attributed_by: number | null;
  attributed_at: string;
}

export interface PaymentDecisionRecord {
  id: number;
  organization_id: number;
  payment_transaction_id: number;
  previous_decision: PaymentDecisionStatus | null;
  new_decision: PaymentDecisionStatus;
  reason: string | null;
  decided_by: number;
  decided_at: string;
}

export interface PaymentReversalRecord {
  id: number;
  organization_id: number;
  client_id: number;
  payment_transaction_id: number;
  case_id: number;
  reversal_reference: string;
  reversal_amount: string;
  reason: string;
  reversed_by: number;
  reversed_at: string;
}

export interface CaseSettlementRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  confirmed_paid_total: string;
  foreclosure_amount: string;
  settlement_amount: string;
  settlement_notes: string;
  confirmed_by: number;
  confirmed_at: string;
  is_active: boolean;
}

// Phase 6: Rollback Management
export type RollbackStatus =
  | 'ROLLBACK_ASSIGNED'
  | 'IN_PROGRESS'
  | 'ESCALATED'
  | 'ROLLBACK_CLOSED';

export type RollbackClosureOutcome =
  | 'RECOVERED'
  | 'VALIDATED_NO_RECOVERY'
  | 'REVERSAL_TRIGGERED'
  | 'CLOSED_OTHER';

export interface RollbackCaseRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  cycle_no: number;
  rollback_code: string;
  original_owner_id: number | null;
  original_ownership_history_id: number | null;
  original_payment_transaction_id: number | null;
  original_payment_amount: string;
  original_payment_type: PaymentType;
  original_credit_snapshot_json: Record<string, unknown>;
  rollback_status: RollbackStatus;
  current_rollback_executive_id: number | null;
  rollback_assigned_at: string;
  rollback_closed_at: string | null;
  rollback_remarks: string;
  closure_outcome: RollbackClosureOutcome | null;
  closure_notes: string | null;
  assigned_by: number;
  closed_by: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface RollbackAssignmentRecord {
  id: number;
  organization_id: number;
  client_id: number;
  rollback_case_id: number;
  case_id: number;
  rollback_executive_id: number;
  assigned_by: number;
  assigned_at: string;
  released_at: string | null;
  remarks: string;
  is_active: boolean;
}

export interface RollbackHistoryRecord {
  id: number;
  organization_id: number;
  client_id: number;
  rollback_case_id: number;
  case_id: number;
  event_type:
    | 'ROLLBACK_ASSIGNED'
    | 'ROLLBACK_REASSIGNED'
    | 'STATUS_UPDATED'
    | 'REMARK_ADDED'
    | 'REVERSAL_LINKED'
    | 'ROLLBACK_CLOSED';
  from_status: string | null;
  to_status: string;
  actor_id: number;
  remarks: string;
  metadata_json: Record<string, unknown> | null;
  created_at: string;
}

export interface CaseStatusHistoryRecord {
  id: number;
  organization_id: number;
  case_id: number;
  from_status: CaseStatus | null;
  to_status: CaseStatus;
  changed_by: number;
  source_event: string;
  remarks: string | null;
  created_at: string;
}

export interface NotificationRecord {
  id: number;
  organization_id: number;
  user_id: number;
  type: string;
  title: string;
  message: string;
  entity_type: string | null;
  entity_id: string | null;
  route: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Helpers: Password & Exact Decimal Addition (Paise BigInt)
// ---------------------------------------------------------------------------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function toDecimalString(val: string | number): string {
  const num = Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(num) ? num.toFixed(2) : '0.00';
}

export function sumDecimalStrings(values: string[]): string {
  let total = 0n;
  for (const val of values) {
    const clean = (val || '0').trim();
    const neg = clean.startsWith('-');
    const abs = neg ? clean.slice(1) : clean;
    const [whole, frac = ''] = abs.split('.');
    const paise = BigInt(whole || '0') * 100n + BigInt((frac + '00').slice(0, 2));
    total += neg ? -paise : paise;
  }
  const neg = total < 0n;
  const absTotal = neg ? -total : total;
  const w = absTotal / 100n;
  const f = (absTotal % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${w.toString()}.${f}`;
}

// ---------------------------------------------------------------------------
// Store State & Deterministic Demo Seed (Fixed Seed)
// ---------------------------------------------------------------------------
const nowIso = () => new Date().toISOString();
const demoSeedToken = crypto.randomBytes(24).toString('hex');

export const store = {
  nextOrgId: 2,
  nextClientId: 4,
  nextUserId: 10,
  nextCaseId: 1,
  nextOwnershipId: 1,
  nextAttrHistoryId: 1,
  nextFeedbackId: 1,
  nextNoteId: 1,
  nextImportBatchId: 1,
  nextImportRowId: 1,
  nextImportErrorId: 1,
  nextSavedViewId: 1,
  nextAllocationBatchId: 1,
  nextAllocationStrategyId: 5,
  nextAllocationAuditId: 1,
  nextReleaseReasonId: 1,
  nextReleaseRequestId: 1000,
  nextReleaseEventId: 1,
  nextTransferRequestId: 1,
  nextTransferItemId: 1,
  nextPaymentBatchId: 1,
  nextPaymentImportRowId: 1,
  nextPaymentImportErrorId: 1,
  nextPaymentTxId: 1,
  nextPaymentAttributionId: 1,
  nextPaymentDecisionId: 1,
  nextPaymentReversalId: 1,
  nextSettlementId: 1,
  nextRollbackCaseId: 1,
  nextRollbackAssignmentId: 1,
  nextRollbackHistoryId: 1,
  nextCaseStatusHistoryId: 1,
  nextNotificationId: 1,
  nextSessionId: 1,
  nextAuditId: 1,

  organizations: [
    {
      id: 1,
      name: 'Mahavtaar Demo Enterprises',
      code: 'MAHAVTAAR_DEMO',
      brand_color: '#3730A3',
      is_demo: true,
      status: 'ACTIVE',
      created_at: nowIso(),
    },
  ] as OrganizationRecord[],

  clients: [
    {
      id: 1,
      organization_id: 1,
      name: 'Demo Bank A',
      code: 'DEMO_BANK_A',
      contact_name: 'Suresh Kulkarni',
      contact_email: 'operations@demobanka.example',
      contact_phone: '9820011001',
      status: 'ACTIVE',
      transfer_requires_management_approval: false,
      confirm_word_case_threshold: 100,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 2,
      organization_id: 1,
      name: 'Demo Finance B',
      code: 'DEMO_FIN_B',
      contact_name: 'Meera Deshmukh',
      contact_email: 'collections@demofinb.example',
      contact_phone: '9820011002',
      status: 'ACTIVE',
      transfer_requires_management_approval: false,
      confirm_word_case_threshold: 100,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 3,
      organization_id: 1,
      name: 'Demo NBFC C',
      code: 'DEMO_NBFC_C',
      contact_name: 'Rakesh Tiwari',
      contact_email: 'recovery@demonbfcc.example',
      contact_phone: '9820011003',
      status: 'ACTIVE',
      transfer_requires_management_approval: true,
      confirm_word_case_threshold: 100,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
  ] as ClientRecord[],

  users: [
    {
      id: 1,
      organization_id: 1,
      role: 'MANAGEMENT',
      employee_code: 'MGT-DEMO-01',
      full_name: 'Aman Sharma',
      email: 'aman.manager@mahavtaar-demo.example',
      mobile_number: '9893010001',
      city: 'Indore',
      password_hash: hashPassword(demoSeedToken),
      status: 'ACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 100,
      max_active_pos: '50000000.00',
      allocation_weight: '1.0000',
      authorized_client_ids: [1, 2, 3],
      last_login_at: nowIso(),
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 2,
      organization_id: 1,
      role: 'EMPLOYEE',
      employee_code: 'EMP-DEMO-01',
      full_name: 'Rahul Verma',
      email: 'rahul.verma@mahavtaar-demo.example',
      mobile_number: '9893010002',
      city: 'Indore',
      password_hash: hashPassword(demoSeedToken),
      status: 'ACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 45,
      max_active_pos: '15000000.00',
      allocation_weight: '1.0000',
      authorized_client_ids: [1, 2],
      last_login_at: nowIso(),
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 3,
      organization_id: 1,
      role: 'EMPLOYEE',
      employee_code: 'EMP-DEMO-02',
      full_name: 'Priya Nair',
      email: 'priya.nair@mahavtaar-demo.example',
      mobile_number: '9893010003',
      city: 'Bhopal',
      password_hash: hashPassword(demoSeedToken),
      status: 'ACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 45,
      max_active_pos: '15000000.00',
      allocation_weight: '1.2500',
      authorized_client_ids: [1, 3],
      last_login_at: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 4,
      organization_id: 1,
      role: 'EMPLOYEE',
      employee_code: 'EMP-DEMO-03',
      full_name: 'Amit Joshi',
      email: 'amit.joshi@mahavtaar-demo.example',
      mobile_number: '9893010004',
      city: 'Surat',
      password_hash: hashPassword(demoSeedToken),
      status: 'ACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 40,
      max_active_pos: '12000000.00',
      allocation_weight: '1.5000',
      authorized_client_ids: [1, 2, 3],
      last_login_at: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 5,
      organization_id: 1,
      role: 'EMPLOYEE',
      employee_code: 'EMP-DEMO-04',
      full_name: 'Sneha Patel',
      email: 'sneha.patel@mahavtaar-demo.example',
      mobile_number: '9893010005',
      city: 'Anand',
      password_hash: hashPassword(demoSeedToken),
      status: 'ACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 40,
      max_active_pos: '12000000.00',
      allocation_weight: '1.0000',
      authorized_client_ids: [2, 3],
      last_login_at: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
    {
      id: 6,
      organization_id: 1,
      role: 'EMPLOYEE',
      employee_code: 'EMP-DEMO-05',
      full_name: 'Karan Mehta',
      email: 'karan.mehta@mahavtaar-demo.example',
      mobile_number: '9893010006',
      city: 'Raipur',
      password_hash: hashPassword(demoSeedToken),
      status: 'INACTIVE',
      is_demo: true,
      theme_preference: 'system',
      max_active_cases: 30,
      max_active_pos: '10000000.00',
      allocation_weight: '0.5000',
      authorized_client_ids: [1],
      last_login_at: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
  ] as UserRecord[],

  cases: [] as CaseRecord[],
  ownershipHistory: [] as OwnershipInterval[],
  attributeHistory: [] as AttributeHistoryRecord[],
  feedback: [] as CaseFeedbackRecord[],
  notes: [] as CaseNoteRecord[],
  importBatches: [] as ImportBatchRecord[],
  importRows: [] as ImportRowRecord[],
  importErrors: [] as ImportErrorRecord[],
  savedViews: [] as SavedViewRecord[],
  allocationBatches: [] as AllocationBatchRecord[],
  allocationExecutives: new Map<number, AllocationExecutiveSnapshot[]>(),
  allocationPreviewResults: new Map<number, AllocationPreviewRow[]>(),
  allocationErrors: new Map<number, AllocationBatchItemError[]>(),
  allocationStrategies: [] as AllocationStrategyRecord[],
  allocationAudit: [] as AllocationAuditRecord[],
  releaseReasons: [] as ReleaseReasonRecord[],
  releaseRequests: [] as ReleaseRequestRecord[],
  releaseEvents: [] as ReleaseRequestEventRecord[],
  transferRequests: [] as TransferRequestRecord[],
  transferItems: [] as TransferRequestItemRecord[],
  paymentBatches: [] as PaymentUploadBatchRecord[],
  paymentImportRows: [] as PaymentImportRowRecord[],
  paymentImportErrors: [] as PaymentImportErrorRecord[],
  paymentTransactions: [] as PaymentTransactionRecord[],
  paymentAttributions: [] as PaymentAttributionRecord[],
  paymentDecisions: [] as PaymentDecisionRecord[],
  paymentReversals: [] as PaymentReversalRecord[],
  caseSettlements: [] as CaseSettlementRecord[],
  rollbackCases: [] as RollbackCaseRecord[],
  rollbackAssignments: [] as RollbackAssignmentRecord[],
  rollbackHistory: [] as RollbackHistoryRecord[],
  caseStatusHistory: [] as CaseStatusHistoryRecord[],
  notifications: [] as NotificationRecord[],
  sessions: new Map<string, SessionRecord>(),
  auditLogs: [] as AuditRecord[],
  idempotencyStore: new Map<string, IdempotencyRecord>(),
};

// ---------------------------------------------------------------------------
// Seed 180 Deterministic Demo Cases + Historical Ownership & Feedback
// ---------------------------------------------------------------------------
function seedDemoCases() {
  let rng = 20261220;
  const rnd = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const cities = ['Indore', 'Bhopal', 'Surat', 'Anand', 'Raipur', 'Nagpur'];
  const buckets = ['B1', 'B2', 'B3', 'B4', 'B5'];
  const firstNames = [
    'Ravi', 'Sunita', 'Mohan', 'Kavita', 'Imran', 'Pooja', 'Deepak', 'Lata',
    'Harish', 'Meena', 'Arjun', 'Fatima', 'Sandeep', 'Nisha', 'Rohan', 'Geeta',
  ];
  const lastNames = ['Kumar', 'Devi', 'Lal', 'Rao', 'Khan', 'Jain', 'Soni', 'Patil', 'Gupta', 'Yadav'];
  const feedbackSamples = [
    { status: 'PROMISE_TO_PAY', text: 'Customer promised EMI payment by 25th of month' },
    { status: 'CONTACTED', text: 'Spoke on call; requested payment link' },
    { status: 'NOT_REACHABLE', text: 'Phone switched off on 2 morning attempts' },
    { status: 'CONTACTED', text: 'Visited residence; family confirmed customer out of station' },
    { status: 'DISPUTE', text: 'Customer disputed late-fee charges; shared statement' },
  ];

  const activeEmployeesByClient: Record<number, number[]> = {
    1: [2, 3, 4],
    2: [2, 4, 5],
    3: [3, 4, 5],
  };

  const initialBatch: ImportBatchRecord = {
    id: store.nextImportBatchId++,
    organization_id: 1,
    client_id: 1,
    import_type: 'MASTER_ALLOCATION',
    original_filename: 'demo_master_allocation_dec2026.csv',
    file_hash: crypto.createHash('sha256').update('demo_seed_batch_1').digest('hex'),
    duplicate_override_reason: null,
    status: 'COMPLETED',
    column_mapping: {
      agreement_id: 'agreement_id',
      customer_name: 'customer_name',
      mobile_number: 'mobile_number',
      city: 'city',
      bucket: 'bucket',
      emi_amount: 'emi_amount',
      principal_outstanding: 'principal_outstanding',
      approximate_foreclosure_amount: 'approximate_foreclosure_amount',
    },
    total_rows: 180,
    valid_rows: 180,
    error_rows: 0,
    duplicate_rows: 0,
    new_cases_count: 180,
    updated_cases_count: 0,
    skipped_unchanged_count: 0,
    uploaded_by: 1,
    confirmed_by: 1,
    confirmed_at: '2026-10-01T04:00:00.000Z',
    completed_at: '2026-10-01T04:00:10.000Z',
    created_at: '2026-10-01T03:58:00.000Z',
  };
  store.importBatches.push(initialBatch);

  for (let i = 0; i < 180; i++) {
    const clientId = (i % 3) + 1;
    const agreementId = String(180100000 + i * 731 + Math.floor(rnd() * 90));
    const customerName = `${firstNames[i % firstNames.length]} ${lastNames[(i * 3) % lastNames.length]}`;
    const mobile = `98${String(26000000 + i * 419 + Math.floor(rnd() * 80)).padStart(8, '0')}`;
    const city = cities[Math.floor(rnd() * cities.length)];
    const bucket = buckets[Math.floor(rnd() * buckets.length)];
    const emiNum = Math.round((4500 + rnd() * 22000) / 100) * 100;
    const posNum = Math.round((45000 + rnd() * 850000) / 100) * 100;
    const fcNum = Math.round(posNum * 1.045);

    const roll = rnd();
    const eligiblePool = activeEmployeesByClient[clientId];
    let ownerId: number | null = null;
    let status: CaseStatus = 'UNASSIGNED';

    if (roll < 0.66) {
      ownerId = eligiblePool[Math.floor(i / 3) % eligiblePool.length];
      status = roll < 0.06 ? 'RELEASE_REQUESTED' : 'ACTIVE';
    } else if (roll < 0.78) {
      ownerId = null;
      status = 'READY_TO_ASSIGN';
    } else if (roll < 0.82) {
      ownerId = null;
      status = 'RESTRICTED';
    } else {
      ownerId = null;
      status = 'UNASSIGNED';
    }

    const caseId = store.nextCaseId++;
    const createdAt = new Date(Date.UTC(2026, 9, 1 + (i % 25), 4, 30, 0)).toISOString();
    const fbSample = feedbackSamples[i % feedbackSamples.length];
    const hasFb = ownerId !== null || status === 'READY_TO_ASSIGN';

    const caseRec: CaseRecord = {
      id: caseId,
      organization_id: 1,
      client_id: clientId,
      agreement_id: agreementId,
      customer_name: customerName,
      mobile_number: mobile,
      city,
      bucket,
      emi_amount: emiNum.toFixed(2),
      principal_outstanding: posNum.toFixed(2),
      approximate_foreclosure_amount: fcNum.toFixed(2),
      current_owner_id: ownerId,
      case_status: status,
      settlement_status: 'UNSETTLED',
      is_locked: status === 'RESTRICTED',
      last_feedback_text: hasFb ? `${fbSample.status}: ${fbSample.text}` : null,
      last_feedback_at: hasFb ? '2026-12-16T09:15:00.000Z' : null,
      import_batch_id: 1,
      row_version: 1,
      created_at: createdAt,
      updated_at: '2026-12-18T11:00:00.000Z',
    };
    store.cases.push(caseRec);

    // Ownership intervals (half-open [assigned_at, released_at))
    if (ownerId !== null) {
      if (i % 4 === 0) {
        const prevOwner = eligiblePool[(eligiblePool.indexOf(ownerId) + 1) % eligiblePool.length];
        store.ownershipHistory.push({
          id: store.nextOwnershipId++,
          organization_id: 1,
          client_id: clientId,
          case_id: caseId,
          owner_id: prevOwner,
          assigned_at: '2026-10-02T05:00:00.000Z',
          released_at: '2026-11-12T06:30:00.000Z',
          assignment_type: 'INITIAL_ASSIGN',
          assigned_by: 1,
          assignment_batch_id: null,
          transfer_reference: null,
          release_reference: null,
        });
        store.ownershipHistory.push({
          id: store.nextOwnershipId++,
          organization_id: 1,
          client_id: clientId,
          case_id: caseId,
          owner_id: ownerId,
          assigned_at: '2026-11-12T06:30:00.000Z',
          released_at: null,
          assignment_type: 'MANAGEMENT_REASSIGN',
          assigned_by: 1,
          assignment_batch_id: null,
          transfer_reference: null,
          release_reference: null,
        });
      } else {
        store.ownershipHistory.push({
          id: store.nextOwnershipId++,
          organization_id: 1,
          client_id: clientId,
          case_id: caseId,
          owner_id: ownerId,
          assigned_at: '2026-10-15T05:00:00.000Z',
          released_at: null,
          assignment_type: 'SMART_ALLOCATION',
          assigned_by: 1,
          assignment_batch_id: null,
          transfer_reference: null,
          release_reference: null,
        });
      }
    } else if (status === 'READY_TO_ASSIGN') {
      const prevOwner = eligiblePool[i % eligiblePool.length];
      store.ownershipHistory.push({
        id: store.nextOwnershipId++,
        organization_id: 1,
        client_id: clientId,
        case_id: caseId,
        owner_id: prevOwner,
        assigned_at: '2026-10-05T04:30:00.000Z',
        released_at: '2026-12-08T08:00:00.000Z',
        assignment_type: 'INITIAL_ASSIGN',
        assigned_by: 1,
        assignment_batch_id: null,
        transfer_reference: null,
        release_reference: 100 + i,
      });
    }

    // Add attribute change history on a few records for visual inspection
    if (i % 10 === 0) {
      store.attributeHistory.push({
        id: store.nextAttrHistoryId++,
        organization_id: 1,
        client_id: clientId,
        case_id: caseId,
        import_batch_id: 1,
        field_name: 'bucket',
        old_value: 'B1',
        new_value: bucket,
        changed_by: 1,
        effective_from: '2026-11-01T00:00:00.000Z',
      });
    }

    if (hasFb) {
      store.feedback.push({
        id: store.nextFeedbackId++,
        organization_id: 1,
        client_id: clientId,
        case_id: caseId,
        user_id: ownerId ?? eligiblePool[i % eligiblePool.length],
        contact_status: fbSample.status,
        feedback_code: 'FIELD_VISIT',
        remarks: fbSample.text,
        next_follow_up_at: fbSample.status === 'PROMISE_TO_PAY' ? '2026-12-25T10:00:00.000Z' : null,
        created_at: '2026-12-16T09:15:00.000Z',
      });
    }
  }

  // Default shared Saved Views
  store.savedViews.push(
    {
      id: store.nextSavedViewId++,
      organization_id: 1,
      user_id: 1,
      entity_type: 'cases',
      name: 'Unassigned High-Value (POS >= ₹3L)',
      is_shared: true,
      config: { assignment_state: 'UNASSIGNED', pos_min: '300000', sort: 'principal_outstanding', order: 'desc' },
      created_at: nowIso(),
    },
    {
      id: store.nextSavedViewId++,
      organization_id: 1,
      user_id: 1,
      entity_type: 'cases',
      name: 'Ready to Assign Pool',
      is_shared: true,
      config: { case_status: 'READY_TO_ASSIGN', sort: 'principal_outstanding', order: 'desc' },
      created_at: nowIso(),
    }
  );

  // Demo Reusable Allocation Strategies (Demo Org only)
  store.allocationStrategies.push(
    {
      id: 1,
      organization_id: 1,
      name: 'Demo: POS Balanced (Equalize Rupee Exposure)',
      description: 'Balances total Principal Outstanding across eligible executives using LPT + swap optimization.',
      method_code: 'POS_BALANCED',
      config: { include_existing_workload: true, count_tolerance_pct: 15, allow_capacity_override: false },
      filters: { assignment_state: 'UNASSIGNED' },
      is_shared: true,
      is_demo: true,
      created_by: 1,
      created_at: nowIso(),
    },
    {
      id: 2,
      organization_id: 1,
      name: 'Demo: Equal Distribution (Standard Rotation)',
      description: 'Distributes cases equally via Hamilton largest-remainder method.',
      method_code: 'EQUAL',
      config: { allow_capacity_override: false },
      filters: { assignment_state: 'UNASSIGNED' },
      is_shared: true,
      is_demo: true,
      created_by: 1,
      created_at: nowIso(),
    },
    {
      id: 3,
      organization_id: 1,
      name: 'Demo: Bucket-Wise POS Balanced',
      description: 'Partitions cases dynamically by DPD bucket and balances POS within each bucket.',
      method_code: 'BUCKET_WISE',
      config: { within_bucket_mode: 'POS_BALANCED', allow_capacity_override: false },
      filters: null,
      is_shared: true,
      is_demo: true,
      created_by: 1,
      created_at: nowIso(),
    },
    {
      id: 4,
      organization_id: 1,
      name: 'Demo: Hybrid (Bucket -> City -> POS Balance -> Capacity)',
      description: 'Multi-stage pipeline combining bucket grouping, city eligibility, POS balancing, and capacity caps.',
      method_code: 'HYBRID',
      config: {
        hybrid_rules: ['GROUP_BY_BUCKET', 'FILTER_BY_CITY', 'BALANCE_POS', 'ENFORCE_CAPACITY', 'ROUND_ROBIN_FALLBACK'],
        allow_capacity_override: false,
      },
      filters: null,
      is_shared: true,
      is_demo: true,
      created_by: 1,
      created_at: nowIso(),
    }
  );
}

const DEFAULT_RELEASE_REASON_LABELS = [
  'Customer not contactable',
  'Wrong contact details',
  'Customer shifted',
  'Customer dispute',
  'Dealer issue',
  'Fraud concern',
  'Customer unavailable',
  'Repeated unsuccessful attempts',
  'Other',
];

export function seedDefaultReleaseReasons(orgId: number, createdBy: number | null) {
  for (const label of DEFAULT_RELEASE_REASON_LABELS) {
    if (!store.releaseReasons.some((r) => r.organization_id === orgId && r.label === label)) {
      store.releaseReasons.push({
        id: store.nextReleaseReasonId++,
        organization_id: orgId,
        label,
        is_system_default: true,
        is_active: true,
        created_by: createdBy,
        created_at: nowIso(),
      });
    }
  }
}

function seedDemoPhase4() {
  seedDefaultReleaseReasons(1, 1);
  const reasons = store.releaseReasons.filter((r) => r.organization_id === 1);

  // 1. Approved release requests backing READY_TO_ASSIGN demo cases
  const readyCases = store.cases.filter((c) => c.organization_id === 1 && c.case_status === 'READY_TO_ASSIGN');
  readyCases.forEach((c, idx) => {
    const oh = store.ownershipHistory.find((o) => o.case_id === c.id);
    const rrId = oh?.release_reference ?? store.nextReleaseRequestId++;
    if (rrId >= store.nextReleaseRequestId) store.nextReleaseRequestId = rrId + 1;
    const reasonRec = reasons[idx % 4] ?? reasons[0];
    const submittedAt = new Date(Date.UTC(2026, 11, 5 + (idx % 6), 9, 0, 0)).toISOString();
    const decidedAt = oh?.released_at ?? new Date(Date.UTC(2026, 11, 8 + (idx % 8), 8, 0, 0)).toISOString();

    store.releaseRequests.push({
      id: rrId,
      organization_id: 1,
      client_id: c.client_id,
      case_id: c.id,
      requested_by: oh?.owner_id ?? 2,
      current_owner_id: oh?.owner_id ?? 2,
      release_reason_id: reasonRec?.id ?? null,
      reason_text: reasonRec?.label ?? 'Customer shifted',
      remarks: 'Field visit verified customer relocated; returning case to Ready-to-Assign pool.',
      last_action_feedback: c.last_feedback_text ?? 'NOT_REACHABLE: Multiple attempts logged',
      status: 'APPROVED',
      clarification_message: null,
      clarification_reply: null,
      decision_by: 1,
      decision_reason: 'Verified field feedback; approved for redistribution.',
      submitted_at: submittedAt,
      decided_at: decidedAt,
      created_at: submittedAt,
      updated_at: decidedAt,
    });
  });

  // 2. Pending & Needs-Clarification release requests backing RELEASE_REQUESTED demo cases
  const relRequestedCases = store.cases.filter(
    (c) => c.organization_id === 1 && c.case_status === 'RELEASE_REQUESTED' && c.current_owner_id !== null
  );
  relRequestedCases.forEach((c, idx) => {
    const rrId = store.nextReleaseRequestId++;
    const reasonRec = reasons[(idx + 1) % reasons.length] ?? reasons[0];
    const needsClarification = idx % 3 === 1;
    const submittedAt = new Date(Date.UTC(2026, 11, 17 + (idx % 3), 10, 15, 0)).toISOString();

    store.releaseRequests.push({
      id: rrId,
      organization_id: 1,
      client_id: c.client_id,
      case_id: c.id,
      requested_by: c.current_owner_id!,
      current_owner_id: c.current_owner_id!,
      release_reason_id: reasonRec?.id ?? null,
      reason_text: reasonRec?.label ?? 'Customer not contactable',
      remarks: 'Called 5 times across morning & evening slots and visited residence twice; door locked.',
      last_action_feedback: c.last_feedback_text ?? 'NOT_REACHABLE: Switched off on consecutive attempts',
      status: needsClarification ? 'NEEDS_CLARIFICATION' : 'PENDING',
      clarification_message: needsClarification
        ? 'Please confirm whether neighbour check and alternate contact number were attempted.'
        : null,
      clarification_reply: null,
      decision_by: null,
      decision_reason: null,
      submitted_at: submittedAt,
      decided_at: null,
      created_at: submittedAt,
      updated_at: submittedAt,
    });

    store.releaseEvents.push({
      id: store.nextReleaseEventId++,
      release_request_id: rrId,
      organization_id: 1,
      actor_id: c.current_owner_id!,
      event_type: 'SUBMITTED',
      message: `${reasonRec?.label ?? 'Release requested'} — Called 5 times across morning & evening slots.`,
      created_at: submittedAt,
    });

    if (needsClarification) {
      store.releaseEvents.push({
        id: store.nextReleaseEventId++,
        release_request_id: rrId,
        organization_id: 1,
        actor_id: 1,
        event_type: 'CLARIFICATION_REQUESTED',
        message: 'Please confirm whether neighbour check and alternate contact number were attempted.',
        created_at: new Date(Date.UTC(2026, 11, 19, 6, 0, 0)).toISOString(),
      });
    }
  });

  // 3. Seed realistic Transfer Requests for Demo Org
  // Transfer A: Incoming to Rahul Verma (id=2) from Amit Joshi (id=4) on Client 1 (approval OFF)
  const amitClient1Active = store.cases.filter(
    (c) => c.organization_id === 1 && c.current_owner_id === 4 && c.case_status === 'ACTIVE' && c.client_id === 1
  );
  if (amitClient1Active.length >= 2) {
    const trId = store.nextTransferRequestId++;
    const createdAt = '2026-12-19T08:30:00.000Z';
    store.transferRequests.push({
      id: trId,
      organization_id: 1,
      requesting_user_id: 4,
      receiving_user_id: 2,
      reason: 'Customer relocated to Indore Vijay Nagar zone; handing over for local field follow-up.',
      status: 'PENDING_RECIPIENT',
      requires_management_approval: false,
      recipient_decision_reason: null,
      recipient_decided_at: null,
      management_decision_by: null,
      management_decision_reason: null,
      management_decided_at: null,
      final_ownership_at: null,
      created_at: createdAt,
      updated_at: createdAt,
    });
    for (const c of amitClient1Active.slice(0, 2)) {
      store.transferItems.push({
        id: store.nextTransferItemId++,
        transfer_request_id: trId,
        organization_id: 1,
        client_id: c.client_id,
        case_id: c.id,
        agreement_id: c.agreement_id,
        case_row_version: c.row_version,
        item_status: 'PENDING',
        ineligible_reason: null,
        created_at: createdAt,
      });
    }
  }

  // Transfer B: Client 3 (transfer_requires_management_approval = true) already accepted by recipient Sneha (5) -> PENDING_MANAGEMENT
  const priyaClient3Active = store.cases.find(
    (c) => c.organization_id === 1 && c.current_owner_id === 3 && c.case_status === 'ACTIVE' && c.client_id === 3
  );
  if (priyaClient3Active) {
    const trId = store.nextTransferRequestId++;
    store.transferRequests.push({
      id: trId,
      organization_id: 1,
      requesting_user_id: 3,
      receiving_user_id: 5,
      reason: 'Balancing Anand territory accounts for Demo NBFC C.',
      status: 'PENDING_MANAGEMENT',
      requires_management_approval: true,
      recipient_decision_reason: 'Accepted territory handover; awaiting management sign-off.',
      recipient_decided_at: '2026-12-19T11:15:00.000Z',
      management_decision_by: null,
      management_decision_reason: null,
      management_decided_at: null,
      final_ownership_at: null,
      created_at: '2026-12-19T09:45:00.000Z',
      updated_at: '2026-12-19T11:15:00.000Z',
    });
    store.transferItems.push({
      id: store.nextTransferItemId++,
      transfer_request_id: trId,
      organization_id: 1,
      client_id: priyaClient3Active.client_id,
      case_id: priyaClient3Active.id,
      agreement_id: priyaClient3Active.agreement_id,
      case_row_version: priyaClient3Active.row_version,
      item_status: 'PENDING',
      ineligible_reason: null,
      created_at: '2026-12-19T09:45:00.000Z',
    });
  }
}

function resolveIntervalInStore(
  caseId: number,
  paymentTsIso: string | null,
  decisionHint?: PaymentDecisionStatus | null
): {
  attribution_status: AttributionStatus;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
  is_rollback_payment: boolean;
  rollback_case_id: number | null;
} {
  if (!paymentTsIso) {
    return {
      attribution_status: 'EXCEPTION_NO_TIMESTAMP',
      attributed_owner_id: null,
      ownership_history_id: null,
      is_rollback_payment: false,
      rollback_case_id: null,
    };
  }
  const pMs = Date.parse(paymentTsIso);
  if (!Number.isFinite(pMs)) {
    return {
      attribution_status: 'EXCEPTION_NO_TIMESTAMP',
      attributed_owner_id: null,
      ownership_history_id: null,
      is_rollback_payment: false,
      rollback_case_id: null,
    };
  }

  // R3 & R4: Check rollback assignment intervals [assigned_at, released_at) first
  const rbMatches = store.rollbackAssignments.filter((ra) => {
    if (ra.case_id !== caseId) return false;
    const startMs = Date.parse(ra.assigned_at);
    const endMs = ra.released_at ? Date.parse(ra.released_at) : Number.POSITIVE_INFINITY;
    return pMs >= startMs && pMs < endMs;
  });
  if (rbMatches.length === 1) {
    return {
      attribution_status: 'ATTRIBUTED_ROLLBACK',
      attributed_owner_id: rbMatches[0].rollback_executive_id,
      ownership_history_id: null,
      is_rollback_payment: true,
      rollback_case_id: rbMatches[0].rollback_case_id,
    };
  }
  if (rbMatches.length > 1) {
    return {
      attribution_status: 'EXCEPTION_AMBIGUOUS',
      attributed_owner_id: null,
      ownership_history_id: null,
      is_rollback_payment: true,
      rollback_case_id: rbMatches[0].rollback_case_id,
    };
  }

  // R1: Regular ownership half-open interval [assigned_at, released_at)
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
      is_rollback_payment: false,
      rollback_case_id: null,
    };
  }
  if (matches.length > 1) {
    return {
      attribution_status: 'EXCEPTION_AMBIGUOUS',
      attributed_owner_id: null,
      ownership_history_id: null,
      is_rollback_payment: false,
      rollback_case_id: null,
    };
  }

  // R2: Paid with no owner at timestamp -> Already Paid - No Owner
  if (decisionHint === 'PAID') {
    return {
      attribution_status: 'ALREADY_PAID_NO_OWNER',
      attributed_owner_id: null,
      ownership_history_id: null,
      is_rollback_payment: false,
      rollback_case_id: null,
    };
  }

  return {
    attribution_status: 'EXCEPTION_NO_OWNER',
    attributed_owner_id: null,
    ownership_history_id: null,
    is_rollback_payment: false,
    rollback_case_id: null,
  };
}

function seedDemoPhase5() {
  const batchId = store.nextPaymentBatchId++;
  const activeCases = store.cases.filter((c) => c.organization_id === 1 && c.case_status === 'ACTIVE');
  const dualOwnerCases = activeCases.filter((c) =>
    store.ownershipHistory.filter((oh) => oh.case_id === c.id).length >= 2
  );
  const unassignedCase = store.cases.find((c) => c.organization_id === 1 && c.case_status === 'UNASSIGNED');
  const rahulCases = activeCases.filter((c) => c.current_owner_id === 2);
  const priyaCases = activeCases.filter((c) => c.current_owner_id === 3);
  const amitCases = activeCases.filter((c) => c.current_owner_id === 4);
  const snehaCases = activeCases.filter((c) => c.current_owner_id === 5);

  const pushDemoTx = (opts: {
    caseRec: CaseRecord;
    sourceRef: string;
    amount: string;
    paymentType: PaymentType;
    rawDate: string;
    rawTime: string | null;
    rawStr: string;
    paymentTs: string | null;
    decisionStatus: PaymentDecisionStatus;
    decisionReason?: string | null;
    decidedAt?: string | null;
  }): PaymentTransactionRecord => {
    const txId = store.nextPaymentTxId++;
    const txCode = `PAY-DEMO-${String(txId).padStart(4, '0')}`;
    const idemKey = crypto
      .createHash('sha256')
      .update(
        `${opts.caseRec.client_id}|${opts.caseRec.agreement_id}|${opts.paymentTs ?? opts.rawStr}|${opts.amount}|${opts.paymentType}|${opts.sourceRef}`
      )
      .digest('hex');
    const attr = resolveIntervalInStore(opts.caseRec.id, opts.paymentTs, opts.decisionStatus);
    const tx: PaymentTransactionRecord = {
      id: txId,
      organization_id: 1,
      client_id: opts.caseRec.client_id,
      case_id: opts.caseRec.id,
      agreement_id: opts.caseRec.agreement_id,
      upload_batch_id: batchId,
      transaction_code: txCode,
      source_reference: opts.sourceRef,
      payment_idempotency_key: idemKey,
      amount: opts.amount,
      payment_type: opts.paymentType,
      raw_payment_date: opts.rawDate,
      raw_payment_time: opts.rawTime,
      raw_timestamp_string: opts.rawStr,
      payment_ts: opts.paymentTs,
      decision_status: opts.decisionStatus,
      decision_by: opts.decisionStatus === 'PENDING_REVIEW' ? null : 1,
      decision_at: opts.decisionStatus === 'PENDING_REVIEW' ? null : (opts.decidedAt ?? '2026-12-18T11:30:00.000Z'),
      decision_reason: opts.decisionReason ?? null,
      attribution_status: attr.attribution_status,
      attributed_owner_id: attr.attributed_owner_id,
      ownership_history_id: attr.ownership_history_id,
      is_rollback_payment: attr.is_rollback_payment,
      rollback_case_id: attr.rollback_case_id,
      created_at: '2026-12-18T09:05:00.000Z',
      updated_at: '2026-12-18T11:30:00.000Z',
    };
    store.paymentTransactions.push(tx);
    store.paymentAttributions.push({
      id: store.nextPaymentAttributionId++,
      organization_id: 1,
      payment_transaction_id: txId,
      case_id: opts.caseRec.id,
      previous_owner_id: null,
      attributed_owner_id: attr.attributed_owner_id,
      ownership_history_id: attr.ownership_history_id,
      attribution_status: attr.attribution_status,
      resolution_reason: null,
      is_active: true,
      attributed_by: 1,
      attributed_at: '2026-12-18T09:05:00.000Z',
    });
    if (opts.decisionStatus !== 'PENDING_REVIEW') {
      store.paymentDecisions.push({
        id: store.nextPaymentDecisionId++,
        organization_id: 1,
        payment_transaction_id: txId,
        previous_decision: 'PENDING_REVIEW',
        new_decision: opts.decisionStatus === 'REVERSED' ? 'PAID' : opts.decisionStatus,
        reason: opts.decisionReason ?? 'Verified in bank statement',
        decided_by: 1,
        decided_at: opts.decidedAt ?? '2026-12-18T11:30:00.000Z',
      });
    }
    return tx;
  };

  // 1. Historical attribution case: payment dated during previous owner's interval [2026-10-02, 2026-11-12T06:30Z)
  if (dualOwnerCases[0]) {
    pushDemoTx({
      caseRec: dualOwnerCases[0],
      sourceRef: 'UTR-HIST-1001',
      amount: '18500.00',
      paymentType: 'DAC',
      rawDate: '2026-10-25',
      rawTime: '11:45:00',
      rawStr: '2026-10-25 11:45:00 IST',
      paymentTs: '2026-10-25T06:15:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Verified DAC receipt (belongs to historical owner at payment time)',
    });
    // Second payment after reassignment -> attributes to new owner
    pushDemoTx({
      caseRec: dualOwnerCases[0],
      sourceRef: 'UTR-CURR-1002',
      amount: '14000.00',
      paymentType: 'DAC',
      rawDate: '2026-12-06',
      rawTime: '15:20:00',
      rawStr: '2026-12-06 15:20:00 IST',
      paymentTs: '2026-12-06T09:50:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Verified post-reassignment EMI collection',
    });
    dualOwnerCases[0].settlement_status = 'PARTIAL_PAID';
  }

  // 2. Rahul Verma (2): DAC Paid, ECS Paid, SPECIAL Paid, plus Pending Review
  if (rahulCases[0]) {
    pushDemoTx({
      caseRec: rahulCases[0],
      sourceRef: 'UTR-HDFC-22019',
      amount: '22000.00',
      paymentType: 'DAC',
      rawDate: '2026-12-12',
      rawTime: '12:10:00',
      rawStr: '2026-12-12 12:10:00 IST',
      paymentTs: '2026-12-12T06:40:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Field POS swipe receipt matched',
    });
    rahulCases[0].settlement_status = 'PARTIAL_PAID';
  }
  if (rahulCases[1]) {
    pushDemoTx({
      caseRec: rahulCases[1],
      sourceRef: 'NACH-ECS-44210',
      amount: '12500.00',
      paymentType: 'ECS',
      rawDate: '2026-12-14',
      rawTime: '10:30:00',
      rawStr: '2026-12-14 10:30:00 IST',
      paymentTs: '2026-12-14T05:00:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'ECS NACH auto-debit cleared (excluded from DAC)',
    });
    rahulCases[1].settlement_status = 'PARTIAL_PAID';
  }
  if (rahulCases[2]) {
    pushDemoTx({
      caseRec: rahulCases[2],
      sourceRef: 'SPL-OTS-77109',
      amount: '48000.00',
      paymentType: 'SPECIAL',
      rawDate: '2026-12-15',
      rawTime: '16:45:00',
      rawStr: '2026-12-15 16:45:00 IST',
      paymentTs: '2026-12-15T11:15:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Special OTS tranche cleared (excluded from DAC)',
    });
    rahulCases[2].settlement_status = 'PARTIAL_PAID';
  }

  // 3. Priya Nair (3), Amit Joshi (4), Sneha Patel (5) transactions + Pending Review + Unpaid + Reversal
  if (priyaCases[0]) {
    pushDemoTx({
      caseRec: priyaCases[0],
      sourceRef: 'UTR-ICIC-33041',
      amount: '19500.00',
      paymentType: 'DAC',
      rawDate: '2026-12-11',
      rawTime: '14:00:00',
      rawStr: '2026-12-11 14:00:00 IST',
      paymentTs: '2026-12-11T08:30:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Cash deposit slip verified',
    });
    priyaCases[0].settlement_status = 'PARTIAL_PAID';
  }
  if (priyaCases[1]) {
    pushDemoTx({
      caseRec: priyaCases[1],
      sourceRef: 'UTR-PEND-5001',
      amount: '15200.00',
      paymentType: 'DAC',
      rawDate: '2026-12-18',
      rawTime: '11:20:00',
      rawStr: '2026-12-18 11:20:00 IST',
      paymentTs: '2026-12-18T05:50:00.000Z',
      decisionStatus: 'PENDING_REVIEW',
    });
  }
  if (amitCases[0]) {
    pushDemoTx({
      caseRec: amitCases[0],
      sourceRef: 'NACH-ECS-88301',
      amount: '9800.00',
      paymentType: 'ECS',
      rawDate: '2026-12-17',
      rawTime: '09:45:00',
      rawStr: '2026-12-17 09:45:00 IST',
      paymentTs: '2026-12-17T04:15:00.000Z',
      decisionStatus: 'PENDING_REVIEW',
    });
  }
  if (snehaCases[0]) {
    const revTx = pushDemoTx({
      caseRec: snehaCases[0],
      sourceRef: 'CHQ-BOUNCE-9910',
      amount: '16000.00',
      paymentType: 'DAC',
      rawDate: '2026-12-09',
      rawTime: '13:15:00',
      rawStr: '2026-12-09 13:15:00 IST',
      paymentTs: '2026-12-09T07:45:00.000Z',
      decisionStatus: 'REVERSED',
      decisionReason: 'Cheque returned insufficient funds',
      decidedAt: '2026-12-16T10:00:00.000Z',
    });
    store.paymentDecisions.push({
      id: store.nextPaymentDecisionId++,
      organization_id: 1,
      payment_transaction_id: revTx.id,
      previous_decision: 'PAID',
      new_decision: 'REVERSED',
      reason: 'Reversal REV-CHQ-9910: Instrument bounced on clearing',
      decided_by: 1,
      decided_at: '2026-12-16T10:00:00.000Z',
    });
    store.paymentReversals.push({
      id: store.nextPaymentReversalId++,
      organization_id: 1,
      client_id: snehaCases[0].client_id,
      payment_transaction_id: revTx.id,
      case_id: snehaCases[0].id,
      reversal_reference: 'REV-CHQ-9910',
      reversal_amount: '16000.00',
      reason: 'Instrument bounced on clearing (linked reversal event)',
      reversed_by: 1,
      reversed_at: '2026-12-16T10:00:00.000Z',
    });
  }
  if (amitCases[1]) {
    pushDemoTx({
      caseRec: amitCases[1],
      sourceRef: 'UTR-UNPAID-4012',
      amount: '7500.00',
      paymentType: 'DAC',
      rawDate: '2026-12-13',
      rawTime: '17:00:00',
      rawStr: '2026-12-13 17:00:00 IST',
      paymentTs: '2026-12-13T11:30:00.000Z',
      decisionStatus: 'UNPAID',
      decisionReason: 'Receipt reference not found in client nodal ledger',
    });
  }

  // 4. Attribution Exception rows (never guessed)
  if (unassignedCase) {
    pushDemoTx({
      caseRec: unassignedCase,
      sourceRef: 'CASH-NO-OWNER-71',
      amount: '11200.00',
      paymentType: 'DAC',
      rawDate: '2026-12-10',
      rawTime: '11:00:00',
      rawStr: '2026-12-10 11:00:00 IST',
      paymentTs: '2026-12-10T05:30:00.000Z',
      decisionStatus: 'PENDING_REVIEW',
    });
  }
  if (rahulCases[3]) {
    pushDemoTx({
      caseRec: rahulCases[3],
      sourceRef: 'UPI-NO-TS-882',
      amount: '6400.00',
      paymentType: 'SPECIAL',
      rawDate: '',
      rawTime: null,
      rawStr: 'MISSING_TIMESTAMP',
      paymentTs: null,
      decisionStatus: 'PENDING_REVIEW',
    });
  }

  // 5. Settlement candidates:
  //    (a) Case awaiting explicit Management settlement confirmation (paid >= foreclosure)
  if (priyaCases[2]) {
    const fcAmt = priyaCases[2].approximate_foreclosure_amount;
    pushDemoTx({
      caseRec: priyaCases[2],
      sourceRef: 'OTS-FULL-5581',
      amount: fcAmt,
      paymentType: 'SPECIAL',
      rawDate: '2026-12-17',
      rawTime: '15:10:00',
      rawStr: '2026-12-17 15:10:00 IST',
      paymentTs: '2026-12-17T09:40:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Full foreclosure OTS payment cleared; awaiting settlement sign-off',
    });
    priyaCases[2].settlement_status = 'PENDING_CONFIRMATION';
  }

  //    (b) Explicitly confirmed settled case (ALREADY_PAID + CONFIRMED_SETTLED + locked, interval closed)
  const settledCandidate = rahulCases[4] ?? amitCases[2];
  if (settledCandidate) {
    const fcAmt = settledCandidate.approximate_foreclosure_amount;
    pushDemoTx({
      caseRec: settledCandidate,
      sourceRef: 'FULL-SETTLE-9001',
      amount: fcAmt,
      paymentType: 'DAC',
      rawDate: '2026-12-14',
      rawTime: '14:00:00',
      rawStr: '2026-12-14 14:00:00 IST',
      paymentTs: '2026-12-14T08:30:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Full foreclosure collected via direct receipt',
      decidedAt: '2026-12-15T07:00:00.000Z',
    });
    const openOh = store.ownershipHistory.find(
      (oh) => oh.case_id === settledCandidate.id && oh.released_at === null
    );
    if (openOh) {
      openOh.released_at = '2026-12-15T07:05:00.000Z';
    }
    settledCandidate.case_status = 'ALREADY_PAID';
    settledCandidate.settlement_status = 'CONFIRMED_SETTLED';
    settledCandidate.current_owner_id = null;
    settledCandidate.is_locked = true;
    settledCandidate.updated_at = '2026-12-15T07:05:00.000Z';

    store.caseSettlements.push({
      id: store.nextSettlementId++,
      organization_id: 1,
      client_id: settledCandidate.client_id,
      case_id: settledCandidate.id,
      confirmed_paid_total: fcAmt,
      foreclosure_amount: fcAmt,
      settlement_amount: fcAmt,
      settlement_notes: 'Confirmed full foreclosure settlement by Management; NDC queued.',
      confirmed_by: 1,
      confirmed_at: '2026-12-15T07:05:00.000Z',
      is_active: true,
    });
  }

  //    (c) R2 Demo: Already Paid with No Owner at payment timestamp (automatic, separate register)
  const noOwnerPaidCase = store.cases.find(
    (c) =>
      c.organization_id === 1 &&
      c.case_status === 'UNASSIGNED' &&
      c.id !== unassignedCase?.id &&
      !store.paymentTransactions.some((pt) => pt.case_id === c.id)
  );
  if (noOwnerPaidCase) {
    const fcAmt = noOwnerPaidCase.approximate_foreclosure_amount;
    pushDemoTx({
      caseRec: noOwnerPaidCase,
      sourceRef: 'NEFT-NOOWNER-802',
      amount: fcAmt,
      paymentType: 'DAC',
      rawDate: '2026-12-16',
      rawTime: '10:15:00',
      rawStr: '2026-12-16 10:15:00 IST',
      paymentTs: '2026-12-16T04:45:00.000Z',
      decisionStatus: 'PAID',
      decisionReason: 'Already Paid with no executive interval match (R2 automatic register)',
      decidedAt: '2026-12-16T05:00:00.000Z',
    });
    noOwnerPaidCase.case_status = 'ALREADY_PAID';
    noOwnerPaidCase.settlement_status = 'CONFIRMED_SETTLED';
    noOwnerPaidCase.current_owner_id = null;
    noOwnerPaidCase.is_locked = true;
    noOwnerPaidCase.updated_at = '2026-12-16T05:00:00.000Z';
    store.caseSettlements.push({
      id: store.nextSettlementId++,
      organization_id: 1,
      client_id: noOwnerPaidCase.client_id,
      case_id: noOwnerPaidCase.id,
      confirmed_paid_total: fcAmt,
      foreclosure_amount: fcAmt,
      settlement_amount: fcAmt,
      settlement_notes: 'Direct customer settlement while unassigned (Already Paid - No Owner).',
      confirmed_by: 1,
      confirmed_at: '2026-12-16T05:00:00.000Z',
      is_active: true,
    });
    store.caseStatusHistory.push({
      id: store.nextCaseStatusHistoryId++,
      organization_id: 1,
      case_id: noOwnerPaidCase.id,
      from_status: 'UNASSIGNED',
      to_status: 'ALREADY_PAID',
      changed_by: 1,
      source_event: 'PAYMENT_ALREADY_PAID_NO_OWNER',
      remarks: 'Direct payment credited automatically with no executive owner (R2).',
      created_at: '2026-12-16T05:00:00.000Z',
    });
  }

  const batchTotal = sumDecimalStrings(store.paymentTransactions.map((t) => t.amount));
  const attributedCount = store.paymentTransactions.filter(
    (t) => t.attribution_status === 'ATTRIBUTED' || t.attribution_status === 'ATTRIBUTED_ROLLBACK'
  ).length;
  const exceptionCount = store.paymentTransactions.filter((t) =>
    t.attribution_status.startsWith('EXCEPTION_')
  ).length;

  store.paymentBatches.push({
    id: batchId,
    organization_id: 1,
    client_id: 1,
    original_filename: 'demo_dec_collections_reconciliation.csv',
    file_hash: crypto.createHash('sha256').update('demo_pay_batch_1').digest('hex'),
    duplicate_override_reason: null,
    status: 'COMPLETED',
    column_mapping: {
      agreement_id: 'agreement_id',
      source_reference: 'source_reference',
      amount: 'amount',
      payment_type: 'payment_type',
      payment_date: 'payment_date',
      payment_time: 'payment_time',
    },
    total_rows: store.paymentTransactions.length,
    valid_rows: store.paymentTransactions.length,
    error_rows: 0,
    duplicate_rows: 0,
    attributed_rows: attributedCount,
    exception_rows: exceptionCount,
    total_amount: batchTotal,
    uploaded_by: 1,
    confirmed_by: 1,
    confirmed_at: '2026-12-18T09:00:00.000Z',
    completed_at: '2026-12-18T09:05:00.000Z',
    created_at: '2026-12-18T08:58:00.000Z',
  });
}

function seedDemoPhase6() {
  // Ensure we have a distinct settled case (original owner Amit Joshi #4, client 1 or 2)
  // that enters Rollback Management assigned to Rahul Verma (#2), while keeping the
  // Phase 5 settled case (ALREADY_PAID) eligible for fresh Rollback Assignment testing.
  const rbTargetCase = store.cases.find(
    (c) =>
      c.organization_id === 1 &&
      c.case_status === 'ACTIVE' &&
      c.current_owner_id === 4 &&
      (c.client_id === 1 || c.client_id === 2) &&
      !store.paymentTransactions.some((pt) => pt.case_id === c.id)
  );
  if (!rbTargetCase) return;

  const fcAmt = rbTargetCase.approximate_foreclosure_amount;
  const txId = store.nextPaymentTxId++;
  const txCode = `PAY-DEMO-${String(txId).padStart(4, '0')}`;
  const attr = resolveIntervalInStore(rbTargetCase.id, '2026-12-13T08:15:00.000Z');
  const origOwnerId = attr.attributed_owner_id ?? 4;
  const origOhId = attr.ownership_history_id ?? null;

  const payTx: PaymentTransactionRecord = {
    id: txId,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    case_id: rbTargetCase.id,
    agreement_id: rbTargetCase.agreement_id,
    upload_batch_id: store.paymentBatches[0]?.id ?? null,
    transaction_code: txCode,
    source_reference: 'UTR-RB-ORIG-8812',
    payment_idempotency_key: crypto
      .createHash('sha256')
      .update(`${rbTargetCase.client_id}|${rbTargetCase.agreement_id}|2026-12-13T08:15:00.000Z|${fcAmt}|DAC|UTR-RB-ORIG-8812`)
      .digest('hex'),
    amount: fcAmt,
    payment_type: 'DAC',
    raw_payment_date: '2026-12-13',
    raw_payment_time: '13:45:00',
    raw_timestamp_string: '2026-12-13 13:45:00 IST',
    payment_ts: '2026-12-13T08:15:00.000Z',
    decision_status: 'PAID',
    decision_by: 1,
    decision_at: '2026-12-14T07:00:00.000Z',
    decision_reason: 'Original full foreclosure receipt attributed to Amit Joshi',
    attribution_status: attr.attribution_status,
    attributed_owner_id: origOwnerId,
    ownership_history_id: origOhId,
    is_rollback_payment: false,
    rollback_case_id: null,
    created_at: '2026-12-13T09:00:00.000Z',
    updated_at: '2026-12-14T07:00:00.000Z',
  };
  store.paymentTransactions.push(payTx);
  store.paymentAttributions.push({
    id: store.nextPaymentAttributionId++,
    organization_id: 1,
    payment_transaction_id: txId,
    case_id: rbTargetCase.id,
    previous_owner_id: null,
    attributed_owner_id: origOwnerId,
    ownership_history_id: origOhId,
    attribution_status: attr.attribution_status,
    resolution_reason: null,
    is_active: true,
    attributed_by: 1,
    attributed_at: '2026-12-13T09:00:00.000Z',
  });
  store.paymentDecisions.push({
    id: store.nextPaymentDecisionId++,
    organization_id: 1,
    payment_transaction_id: txId,
    previous_decision: 'PENDING_REVIEW',
    new_decision: 'PAID',
    reason: 'Original full foreclosure receipt verified in nodal account',
    decided_by: 1,
    decided_at: '2026-12-14T07:00:00.000Z',
  });

  // Close open ownership interval on settlement
  const openOh = store.ownershipHistory.find(
    (oh) => oh.case_id === rbTargetCase.id && oh.released_at === null
  );
  if (openOh) {
    openOh.released_at = '2026-12-14T07:05:00.000Z';
  }
  store.caseSettlements.push({
    id: store.nextSettlementId++,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    case_id: rbTargetCase.id,
    confirmed_paid_total: fcAmt,
    foreclosure_amount: fcAmt,
    settlement_amount: fcAmt,
    settlement_notes: 'Confirmed settled prior to post-settlement rollback audit.',
    confirmed_by: 1,
    confirmed_at: '2026-12-14T07:05:00.000Z',
    is_active: true,
  });

  // Assign rollback to Rahul Verma (#2) while preserving original_owner_id = 4 (Amit Joshi) untouched
  rbTargetCase.case_status = 'ROLLBACK_ASSIGNED';
  rbTargetCase.settlement_status = 'CONFIRMED_SETTLED';
  rbTargetCase.current_owner_id = null;
  rbTargetCase.is_locked = true;
  rbTargetCase.updated_at = '2026-12-18T10:30:00.000Z';

  store.caseStatusHistory.push({
    id: store.nextCaseStatusHistoryId++,
    organization_id: 1,
    case_id: rbTargetCase.id,
    from_status: 'ALREADY_PAID',
    to_status: 'ROLLBACK_ASSIGNED',
    changed_by: 1,
    source_event: 'ROLLBACK_ASSIGNED',
    remarks: 'Post-settlement rollback assigned to Rahul Verma while preserving original owner credit.',
    created_at: '2026-12-18T10:30:00.000Z',
  });

  const origOwner = store.users.find((u) => u.id === origOwnerId);
  const rbId = store.nextRollbackCaseId++;
  store.rollbackCases.push({
    id: rbId,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    case_id: rbTargetCase.id,
    cycle_no: 1,
    rollback_code: 'RB-DEMO-0001',
    original_owner_id: origOwnerId,
    original_ownership_history_id: origOhId,
    original_payment_transaction_id: txId,
    original_payment_amount: fcAmt,
    original_payment_type: 'DAC',
    original_credit_snapshot_json: {
      original_owner_id: origOwnerId,
      original_owner_name: origOwner?.full_name ?? 'Amit Joshi',
      dac_paid_total: fcAmt,
      ecs_paid_total: '0.00',
      special_paid_total: '0.00',
    },
    rollback_status: 'ROLLBACK_ASSIGNED',
    current_rollback_executive_id: 2,
    rollback_assigned_at: '2026-12-18T10:30:00.000Z',
    rollback_closed_at: null,
    rollback_remarks: 'Post-settlement client audit flagged short interest component; verify customer NDC & fee waiver.',
    closure_outcome: null,
    closure_notes: null,
    assigned_by: 1,
    closed_by: null,
    is_active: true,
    created_at: '2026-12-18T10:30:00.000Z',
    updated_at: '2026-12-18T10:30:00.000Z',
  });

  store.rollbackAssignments.push({
    id: store.nextRollbackAssignmentId++,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    rollback_case_id: rbId,
    case_id: rbTargetCase.id,
    rollback_executive_id: 2,
    assigned_by: 1,
    assigned_at: '2026-12-18T10:30:00.000Z',
    released_at: null,
    remarks: 'Post-settlement client audit flagged short interest component; verify customer NDC & fee waiver.',
    is_active: true,
  });

  store.rollbackHistory.push({
    id: store.nextRollbackHistoryId++,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    rollback_case_id: rbId,
    case_id: rbTargetCase.id,
    event_type: 'ROLLBACK_ASSIGNED',
    from_status: 'ALREADY_PAID',
    to_status: 'ROLLBACK_ASSIGNED',
    actor_id: 1,
    remarks: 'Post-settlement client audit flagged short interest component; verify customer NDC & fee waiver.',
    metadata_json: {
      rollback_executive_id: 2,
      original_owner_id: origOwnerId,
      original_credit_preserved: true,
    },
    created_at: '2026-12-18T10:30:00.000Z',
  });

  // R3-R5 Demo: New Paid DAC payment received during Rahul Verma's (#2) rollback assignment
  // -> Credits Rahul Verma (#2) without altering Amit Joshi's (#4) original credit or regular ownership history.
  const rbPayTs = '2026-12-19T08:15:00.000Z';
  const rbAttr = resolveIntervalInStore(rbTargetCase.id, rbPayTs, 'PAID');
  const rbPayId = store.nextPaymentTxId++;
  store.paymentTransactions.push({
    id: rbPayId,
    organization_id: 1,
    client_id: rbTargetCase.client_id,
    case_id: rbTargetCase.id,
    agreement_id: rbTargetCase.agreement_id,
    upload_batch_id: store.paymentBatches[0]?.id ?? null,
    transaction_code: `PAY-DEMO-${String(rbPayId).padStart(4, '0')}`,
    source_reference: 'UTR-RB-NEW-9941',
    payment_idempotency_key: crypto
      .createHash('sha256')
      .update(`${rbTargetCase.client_id}|${rbTargetCase.agreement_id}|${rbPayTs}|5400.00|DAC|UTR-RB-NEW-9941`)
      .digest('hex'),
    amount: '5400.00',
    payment_type: 'DAC',
    raw_payment_date: '2026-12-19',
    raw_payment_time: '13:45:00',
    raw_timestamp_string: '2026-12-19 13:45:00 IST',
    payment_ts: rbPayTs,
    decision_status: 'PAID',
    decision_by: 1,
    decision_at: '2026-12-19T09:00:00.000Z',
    decision_reason: 'Rollback differential interest recovery collected via DAC (R3-R5)',
    attribution_status: rbAttr.attribution_status,
    attributed_owner_id: rbAttr.attributed_owner_id,
    ownership_history_id: null,
    is_rollback_payment: true,
    rollback_case_id: rbId,
    created_at: '2026-12-19T09:00:00.000Z',
    updated_at: '2026-12-19T09:00:00.000Z',
  });
  store.paymentAttributions.push({
    id: store.nextPaymentAttributionId++,
    organization_id: 1,
    payment_transaction_id: rbPayId,
    case_id: rbTargetCase.id,
    previous_owner_id: null,
    attributed_owner_id: rbAttr.attributed_owner_id,
    ownership_history_id: null,
    attribution_status: rbAttr.attribution_status,
    resolution_reason: 'Attributed to rollback executive interval [rollback_assigned_at, released_at)',
    is_active: true,
    attributed_by: 1,
    attributed_at: '2026-12-19T09:00:00.000Z',
  });
  store.paymentDecisions.push({
    id: store.nextPaymentDecisionId++,
    organization_id: 1,
    payment_transaction_id: rbPayId,
    previous_decision: 'PENDING_REVIEW',
    new_decision: 'PAID',
    reason: 'Confirmed PAID on rollback upload (Decision column)',
    decided_by: 1,
    decided_at: '2026-12-19T09:00:00.000Z',
  });

  const seededR2Tx = store.paymentTransactions.find(
    (pt) => pt.organization_id === 1 && pt.attribution_status === 'ALREADY_PAID_NO_OWNER'
  );
  store.notifications.push(
    {
      id: store.nextNotificationId++,
      organization_id: 1,
      user_id: 1,
      type: 'ALREADY_PAID_NO_OWNER',
      title: 'Already Paid - No Owner Recorded',
      message: `Case ${seededR2Tx?.agreement_id ?? 'N/A'} settled directly while unassigned; listed in Already Paid - No Owner.`,
      entity_type: 'case',
      entity_id: String(seededR2Tx?.case_id ?? ''),
      route: '/payments?tab=ALREADY_PAID_NO_OWNER',
      is_read: false,
      read_at: null,
      created_at: '2026-12-16T05:00:00.000Z',
    },
    {
      id: store.nextNotificationId++,
      organization_id: 1,
      user_id: 2,
      type: 'ROLLBACK_ASSIGNED',
      title: 'Rollback Case & Credit Updated',
      message: `Rollback ${rbTargetCase.agreement_id} (${rbPayId ? '₹5,400.00 DAC' : 'assigned'}) credited to your rollback interval.`,
      entity_type: 'rollback_case',
      entity_id: String(rbId),
      route: '/rollback',
      is_read: false,
      read_at: null,
      created_at: '2026-12-19T09:00:00.000Z',
    }
  );
}

seedDemoCases();
seedDemoPhase4();
seedDemoPhase5();
seedDemoPhase6();

