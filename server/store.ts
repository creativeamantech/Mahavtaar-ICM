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
  | 'REASSIGN_PAID_CASE';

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
  small_case_pos_limit?: string;
  small_case_emi_limit?: string;
  small_case_rule_mode?: 'AND' | 'OR';
  expected_master_headers?: string[] | null;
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
  father_or_spouse_name?: string | null;
  mobile_number: string;
  alternate_mobile?: string | null;
  email?: string | null;
  ref1_name: string | null;
  ref1_mobile: string | null;
  ref2_name: string | null;
  ref2_mobile: string | null;
  co_borrower_name?: string | null;
  co_borrower_mobile?: string | null;
  guarantor_name?: string | null;
  guarantor_mobile?: string | null;
  city: string;
  state: string | null;
  current_address?: string | null;
  permanent_address?: string | null;
  office_address?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  employer_name?: string | null;
  bucket: string;
  product_type?: string | null;
  branch_name?: string | null;
  sanctioned_loan_amount?: string | null;
  tenure_months?: number | null;
  emi_paid_count?: number | null;
  emi_pending_count?: number | null;
  dpd_days?: number | null;
  emi_due_day?: number | null;
  overdue_amount?: string | null;
  disbursal_date?: string | null;
  first_emi_date?: string | null;
  maturity_date?: string | null;
  nach_status?: string | null;
  last_bank_payment_date?: string | null;
  last_bank_payment_amount?: string | null;
  allocation_month?: string | null;
  asset_description?: string | null;
  registration_number?: string | null;
  engine_number?: string | null;
  chassis_number?: string | null;
  extra_attributes_json?: Record<string, string> | null;
  missing_columns_json?: string[] | null;
  last_enriched_at?: string | null;
  emi_amount: string;
  principal_outstanding: string;
  bcc_pending: string;
  penal_pending: string;
  approximate_foreclosure_amount: string;
  current_owner_id: number | null;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  zero_credit_excluded?: boolean;
  zero_credit_reason?: string | null;
  first_call_owner_id?: number | null;
  first_called_at?: string | null;
  last_feedback_text: string | null;
  last_feedback_at: string | null;
  last_availability: string | null;
  last_standard_feedback: string | null;
  last_non_contactable_reason: string | null;
  last_feedback_type: string | null;
  last_ref1_availability: string | null;
  last_ref1_standard_feedback: string | null;
  last_ref1_non_contactable_reason: string | null;
  last_ref1_feedback: string | null;
  last_ref2_availability: string | null;
  last_ref2_standard_feedback: string | null;
  last_ref2_non_contactable_reason: string | null;
  last_ref2_feedback: string | null;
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
  availability: string | null;
  standard_feedback: string | null;
  non_contactable_reason: string | null;
  detailed_feedback: string | null;
  ref1_availability: string | null;
  ref1_standard_feedback: string | null;
  ref1_non_contactable_reason: string | null;
  ref1_detailed_feedback: string | null;
  ref2_availability: string | null;
  ref2_standard_feedback: string | null;
  ref2_non_contactable_reason: string | null;
  ref2_detailed_feedback: string | null;
  feedback_type: string | null;
  auto_release_request_id: number | null;
  call_session_id?: number | null;
  call_duration_seconds?: number | null;
  feedback_gap_seconds?: number | null;
  dialed_slot?: 'MAIN' | 'REF1' | 'REF2' | 'ALT' | null;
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
  import_mode?: 'MASTER_ALLOCATION' | 'VLOOKUP_ENRICH';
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
  source_headers?: string[] | null;
  missing_expected_columns?: string[] | null;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  duplicate_rows: number;
  new_cases_count: number;
  updated_cases_count: number;
  skipped_unchanged_count: number;
  enriched_cases_count?: number;
  unmatched_rows_count?: number;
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
  action_type: 'INSERT' | 'UPDATE' | 'ENRICH' | 'UNMATCHED' | 'SKIP_UNCHANGED' | 'DUPLICATE' | 'ERROR';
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
  request_kind?: 'PEER_TRANSFER' | 'MANAGEMENT_DIRECT_REASSIGN';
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

// Phase 6 Replacement: Reassign Paid Cases (Management-Only, Immutable Attribution)
export interface PaidCaseReassignmentRecord {
  id: number;
  reassignment_code: string;
  organization_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  previous_executive_id: number | null;
  new_executive_id: number;
  reassigned_by: number;
  reassigned_at: string;
  reassigned_date_ist: string;
  reassigned_time_ist: string;
  reason: string;
  previous_ownership_history_id: number | null;
  new_ownership_history_id: number;
  settlement_status_snapshot: SettlementStatus;
  case_status_snapshot: CaseStatus;
  created_at: string;
}

