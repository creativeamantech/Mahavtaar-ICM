import { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, Shuffle, UserPlus, Users } from 'lucide-react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../../lib/api';
import { formatCount, formatINR } from '../../lib/format';
import type {
  BulkDirectReassignResponse,
  BulkMarkZeroCreditResponse,
  BulkQuickAssignActionResponse,
  BulkReleaseActionResponse,
  RoleCode,
} from '../../types/domain';

export interface ExecutiveOption {
  id: number;
  full_name: string;
  employee_code: string;
  city?: string | null;
  role?: RoleCode;
}

const SKIP_LABELS: Record<string, string> = {
  NOT_ASSIGNED: 'Already unassigned / in pool',
  ALREADY_ASSIGNED: 'Already assigned to an owner',
  ALREADY_WITH_TARGET_OWNER: 'Already owned by target owner',
  LOCKED: 'Locked by management',
  LOCKED_OR_PAID: 'Locked / Settled / Already Paid',
  SETTLED_OR_PAID: 'Settled / Already Paid',
  ALREADY_PAID_OR_SETTLED: 'Already Paid / Settled',
  HAS_VERIFIED_PAID_TRANSACTION: 'Has Verified PAID Transaction (Protected)',
  PENDING_TRANSFER: 'In pending transfer request',
  PENDING_RELEASE_REQUEST: 'Pending release request open',
  UNAUTHORIZED_CLIENT: 'Executive lacks client access',
  STATUS_UNASSIGNED: 'Unassigned pool',
  STATUS_READY_TO_ASSIGN: 'Ready pool',
  STATUS_ALREADY_PAID: 'Already paid',
  STATUS_RESTRICTED: 'Restricted hold',
  STATUS_ACTIVE: 'Active',
  STATUS_RELEASE_REQUESTED: 'Release requested',
};

function formatSkipReason(code: string): string {
  return SKIP_LABELS[code] ?? code.replace(/_/g, ' ');
}

function formatOwnerLabel(ex: ExecutiveOption): string {
  return `${ex.full_name} (${ex.employee_code})${ex.role === 'MANAGEMENT' ? ' [Mgmt]' : ''}${ex.city ? ` · ${ex.city}` : ''}`;
}

interface BulkReleaseConfirmModalProps {
  open: boolean;
  onClose: () => void;
  titleLabel: string;
  caseIds?: number[];
  filters?: Record<string, string>;
  onSuccess: () => void;
}

