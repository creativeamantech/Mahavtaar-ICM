import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Circle,
  Clock,
  Layers,
  MessageSquare,
  RotateCcw,
  Shield,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';

export type DomainStatus =
  | 'ACTIVE'
  | 'INACTIVE'
  | 'MANAGEMENT'
  | 'EMPLOYEE'
  | 'PAID'
  | 'UNPAID'
  | 'PENDING_REVIEW'
  | 'UNASSIGNED'
  | 'RELEASE_REQUESTED'
  | 'READY_TO_ASSIGN'
  | 'ALREADY_PAID'
  | 'ROLLBACK_ASSIGNED'
  | 'IN_PROGRESS'
  | 'ESCALATED'
  | 'ROLLBACK_CLOSED'
  | 'RESTRICTED'
  | 'DAC'
  | 'ECS'
  | 'SPECIAL'
  | 'PENDING'
  | 'NEEDS_CLARIFICATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'PENDING_RECIPIENT'
  | 'PENDING_MANAGEMENT'
  | 'ACCEPTED'
  | 'CANCELLED'
  | 'REVERSED'
  | 'ATTRIBUTED'
  | 'ATTRIBUTED_ROLLBACK'
  | 'ALREADY_PAID_NO_OWNER'
  | 'EXCEPTION_NO_OWNER'
  | 'EXCEPTION_AMBIGUOUS'
  | 'EXCEPTION_NO_TIMESTAMP'
  | 'MANUAL_RESOLVED'
  | 'UNSETTLED'
  | 'PARTIAL_PAID'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED_SETTLED'
  | 'VERIFIED_FACT'
  | 'CALCULATED_INDICATOR'
  | 'SUGGESTED_ACTION'
  | 'INCOMPLETE_DATA';

interface StatusMeta {
  label: string;
  tooltip: string;
  fg: string;
  bg: string;
  icon: ReactNode;
}

