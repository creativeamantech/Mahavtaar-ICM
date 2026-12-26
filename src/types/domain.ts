export type RoleCode = 'MANAGEMENT' | 'EMPLOYEE';
export type RecordStatus = 'ACTIVE' | 'INACTIVE';
export type ThemePreference = 'light' | 'dark' | 'system';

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

export interface Organization {
  id: number;
  name: string;
  code: string;
  brand_color: string;
  is_demo: boolean;
}

export interface ClientSummary {
  id: number;
  name: string;
  code: string;
  status?: RecordStatus;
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
  total_cases: number;
  total_pos: string;
  assigned_users_count: number;
  created_at: string;
  updated_at: string;
}

export interface UserRecord {
  id: number;
  employee_code: string;
  full_name: string;
  email: string;
  mobile_number: string;
  city: string | null;
  role: RoleCode;
  status: RecordStatus;
  theme_preference: ThemePreference;
  max_active_cases: number;
  max_active_pos: string;
  allocation_weight: string;
  active_cases_count: number;
  active_pos: string;
  authorized_clients: ClientSummary[];
  last_login_at: string | null;
  created_at: string;
}

export interface AuthSessionData {
  csrf_token: string;
  access_token?: string;
  user: UserRecord;
  organization: Organization;
  authorized_clients: ClientSummary[];
}

export type ReachabilityCombo =
  | 'ALL_3_UNREACHABLE'
  | 'MAIN_NC_REF_REACHABLE'
  | 'MAIN_NC_REF_PENDING'
  | 'MAIN_REACHABLE'
  | 'NEVER_CALLED';

export interface CaseRecord {
  id: number;
  organization_id: number;
  client_id: number;
  client_name: string;
  client_code: string;
  agreement_id: string;
  customer_name: string;
  father_or_spouse_name?: string | null;
  mobile_number: string;
  alternate_mobile?: string | null;
  masked_mobile_number?: string;
  masked_ref1_mobile?: string | null;
  masked_ref2_mobile?: string | null;
  masked_alternate_mobile?: string | null;
  revealed_slots?: Array<'MAIN' | 'REF1' | 'REF2' | 'ALT'>;
  phone_revealed?: boolean;
  last_call_duration_seconds?: number | null;
  last_feedback_gap_seconds?: number | null;
  is_small_case?: boolean;
  small_case_rule_summary?: string;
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
  state?: string | null;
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
  owner_name: string | null;
  owner_code: string | null;
  owner_role?: RoleCode | null;
  assigned_at: string | null;
  owner_count?: number;
  first_assigned_at?: string | null;
  prior_owner_names?: string | null;
  first_call_owner_id?: number | null;
  first_call_owner_name?: string | null;
  first_called_at?: string | null;
  switched_call_count?: number;
  zero_credit_excluded?: boolean;
  zero_credit_reason?: string | null;
  open_pings_count?: number;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  last_feedback_text: string | null;
  last_feedback_at: string | null;
  last_availability?: string | null;
  last_standard_feedback?: string | null;
  last_non_contactable_reason?: string | null;
  last_feedback_type?: string | null;
  last_ref1_availability?: string | null;
  last_ref1_standard_feedback?: string | null;
  last_ref1_non_contactable_reason?: string | null;
  last_ref1_feedback?: string | null;
  last_ref2_availability?: string | null;
  last_ref2_standard_feedback?: string | null;
  last_ref2_non_contactable_reason?: string | null;
  last_ref2_feedback?: string | null;
  reachability_combo?: ReachabilityCombo;
  row_version: number;
  created_at: string;
  updated_at: string;
}

export interface OwnershipInterval {
  id: number;
  case_id: number;
  owner_id: number;
  owner_name: string;
  owner_code: string;
  assigned_at: string;
  released_at: string | null;
  assignment_type: string;
  assigned_by: number;
  assigned_by_name: string;
  assignment_batch_id: number | null;
  transfer_reference: number | null;
  release_reference: number | null;
}

export interface AttributeHistoryRecord {
  id: number;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  changed_by_name: string;
  import_batch_id: number | null;
  effective_from: string;
}

export interface CaseFeedbackRecord {
  id: number;
  user_id: number;
  user_name: string;
  employee_code: string;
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
  auto_release_request_id?: number | null;
  call_session_id?: number | null;
  call_duration_seconds?: number | null;
  feedback_gap_seconds?: number | null;
  dialed_slot?: 'MAIN' | 'REF1' | 'REF2' | 'ALT' | null;
  next_follow_up_at: string | null;
  created_at: string;
}

export interface CaseNoteRecord {
  id: number;
  user_id: number;
  user_name: string;
  user_role: RoleCode;
  visibility: 'ALL_AUTHORIZED' | 'MANAGEMENT_ONLY';
  note_text: string;
  created_at: string;
}

export interface CaseStatusHistoryRecord {
  id: number;
  case_id: number;
  from_status: CaseStatus | null;
  to_status: CaseStatus;
  changed_by: number;
  changed_by_name?: string;
  source_event: string;
  remarks: string | null;
  created_at: string;
}