export function BulkReleaseConfirmModal({
  open,
  onClose,
  titleLabel,
  caseIds,
  filters,
  onSuccess,
}: BulkReleaseConfirmModalProps) {
  const { pushToast } = useToast();
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<BulkReleaseActionResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setPreview(null);
      setPreviewError(null);
      setReason('');
      return;
    }

    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    const payload =
      caseIds && caseIds.length > 0
        ? { case_ids: caseIds, dry_run: true }
        : { filters: filters ?? {}, dry_run: true };

    apiRequest<BulkReleaseActionResponse>('/cases/bulk-release', {
      method: 'POST',
      body: payload,
    })
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err instanceof ApiRequestError ? err.message : 'Unable to compute bulk release preview.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, caseIds, filters]);

  const handleConfirm = async () => {
    const cleanReason = reason.trim();
    if (!preview || preview.eligible_count === 0) {
      pushToast({ kind: 'error', title: 'No eligible cases to release' });
      return;
    }
    if (!cleanReason) {
      pushToast({ kind: 'error', title: 'Audit reason required', message: 'Enter a clear release reason before confirming.' });
      return;
    }

    const payload =
      caseIds && caseIds.length > 0
        ? { case_ids: caseIds, dry_run: false, reason: cleanReason }
        : { filters: filters ?? {}, dry_run: false, reason: cleanReason };

    try {
      const res = await apiRequest<BulkReleaseActionResponse>('/cases/bulk-release', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: payload,
      });
      pushToast({
        kind: 'success',
        title: `Released ${formatCount(res.data.released_count ?? res.data.eligible_count)} case(s) to Ready Pool`,
        message: `POS ${formatINR(res.data.eligible_pos)} · ${res.data.affected_owners_count} executive(s) notified.`,
        requestId: res.requestId,
      });
      onClose();
      onSuccess();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Bulk release failed',
        message: err instanceof ApiRequestError ? err.message : 'Server rejected bulk release.',
      });
    }
  };

  const skipEntries = Object.entries(preview?.skipped_reasons ?? {});

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={handleConfirm}
      title={`Bulk Release to Ready Pool · ${titleLabel}`}
      description="Eligible active assigned cases (unlocked, unsettled, without pending transfer) will immediately move to Ready-to-Assign, closing their open ownership intervals and alerting previous owners."
      impactSummary={
        preview
          ? [
              { label: 'Eligible Active Cases', value: formatCount(preview.eligible_count) },
              { label: 'Eligible POS', value: formatINR(preview.eligible_pos) },
              { label: 'Affected Executives', value: formatCount(preview.affected_owners_count) },
              { label: 'Skipped / Ineligible', value: formatCount(preview.skipped_count) },
            ]
          : undefined
      }
      confirmLabel={
        loadingPreview
          ? 'Calculating…'
          : preview && preview.eligible_count > 0
            ? `Release ${formatCount(preview.eligible_count)} Cases`
            : 'No Eligible Cases'
      }
      confirmVariant="danger"
    >
      {loadingPreview ? (
        <div className="py-4 text-center text-[13px] text-[var(--text-muted)]">
          Calculating eligible active cases and ownership impact…
        </div>
      ) : previewError ? (
        <div className="p-3 rounded-[6px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px]">
          {previewError}
        </div>
      ) : preview ? (
        <div className="flex flex-col gap-3">
          {skipEntries.length > 0 && (
            <div className="p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
              <div className="font-semibold text-[var(--text-primary)] mb-1">Skipped Breakdown</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {skipEntries.map(([code, cnt]) => (
                  <span key={code} className="tabular-nums">
                    {formatSkipReason(code)}: <strong>{formatCount(cnt)}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          {preview.eligible_count === 0 ? (
            <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Zero active assigned unlocked cases are eligible in this set.</span>
            </div>
          ) : (
            <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">Mandatory Audit Reason *</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Unreachable / RNR cases released for reallocation"
                className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
              />
            </label>
          )}
        </div>
      ) : null}
    </ConfirmDialog>
  );
}

interface BulkQuickAssignModalProps {
  open: boolean;
  onClose: () => void;
  titleLabel: string;
  executives: ExecutiveOption[];
  caseIds?: number[];
  filters?: Record<string, string>;
  onSuccess: () => void;
}

export function BulkQuickAssignModal({
  open,
  onClose,
  titleLabel,
  executives,
  caseIds,
  filters,
  onSuccess,
}: BulkQuickAssignModalProps) {
  const { pushToast } = useToast();
  const [targetExecId, setTargetExecId] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<BulkQuickAssignActionResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setTargetExecId('');
      setPreview(null);
      setPreviewError(null);
      setOverrideCapacity(false);
      setReason('');
      return;
    }
    if (!targetExecId && executives.length > 0) {
      setTargetExecId(String(executives[0].id));
    }
  }, [open, executives, targetExecId]);

  useEffect(() => {
    if (!open || !targetExecId) return;
    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    setOverrideCapacity(false);

    const payload =
      caseIds && caseIds.length > 0
        ? { target_executive_id: Number(targetExecId), case_ids: caseIds, dry_run: true }
        : { target_executive_id: Number(targetExecId), filters: filters ?? {}, dry_run: true };

    apiRequest<BulkQuickAssignActionResponse>('/cases/bulk-quick-assign', {
      method: 'POST',
      body: payload,
    })
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err instanceof ApiRequestError ? err.message : 'Unable to preview quick assign.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, targetExecId, caseIds, filters]);

  const handleConfirm = async () => {
    if (!targetExecId) {
      pushToast({ kind: 'error', title: 'Select an owner first' });
      return;
    }
    if (!preview || preview.eligible_count === 0) {
      pushToast({ kind: 'error', title: 'No eligible unassigned or ready-pool cases' });
      return;
    }
    if (preview.exceeds_capacity && !overrideCapacity) {
      pushToast({
        kind: 'error',
        title: 'Capacity confirmation required',
        message: 'Check the capacity override box to exceed the executive cap.',
      });
      return;
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      pushToast({ kind: 'error', title: 'Audit reason required', message: 'Enter a clear assignment reason.' });
      return;
    }

    const payload =
      caseIds && caseIds.length > 0
        ? {
            target_executive_id: Number(targetExecId),
            case_ids: caseIds,
            override_capacity: overrideCapacity,
            reason: cleanReason,
            dry_run: false,
          }
        : {
            target_executive_id: Number(targetExecId),
            filters: filters ?? {},
            override_capacity: overrideCapacity,
            reason: cleanReason,
            dry_run: false,
          };

    try {
      const res = await apiRequest<BulkQuickAssignActionResponse>('/cases/bulk-quick-assign', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: payload,
      });
      pushToast({
        kind: 'success',
        title: `Quick-assigned ${formatCount(res.data.assigned_count ?? res.data.eligible_count)} case(s)`,
        message: `Assigned to ${res.data.target_executive.full_name} (${formatINR(res.data.eligible_pos)}).`,
        requestId: res.requestId,
      });
      onClose();
      onSuccess();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Quick assign failed',
        message: err instanceof ApiRequestError ? err.message : 'Server rejected assignment.',
      });
    }
  };

  const skipEntries = Object.entries(preview?.skipped_reasons ?? {});

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={handleConfirm}
      title={`Quick Assign · ${titleLabel}`}
      description="Assigns all eligible UNASSIGNED and READY_TO_ASSIGN cases (authorized client, unlocked, unsettled) directly to an active executive or Management caller and opens immutable ownership intervals."
      impactSummary={
        preview
          ? [
              { label: 'Eligible Pool Cases', value: formatCount(preview.eligible_count) },
              { label: 'Eligible POS', value: formatINR(preview.eligible_pos) },
              {
                label: 'Projected Workload',
                value: `${formatCount(preview.projected_active_cases)} / ${formatCount(preview.target_executive.max_active_cases)} cases`,
              },
              {
                label: 'Projected Active POS',
                value: `${formatINR(preview.projected_active_pos)} / ${formatINR(preview.target_executive.max_active_pos)}`,
              },
              { label: 'Skipped Cases', value: formatCount(preview.skipped_count) },
            ]
          : undefined
      }
      confirmLabel={
        loadingPreview
          ? 'Previewing…'
          : preview && preview.eligible_count > 0
            ? `Assign ${formatCount(preview.eligible_count)} Cases`
            : 'No Eligible Cases'
      }
      confirmVariant="primary"
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <UserPlus className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            Target Owner (Executive or Management) *
          </span>
          <select
            value={targetExecId}
            onChange={(e) => setTargetExecId(e.target.value)}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
          >
            {executives.length === 0 ? (
              <option value="">No active owners available</option>
            ) : (
              executives.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {formatOwnerLabel(ex)}
                </option>
              ))
            )}
          </select>
        </label>

        {loadingPreview && (
          <div className="py-3 text-center text-[12px] text-[var(--text-muted)]">
            Computing eligibility and owner capacity ceiling…
          </div>
        )}

        {previewError && (
          <div className="p-3 rounded-[6px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px]">
            {previewError}
          </div>
        )}

        {preview && !loadingPreview && (
          <>
            {(preview.skipped_paid_count ?? 0) > 0 && (
              <div className="p-2.5 rounded-[6px] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] text-[12px]">
                <strong>Paid-Case Guardrail:</strong> Protected and skipped{' '}
                <strong className="tabular-nums">{formatCount(preview.skipped_paid_count ?? 0)}</strong>{' '}
                settled/already-paid case(s) (
                <strong className="tabular-nums">{formatINR(preview.skipped_paid_pos ?? '0.00')}</strong> POS).
              </div>
            )}

            {skipEntries.length > 0 && (
              <div className="p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
                <div className="font-semibold text-[var(--text-primary)] mb-1 flex items-center gap-1">
                  <Users className="w-3 h-3" /> Skipped Breakdown
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {skipEntries.map(([code, cnt]) => (
                    <span key={code} className="tabular-nums">
                      {formatSkipReason(code)}: <strong>{formatCount(cnt)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.exceeds_capacity && preview.eligible_count > 0 && (
              <label className="p-2.5 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideCapacity}
                  onChange={(e) => setOverrideCapacity(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  This assignment exceeds {preview.target_executive.full_name}&apos;s capacity ceiling (
                  {formatCount(preview.projected_active_cases)} / {formatCount(preview.target_executive.max_active_cases)} cases). Check to override and proceed.
                </span>
              </label>
            )}

            {preview.eligible_count === 0 ? (
              <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Zero UNASSIGNED or READY_TO_ASSIGN cases qualify for this owner.</span>
              </div>
            ) : (
              <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">Mandatory Audit Reason *</span>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Quick-assign Never Called queue to Indore specialist"
                  className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </label>
            )}
          </>
        )}
      </div>
    </ConfirmDialog>
  );
}

interface BulkDirectReassignModalProps {
  open: boolean;
  onClose: () => void;
  titleLabel: string;
  executives: ExecutiveOption[];
  caseIds?: number[];
  filters?: Record<string, string>;
  onSuccess: () => void;
}

export function BulkDirectReassignModal({
  open,
  onClose,
  titleLabel,
  executives,
  caseIds,
  filters,
  onSuccess,
}: BulkDirectReassignModalProps) {
  const { pushToast } = useToast();
  const [targetExecId, setTargetExecId] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<BulkDirectReassignResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setTargetExecId('');
      setPreview(null);
      setPreviewError(null);
      setReason('');
      return;
    }
    if (!targetExecId && executives.length > 0) {
      setTargetExecId(String(executives[0].id));
    }
  }, [open, executives, targetExecId]);

  useEffect(() => {
    if (!open || !targetExecId) return;
    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);

    const payload =
      caseIds && caseIds.length > 0
        ? { target_executive_id: Number(targetExecId), case_ids: caseIds, dry_run: true }
        : { target_executive_id: Number(targetExecId), filters: filters ?? {}, dry_run: true };

    apiRequest<BulkDirectReassignResponse>('/cases/bulk-direct-reassign', {
      method: 'POST',
      body: payload,
    })
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err instanceof ApiRequestError ? err.message : 'Unable to preview bulk reassignment.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, targetExecId, caseIds, filters]);

  const handleConfirm = async () => {
    if (!targetExecId) {
      pushToast({ kind: 'error', title: 'Select target owner first' });
      return;
    }
    if (!preview || preview.eligible_count === 0) {
      pushToast({ kind: 'error', title: 'No eligible cases to reassign' });
      return;
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      pushToast({ kind: 'error', title: 'Audit reason required', message: 'Provide a clear reason for reassignment.' });
      return;
    }

    const payload =
      caseIds && caseIds.length > 0
        ? {
            target_executive_id: Number(targetExecId),
            case_ids: caseIds,
            reason: cleanReason,
            dry_run: false,
          }
        : {
            target_executive_id: Number(targetExecId),
            filters: filters ?? {},
            reason: cleanReason,
            dry_run: false,
          };

    try {
      const res = await apiRequest<BulkDirectReassignResponse>('/cases/bulk-direct-reassign', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: payload,
      });
      pushToast({
        kind: 'success',
        title: `Reassigned ${formatCount(res.data.reassigned_count ?? res.data.eligible_count)} case(s)`,
        message: `Moved to ${res.data.target_executive.full_name} (${formatINR(res.data.eligible_pos)}). Prior feedback history preserved.`,
        requestId: res.requestId,
      });
      onClose();
      onSuccess();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Bulk reassignment failed',
        message: err instanceof ApiRequestError ? err.message : 'Server rejected bulk reassignment.',
      });
    }
  };

  const skipEntries = Object.entries(preview?.skipped_reasons ?? {});

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={handleConfirm}
      title={`Bulk Direct Reassign · ${titleLabel}`}
      description="Moves eligible active or pool cases directly to the selected owner (Executive or Management), closes prior ownership intervals at this exact timestamp, and keeps all call/feedback history intact."
      impactSummary={
        preview
          ? [
              { label: 'Eligible Cases', value: formatCount(preview.eligible_count) },
              { label: 'Eligible POS', value: formatINR(preview.eligible_pos) },
              { label: 'Prior Owners Affected', value: formatCount(preview.affected_prior_owners_count) },
              { label: 'Skipped / Protected', value: formatCount(preview.skipped_count) },
            ]
          : undefined
      }
      confirmLabel={
        loadingPreview
          ? 'Previewing…'
          : preview && preview.eligible_count > 0
            ? `Reassign ${formatCount(preview.eligible_count)} Cases`
            : 'No Eligible Cases'
      }
      confirmVariant="primary"
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Shuffle className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            Target Owner (Executive or Management) *
          </span>
          <select
            value={targetExecId}
            onChange={(e) => setTargetExecId(e.target.value)}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
          >
            {executives.length === 0 ? (
              <option value="">No active owners available</option>
            ) : (
              executives.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {formatOwnerLabel(ex)}
                </option>
              ))
            )}
          </select>
        </label>

        {loadingPreview && (
          <div className="py-3 text-center text-[12px] text-[var(--text-muted)]">
            Computing City / Bucket / Feedback reassignment eligibility…
          </div>
        )}

        {previewError && (
          <div className="p-3 rounded-[6px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px]">
            {previewError}
          </div>
        )}

        {preview && !loadingPreview && (
          <>
            {skipEntries.length > 0 && (
              <div className="p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
                <div className="font-semibold text-[var(--text-primary)] mb-1 flex items-center gap-1">
                  <Users className="w-3 h-3" /> Skipped Breakdown
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {skipEntries.map(([code, cnt]) => (
                    <span key={code} className="tabular-nums">
                      {formatSkipReason(code)}: <strong>{formatCount(cnt)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.eligible_count === 0 ? (
              <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Zero unlocked non-settled cases qualify for this target owner.</span>
              </div>
            ) : (
              <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">Mandatory Audit Reason *</span>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. City × Feedback bulk reallocation for second-attempt calling"
                  className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </label>
            )}
          </>
        )}
      </div>
    </ConfirmDialog>
  );
}

interface BulkZeroCreditPaidModalProps {
  open: boolean;
  onClose: () => void;
  titleLabel: string;
  caseIds?: number[];
  filters?: Record<string, string>;
  onSuccess: () => void;
}

export function BulkZeroCreditPaidModal({
  open,
  onClose,
  titleLabel,
  caseIds,
  filters,
  onSuccess,
}: BulkZeroCreditPaidModalProps) {
  const { pushToast } = useToast();
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<BulkMarkZeroCreditResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setPreview(null);
      setPreviewError(null);
      setReason('');
      return;
    }

    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    const payload =
      caseIds && caseIds.length > 0
        ? { case_ids: caseIds, dry_run: true }
        : { filters: filters ?? {}, dry_run: true };

    apiRequest<BulkMarkZeroCreditResponse>('/cases/bulk-mark-already-paid-zero-credit', {
      method: 'POST',
      body: payload,
    })
      .then((res) => {
        if (!cancelled) setPreview(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err instanceof ApiRequestError ? err.message : 'Unable to compute zero-credit audit preview.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, caseIds, filters]);

  const handleConfirm = async () => {
    const cleanReason = reason.trim();
    if (!preview || preview.eligible_count === 0) {
      pushToast({ kind: 'error', title: 'No eligible NO / Non-Contactable cases found' });
      return;
    }
    if (!cleanReason) {
      pushToast({
        kind: 'error',
        title: 'Audit reason mandatory',
        message: 'Provide an explicit verification reason before locking these cases with 0 credit.',
      });
      return;
    }

    const payload =
      caseIds && caseIds.length > 0
        ? { case_ids: caseIds, reason: cleanReason, dry_run: false }
        : { filters: filters ?? {}, reason: cleanReason, dry_run: false };

    try {
      const res = await apiRequest<BulkMarkZeroCreditResponse>('/cases/bulk-mark-already-paid-zero-credit', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: payload,
      });
      pushToast({
        kind: 'success',
        title: `Closed ${formatCount(res.data.closed_count ?? res.data.eligible_count)} case(s) as Already Paid (0 Credit)`,
        message: 'Locked with strictly 0 paid/collection/EMI credit attributed to any executive.',
        requestId: res.requestId,
      });
      onClose();
      onSuccess();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Zero-credit closure failed',
        message: err instanceof ApiRequestError ? err.message : 'Server rejected zero-credit audit closure.',
      });
    }
  };

  const skipEntries = Object.entries(preview?.skipped_reasons ?? {});

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={handleConfirm}
      title={`Admin Paid Closure (0 Executive Credit) · ${titleLabel}`}
      description="Closes verified NO / Non-Contactable cases (with no executive collection transaction) as ALREADY_PAID & locked. Strictly 0 collection, 0 paid POS, and 0 EMI credit is awarded to any executive."
      impactSummary={
        preview
          ? [
              { label: 'Eligible NO/NC Cases', value: formatCount(preview.eligible_count) },
              { label: 'Closed POS Scope', value: formatINR(preview.eligible_pos) },
              { label: 'Executive Credit', value: '₹0.00 (Strictly Excluded)' },
              { label: 'Skipped / Protected', value: formatCount(preview.skipped_count) },
            ]
          : undefined
      }
      confirmLabel={
        loadingPreview
          ? 'Calculating…'
          : preview && preview.eligible_count > 0
            ? `Lock ${formatCount(preview.eligible_count)} as Paid (0 Credit)`
            : 'No Eligible Cases'
      }
      confirmVariant="danger"
      requireConfirmWord={preview && preview.eligible_count >= 10 ? 'CONFIRM' : undefined}
    >
      <div className="flex flex-col gap-3">
        <div
          style={{ backgroundColor: 'var(--status-ok-bg)', color: 'var(--status-ok-fg)' }}
          className="p-2.5 rounded-[6px] text-[12px] flex items-start gap-2"
        >
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Zero-Credit Integrity Guardrail:</strong> No payment transaction row is created, open ownership intervals close immediately, and executive performance / DRR credit remains strictly <strong>0</strong>.
          </span>
        </div>

        {loadingPreview ? (
          <div className="py-4 text-center text-[13px] text-[var(--text-muted)]">
            Verifying unlocked status and checking existing paid transactions…
          </div>
        ) : previewError ? (
          <div className="p-3 rounded-[6px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px]">
            {previewError}
          </div>
        ) : preview ? (
          <>
            {skipEntries.length > 0 && (
              <div className="p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
                <div className="font-semibold text-[var(--text-primary)] mb-1">Skipped / Protected Cases</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {skipEntries.map(([code, cnt]) => (
                    <span key={code} className="tabular-nums">
                      {formatSkipReason(code)}: <strong>{formatCount(cnt)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.eligible_count === 0 ? (
              <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Zero unlocked cases without verified paid transactions are eligible.</span>
              </div>
            ) : (
              <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">Mandatory Admin Audit Reason *</span>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Client portal confirms paid prior to call; no executive working"
                  className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </label>
            )}
          </>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