const STATUS_REGISTRY: Record<DomainStatus, StatusMeta> = {
  ACTIVE: {
    label: 'Active',
    tooltip: 'Active record in good standing',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  INACTIVE: {
    label: 'Inactive',
    tooltip: 'Deactivated and excluded from active operations',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  MANAGEMENT: {
    label: 'Management',
    tooltip: 'Full administrative and operational authority across authorized clients',
    fg: 'var(--status-violet-fg)',
    bg: 'var(--status-violet-bg)',
    icon: <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  EMPLOYEE: {
    label: 'Employee',
    tooltip: 'Field or desk executive with access strictly to own assigned cases',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PAID: {
    label: 'Paid',
    tooltip: 'Confirmed as Paid by management decision',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  UNPAID: {
    label: 'Unpaid',
    tooltip: 'Confirmed as Unpaid; excluded from realized collection',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PENDING_REVIEW: {
    label: 'Pending Review',
    tooltip: 'Awaiting explicit management Paid/Unpaid decision',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  UNASSIGNED: {
    label: 'Unassigned',
    tooltip: 'No executive currently assigned',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  RELEASE_REQUESTED: {
    label: 'Release Requested',
    tooltip: 'Executive requested release; awaiting management approval',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  READY_TO_ASSIGN: {
    label: 'Ready to Assign',
    tooltip: 'Released and eligible for Smart Distribution',
    fg: 'var(--status-violet-fg)',
    bg: 'var(--status-violet-bg)',
    icon: <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ALREADY_PAID: {
    label: 'Already Paid',
    tooltip: 'Full settlement confirmed by management',
    fg: 'var(--status-teal-fg)',
    bg: 'var(--status-teal-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ROLLBACK_ASSIGNED: {
    label: 'Rollback Assigned',
    tooltip: 'Settled case assigned under dedicated rollback workflow',
    fg: 'var(--status-rollback-fg)',
    bg: 'var(--status-rollback-bg)',
    icon: <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  IN_PROGRESS: {
    label: 'In Progress',
    tooltip: 'Rollback investigation / customer outreach in progress',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ESCALATED: {
    label: 'Escalated',
    tooltip: 'Post-settlement rollback escalated for Management action or reversal',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ROLLBACK_CLOSED: {
    label: 'Rollback Closed',
    tooltip: 'Rollback workflow closed by management',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  RESTRICTED: {
    label: 'Restricted',
    tooltip: 'Under management review; excluded from normal allocation',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  DAC: {
    label: 'DAC',
    tooltip: 'Direct field collection (tracked separately from ECS & Special)',
    fg: 'var(--pay-dac)',
    bg: 'var(--brand-tint)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ECS: {
    label: 'ECS',
    tooltip: 'Electronic Clearing Service payment (never combined into DAC)',
    fg: 'var(--pay-ecs)',
    bg: 'var(--status-teal-bg)',
    icon: <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  SPECIAL: {
    label: 'Special',
    tooltip: 'Special settlement / adjustment payment (tracked separately)',
    fg: 'var(--pay-special)',
    bg: 'var(--status-warn-bg)',
    icon: <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PENDING: {
    label: 'Pending Approval',
    tooltip: 'Awaiting management decision on release request',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  NEEDS_CLARIFICATION: {
    label: 'Needs Clarification',
    tooltip: 'Returned by management; awaiting executive reply',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  APPROVED: {
    label: 'Approved',
    tooltip: 'Approved by management',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  REJECTED: {
    label: 'Rejected',
    tooltip: 'Rejected; original ownership retained',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    tooltip: 'Withdrawn by requesting executive',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PENDING_RECIPIENT: {
    label: 'Awaiting Recipient',
    tooltip: 'Transfer requested; waiting for receiving executive acceptance',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PENDING_MANAGEMENT: {
    label: 'Awaiting Management',
    tooltip: 'Accepted by recipient; awaiting management approval per client rule',
    fg: 'var(--status-violet-fg)',
    bg: 'var(--status-violet-bg)',
    icon: <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ACCEPTED: {
    label: 'Accepted',
    tooltip: 'Transfer accepted and ownership moved atomically',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  CANCELLED: {
    label: 'Cancelled',
    tooltip: 'Cancelled by requesting executive before completion',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  REVERSED: {
    label: 'Reversed',
    tooltip: 'Confirmed Paid transaction later reversed via linked reversal event; excluded from realized collection',
    fg: 'var(--status-rollback-fg)',
    bg: 'var(--status-rollback-bg)',
    icon: <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ATTRIBUTED: {
    label: 'Attributed',
    tooltip: 'Matched uniquely to historical owner at exact payment timestamp',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ATTRIBUTED_ROLLBACK: {
    label: 'Rollback Credit',
    tooltip: 'Attributed to rollback executive interval [assigned_at, released_at); original credit preserved',
    fg: 'var(--status-rollback-fg)',
    bg: 'var(--status-rollback-bg)',
    icon: <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  ALREADY_PAID_NO_OWNER: {
    label: 'Already Paid - No Owner',
    tooltip: 'Confirmed PAID with no executive owner at payment timestamp; case auto-settled with zero executive credit',
    fg: 'var(--status-teal-fg)',
    bg: 'var(--status-teal-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  EXCEPTION_NO_OWNER: {
    label: 'No Owner Match',
    tooltip: 'No ownership interval covered the payment timestamp; requires management resolution',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  EXCEPTION_AMBIGUOUS: {
    label: 'Ambiguous Owner',
    tooltip: 'Multiple ownership intervals matched timestamp; requires management resolution',
    fg: 'var(--status-danger-fg)',
    bg: 'var(--status-danger-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  EXCEPTION_NO_TIMESTAMP: {
    label: 'Missing Timestamp',
    tooltip: 'Missing or unparseable payment date/time; never auto-attributed',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  MANUAL_RESOLVED: {
    label: 'Manually Resolved',
    tooltip: 'Exception attribution explicitly resolved by management with audit trail',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  UNSETTLED: {
    label: 'Unsettled',
    tooltip: 'No confirmed Paid collections settled against foreclosure',
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PARTIAL_PAID: {
    label: 'Partial Paid',
    tooltip: 'Confirmed Paid payments below approximate foreclosure; remains active',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  PENDING_CONFIRMATION: {
    label: 'Awaiting Settlement',
    tooltip: 'Confirmed Paid meets or exceeds foreclosure; awaiting explicit management settlement confirmation',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  CONFIRMED_SETTLED: {
    label: 'Confirmed Settled',
    tooltip: 'Full settlement explicitly confirmed by management; case locked as Already Paid',
    fg: 'var(--status-teal-fg)',
    bg: 'var(--status-teal-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  VERIFIED_FACT: {
    label: 'Verified Fact',
    tooltip: 'Directly counted from authoritative database records with zero extrapolation',
    fg: 'var(--status-ok-fg)',
    bg: 'var(--status-ok-bg)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  CALCULATED_INDICATOR: {
    label: 'Calculated Indicator',
    tooltip: 'Deterministic mathematical metric computed from verified portfolio records',
    fg: 'var(--status-info-fg)',
    bg: 'var(--status-info-bg)',
    icon: <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  SUGGESTED_ACTION: {
    label: 'Suggested Action',
    tooltip: 'Advisory recommendation only; never modifies assignments or statuses automatically',
    fg: 'var(--status-violet-fg)',
    bg: 'var(--status-violet-bg)',
    icon: <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
  INCOMPLETE_DATA: {
    label: 'Incomplete Data',
    tooltip: 'Records awaiting management confirmation, timestamp attribution, or resolution',
    fg: 'var(--status-warn-fg)',
    bg: 'var(--status-warn-bg)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  },
};

export interface StatusBadgeProps {
  status: DomainStatus;
  className?: string;
}

export function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  const meta = STATUS_REGISTRY[status] ?? {
    label: status,
    tooltip: status,
    fg: 'var(--status-neutral-fg)',
    bg: 'var(--status-neutral-bg)',
    icon: <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
  };

  return (
    <span
      title={meta.tooltip}
      style={{ color: meta.fg, backgroundColor: meta.bg }}
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap shrink-0 ${className}`}
    >
      {meta.icon}
      <span>{meta.label}</span>
    </span>
  );
}