export function formatIstDateTimeParts(utcIso: string): { dateIst: string; timeIst: string } {
  const ms = Date.parse(utcIso);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const ist = new Date(safeMs + 330 * 60 * 1000);
  const dateIst = ist.toISOString().slice(0, 10);
  const timeIst = `${ist.toISOString().slice(11, 19)} IST`;
  return { dateIst, timeIst };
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

export interface ClientBucketRuleRecord {
  id: number;
  organization_id: number;
  client_id: number;
  bucket_code: string;
  display_label: string;
  required_emis: number;
  main_min_emis: number;
  team_min_emis: number;
  rollback_min_emis: number;
  main_allows_pos_clear: boolean;
  team_allows_pos_clear: boolean;
  main_rollback_allows_pos_clear: boolean;
  team_rollback_allows_pos_clear: boolean;
  settlement_counts_for_main: boolean;
  settlement_counts_for_team: boolean;
  rollback_excludes_settlement: boolean;
  foreclosure_counts_for_main: boolean;
  foreclosure_counts_for_team: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MonthlyTargetRecord {
  id: number;
  organization_id: number;
  client_id: number | null;
  executive_id: number | null;
  bucket_code: string | null;
  target_name: string;
  target_month: string;
  target_percentage: string;
  start_date: string;
  end_date: string;
  target_scope: 'MAIN' | 'TEAM' | 'BOTH';
  is_active: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export interface CaseCallSessionRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  user_id: number;
  phone_slot: 'MAIN' | 'REF1' | 'REF2' | 'ALT';
  masked_number: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  feedback_id: number | null;
  status: 'OPEN' | 'COMPLETED' | 'ABANDONED';
}

export type WorkStateCode = 'WORKING' | 'ON_BREAK' | 'IDLE';

export interface UserWorkSessionRecord {
  id: number;
  organization_id: number;
  user_id: number;
  state: WorkStateCode;
  reason: string | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  last_heartbeat_at: string;
}

export interface ManagementPingRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  from_user_id: number;
  category: 'ATTENTION_NEEDED' | 'PAID_VERIFICATION' | 'ESCALATION' | 'DISPUTE' | 'OTHER';
  note: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  resolved_by: number | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

export type CustomFeedbackOptionCategory =
  | 'STANDARD_FEEDBACK'
  | 'NON_CONTACTABLE_REASON'
  | 'FEEDBACK_TYPE';

export interface CustomFeedbackOptionRecord {
  id: number;
  organization_id: number;
  category: CustomFeedbackOptionCategory;
  label: string;
  is_active: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export function maskPhoneNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).trim();
  if (!digits) return null;
  if (digits.length <= 4) return 'XXXX';
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function isSmallCase(c: CaseRecord, client?: ClientRecord | null): boolean {
  const posLimit = Number(client?.small_case_pos_limit ?? '25000.00');
  const emiLimit = Number(client?.small_case_emi_limit ?? '5000.00');
  const mode = client?.small_case_rule_mode ?? 'AND';
  const pos = Number(c.principal_outstanding);
  const emi = Number(c.emi_amount);
  const posOk = posLimit > 0 ? pos <= posLimit : true;
  const emiOk = emiLimit > 0 ? emi <= emiLimit : true;
  if (mode === 'OR') return (posLimit > 0 && pos <= posLimit) || (emiLimit > 0 && emi <= emiLimit);
  return posOk && emiOk;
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

export function computeApproxForeclosure(pos: string, bcc: string, penal: string): string {
  return sumDecimalStrings([pos, bcc, penal]);
}

export function normalizeBucketCode(raw: string): string {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '_');
  if (!s) return 'B1';
  if (s === '0' || s === 'X' || s === 'B0' || s === 'BX' || s === 'BUCKET_0' || s === 'BUCKET_X') return 'B0';
  if (s === '1' || s === 'B1' || s === 'BUCKET_1') return 'B1';
  if (s === '2' || s === 'B2' || s === 'BUCKET_2') return 'B2';
  if (s === '3' || s === 'B3' || s === 'BUCKET_3') return 'B3';
  if (s === '4' || s === 'B4' || s === 'BUCKET_4') return 'B4';
  if (s === '5' || s === 'B5' || s === 'BUCKET_5') return 'B5';
  if (s === '6' || s === 'B6' || s === 'B6+' || s.startsWith('B6') || s === 'NPA' || s === 'WO') return 'B6+';
  if (s.includes('RECOVERY') || s === 'REC') return 'RECOVERY';
  if (s.includes('CROSS') || s === 'XSELL' || s === 'XS') return 'CROSS_SELL';
  return s;
}

const CITY_TO_STATE_MAP: Record<string, string> = {
  BHOPAL: 'Madhya Pradesh',
  INDORE: 'Madhya Pradesh',
  JABALPUR: 'Madhya Pradesh',
  GWALIOR: 'Madhya Pradesh',
  UJJAIN: 'Madhya Pradesh',
  REWA: 'Madhya Pradesh',
  SAGAR: 'Madhya Pradesh',
  SURAT: 'Gujarat',
  AHMEDABAD: 'Gujarat',
  VADODARA: 'Gujarat',
  ANAND: 'Gujarat',
  RAJKOT: 'Gujarat',
  NAGPUR: 'Maharashtra',
  MUMBAI: 'Maharashtra',
  PUNE: 'Maharashtra',
  NASHIK: 'Maharashtra',
  THANE: 'Maharashtra',
  RAIPUR: 'Chhattisgarh',
  BILASPUR: 'Chhattisgarh',
  JAIPUR: 'Rajasthan',
  UDAIPUR: 'Rajasthan',
  KOTA: 'Rajasthan',
  JODHPUR: 'Rajasthan',
  DELHI: 'Delhi NCR',
  'NEW DELHI': 'Delhi NCR',
  GURUGRAM: 'Haryana',
  FARIDABAD: 'Haryana',
  NOIDA: 'Uttar Pradesh',
  LUCKNOW: 'Uttar Pradesh',
  KANPUR: 'Uttar Pradesh',
  VARANASI: 'Uttar Pradesh',
  BENGALURU: 'Karnataka',
  BANGALORE: 'Karnataka',
  MYSURU: 'Karnataka',
  HYDERABAD: 'Telangana',
  CHENNAI: 'Tamil Nadu',
  COIMBATORE: 'Tamil Nadu',
  KOLKATA: 'West Bengal',
  CHANDIGARH: 'Chandigarh',
  PATNA: 'Bihar',
};

export function inferStateFromCity(city: string | null | undefined, explicitState?: string | null): string | null {
  const cleanExplicit = String(explicitState ?? '').trim();
  if (cleanExplicit) return cleanExplicit;
  const key = String(city ?? '').trim().toUpperCase();
  if (!key) return null;
  return CITY_TO_STATE_MAP[key] ?? null;
}

export const IDFC_DEFAULT_BUCKETS: Array<{ bucket_code: string; display_label: string; required_emis: number }> = [
  { bucket_code: 'B0', display_label: 'Bucket X / 0', required_emis: 1 },
  { bucket_code: 'B1', display_label: 'Bucket 1', required_emis: 2 },
  { bucket_code: 'B2', display_label: 'Bucket 2', required_emis: 3 },
  { bucket_code: 'B3', display_label: 'Bucket 3', required_emis: 4 },
  { bucket_code: 'B4', display_label: 'Bucket 4', required_emis: 5 },
  { bucket_code: 'B5', display_label: 'Bucket 5', required_emis: 6 },
  { bucket_code: 'B6+', display_label: 'Bucket 6+ (>5)', required_emis: 6 },
  { bucket_code: 'RECOVERY', display_label: 'Recovery Pool', required_emis: 1 },
  { bucket_code: 'CROSS_SELL', display_label: 'Cross-Sell Pool', required_emis: 1 },
];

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
  nextPaidCaseReassignmentId: 1,
  nextCaseStatusHistoryId: 1,
  nextNotificationId: 1,
  nextBucketRuleId: 1,
  nextTargetId: 1,
  nextSessionId: 1,
  nextCallSessionId: 1,
  nextWorkSessionId: 1,
  nextManagementPingId: 1,
  nextCustomFeedbackOptionId: 1,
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
      small_case_pos_limit: '25000.00',
      small_case_emi_limit: '5000.00',
      small_case_rule_mode: 'AND',
      expected_master_headers: null,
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
      small_case_pos_limit: '20000.00',
      small_case_emi_limit: '4500.00',
      small_case_rule_mode: 'AND',
      expected_master_headers: null,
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
      small_case_pos_limit: '30000.00',
      small_case_emi_limit: '6000.00',
      small_case_rule_mode: 'OR',
      expected_master_headers: null,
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
  paidCaseReassignments: [] as PaidCaseReassignmentRecord[],
  caseStatusHistory: [] as CaseStatusHistoryRecord[],
  notifications: [] as NotificationRecord[],
  clientBucketRules: [] as ClientBucketRuleRecord[],
  monthlyTargets: [] as MonthlyTargetRecord[],
  callSessions: [] as CaseCallSessionRecord[],
  workSessions: [] as UserWorkSessionRecord[],
  managementPings: [] as ManagementPingRecord[],
  customFeedbackOptions: [] as CustomFeedbackOptionRecord[],
  activeUserCaseMap: new Map<number, { case_id: number; opened_at: string }>(),
  sessions: new Map<string, SessionRecord>(),
  auditLogs: [] as AuditRecord[],
  idempotencyStore: new Map<string, IdempotencyRecord>(),
};

export function seedDefaultBucketRulesForClient(orgId: number, clientId: number): ClientBucketRuleRecord[] {
  const created: ClientBucketRuleRecord[] = [];
  const ts = nowIso();
  for (const def of IDFC_DEFAULT_BUCKETS) {
    const existing = store.clientBucketRules.find(
      (r) => r.organization_id === orgId && r.client_id === clientId && r.bucket_code === def.bucket_code
    );
    if (existing) {
      created.push(existing);
      continue;
    }
    const row: ClientBucketRuleRecord = {
      id: store.nextBucketRuleId++,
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
      created_at: ts,
      updated_at: ts,
    };
    store.clientBucketRules.push(row);
    created.push(row);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Seed 180 Deterministic Demo Cases + Historical Ownership & Feedback
// ---------------------------------------------------------------------------
function seedDemoCases() {
  let rng = 20261220;
  const rnd = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  // Weighted city selection so Priority #1..#6 decreasing agreement counts stay deterministic
  const weightedCities = [
    'Bhopal', 'Bhopal', 'Bhopal', 'Bhopal', 'Bhopal',
    'Indore', 'Indore', 'Indore', 'Indore',
    'Surat', 'Surat', 'Surat',
    'Nagpur', 'Nagpur',
    'Anand', 'Anand',
    'Raipur',
  ];
  const weightedBuckets = ['B0', 'B1', 'B1', 'B2', 'B2', 'B3', 'B3', 'B4', 'B5', 'B6+', 'RECOVERY', 'CROSS_SELL'];
  const firstNames = [
    'Ravi', 'Sunita', 'Mohan', 'Kavita', 'Imran', 'Pooja', 'Deepak', 'Lata',
    'Harish', 'Meena', 'Arjun', 'Fatima', 'Sandeep', 'Nisha', 'Rohan', 'Geeta',
  ];
  const lastNames = ['Kumar', 'Devi', 'Lal', 'Rao', 'Khan', 'Jain', 'Soni', 'Patil', 'Gupta', 'Yadav'];
  const feedbackSamples: Array<{
    status: string;
    availability: 'Yes' | 'No' | 'Third Party';
    std: string;
    ncReason: string | null;
    fbType: 'Paid' | 'Hold' | 'Release';
    text: string;
    ref1Avail: 'Yes' | 'No' | 'Third Party' | null;
    ref1Std: string | null;
    ref1Nc: string | null;
    ref1Text: string | null;
    ref2Avail: 'Yes' | 'No' | 'Third Party' | null;
    ref2Std: string | null;
    ref2Nc: string | null;
    ref2Text: string | null;
  }> = [
    {
      status: 'PROMISE_TO_PAY',
      availability: 'Yes',
      std: 'PTP',
      ncReason: null,
      fbType: 'Hold',
      text: 'Customer promised EMI payment by 25th of month',
      ref1Avail: null,
      ref1Std: null,
      ref1Nc: null,
      ref1Text: null,
      ref2Avail: null,
      ref2Std: null,
      ref2Nc: null,
      ref2Text: null,
    },
    {
      status: 'CONTACTED',
      availability: 'Yes',
      std: 'CB',
      ncReason: null,
      fbType: 'Hold',
      text: 'Spoke on call; requested payment link callback at 5 PM',
      ref1Avail: null,
      ref1Std: null,
      ref1Nc: null,
      ref1Text: null,
      ref2Avail: null,
      ref2Std: null,
      ref2Nc: null,
      ref2Text: null,
    },
    {
      status: 'NOT_REACHABLE',
      availability: 'No',
      std: 'Non Contactable',
      ncReason: 'Switch off',
      fbType: 'Hold',
      text: 'Phone switched off on 2 morning attempts',
      ref1Avail: 'Third Party',
      ref1Std: 'CB',
      ref1Nc: null,
      ref1Text: 'Brother confirmed borrower returns after 7 PM',
      ref2Avail: 'No',
      ref2Std: 'RNR',
      ref2Nc: null,
      ref2Text: 'REF 2 rang continuously without answer',
    },
    {
      status: 'NOT_REACHABLE',
      availability: 'No',
      std: 'RNR',
      ncReason: null,
      fbType: 'Hold',
      text: 'Main mobile rang 3 times, no response',
      ref1Avail: 'Yes',
      ref1Std: 'PTP',
      ref1Nc: null,
      ref1Text: 'Spouse committed to remind borrower by tomorrow',
      ref2Avail: 'No',
      ref2Std: 'Non Contactable',
      ref2Nc: 'Out of Reach',
      ref2Text: 'REF 2 number currently out of network coverage',
    },
    {
      status: 'DISPUTE',
      availability: 'Yes',
      std: 'Disputed Case',
      ncReason: null,
      fbType: 'Hold',
      text: 'Customer disputed late-fee charges; shared statement',
      ref1Avail: null,
      ref1Std: null,
      ref1Nc: null,
      ref1Text: null,
      ref2Avail: null,
      ref2Std: null,
      ref2Nc: null,
      ref2Text: null,
    },
    {
      status: 'CONTACTED',
      availability: 'Yes',
      std: 'Paid',
      ncReason: null,
      fbType: 'Paid',
      text: 'Borrower stated UPI payment done; shared reference for verification',
      ref1Avail: null,
      ref1Std: null,
      ref1Nc: null,
      ref1Text: null,
      ref2Avail: null,
      ref2Std: null,
      ref2Nc: null,
      ref2Text: null,
    },
    {
      status: 'NOT_REACHABLE',
      availability: 'No',
      std: 'Non Contactable',
      ncReason: 'Switch off',
      fbType: 'Release',
      text: 'Main mobile switched off across morning and evening slots',
      ref1Avail: 'No',
      ref1Std: 'RNR',
      ref1Nc: null,
      ref1Text: 'REF 1 rang continuously with no response',
      ref2Avail: 'No',
      ref2Std: 'Non Contactable',
      ref2Nc: 'Out of Reach',
      ref2Text: 'REF 2 number out of network coverage; all 3 contacts unreachable',
    },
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
    const city = weightedCities[Math.floor(rnd() * weightedCities.length)];
    const bucket = weightedBuckets[Math.floor(rnd() * weightedBuckets.length)];
    const isSmallTierSeed = i % 4 === 0;
    const emiNum = isSmallTierSeed
      ? Math.round((1800 + rnd() * 3000) / 100) * 100
      : Math.round((5200 + rnd() * 21000) / 100) * 100;
    const posNum = isSmallTierSeed
      ? Math.round((6500 + rnd() * 18000) / 100) * 100
      : Math.round((32000 + rnd() * 850000) / 100) * 100;
    const bccNum = Math.round((emiNum * 0.12) / 10) * 10;
    const penalNum = Math.round((posNum * 0.025) / 10) * 10;
    const fcNum = posNum + bccNum + penalNum;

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

    const ref1Name = `${firstNames[(i + 5) % firstNames.length]} ${lastNames[(i * 2 + 1) % lastNames.length]}`;
    const ref1Mobile = `97${String(14000000 + i * 317 + Math.floor(rnd() * 70)).padStart(8, '0')}`;
    const ref2Name = i % 7 === 0 ? null : `${firstNames[(i + 9) % firstNames.length]} ${lastNames[(i * 4 + 2) % lastNames.length]}`;
    const ref2Mobile = i % 7 === 0 ? null : `96${String(31000000 + i * 523 + Math.floor(rnd() * 70)).padStart(8, '0')}`;

    const products = ['Two Wheeler Loan', 'Personal Loan', 'Auto Loan', 'Business Loan', 'Consumer Durable'];
    const vehicles = ['Honda Activa 6G', 'Bajaj Pulsar 150', 'Maruti Swift VXI', 'Hero Splendor Plus', 'Hyundai i20'];
    const dpdVal = bucket === 'B0' ? 12 : bucket === 'B1' ? 38 : bucket === 'B2' ? 67 : bucket === 'B3' ? 98 : 135;
    const productType = products[i % products.length];
    const isVehicle = productType.includes('Wheeler') || productType.includes('Auto');

    const caseRec: CaseRecord = {
      id: caseId,
      organization_id: 1,
      client_id: clientId,
      agreement_id: agreementId,
      customer_name: customerName,
      father_or_spouse_name: `S/o ${firstNames[(i + 3) % firstNames.length]} ${lastNames[(i * 3) % lastNames.length]}`,
      mobile_number: mobile,
      alternate_mobile: i % 3 === 0 ? `95${String(12000000 + i * 211).padStart(8, '0')}` : null,
      email: i % 4 === 0 ? `${customerName.toLowerCase().replace(/\s+/g, '.')}@example.in` : null,
      ref1_name: ref1Name,
      ref1_mobile: ref1Mobile,
      ref2_name: ref2Name,
      ref2_mobile: ref2Mobile,
      co_borrower_name: i % 5 === 0 ? `${firstNames[(i + 2) % firstNames.length]} ${lastNames[(i * 3) % lastNames.length]}` : null,
      co_borrower_mobile: i % 5 === 0 ? `94${String(18000000 + i * 193).padStart(8, '0')}` : null,
      guarantor_name: null,
      guarantor_mobile: null,
      city,
      state: inferStateFromCity(city),
      current_address: `Ward ${(i % 24) + 1}, Sector ${((i * 3) % 9) + 1}, Near Main Market, ${city}`,
      permanent_address: i % 3 === 0 ? `Gram Post ${city} Tehsil, ${inferStateFromCity(city)}` : null,
      office_address: i % 4 === 0 ? `Industrial Area Phase ${(i % 3) + 1}, ${city}` : null,
      pincode: String(452001 + (i % 89)),
      landmark: i % 2 === 0 ? `Opp. City Hospital` : null,
      employer_name: i % 3 === 0 ? 'Self Employed / Kirana Store' : 'Private Ltd Service',
      bucket,
      product_type: productType,
      branch_name: `${city} Main Hub`,
      sanctioned_loan_amount: (posNum * 1.45).toFixed(2),
      tenure_months: 24 + (i % 3) * 12,
      emi_paid_count: 4 + (i % 10),
      emi_pending_count: 1 + (i % 6),
      dpd_days: dpdVal,
      emi_due_day: ((i * 5) % 25) + 1,
      overdue_amount: (emiNum * (1 + (i % 3))).toFixed(2),
      disbursal_date: '2025-06-15',
      first_emi_date: '2025-07-10',
      maturity_date: '2027-06-10',
      nach_status: i % 2 === 0 ? 'BOUNCED_INSUFFICIENT_FUNDS' : 'PENDING_PRESENTATION',
      last_bank_payment_date: i % 3 === 0 ? '2026-10-10' : null,
      last_bank_payment_amount: i % 3 === 0 ? emiNum.toFixed(2) : null,
      allocation_month: '2026-12',
      asset_description: isVehicle ? vehicles[i % vehicles.length] : null,
      registration_number: isVehicle ? `MP09CD${String(1100 + i).slice(-4)}` : null,
      engine_number: isVehicle ? `ENG${String(884200 + i)}` : null,
      chassis_number: isVehicle ? `CHS${String(991000 + i)}` : null,
      extra_attributes_json: {
        Zone: city === 'Bhopal' || city === 'Indore' ? 'Central Zone' : 'West Zone',
        Dealer_Name: `${city} Motors & Finserve`,
        RM_Name: 'Vikram Deshpande',
      },
      missing_columns_json: i % 9 === 0 ? ['guarantor_name', 'permanent_address'] : null,
      last_enriched_at: null,
      emi_amount: emiNum.toFixed(2),
      principal_outstanding: posNum.toFixed(2),
      bcc_pending: bccNum.toFixed(2),
      penal_pending: penalNum.toFixed(2),
      approximate_foreclosure_amount: fcNum.toFixed(2),
      current_owner_id: ownerId,
      case_status: status,
      settlement_status: 'UNSETTLED',
      is_locked: status === 'RESTRICTED',
      last_feedback_text: hasFb ? `${fbSample.std}${fbSample.ncReason ? ` (${fbSample.ncReason})` : ''}: ${fbSample.text}` : null,
      last_feedback_at: hasFb ? '2026-12-16T09:15:00.000Z' : null,
      last_availability: hasFb ? fbSample.availability : null,
      last_standard_feedback: hasFb ? fbSample.std : null,
      last_non_contactable_reason: hasFb ? fbSample.ncReason : null,
      last_feedback_type: hasFb ? fbSample.fbType : null,
      last_ref1_availability: hasFb ? fbSample.ref1Avail : null,
      last_ref1_standard_feedback: hasFb ? fbSample.ref1Std : null,
      last_ref1_non_contactable_reason: hasFb ? fbSample.ref1Nc : null,
      last_ref1_feedback: hasFb ? fbSample.ref1Text : null,
      last_ref2_availability: hasFb ? fbSample.ref2Avail : null,
      last_ref2_standard_feedback: hasFb ? fbSample.ref2Std : null,
      last_ref2_non_contactable_reason: hasFb ? fbSample.ref2Nc : null,
      last_ref2_feedback: hasFb ? fbSample.ref2Text : null,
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
        feedback_code: 'TELECALL_DISPOSITION',
        remarks: fbSample.text,
        availability: fbSample.availability,
        standard_feedback: fbSample.std,
        non_contactable_reason: fbSample.ncReason,
        detailed_feedback: fbSample.text,
        ref1_availability: fbSample.ref1Avail,
        ref1_standard_feedback: fbSample.ref1Std,
        ref1_non_contactable_reason: fbSample.ref1Nc,
        ref1_detailed_feedback: fbSample.ref1Text,
        ref2_availability: fbSample.ref2Avail,
        ref2_standard_feedback: fbSample.ref2Std,
        ref2_non_contactable_reason: fbSample.ref2Nc,
        ref2_detailed_feedback: fbSample.ref2Text,
        feedback_type: fbSample.fbType,
        auto_release_request_id: null,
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

  // 4. Seed historical COMMITTED Allocation Batches backing IST Date-Wise Allocation Ledger
  const seedHistoricalBatch = (
    ohFilter: (oh: (typeof store.ownershipHistory)[number]) => boolean,
    methodCode: AllocationBatchRecord['method_code'],
    sourceMode: AllocationBatchRecord['source_mode'],
    committedIso: string
  ) => {
    const matchedOh = store.ownershipHistory.filter(ohFilter);
    if (matchedOh.length === 0) return;
    const batchId = store.nextAllocationBatchId++;
    const previewRows: AllocationPreviewRow[] = [];
    const execAgg = new Map<number, { count: number; posPaise: bigint }>();
    let totalPosPaise = 0n;

    matchedOh.forEach((oh, idx) => {
      const c = store.cases.find((row) => row.id === oh.case_id);
      const u = store.users.find((usr) => usr.id === oh.owner_id);
      const cl = c ? store.clients.find((cli) => cli.id === c.client_id) : null;
      if (!c || !u) return;
      oh.assignment_batch_id = batchId;

      const clean = (c.principal_outstanding || '0').trim();
      const [w, f = ''] = clean.split('.');
      const posP = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
      totalPosPaise += posP;

      const cur = execAgg.get(u.id) ?? { count: 0, posPaise: 0n };
      cur.count += 1;
      cur.posPaise += posP;
      execAgg.set(u.id, cur);

      previewRows.push({
        batch_id: batchId,
        sequence_order: idx + 1,
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        client_id: c.client_id,
        client_name: cl?.name ?? 'Client',
        executive_id: u.id,
        executive_name: u.full_name,
        executive_code: u.employee_code,
        previous_owner_id: null,
        group_label: c.bucket,
        bucket: c.bucket,
        city: c.city,
        principal_outstanding: c.principal_outstanding,
        case_row_version: c.row_version,
      });
    });

    const fmtPaise = (p: bigint) => `${(p / 100n).toString()}.${(p % 100n).toString().padStart(2, '0')}`;
    const execSnaps: AllocationExecutiveSnapshot[] = [];
    for (const [uid, st] of execAgg.entries()) {
      const u = store.users.find((usr) => usr.id === uid);
      if (!u) continue;
      execSnaps.push({
        user_id: u.id,
        full_name: u.full_name,
        employee_code: u.employee_code,
        city: u.city,
        current_cases: 0,
        new_cases: st.count,
        projected_cases: st.count,
        max_cases: u.max_active_cases,
        current_pos: '0.00',
        new_pos: fmtPaise(st.posPaise),
        projected_pos: fmtPaise(st.posPaise),
        max_pos: u.max_active_pos,
        capacity_violated: false,
      });
    }

    const totalPosStr = fmtPaise(totalPosPaise);
    store.allocationBatches.push({
      id: batchId,
      organization_id: 1,
      client_id: null,
      strategy_id: null,
      source_mode: sourceMode,
      method_code: methodCode,
      original_filename: null,
      status: 'COMMITTED',
      config_json: { seeded: true },
      filters_json: null,
      seed_hex: null,
      preview_token: `seeded_${batchId}`,
      case_versions_json: {},
      total_selected_cases: previewRows.length,
      total_selected_pos: totalPosStr,
      allocated_cases_count: previewRows.length,
      allocated_pos: totalPosStr,
      unallocated_cases_count: 0,
      invalid_rows_count: 0,
      override_capacity_violations: false,
      allow_reassign_existing: sourceMode === 'MANUAL',
      imbalance_spread_pos: '0.00',
      imbalance_cv_pct: 4.5,
      created_by: 1,
      committed_by: 1,
      previewed_at: committedIso,
      committed_at: committedIso,
      created_at: committedIso,
    });
    store.allocationExecutives.set(batchId, execSnaps);
    store.allocationPreviewResults.set(batchId, previewRows);
  };

  seedHistoricalBatch(
    (oh) => oh.organization_id === 1 && oh.assignment_type === 'SMART_ALLOCATION',
    'POS_BALANCED',
    'ENGINE',
    '2026-10-15T05:00:00.000Z'
  );
  seedHistoricalBatch(
    (oh) => oh.organization_id === 1 && oh.assignment_type === 'MANAGEMENT_REASSIGN',
    'BUCKET_WISE',
    'MANUAL',
    '2026-11-12T06:30:00.000Z'
  );
}

function resolveIntervalInStore(
  caseId: number,
  paymentTsIso: string | null,
  decisionHint?: PaymentDecisionStatus | null
): {
  attribution_status: AttributionStatus;
  attributed_owner_id: number | null;
  ownership_history_id: number | null;
} {
  if (!paymentTsIso) {
    return {
      attribution_status: 'EXCEPTION_NO_TIMESTAMP',
      attributed_owner_id: null,
      ownership_history_id: null,
    };
  }
  const pMs = Date.parse(paymentTsIso);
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

  // R2: Paid with no owner at timestamp -> Already Paid - No Owner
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
    (t) => t.attribution_status === 'ATTRIBUTED'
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

function seedDemoReassignPaidCases() {
  // Seed 1 previously Paid/Settled case (original owner Amit Joshi #4, client 1 or 2)
  // reassigned to Rahul Verma (#2) via Reassign Paid Cases while preserving Amit's
  // historical DAC transaction and CONFIRMED_SETTLED status untouched.
  const targetCase = store.cases.find(
    (c) =>
      c.organization_id === 1 &&
      c.case_status === 'ACTIVE' &&
      c.current_owner_id === 4 &&
      (c.client_id === 1 || c.client_id === 2) &&
      !store.paymentTransactions.some((pt) => pt.case_id === c.id)
  );
  if (!targetCase) return;

  const fcAmt = targetCase.approximate_foreclosure_amount;
  const origTxId = store.nextPaymentTxId++;
  const origAttr = resolveIntervalInStore(targetCase.id, '2026-12-13T08:15:00.000Z', 'PAID');
  const origOwnerId = origAttr.attributed_owner_id ?? 4;
  const prevOhId = origAttr.ownership_history_id ?? null;

  store.paymentTransactions.push({
    id: origTxId,
    organization_id: 1,
    client_id: targetCase.client_id,
    case_id: targetCase.id,
    agreement_id: targetCase.agreement_id,
    upload_batch_id: store.paymentBatches[0]?.id ?? null,
    transaction_code: `PAY-DEMO-${String(origTxId).padStart(4, '0')}`,
    source_reference: 'UTR-ORIG-SETTLED-8812',
    payment_idempotency_key: crypto
      .createHash('sha256')
      .update(`${targetCase.client_id}|${targetCase.agreement_id}|2026-12-13T08:15:00.000Z|${fcAmt}|DAC|UTR-ORIG-SETTLED-8812`)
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
    decision_reason: 'Original foreclosure DAC receipt attributed to Amit Joshi',
    attribution_status: origAttr.attribution_status,
    attributed_owner_id: origOwnerId,
    ownership_history_id: prevOhId,
    created_at: '2026-12-13T09:00:00.000Z',
    updated_at: '2026-12-14T07:00:00.000Z',
  });
  store.paymentAttributions.push({
    id: store.nextPaymentAttributionId++,
    organization_id: 1,
    payment_transaction_id: origTxId,
    case_id: targetCase.id,
    previous_owner_id: null,
    attributed_owner_id: origOwnerId,
    ownership_history_id: prevOhId,
    attribution_status: origAttr.attribution_status,
    resolution_reason: null,
    is_active: true,
    attributed_by: 1,
    attributed_at: '2026-12-13T09:00:00.000Z',
  });
  store.paymentDecisions.push({
    id: store.nextPaymentDecisionId++,
    organization_id: 1,
    payment_transaction_id: origTxId,
    previous_decision: 'PENDING_REVIEW',
    new_decision: 'PAID',
    reason: 'Original foreclosure receipt verified in nodal account',
    decided_by: 1,
    decided_at: '2026-12-14T07:00:00.000Z',
  });

  // Close Amit Joshi's interval on settlement confirmation
  const openOh = store.ownershipHistory.find(
    (oh) => oh.case_id === targetCase.id && oh.released_at === null
  );
  if (openOh) {
    openOh.released_at = '2026-12-14T07:05:00.000Z';
  }
  store.caseSettlements.push({
    id: store.nextSettlementId++,
    organization_id: 1,
    client_id: targetCase.client_id,
    case_id: targetCase.id,
    confirmed_paid_total: fcAmt,
    foreclosure_amount: fcAmt,
    settlement_amount: fcAmt,
    settlement_notes: 'Confirmed settled prior to follow-up additional fee collection reassignment.',
    confirmed_by: 1,
    confirmed_at: '2026-12-14T07:05:00.000Z',
    is_active: true,
  });

  targetCase.case_status = 'ALREADY_PAID';
  targetCase.settlement_status = 'CONFIRMED_SETTLED';
  targetCase.is_locked = true;
  store.caseStatusHistory.push({
    id: store.nextCaseStatusHistoryId++,
    organization_id: 1,
    case_id: targetCase.id,
    from_status: 'ACTIVE',
    to_status: 'ALREADY_PAID',
    changed_by: 1,
    source_event: 'CASE_SETTLED',
    remarks: 'Confirmed settled prior to follow-up additional fee collection reassignment.',
    created_at: '2026-12-14T07:05:00.000Z',
  });

  // Management reassigns the Paid case to Rahul Verma (#2) without changing settlement_status or historical credit
  const reasTs = '2026-12-18T10:30:00.000Z';
  const newOhId = store.nextOwnershipId++;
  store.ownershipHistory.push({
    id: newOhId,
    organization_id: 1,
    client_id: targetCase.client_id,
    case_id: targetCase.id,
    owner_id: 2,
    assigned_at: reasTs,
    released_at: null,
    assignment_type: 'REASSIGN_PAID_CASE',
    assigned_by: 1,
    assignment_batch_id: null,
    transfer_reference: null,
    release_reference: null,
  });
  targetCase.current_owner_id = 2;
  targetCase.updated_at = reasTs;

  const { dateIst, timeIst } = formatIstDateTimeParts(reasTs);
  const reasId = store.nextPaidCaseReassignmentId++;
  store.paidCaseReassignments.push({
    id: reasId,
    reassignment_code: 'REAS-DEMO-0001',
    organization_id: 1,
    client_id: targetCase.client_id,
    case_id: targetCase.id,
    agreement_id: targetCase.agreement_id,
    previous_executive_id: origOwnerId,
    new_executive_id: 2,
    reassigned_by: 1,
    reassigned_at: reasTs,
    reassigned_date_ist: dateIst,
    reassigned_time_ist: timeIst,
    reason: 'Additional recovery required for residual foreclosure fee charges.',
    previous_ownership_history_id: prevOhId,
    new_ownership_history_id: newOhId,
    settlement_status_snapshot: 'CONFIRMED_SETTLED',
    case_status_snapshot: 'ALREADY_PAID',
    created_at: reasTs,
  });

  // New DAC payment received AFTER reassignment -> attributed via new ownership interval to Rahul Verma (#2)
  const newPayTs = '2026-12-19T08:15:00.000Z';
  const newAttr = resolveIntervalInStore(targetCase.id, newPayTs, 'PAID');
  const newPayId = store.nextPaymentTxId++;
  store.paymentTransactions.push({
    id: newPayId,
    organization_id: 1,
    client_id: targetCase.client_id,
    case_id: targetCase.id,
    agreement_id: targetCase.agreement_id,
    upload_batch_id: store.paymentBatches[0]?.id ?? null,
    transaction_code: `PAY-DEMO-${String(newPayId).padStart(4, '0')}`,
    source_reference: 'UTR-REAS-NEW-9941',
    payment_idempotency_key: crypto
      .createHash('sha256')
      .update(`${targetCase.client_id}|${targetCase.agreement_id}|${newPayTs}|5400.00|DAC|UTR-REAS-NEW-9941`)
      .digest('hex'),
    amount: '5400.00',
    payment_type: 'DAC',
    raw_payment_date: '2026-12-19',
    raw_payment_time: '13:45:00',
    raw_timestamp_string: '2026-12-19 13:45:00 IST',
    payment_ts: newPayTs,
    decision_status: 'PAID',
    decision_by: 1,
    decision_at: '2026-12-19T09:00:00.000Z',
    decision_reason: 'Additional differential charges collected via DAC after reassignment',
    attribution_status: newAttr.attribution_status,
    attributed_owner_id: newAttr.attributed_owner_id,
    ownership_history_id: newAttr.ownership_history_id,
    created_at: '2026-12-19T09:00:00.000Z',
    updated_at: '2026-12-19T09:00:00.000Z',
  });
  store.paymentAttributions.push({
    id: store.nextPaymentAttributionId++,
    organization_id: 1,
    payment_transaction_id: newPayId,
    case_id: targetCase.id,
    previous_owner_id: null,
    attributed_owner_id: newAttr.attributed_owner_id,
    ownership_history_id: newAttr.ownership_history_id,
    attribution_status: newAttr.attribution_status,
    resolution_reason: 'Attributed via ownership interval at payment timestamp',
    is_active: true,
    attributed_by: 1,
    attributed_at: '2026-12-19T09:00:00.000Z',
  });
  store.paymentDecisions.push({
    id: store.nextPaymentDecisionId++,
    organization_id: 1,
    payment_transaction_id: newPayId,
    previous_decision: 'PENDING_REVIEW',
    new_decision: 'PAID',
    reason: 'Confirmed PAID on post-reassignment statement',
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
      type: 'PAID_CASE_REASSIGNED',
      title: 'Paid Case Reassigned for Follow-up',
      message: `Previously Paid case ${targetCase.agreement_id} has been assigned to you for additional collection; ₹5,400.00 DAC attributed to your interval.`,
      entity_type: 'case',
      entity_id: String(targetCase.id),
      route: '/my-cases',
      is_read: false,
      read_at: null,
      created_at: '2026-12-19T09:00:00.000Z',
    }
  );
}

seedDemoCases();
seedDemoPhase4();
seedDemoPhase5();
seedDemoReassignPaidCases();

function seedDemoBankingEmiRulesAndTargets() {
  // 1. Seed IDFC defaults for all demo clients (1, 2, 3)
  for (const cl of store.clients) {
    seedDefaultBucketRulesForClient(cl.organization_id, cl.id);
  }

  // 2. Seed 3 December 2026 monthly collection targets (Mid-Month, Milestone 25, Month-End)
  const ts = nowIso();
  store.monthlyTargets.push(
    {
      id: store.nextTargetId++,
      organization_id: 1,
      client_id: null,
      executive_id: null,
      bucket_code: null,
      target_name: 'Mid-Month (10-15 Dec)',
      target_month: '2026-12',
      target_percentage: '12.00',
      start_date: '2026-12-01',
      end_date: '2026-12-15',
      target_scope: 'BOTH',
      is_active: true,
      created_by: 1,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: store.nextTargetId++,
      organization_id: 1,
      client_id: null,
      executive_id: null,
      bucket_code: null,
      target_name: '26 Dec Checkpoint',
      target_month: '2026-12',
      target_percentage: '25.00',
      start_date: '2026-12-01',
      end_date: '2026-12-26',
      target_scope: 'BOTH',
      is_active: true,
      created_by: 1,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: store.nextTargetId++,
      organization_id: 1,
      client_id: null,
      executive_id: null,
      bucket_code: null,
      target_name: 'Dec Month-End Target',
      target_month: '2026-12',
      target_percentage: '45.00',
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      target_scope: 'BOTH',
      is_active: true,
      created_by: 1,
      created_at: ts,
      updated_at: ts,
    }
  );

  // 3. Seed realistic EMI Shortfall, POS-Clear Main vs Team, POS-Capped 1-EMI, and 2-EMI Rollback scenarios
  const activeNoTxCases = store.cases.filter(
    (c) =>
      c.organization_id === 1 &&
      c.case_status === 'ACTIVE' &&
      c.current_owner_id !== null &&
      !c.is_locked &&
      !store.paymentTransactions.some((pt) => pt.case_id === c.id)
  );

  const addDemoPaidDac = (caseRec: CaseRecord, ref: string, amount: string, payTs: string) => {
    const oh = store.ownershipHistory.find(
      (o) => o.case_id === caseRec.id && o.assigned_at <= payTs && (o.released_at === null || payTs < o.released_at)
    );
    if (!oh) return;
    const txId = store.nextPaymentTxId++;
    store.paymentTransactions.push({
      id: txId,
      organization_id: 1,
      client_id: caseRec.client_id,
      case_id: caseRec.id,
      agreement_id: caseRec.agreement_id,
      upload_batch_id: store.paymentBatches[0]?.id ?? null,
      transaction_code: `PAY-EMI-${String(txId).padStart(4, '0')}`,
      source_reference: ref,
      payment_idempotency_key: crypto
        .createHash('sha256')
        .update(`${caseRec.client_id}|${caseRec.agreement_id}|${payTs}|${amount}|DAC|${ref}`)
        .digest('hex'),
      amount,
      payment_type: 'DAC',
      raw_payment_date: payTs.slice(0, 10),
      raw_payment_time: '12:30:00',
      raw_timestamp_string: `${payTs.slice(0, 10)} 12:30:00 IST`,
      payment_ts: payTs,
      decision_status: 'PAID',
      decision_by: 1,
      decision_at: payTs,
      decision_reason: 'Banking EMI demo verification seed',
      attribution_status: 'ATTRIBUTED',
      attributed_owner_id: oh.owner_id,
      ownership_history_id: oh.id,
      created_at: payTs,
      updated_at: payTs,
    });
    store.paymentAttributions.push({
      id: store.nextPaymentAttributionId++,
      organization_id: 1,
      payment_transaction_id: txId,
      case_id: caseRec.id,
      previous_owner_id: null,
      attributed_owner_id: oh.owner_id,
      ownership_history_id: oh.id,
      attribution_status: 'ATTRIBUTED',
      resolution_reason: 'Attributed via ownership interval at payment timestamp',
      is_active: true,
      attributed_by: 1,
      attributed_at: payTs,
    });
    store.paymentDecisions.push({
      id: store.nextPaymentDecisionId++,
      organization_id: 1,
      payment_transaction_id: txId,
      previous_decision: 'PENDING_REVIEW',
      new_decision: 'PAID',
      reason: 'Banking EMI demo verification seed',
      decided_by: 1,
      decided_at: payTs,
    });
  };

  // Scenario A: 1 EMI Short (EMI = 1000, DAC = 800 -> 1 EMI Short = 200)
  if (activeNoTxCases[0]) {
    const c = activeNoTxCases[0];
    c.emi_amount = '1000.00';
    c.principal_outstanding = '15000.00';
    c.bcc_pending = '250.00';
    c.penal_pending = '400.00';
    c.approximate_foreclosure_amount = computeApproxForeclosure(c.principal_outstanding, c.bcc_pending, c.penal_pending);
    c.settlement_status = 'PARTIAL_PAID';
    addDemoPaidDac(c, 'UTR-SHORT-1EMI-800', '800.00', '2026-12-17T07:00:00.000Z');
  }

  // Scenario B: POS Clear < 1 EMI (POS = 3000, EMI = 5000, DAC = 3000 -> Main Paid & Main RB YES, Team Paid & Team RB NO)
  if (activeNoTxCases[1]) {
    const c = activeNoTxCases[1];
    c.emi_amount = '5000.00';
    c.principal_outstanding = '3000.00';
    c.bcc_pending = '300.00';
    c.penal_pending = '150.00';
    c.approximate_foreclosure_amount = computeApproxForeclosure(c.principal_outstanding, c.bcc_pending, c.penal_pending);
    c.settlement_status = 'PARTIAL_PAID';
    addDemoPaidDac(c, 'UTR-POSCLR-MAIN-ONLY', '3000.00', '2026-12-17T08:00:00.000Z');
  }

  // Scenario C: POS-Capped EMI (POS = 3000, EMI = 2000, DAC = 4000 -> Only 1 full EMI, Main RB YES, Team Paid YES, Team RB NO)
  if (activeNoTxCases[2]) {
    const c = activeNoTxCases[2];
    c.emi_amount = '2000.00';
    c.principal_outstanding = '3000.00';
    c.bcc_pending = '600.00';
    c.penal_pending = '500.00';
    c.approximate_foreclosure_amount = computeApproxForeclosure(c.principal_outstanding, c.bcc_pending, c.penal_pending);
    c.settlement_status = 'PARTIAL_PAID';
    addDemoPaidDac(c, 'UTR-POSCAP-1EMI-4000', '4000.00', '2026-12-18T06:00:00.000Z');
  }

  // Scenario D: 2+ EMIs cleared Rollback case (POS = 48000, EMI = 6000, DAC = 13500 -> 2 full EMIs + 3 EMI Short = 4500)
  if (activeNoTxCases[3]) {
    const c = activeNoTxCases[3];
    c.bucket = 'B2';
    c.emi_amount = '6000.00';
    c.principal_outstanding = '48000.00';
    c.bcc_pending = '720.00';
    c.penal_pending = '1200.00';
    c.approximate_foreclosure_amount = computeApproxForeclosure(c.principal_outstanding, c.bcc_pending, c.penal_pending);
    c.settlement_status = 'PARTIAL_PAID';
    addDemoPaidDac(c, 'UTR-RB-2EMI-13500', '13500.00', '2026-12-18T09:00:00.000Z');
  }
}

seedDemoBankingEmiRulesAndTargets();