export interface NotificationRecord {
  id: number;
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

export interface CaseDetailResponse {
  case: CaseRecord;
  ownership_history: OwnershipInterval[];
  attribute_history: AttributeHistoryRecord[];
  case_status_history?: CaseStatusHistoryRecord[];
  call_sessions?: CaseCallSessionRecord[];
  feedback: CaseFeedbackRecord[];
  notes: CaseNoteRecord[];
  audit_logs: AuditEntry[];
  release_requests?: ReleaseRequestRecord[];
  transfer_requests?: TransferRequestRecord[];
  payments?: PaymentTransactionRecord[];
  settlement?: CaseSettlementRecord | null;
  reassignment_history?: PaidCaseReassignmentRecord[];
  emi_analytics?: CaseEmiAnalytics;
  management_pings?: ManagementPingRecord[];
}

export interface ImportBatchRecord {
  id: number;
  client_id: number;
  client_name: string;
  client_code?: string;
  import_type: 'MASTER_ALLOCATION' | 'PAYMENT';
  import_mode?: 'MASTER_ALLOCATION' | 'VLOOKUP_ENRICH';
  original_filename: string;
  status: string;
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
  uploaded_by_name?: string;
  confirmed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface ImportPreviewResponse {
  batch: ImportBatchRecord;
  errors: Array<{
    id: number;
    row_number: number;
    agreement_id: string | null;
    field_name: string | null;
    error_code: string;
    error_message: string;
  }>;
  sample_changes: Array<{
    row_number: number;
    agreement_id: string | null;
    action_type: 'INSERT' | 'UPDATE';
    diff_json: Record<string, { old: string; new: string }> | null;
  }>;
}

export interface SavedViewRecord {
  id: number;
  name: string;
  entity_type: string;
  is_shared: boolean;
  config: Record<string, string>;
  created_at: string;
}

export interface AuditEntry {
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

export interface BucketBifurcationItem {
  bucket: string;
  count: number;
  pos: string;
  paid_count: number;
  unpaid_count: number;
  cities: Array<{ city: string; count: number; pos: string }>;
}

export interface FilterSummaryMeta {
  total_cases: number;
  total_pos: string;
  paid_cases: number;
  paid_pos: string;
  unpaid_cases: number;
  unpaid_pos: string;
  assigned_cases: number;
  assigned_pos: string;
  unassigned_cases: number;
  unassigned_pos: string;
  feedback_today_cases: number;
  by_bucket: BucketBifurcationItem[];
  by_city: Array<{ city: string; count: number; pos: string }>;
  by_feedback: Array<{ label: string; count: number; pos: string }>;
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
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface FeedbackOptionsPayload {
  availability_options: string[];
  standard_feedback_options: string[];
  non_contactable_reasons: string[];
  feedback_type_options: string[];
  defaults: {
    availability_options: string[];
    standard_feedback_options: string[];
    non_contactable_reasons: string[];
    feedback_type_options: string[];
  };
  custom_options: CustomFeedbackOptionRecord[];
  can_manage: boolean;
}

export interface ApiMeta {
  page: number;
  per_page: number;
  total: number;
  total_pos?: string;
  skipped_paid_count?: number;
  skipped_paid_pos?: string;
  unread_count?: number;
  filter_summary?: FilterSummaryMeta;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  fields?: Record<string, string>;
  request_id: string;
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
  | 'HYBRID'
  | 'BULK_DIRECT';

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

export interface AllocationExcludedItem {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  bucket: string;
  city: string;
  principal_outstanding: string;
  reason_code: string;
  reason: string;
}

export interface AllocationPreviewAssignment {
  batch_id?: number;
  sequence_order: number;
  case_id?: number;
  agreement_id: string;
  customer_name: string;
  client_id?: number;
  client_name?: string;
  executive_id: number;
  executive_name: string;
  executive_code: string;
  previous_owner_id?: number | null;
  group_label?: string | null;
  bucket: string;
  city: string;
  principal_outstanding: string;
}

export interface AllocationPreviewResponse {
  batch_id: number;
  preview_token: string;
  seed_hex: string;
  total_selected_cases: number;
  total_selected_pos: string;
  allocated_cases_count: number;
  allocated_pos: string;
  executives: AllocationExecutiveSnapshot[];
  excluded: AllocationExcludedItem[];
  unallocated: AllocationExcludedItem[];
  has_capacity_violation: boolean;
  imbalance_spread_pos: string;
  imbalance_cv_pct: number;
  bucket_matrix: Array<{ bucket: string; count: number; pos: string }>;
  city_matrix: Array<{ city: string; count: number; pos: string }>;
  lmu_breakdown: Array<{ group_label: string; count: number; pos: string }>;
  sample_assignments: AllocationPreviewAssignment[];
  skipped_paid_count?: number;
  skipped_paid_pos?: string;
}

export interface BulkAllocationError {
  row_number: number;
  agreement_id: string;
  executive_identifier: string;
  error_code: string;
  error_message: string;
}

export interface BulkAllocationPreviewResponse {
  batch_id: number;
  preview_token: string;
  total_selected_cases: number;
  valid_cases_count: number;
  allocated_cases_count: number;
  allocated_pos: string;
  invalid_rows_count: number;
  can_commit: boolean;
  executives: AllocationExecutiveSnapshot[];
  errors: BulkAllocationError[];
  sample_assignments: AllocationPreviewAssignment[];
}

export interface AllocationBatchRecord {
  id: number;
  organization_id: number;
  client_id: number | null;
  client_name?: string;
  strategy_id: number | null;
  source_mode: 'ENGINE' | 'BULK_UPLOAD' | 'BULK_PASTE' | 'MANUAL';
  method_code: AllocationMethodCode;
  original_filename: string | null;
  status: 'PREVIEWED' | 'COMMITTED' | 'CANCELLED' | 'INVALIDATED';
  config_json: Record<string, unknown>;
  seed_hex: string | null;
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
  created_by_name?: string;
  committed_by: number | null;
  previewed_at: string;
  committed_at: string | null;
  created_at: string;
}

export interface AllocationBatchDetailResponse {
  batch: AllocationBatchRecord;
  executives: AllocationExecutiveSnapshot[];
  preview_results: AllocationPreviewAssignment[];
  errors: BulkAllocationError[];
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
  created_by_name?: string;
  created_at: string;
}

export interface AllocationDateLedgerExecSplit {
  user_id: number;
  full_name: string;
  employee_code: string;
  cases_count: number;
  pos: string;
}

export interface AllocationDateLedgerBatch {
  id: number;
  method_code: AllocationMethodCode;
  source_mode: 'ENGINE' | 'BULK_UPLOAD' | 'BULK_PASTE' | 'MANUAL';
  status: 'PREVIEWED' | 'COMMITTED' | 'CANCELLED' | 'INVALIDATED';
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
  executives: AllocationDateLedgerExecSplit[];
}

export interface AllocationDateLedgerDay {
  date_ist: string;
  batches_count: number;
  allocated_cases_count: number;
  allocated_pos: string;
  buckets: string[];
  cities: string[];
  states: string[];
  source_modes: string[];
  executives: AllocationDateLedgerExecSplit[];
  batches: AllocationDateLedgerBatch[];
}

export interface AllocationDateLedgerResponse {
  date_preset: string;
  date_from: string | null;
  date_to: string | null;
  ist_today: string;
  summary: {
    total_batches: number;
    total_allocated_cases: number;
    total_allocated_pos: string;
    distinct_dates_count: number;
    distinct_executives_count: number;
    still_unassigned_cases: number;
    still_unassigned_pos: string;
    ready_to_assign_cases: number;
    ready_to_assign_pos: string;
    unpaid_unassigned_cases: number;
    unpaid_unassigned_pos: string;
  };
  days: AllocationDateLedgerDay[];
  facets: {
    clients: Array<{ id: number; name: string; code: string }>;
    buckets: string[];
    cities: string[];
    states: string[];
    executives: Array<{ id: number; full_name: string; employee_code: string }>;
  };
}

// Phase 4: Release Requests, Ready-to-Assign & Transfers
export interface QueueCounts {
  pending_releases: number;
  ready_to_assign: number;
  pending_transfers: number;
  pending_payments: number;
  unattributed_payments: number;
  reassigned_paid_cases: number;
}

export interface ReleaseReasonRecord {
  id: number;
  organization_id: number;
  label: string;
  is_system_default: boolean;
  is_active: boolean;
  created_at: string;
}

export type ReleaseRequestStatus =
  | 'PENDING'
  | 'NEEDS_CLARIFICATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN';

export interface ReleaseRequestEventRecord {
  id: number;
  release_request_id: number;
  actor_id: number;
  actor_name?: string;
  actor_code?: string;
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
  agreement_id?: string;
  customer_name?: string;
  mobile_number?: string;
  city?: string;
  state?: string | null;
  bucket?: string;
  principal_outstanding?: string;
  emi_amount?: string;
  approximate_foreclosure_amount?: string;
  case_status?: CaseStatus;
  settlement_status?: SettlementStatus;
  last_feedback_text?: string | null;
  last_feedback_at?: string | null;
  client_name?: string;
  client_code?: string;
  requested_by_name?: string;
  requested_by_code?: string;
  current_owner_name?: string | null;
  current_owner_code?: string | null;
  decision_by_name?: string | null;
  current_assigned_at?: string | null;
  events?: ReleaseRequestEventRecord[];
}

export interface ReleaseRequestDetailResponse {
  request: ReleaseRequestRecord;
  ownership_history: Array<{
    id: number;
    owner_id: number;
    owner_name: string;
    owner_code: string;
    assigned_at: string;
    released_at: string | null;
    assignment_type: string;
  }>;
  feedback_history: CaseFeedbackRecord[];
  payment_summary: {
    payments: PaymentTransactionRecord[];
    note: string;
  };
  events: ReleaseRequestEventRecord[];
}

export interface ReadyPoolCaseRecord {
  id: number;
  agreement_id: string;
  client_id: number;
  client_name: string;
  client_code: string;
  customer_name: string;
  city: string;
  state?: string | null;
  bucket: string;
  principal_outstanding: string;
  emi_amount: string;
  previous_owner_id: number | null;
  previous_owner_name: string | null;
  previous_owner_code: string | null;
  previous_assigned_at: string | null;
  release_reason: string;
  release_approved_at: string;
  days_in_pool: number;
}

export type TransferRequestStatus =
  | 'PENDING_RECIPIENT'
  | 'PENDING_MANAGEMENT'
  | 'ACCEPTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export interface TransferRequestItemRecord {
  id: number;
  transfer_request_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  case_row_version: number;
  item_status: 'PENDING' | 'TRANSFERRED' | 'FAILED_INELIGIBLE' | 'CANCELLED';
  customer_name?: string;
  city?: string;
  bucket?: string;
  principal_outstanding?: string;
  client_name?: string;
}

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
  requesting_user_name?: string;
  requesting_user_code?: string;
  receiving_user_name?: string;
  receiving_user_code?: string;
  management_decision_by_name?: string | null;
  items?: TransferRequestItemRecord[];
}

export interface TransferRecipientRecord {
  id: number;
  employee_code: string;
  full_name: string;
  city: string | null;
  role: RoleCode;
  authorized_client_ids: number[];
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

export interface CollectionTypeBucket {
  paid_total: string;
  paid_count: number;
  pending_total: string;
  pending_count: number;
  unpaid_total: string;
  reversed_total: string;
}

export interface CollectionsSummaryResponse {
  dac: CollectionTypeBucket;
  ecs: CollectionTypeBucket;
  special: CollectionTypeBucket;
  pending_review_count: number;
  exceptions_count: number;
  already_paid_no_owner_count: number;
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
  customer_name?: string;
  mobile_number?: string;
  city?: string;
  bucket?: string;
  principal_outstanding?: string;
  emi_amount?: string;
  approximate_foreclosure_amount?: string;
  case_status?: CaseStatus;
  settlement_status?: SettlementStatus;
  is_locked?: boolean;
  client_name?: string;
  client_code?: string;
  attributed_owner_name?: string | null;
  attributed_owner_code?: string | null;
  decision_by_name?: string | null;
}

export interface PaymentAttributionRecord {
  id: number;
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
  attributed_owner_name?: string | null;
  attributed_by_name?: string | null;
}

export interface PaymentDecisionRecord {
  id: number;
  payment_transaction_id: number;
  previous_decision: PaymentDecisionStatus | null;
  new_decision: PaymentDecisionStatus;
  reason: string | null;
  decided_by: number;
  decided_by_name?: string;
  decided_at: string;
}

export interface PaymentReversalRecord {
  id: number;
  payment_transaction_id: number;
  case_id: number;
  reversal_reference: string;
  reversal_amount: string;
  reason: string;
  reversed_by: number;
  reversed_by_name?: string;
  reversed_at: string;
}

export interface PaymentDetailResponse {
  transaction: PaymentTransactionRecord;
  ownership_history: OwnershipInterval[];
  decisions: PaymentDecisionRecord[];
  attributions: PaymentAttributionRecord[];
  reversal: PaymentReversalRecord | null;
}

export interface PaymentUploadBatchRecord {
  id: number;
  organization_id: number;
  client_id: number;
  client_name?: string;
  client_code?: string;
  original_filename: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  duplicate_rows: number;
  attributed_rows: number;
  exception_rows: number;
  total_amount: string;
  uploaded_by: number;
  uploaded_by_name?: string;
  confirmed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface PaymentImportPreviewResponse {
  batch: PaymentUploadBatchRecord;
  errors: Array<{
    id: number;
    row_number: number;
    agreement_id: string | null;
    source_reference: string | null;
    field_name: string | null;
    error_code: string;
    error_message: string;
  }>;
  sample_rows: Array<{
    id: number;
    row_number: number;
    agreement_id: string | null;
    source_reference: string | null;
    payment_type: PaymentType | null;
    amount: string | null;
    raw_decision: string | null;
    raw_timestamp_string: string;
    payment_ts: string | null;
    attribution_status: AttributionStatus | null;
    attributed_owner_id: number | null;
    attributed_owner_name?: string | null;
  }>;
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
  confirmed_by_name?: string;
  confirmed_at: string;
  is_active: boolean;
}

export interface SettlementCandidateRecord {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  city: string;
  bucket: string;
  principal_outstanding: string;
  approximate_foreclosure_amount: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  client_name: string;
  client_code: string;
  owner_name: string | null;
  paid_dac: string;
  paid_ecs: string;
  paid_special: string;
  total_paid_all_types: string;
  tx_count: number;
  settled_at: string | null;
  settled_by_name: string | null;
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
  customer_name?: string;
  city?: string;
  bucket?: string;
  principal_outstanding?: string;
  client_name?: string;
  client_code?: string;
  previous_executive_name?: string | null;
  previous_executive_code?: string | null;
  new_executive_name?: string;
  new_executive_code?: string;
  reassigned_by_name?: string;
  reassigned_by_code?: string;
  post_reassignment_dac?: string;
  post_reassignment_tx_count?: number;
}

export interface ReassignPaidEligibleCaseRecord {
  case_id: number;
  agreement_id: string;
  client_id: number;
  client_name: string;
  client_code: string;
  customer_name: string;
  mobile_number: string;
  city: string;
  bucket: string;
  principal_outstanding: string;
  approximate_foreclosure_amount: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  current_owner_id: number | null;
  current_owner_name: string | null;
  current_owner_code: string | null;
  previous_executive_id: number | null;
  previous_executive_name: string | null;
  previous_executive_code: string | null;
  confirmed_paid_total: string;
  settlement_amount: string;
  settled_at: string | null;
  paid_dac: string;
  paid_ecs: string;
  paid_special: string;
  reassignment_count: number;
  last_reassigned_at: string | null;
}

export interface ReassignPaidPreviewItem {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  client_id: number;
  client_name: string;
  city: string;
  bucket: string;
  principal_outstanding: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  previous_executive_id: number | null;
  previous_executive_name: string | null;
  previous_executive_code: string | null;
  previous_ownership_history_id: number | null;
  will_close_open_interval: boolean;
  historical_dac: string;
  historical_ecs: string;
  historical_special: string;
}

export interface ReassignPaidPreviewResponse {
  target_executive: {
    id: number;
    full_name: string;
    employee_code: string;
    city: string | null;
  };
  reason: string;
  summary: {
    case_count: number;
    total_pos: string;
    already_assigned_count: number;
    currently_unassigned_count: number;
    confirmed_settled_count: number;
    historical_dac_total: string;
    historical_ecs_total: string;
    historical_special_total: string;
  };
  items: ReassignPaidPreviewItem[];
  guarantees: string[];
}

// Phase 7: Management Dashboard Hierarchy, Intelligence & 25 Collection Reports
export type DashboardSortBy =
  | 'pos_desc'
  | 'case_count_desc'
  | 'unpaid_count_desc'
  | 'unpaid_pos_desc'
  | 'paid_count_desc'
  | 'bucket_asc'
  | 'city_asc'
  | 'executive_asc'
  | 'lowest_assigned_asc';

export interface ManagementDashboardKpis {
  total_cases: number;
  total_pos: string;
  assigned_cases: number;
  assigned_pos: string;
  unassigned_cases: number;
  unassigned_pos: string;
  paid_cases: number;
  paid_pos: string;
  unpaid_cases: number;
  unpaid_pos: string;
  unclassified_cases: number;
  unclassified_pos: string;
  partial_payment_cases: number;
  partial_payment_pos: string;
  pending_unknown_cases: number;
  pending_settlement_review_cases: number;
  pending_settlement_review_pos: string;
  pending_payment_decisions_count: number;
  ready_to_assign_cases: number;
  ready_to_assign_pos: string;
  release_requests_count: number;
  release_requested_cases: number;
  release_requested_pos: string;
  reassigned_paid_cases: number;
  reassigned_paid_pos: string;
  post_reassign_dac_collection: string;
  post_reassign_dac_count: number;
  total_dac_collection: string;
  dac_paid_count: number;
  total_ecs_collection: string;
  ecs_paid_count: number;
  total_special_collection: string;
  special_paid_count: number;
  already_paid_no_owner_count: number;
}

export interface HierarchyBreakdownRow {
  dim_key: string;
  label: string;
  case_count: number;
  total_pos: string;
  assigned_count: number;
  paid_count: number;
  paid_pos: string;
  unpaid_count: number;
  unpaid_pos: string;
  unclassified_count: number;
  unclassified_pos: string;
  partial_payment_count: number;
  pending_unknown_count: number;
  pending_unknown_pos: string;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
  total_collection: string;
}

export interface HierarchyAgreementRow {
  id: number;
  agreement_id: string;
  customer_name: string;
  mobile_number: string;
  city: string;
  bucket: string;
  principal_outstanding: string;
  emi_amount: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  has_partial_payment: boolean;
  is_unclassified: boolean;
  client_name: string;
  owner_name: string | null;
  owner_code: string | null;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
  total_collection: string;
  total_emis?: string;
}

export interface ReconciliationSummary {
  is_reconciled: boolean;
  total_cases: number;
  total_pos: string;
  assigned_cases: number;
  unassigned_cases: number;
  restricted_cases: number;
  settled_cases: number;
  reassigned_paid_cases: number;
  discrepancies: string[];
  pos_unique_verified: boolean;
  dac_ecs_special_isolated: boolean;
}

export interface ManagementDashboardResponse {
  kpis: ManagementDashboardKpis;
  facets: {
    buckets: string[];
    cities: string[];
    states?: string[];
    executives: Array<{
      id: number;
      full_name: string;
      employee_code: string;
      city: string | null;
    }>;
    executive_selector_visible: boolean;
  };
  hierarchy: {
    level: 'ASSIGNMENT' | 'BUCKET' | 'CITY' | 'EXECUTIVE' | 'PAYMENT_STATE' | 'AGREEMENTS';
    rows: Array<HierarchyBreakdownRow | HierarchyAgreementRow>;
  };
  charts: {
    workload_by_executive: Array<{
      executive_id: number;
      label: string;
      employee_code: string;
      case_count: number;
      total_pos: string;
      max_active_cases: number | null;
      max_active_pos: string | null;
    }>;
    unpaid_pos_by_city: Array<{
      label: string;
      case_count: number;
      total_pos: string;
    }>;
    allocation_gap_by_bucket: Array<{
      label: string;
      total_cases: number;
      assigned_cases: number;
      unassigned_cases: number;
      assigned_pos: string;
      unassigned_pos: string;
    }>;
    ready_to_assign_ageing: Array<{
      label: string;
      case_count: number;
      total_pos: string;
    }>;
  };
  city_pipeline?: CityPipelineRow[];
  reconciliation: ReconciliationSummary;
  banking_summary: BankingResolutionSummary;
  active_targets: MonthlyTargetRecord[];
  city_performance: CityPerformanceRow[];
  team_performance: TeamPerformanceRow[];
  bucket_performance: BucketPerformanceRow[];
  shortfall_cases: ShortfallAgreementRow[];
  feedback_analytics?: FeedbackAnalyticsBundle;
  bucket_matrix?: BucketMatrixRow[];
  generated_at_utc: string;
}

export interface CityPipelineExecutiveRow {
  user_id: number;
  full_name: string;
  employee_code: string;
  role: RoleCode;
  case_count: number;
  pos: string;
  first_call_cases: number;
  switched_call_cases: number;
}

export interface CityPipelineRow {
  city: string;
  total_cases: number;
  total_pos: string;
  assigned_cases: number;
  assigned_pos: string;
  unassigned_cases: number;
  unassigned_pos: string;
  ready_pool_cases: number;
  ready_pool_pos: string;
  switched_call_cases: number;
  executives: CityPipelineExecutiveRow[];
}

export interface BucketCityMatrixRow {
  city: string;
  state: string | null;
  total_cases: number;
  total_pos: string;
  assigned_cases: number;
  assigned_pos: string;
  assigned_paid_cases: number;
  assigned_paid_pos: string;
  assigned_unpaid_cases: number;
  assigned_unpaid_pos: string;
  assigned_unclassified_cases: number;
  unassigned_cases: number;
  unassigned_pos: string;
  unassigned_paid_cases: number;
  unassigned_paid_pos: string;
  unassigned_unpaid_cases: number;
  unassigned_unpaid_pos: string;
  unassigned_unclassified_cases: number;
  ready_to_assign_cases: number;
  ready_to_assign_pos: string;
  released_cases: number;
  released_pos: string;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
}

export interface BucketMatrixRow extends Omit<BucketCityMatrixRow, 'city' | 'state'> {
  bucket: string;
  cities: BucketCityMatrixRow[];
}

export type IntelligenceCategory =
  | 'VERIFIED_FACT'
  | 'CALCULATED_INDICATOR'
  | 'SUGGESTED_ACTION'
  | 'INCOMPLETE_DATA';

export interface IntelligenceSupportingCase {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  city: string;
  bucket: string;
  principal_outstanding: string;
  metric_detail: string;
}

export interface IntelligenceInsight {
  id: string;
  category: IntelligenceCategory;
  title: string;
  headline_metric: string;
  summary: string;
  methodology_note: string;
  supporting_count: number;
  supporting_pos: string;
  supporting_cases: IntelligenceSupportingCase[];
  drill_to: { route: string; label: string };
  suggested_action_note: string | null;
}

export interface EmployeeDashboardResponse {
  active_cases: number;
  active_pos: string;
  zero_feedback_cases: number;
  reassigned_paid_cases: number;
  reassigned_paid_pos: string;
  dac_collection: string;
  dac_count: number;
  ecs_collection: string;
  ecs_count: number;
  special_collection: string;
  special_count: number;
  unpaid_payments_count: number;
  unpaid_payments_total: string;
  unpaid_records: Array<{
    id: number;
    transaction_code: string;
    agreement_id: string;
    customer_name: string;
    payment_type: PaymentType;
    amount: string;
    decision_status: PaymentDecisionStatus;
    decision_reason: string | null;
    raw_timestamp_string: string;
  }>;
  pending_release_requests: number;
  incoming_transfer_requests: number;
  bucket_breakdown: Array<{ bucket: string; case_count: number; total_pos: string }>;
  city_breakdown: Array<{ city: string; case_count: number; total_pos: string }>;
  team_paid_cases: number;
  team_paid_pos: string;
  team_paid_pct: string;
  team_rollback_cases: number;
  team_rollback_pos: string;
  team_rollback_pct: string;
  total_collection: string;
  total_emis_sum: string;
  full_emis_total: number;
  shortfall_total: string;
  calling_scorecard?: {
    calls_logged: number;
    calls_today_ist: number;
    contactable_calls: number;
    contactable_pct: string;
    rnr_nc_calls: number;
    ptps_logged: number;
    ptps_converted: number;
    ptp_conversion_pct: string;
    overdue_followups: number;
    due_today_followups: number;
    upcoming_followups: number;
  };
  personal_targets?: Array<TargetMilestoneEvaluation & { executive_id?: number | null; client_name?: string | null }>;
  ptp_followups?: {
    overdue_count: number;
    due_today_count: number;
    upcoming_count: number;
    items: Array<{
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
    }>;
  };
}

export interface ReportCatalogItem {
  key: string;
  category: string;
  title: string;
  description: string;
  has_payment_columns: boolean;
}

export interface ReportColumnMeta {
  key: string;
  label: string;
  type: 'text' | 'code' | 'count' | 'currency' | 'percent' | 'decimal';
}

export interface ReportDetailResponse {
  report: ReportCatalogItem;
  columns: ReportColumnMeta[];
  rows: Array<Record<string, unknown>>;
  summary: Record<string, string | number>;
  chart: {
    type: 'bar';
    xKey: string;
    series: Array<{ key: string; label: string; color: string }>;
  } | null;
}

// Banking EMI Resolution, Client/Bucket Rules & Multi-Target DRR Contracts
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
  updated_at: string;
}

export interface MonthlyTargetRecord {
  id: number;
  organization_id: number;
  client_id: number | null;
  client_name?: string | null;
  executive_id?: number | null;
  executive_name?: string | null;
  employee_code?: string | null;
  bucket_code: string | null;
  target_name: string;
  target_month: string;
  target_percentage: string;
  start_date: string;
  end_date: string;
  target_scope: 'MAIN' | 'TEAM' | 'BOTH';
  is_active: boolean;
  remaining_days: number;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export interface CaseEmiAnalytics {
  dac_paid: string;
  ecs_paid: string;
  special_paid: string;
  total_paid_amount: string;
  remaining_pos: string;
  remaining_foreclosure: string;
  total_emis: string;
  effective_dac_for_emi: string;
  full_emis_paid: number;
  max_pos_emis: number;
  required_emis: number;
  is_pos_cleared: boolean;
  is_settled: boolean;
  is_foreclosed: boolean;
  qualifies_main_paid: boolean;
  qualifies_team_paid: boolean;
  qualifies_main_rollback: boolean;
  qualifies_team_rollback: boolean;
  emi_1_short: string;
  emi_2_short: string;
  emi_3_short: string;
  emi_4_short: string;
  emi_5_short: string;
  total_next_shortfall: string;
  next_emi_step: number | null;
}

export interface TargetMilestoneEvaluation {
  target_id: number;
  target_name: string;
  target_month: string;
  target_percentage: string;
  end_date: string;
  remaining_days: number;
  target_scope: 'MAIN' | 'TEAM' | 'BOTH';
  target_pos: string;
  main_needed_pos: string;
  team_needed_pos: string;
  main_drr: string;
  team_drr: string;
}

export interface BankingResolutionSummary {
  total_cases: number;
  total_pos: string;
  total_emi_demand: string;
  total_bcc_pending: string;
  total_penal_pending: string;
  total_approx_foreclosure: string;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
  total_paid_collection: string;
  total_remaining_pos: string;
  total_remaining_foreclosure: string;
  total_emis_sum: string;
  main_paid_cases: number;
  main_paid_pos: string;
  main_paid_pct: string;
  team_paid_cases: number;
  team_paid_pos: string;
  team_paid_pct: string;
  main_rollback_cases: number;
  main_rollback_pos: string;
  main_rollback_pct: string;
  team_rollback_cases: number;
  team_rollback_pos: string;
  team_rollback_pct: string;
  emi_1_short_total: string;
  emi_2_short_total: string;
  emi_3_short_total: string;
  emi_4_short_total: string;
  emi_5_short_total: string;
  total_shortfall: string;
  shortfall_cases_count: number;
  target_evaluations: TargetMilestoneEvaluation[];
}

export interface SizeRangeBandSummary {
  band_key: string;
  label: string;
  min_amount: string;
  max_amount: string | null;
  case_count: number;
  total_pos: string;
  total_emi: string;
  assigned_cases: number;
  unassigned_cases: number;
  paid_cases: number;
  unpaid_cases: number;
  total_paid: string;
  drill_params: string;
}

export interface CityPerformanceRow {
  priority_rank: number;
  city: string;
  case_count: number;
  assigned_cases: number;
  assigned_pct: string;
  unassigned_cases: number;
  unassigned_pct: string;
  paid_cases: number;
  paid_pct: string;
  unpaid_cases: number;
  unpaid_pct: string;
  unclassified_cases: number;
  total_pos: string;
  total_approx_foreclosure: string;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
  total_paid_collection: string;
  total_remaining_pos: string;
  total_remaining_foreclosure: string;
  total_emis_sum: string;
  main_paid_cases: number;
  main_paid_pos: string;
  main_paid_pct: string;
  team_paid_cases: number;
  team_paid_pos: string;
  team_paid_pct: string;
  main_rollback_cases: number;
  main_rollback_pos: string;
  main_rollback_pct: string;
  team_rollback_cases: number;
  team_rollback_pos: string;
  team_rollback_pct: string;
  emi_1_short_total: string;
  emi_2_short_total: string;
  emi_3_short_total: string;
  emi_4_short_total: string;
  emi_5_short_total: string;
  target_evaluations: TargetMilestoneEvaluation[];
  pos_ranges: SizeRangeBandSummary[];
  emi_ranges: SizeRangeBandSummary[];
}

export interface TeamPerformanceRow {
  executive_id: number;
  executive_name: string;
  employee_code: string;
  city: string | null;
  is_assigned: boolean;
  max_active_cases: number;
  max_active_pos: string;
  case_count: number;
  paid_cases: number;
  unpaid_cases: number;
  unclassified_cases: number;
  total_pos: string;
  dac_collection: string;
  ecs_collection: string;
  special_collection: string;
  total_paid_collection: string;
  total_remaining_pos: string;
  total_remaining_foreclosure: string;
  total_emis_sum: string;
  full_emis_count: number;
  team_paid_cases: number;
  team_paid_pos: string;
  team_paid_pct: string;
  team_rollback_cases: number;
  team_rollback_pos: string;
  team_rollback_pct: string;
  emi_1_short_total: string;
  emi_2_short_total: string;
  emi_3_short_total: string;
  emi_4_short_total: string;
  emi_5_short_total: string;
  calls_logged?: number;
  calls_today_ist?: number;
  contactable_calls?: number;
  contactable_pct?: string;
  rnr_nc_calls?: number;
  ptps_logged?: number;
  ptps_converted?: number;
  ptp_conversion_pct?: string;
  overdue_followups?: number;
  personal_target_evaluations?: TargetMilestoneEvaluation[];
}

export interface OwnershipLedgerIntervalItem {
  interval_id: number;
  interval_ref: string;
  case_id: number;
  agreement_id: string;
  customer_name: string;
  city: string;
  bucket: string;
  client_name: string;
  executive_id: number;
  executive_name: string;
  employee_code: string;
  assignment_type: string;
  assigned_at: string;
  released_at: string | null;
  assigned_ist: string;
  released_ist: string;
  duration_days: number;
  interval_dac: string;
  interval_ecs: string;
  interval_special: string;
  interval_total_paid: string;
  state: 'OPEN' | 'CLOSED';
}

export interface OwnershipLedgerCaseRow {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  mobile_number: string;
  city: string;
  bucket: string;
  client_id: number;
  client_name: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  principal_outstanding: string;
  emi_amount: string;
  owner_count: number;
  never_assigned: boolean;
  current_owner_id: number | null;
  current_owner_name: string | null;
  current_owner_code: string | null;
  first_assigned_at: string | null;
  current_assigned_at: string | null;
  days_with_current_owner: number;
  prior_owners_chain: string;
  total_paid: string;
  intervals: OwnershipLedgerIntervalItem[];
}

export interface OwnershipLedgerSummary {
  total_cases: number;
  never_assigned_cases: number;
  single_owner_cases: number;
  multi_owner_cases: number;
  total_intervals: number;
  open_intervals: number;
  closed_intervals: number;
  total_pos: string;
}

export interface OwnershipLedgerResponse {
  view: 'cases' | 'intervals';
  summary: OwnershipLedgerSummary;
  facets: {
    cities: string[];
    buckets: string[];
    executives: Array<{ id: number; full_name: string; employee_code: string }>;
  };
  rows: Array<OwnershipLedgerCaseRow | OwnershipLedgerIntervalItem>;
}

export interface BucketPerformanceRow {
  bucket: string;
  required_emis: number;
  case_count: number;
  total_pos: string;
  main_paid_pos: string;
  main_paid_pct: string;
  team_paid_pos: string;
  team_paid_pct: string;
  main_rollback_pos: string;
  main_rollback_pct: string;
  team_rollback_pos: string;
  team_rollback_pct: string;
  total_shortfall: string;
}

export interface ShortfallAgreementRow {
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
}

export interface FeedbackCategoryRow {
  category_key: string;
  label: string;
  case_count: number;
  case_pct: string;
  total_pos: string;
  pos_pct: string;
  paid_cases: number;
  paid_pos: string;
  unpaid_cases: number;
  unpaid_pos: string;
  drill_params: string;
}

export interface FeedbackAnalyticsBundle {
  total_filtered_cases: number;
  total_filtered_pos: string;
  called_cases: number;
  never_called_cases: number;
  never_called_pos: string;
  contactable_cases: number;
  ptp_pipeline_cases: number;
  ptp_pipeline_pos: string;
  unreachable_cases: number;
  unreachable_pos: string;
  hold_cases: number;
  release_tagged_cases: number;
  paid_tagged_cases: number;
  ref_verified_on_unreachable: number;
  all_3_unreachable_cases: number;
  all_3_unreachable_pos: string;
  main_nc_ref_reachable_cases: number;
  main_nc_ref_reachable_pos: string;
  by_main_standard: FeedbackCategoryRow[];
  by_ref1_standard: FeedbackCategoryRow[];
  by_ref2_standard: FeedbackCategoryRow[];
  by_non_contactable_reason: FeedbackCategoryRow[];
  by_feedback_type: FeedbackCategoryRow[];
  by_availability: FeedbackCategoryRow[];
  by_reachability_combo: FeedbackCategoryRow[];
}

export interface BulkReleaseActionResponse {
  dry_run: boolean;
  eligible_count: number;
  eligible_pos: string;
  eligible_case_ids: number[];
  skipped_count: number;
  skipped_reasons: Record<string, number>;
  affected_owners_count: number;
  released_count?: number;
  closed_release_requests_count?: number;
}

export interface BulkQuickAssignActionResponse {
  dry_run: boolean;
  target_executive: {
    id: number;
    full_name: string;
    employee_code: string;
    current_active_cases: number;
    current_active_pos: string;
    max_active_cases: number;
    max_active_pos: string;
  };
  eligible_count: number;
  eligible_pos: string;
  eligible_case_ids: number[];
  skipped_count: number;
  skipped_reasons: Record<string, number>;
  projected_active_cases: number;
  projected_active_pos: string;
  exceeds_capacity: boolean;
  skipped_paid_count?: number;
  skipped_paid_pos?: string;
  assigned_count?: number;
  batch_id?: number;
}

export type ReleaseHubTab = 'PAID' | 'HOLD' | 'RELEASE' | 'READY' | 'NO_WORK_PAID';

export interface ReleaseHubItem {
  case_id: number;
  agreement_id: string;
  client_id: number;
  client_name: string;
  client_code: string;
  customer_name: string;
  mobile_number: string;
  city: string;
  state: string | null;
  bucket: string;
  principal_outstanding: string;
  emi_amount: string;
  case_status: CaseStatus;
  settlement_status: SettlementStatus;
  is_locked: boolean;
  zero_credit_excluded?: boolean;
  zero_credit_reason?: string | null;
  current_owner_id: number | null;
  current_owner_name: string | null;
  current_owner_code: string | null;
  previous_owner_id: number | null;
  previous_owner_name: string | null;
  previous_owner_code: string | null;
  previous_assigned_at: string | null;
  last_feedback_type: string | null;
  last_standard_feedback: string | null;
  last_non_contactable_reason: string | null;
  last_availability: string | null;
  last_feedback_text: string | null;
  last_feedback_at: string | null;
  last_ref1_standard_feedback: string | null;
  last_ref2_standard_feedback: string | null;
  release_request_id: number | null;
  release_status: ReleaseRequestStatus | null;
  release_reason: string | null;
  release_remarks: string | null;
  release_submitted_at: string | null;
  release_approved_at: string | null;
  requested_by: number | null;
  requested_by_name: string | null;
  days_in_pool: number | null;
  dac_paid: string;
  ecs_paid: string;
  special_paid: string;
  total_paid: string;
}

export interface ReleaseHubResponse {
  tab: ReleaseHubTab;
  summary: {
    paid_count: number;
    paid_pos: string;
    hold_count: number;
    hold_pos: string;
    release_count: number;
    release_pos: string;
    ready_count: number;
    ready_pos: string;
    ready_today_count: number;
    ready_today_pos: string;
    ready_recent_7d_count: number;
    ready_recent_7d_pos: string;
    ready_recent_sources: Array<{
      executive_name: string;
      reason: string;
      count: number;
      pos: string;
    }>;
    no_work_count?: number;
    no_work_pos?: string;
  };
  facets: {
    buckets: string[];
    states: string[];
    cities: string[];
    case_statuses: CaseStatus[];
    executives: Array<{ id: number; full_name: string; employee_code: string }>;
    reasons: string[];
  };
  items: ReleaseHubItem[];
}

export interface ClientSmallCaseRules {
  small_case_pos_limit?: string;
  small_case_emi_limit?: string;
  small_case_rule_mode?: 'AND' | 'OR';
  expected_master_headers?: string[] | null;
}

export interface CaseCallSessionRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  user_id: number;
  user_name?: string;
  employee_code?: string;
  phone_slot: 'MAIN' | 'REF1' | 'REF2' | 'ALT';
  masked_number: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  feedback_id: number | null;
  status: 'OPEN' | 'COMPLETED' | 'ABANDONED';
}

export type WorkStateCode = 'WORKING' | 'ON_BREAK' | 'IDLE';

export interface WorkModeSession {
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

export interface WorkModeResponse {
  state: WorkStateCode;
  current_session: WorkModeSession | null;
  today: {
    working_seconds: number;
    break_seconds: number;
    idle_seconds: number;
    calls_revealed_today: number;
    feedback_submitted_today: number;
    avg_call_duration_seconds: number | null;
    avg_feedback_gap_seconds: number | null;
  };
}

export type ManagementPingCategory =
  | 'NEED_GUIDANCE'
  | 'CUSTOMER_ESCALATION'
  | 'DISPUTE_OR_SETTLEMENT'
  | 'NUMBER_ISSUE'
  | 'OTHER';

export interface ManagementPingRecord {
  id: number;
  organization_id: number;
  client_id: number;
  case_id: number;
  agreement_id: string;
  from_user_id: number;
  from_user_name?: string;
  from_employee_code?: string;
  customer_name?: string;
  city?: string;
  bucket?: string;
  principal_outstanding?: string;
  category: ManagementPingCategory;
  note: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  resolved_by: number | null;
  resolved_by_name?: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface WorkActivityMonitorRow {
  user_id: number;
  full_name: string;
  employee_code: string;
  city: string | null;
  current_state: WorkStateCode | 'OFFLINE';
  current_reason: string | null;
  state_since: string | null;
  working_seconds_today: number;
  break_seconds_today: number;
  idle_seconds_today: number;
  calls_revealed_today: number;
  feedback_count_today: number;
  last_feedback_at: string | null;
  avg_call_duration_seconds: number | null;
  avg_feedback_gap_seconds: number | null;
  active_case?: {
    case_id: number;
    agreement_id: string;
    customer_name: string;
    city: string;
    bucket: string;
    principal_outstanding: string;
    opened_at: string;
  } | null;
  active_call?: {
    session_id: number;
    case_id: number;
    agreement_id: string;
    customer_name: string;
    slot: 'MAIN' | 'REF1' | 'REF2' | 'ALT';
    started_at: string;
    elapsed_seconds: number;
  } | null;
  open_pings_count?: number;
}

export interface MovementTimelineItem {
  id: string;
  event_type: string;
  actor_name: string;
  case_id: number | null;
  agreement_id: string | null;
  summary: string;
  created_at: string;
}

export interface WorkActivityMonitorResponse {
  executives: WorkActivityMonitorRow[];
  open_pings: ManagementPingRecord[];
  movement_timeline: MovementTimelineItem[];
}

export interface BulkDirectReassignResponse {
  dry_run: boolean;
  target_executive: {
    id: number;
    full_name: string;
    employee_code: string;
    role: RoleCode;
  };
  eligible_count: number;
  eligible_pos: string;
  eligible_case_ids: number[];
  skipped_count: number;
  skipped_reasons: Record<string, number>;
  affected_prior_owners_count: number;
  reassigned_count?: number;
  transfer_request_id?: number;
}

export interface BulkMarkZeroCreditResponse {
  dry_run: boolean;
  eligible_count: number;
  eligible_pos: string;
  eligible_case_ids: number[];
  skipped_count: number;
  skipped_reasons: Record<string, number>;
  affected_owners_count: number;
  zero_credit_guarantee: boolean;
  closed_count?: number;
  closed_release_requests_count?: number;
}

export interface MasterPivotResponse {
  funnel: {
    total_uploaded: number;
    total_uploaded_pos: string;
    assigned_active: number;
    assigned_active_pos: string;
    unassigned_remaining: number;
    unassigned_remaining_pos: string;
    fresh_unassigned: number;
    ready_to_assign: number;
    release_requested: number;
    already_paid_or_settled: number;
    already_paid_pos: string;
    small_cases_count: number;
    small_cases_pos: string;
    large_cases_count: number;
    large_cases_pos: string;
  };
  small_rule_summary: string;
  bucket_pivot: Array<{
    bucket: string;
    total_cases: number;
    total_pos: string;
    unassigned_cases: number;
    ready_pool_cases: number;
    active_pending_cases: number;
    release_requested_cases: number;
    closed_paid_cases: number;
    small_cases: number;
    large_cases: number;
  }>;
  size_ranges: Array<{
    range_key: string;
    label: string;
    case_count: number;
    total_pos: string;
    pending_count: number;
    closed_paid_count: number;
    unassigned_count: number;
    small_rule_matched_count: number;
  }>;
  date_assignments: Array<{
    date_ist: string;
    assigned_cases: number;
    assigned_pos: string;
    batches_count: number;
    executives_count: number;
  }>;
}







