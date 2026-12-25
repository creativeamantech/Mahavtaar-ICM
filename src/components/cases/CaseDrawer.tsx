import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightLeft,
  CheckCircle2,
  Copy,
  FileClock,
  History,
  IndianRupee,
  Lock,
  MessageSquarePlus,
  Phone,
  Send,
  ShieldCheck,
  Unlock,
  UploadCloud,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../../lib/api';
import {
  buildTelHref,
  buildWhatsAppHref,
  canSendWhatsAppReminder,
} from '../../lib/contactActions';
import { formatINR, formatISTDateTime, getInitials } from '../../lib/format';
import type {
  CaseDetailResponse,
  ReleaseReasonRecord,
  TransferRecipientRecord,
  UserRecord,
} from '../../types/domain';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Drawer } from '../ui/Drawer';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/Toast';
import { StructuredFeedbackForm } from './StructuredFeedbackForm';

export interface CaseDrawerProps {
  caseId: number | null;
  onClose: () => void;
  onUpdated?: () => void;
}

function formatIntervalDuration(startIso: string, endIso: string | null): string {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const days = Math.max(0, Math.floor((end - start) / 86400000));
  if (days === 0) {
    const hrs = Math.max(1, Math.floor((end - start) / 3600000));
    return `${hrs}h`;
  }
  return `${days}d`;
}

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

function sumPaiseStr(values: string[]): string {
  let total = 0n;
  for (const v of values) {
    const clean = (v || '0').trim();
    const [w, f = ''] = clean.split('.');
    total += BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  }
  const w = total / 100n;
  const f = (total % 100n).toString().padStart(2, '0');
  return `${w.toString()}.${f}`;
}

export function CaseDrawer({ caseId, onClose, onUpdated }: CaseDrawerProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const isManagement = user?.role === 'MANAGEMENT';

  const [detail, setDetail] = useState<CaseDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');

  // Notes form
  const [noteText, setNoteText] = useState('');
  const [noteVisibility, setNoteVisibility] = useState<'ALL_AUTHORIZED' | 'MANAGEMENT_ONLY'>('ALL_AUTHORIZED');
  const [submittingNote, setSubmittingNote] = useState(false);

  // Lock toggle
  const [togglingLock, setTogglingLock] = useState(false);

  // Phase 4 workflows tab state
  const [reasons, setReasons] = useState<ReleaseReasonRecord[]>([]);
  const [recipients, setRecipients] = useState<TransferRecipientRecord[]>([]);
  const [mgmtExecs, setMgmtExecs] = useState<UserRecord[]>([]);

  const [relReasonId, setRelReasonId] = useState('');
  const [relRemarks, setRelRemarks] = useState('');
  const [relLastFeedback, setRelLastFeedback] = useState('');
  const [submittingRel, setSubmittingRel] = useState(false);

  const [trRecipientId, setTrRecipientId] = useState('');
  const [trReason, setTrReason] = useState('');
  const [submittingTr, setSubmittingTr] = useState(false);

  const [directExecId, setDirectExecId] = useState('');
  const [directReason, setDirectReason] = useState('');
  const [submittingDirect, setSubmittingDirect] = useState(false);

  // Phase 5 payment quick decision & explicit settlement state
  const [decidingTxId, setDecidingTxId] = useState<number | null>(null);
  const [settleOpen, setSettleOpen] = useState(false);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleNotes, setSettleNotes] = useState('');
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  // Inline geo state editing (Management only)
  const [editingState, setEditingState] = useState(false);
  const [stateInput, setStateInput] = useState('');
  const [savingState, setSavingState] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!caseId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<CaseDetailResponse>(`/cases/${caseId}`);
      setDetail(res.data);
      if (res.data.case.last_feedback_text && !relLastFeedback) {
        setRelLastFeedback(res.data.case.last_feedback_text);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load case details.');
    } finally {
      setLoading(false);
    }
  }, [caseId, relLastFeedback]);

  useEffect(() => {
    if (caseId) {
      setActiveTab('overview');
      setRelReasonId('');
      setRelRemarks('');
      setRelLastFeedback('');
      setTrRecipientId('');
      setTrReason('');
      setDirectExecId('');
      setDirectReason('');
      setEditingState(false);
      loadDetail();
    } else {
      setDetail(null);
    }
  }, [caseId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!caseId || activeTab !== 'workflows') return;
    apiRequest<ReleaseReasonRecord[]>('/release-reasons')
      .then((res) => {
        setReasons(res.data);
        if (res.data[0] && !relReasonId) setRelReasonId(String(res.data[0].id));
      })
      .catch(() => {});

    if (isManagement) {
      apiRequest<UserRecord[]>('/users?role=EMPLOYEE&status=ACTIVE&per_page=200')
        .then((res) => setMgmtExecs(res.data))
        .catch(() => {});
    } else {
      apiRequest<TransferRecipientRecord[]>('/transfers/recipients')
        .then((res) => setRecipients(res.data))
        .catch(() => {});
    }
  }, [caseId, activeTab, isManagement, relReasonId]);

  const handleCopyAgreement = () => {
    if (!detail) return;
    navigator.clipboard?.writeText(detail.case.agreement_id);
    pushToast({ kind: 'info', title: `Copied Agreement ID ${detail.case.agreement_id}` });
  };

  const handleToggleLock = async () => {
    if (!detail || !isManagement) return;
    setTogglingLock(true);
    try {
      const endpoint = detail.case.is_locked ? 'unlock' : 'lock';
      const res = await apiRequest(`/cases/${detail.case.id}/${endpoint}`, { method: 'POST', body: {} });
      pushToast({
        kind: 'success',
        title: detail.case.is_locked ? 'Case unlocked' : 'Case locked',
        requestId: res.requestId,
      });
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Lock update failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setTogglingLock(false);
    }
  };

  const handleSaveState = async () => {
    if (!detail || !isManagement) return;
    setSavingState(true);
    try {
      const res = await apiRequest(`/cases/${detail.case.id}`, {
        method: 'PATCH',
        body: { state: stateInput.trim() || null },
      });
      pushToast({
        kind: 'success',
        title: 'Case state updated',
        requestId: res.requestId,
      });
      setEditingState(false);
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Could not update state',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSavingState(false);
    }
  };

  const handleNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !noteText.trim()) return;
    setSubmittingNote(true);
    try {
      const res = await apiRequest(`/cases/${detail.case.id}/notes`, {
        method: 'POST',
        body: { note_text: noteText.trim(), visibility: noteVisibility },
      });
      setNoteText('');
      pushToast({ kind: 'success', title: 'Note added', requestId: res.requestId });
      await loadDetail();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not save note', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleSubmitRelease = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !relReasonId || !relRemarks.trim() || !relLastFeedback.trim()) return;
    setSubmittingRel(true);
    try {
      const res = await apiRequest('/releases', {
        method: 'POST',
        body: {
          case_ids: [detail.case.id],
          release_reason_id: Number(relReasonId),
          remarks: relRemarks.trim(),
          last_action_feedback: relLastFeedback.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: 'Release request submitted',
        message: 'Case moved to RELEASE_REQUESTED pending Management review.',
        requestId: res.requestId,
      });
      setRelRemarks('');
      notifyQueuesUpdated();
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Release request failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingRel(false);
    }
  };

  const handleSubmitTransfer = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !trRecipientId || !trReason.trim()) return;
    setSubmittingTr(true);
    try {
      const res = await apiRequest('/transfers', {
        method: 'POST',
        body: {
          case_ids: [detail.case.id],
          receiving_user_id: Number(trRecipientId),
          reason: trReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: 'Transfer request sent',
        message: 'Ownership remains with you until the recipient accepts (and Management approves if required).',
        requestId: res.requestId,
      });
      setTrReason('');
      notifyQueuesUpdated();
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Transfer request failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingTr(false);
    }
  };

  const handleDirectReassign = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !directExecId || !directReason.trim()) return;
    setSubmittingDirect(true);
    try {
      const res = await apiRequest('/transfers/direct-reassign', {
        method: 'POST',
        body: {
          target_user_id: Number(directExecId),
          case_ids: [detail.case.id],
          reason: directReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: 'Case directly reassigned',
        message: 'Ownership interval updated immediately.',
        requestId: res.requestId,
      });
      setDirectReason('');
      notifyQueuesUpdated();
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Reassignment failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingDirect(false);
    }
  };

  const handleQuickPaymentDecision = async (txId: number, decision: 'PAID' | 'UNPAID') => {
    setDecidingTxId(txId);
    try {
      const res = await apiRequest(`/payments/${txId}/decide`, {
        method: 'POST',
        body: { decision },
      });
      pushToast({ kind: 'success', title: `Payment marked ${decision}`, requestId: res.requestId });
      notifyQueuesUpdated();
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Decision failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setDecidingTxId(null);
    }
  };

  const handleConfirmSettlement = async () => {
    if (!detail) return;
    if (!settleNotes.trim()) {
      pushToast({ kind: 'error', title: 'Settlement notes are required' });
      return;
    }
    const res = await apiRequest(`/cases/${detail.case.id}/settle`, {
      method: 'POST',
      body: {
        settlement_amount: settleAmount.trim() || undefined,
        settlement_notes: settleNotes.trim(),
      },
      idempotencyKey: generateIdempotencyKey(),
    });
    pushToast({
      kind: 'success',
      title: 'Case confirmed settled (ALREADY_PAID)',
      message: 'Case is now locked and active ownership interval closed.',
      requestId: res.requestId,
    });
    setSettleOpen(false);
    setSettleNotes('');
    notifyQueuesUpdated();
    await loadDetail();
    onUpdated?.();
  };

  const handleReopenSettled = async () => {
    if (!detail) return;
    if (reopenReason.trim().length < 5) {
      pushToast({ kind: 'error', title: 'Reopening reason must be at least 5 characters' });
      return;
    }
    const res = await apiRequest(`/cases/${detail.case.id}/reopen-settled`, {
      method: 'POST',
      body: { reason: reopenReason.trim() },
      idempotencyKey: generateIdempotencyKey(),
    });
    pushToast({
      kind: 'success',
      title: 'Settled case explicitly reopened',
      message: 'Active settlement deactivated and case unlocked with audit trail.',
      requestId: res.requestId,
    });
    setReopenOpen(false);
    setReopenReason('');
    notifyQueuesUpdated();
    await loadDetail();
    onUpdated?.();
  };

  const c = detail?.case;
  const workflowCount = (detail?.release_requests?.length ?? 0) + (detail?.transfer_requests?.length ?? 0);
  const casePayments = detail?.payments ?? [];

  const paidByType = useMemo(() => {
    const paid = casePayments.filter((p) => p.decision_status === 'PAID');
    return {
      dac: sumPaiseStr(paid.filter((p) => p.payment_type === 'DAC').map((p) => p.amount)),
      ecs: sumPaiseStr(paid.filter((p) => p.payment_type === 'ECS').map((p) => p.amount)),
      special: sumPaiseStr(paid.filter((p) => p.payment_type === 'SPECIAL').map((p) => p.amount)),
      totalAllPaid: sumPaiseStr(paid.map((p) => p.amount)),
      paidCount: paid.length,
    };
  }, [casePayments]);

  const authorizedRecipients = useMemo(() => {
    if (!c) return [];
    return recipients.filter((r) => r.authorized_client_ids.includes(c.client_id));
  }, [recipients, c]);

  const recentTimeline = useMemo(() => {
    if (!detail || !c) return [];
    const items: Array<{ id: string; title: string; subtitle: string; ts: number }> = [];

    if (detail.feedback[0]) {
      const f = detail.feedback[0];
      items.push({
        id: `fb-${f.id}`,
        title: `Feedback logged · ${f.standard_feedback ?? f.contact_status}`,
        subtitle: `${f.user_name} (${f.employee_code}) · ${formatISTDateTime(f.created_at)}`,
        ts: new Date(f.created_at).getTime(),
      });
    }
    if (casePayments[0]) {
      const p = casePayments[0];
      items.push({
        id: `pay-${p.id}`,
        title: `Payment ${p.payment_type} · ${formatINR(p.amount)} (${p.decision_status})`,
        subtitle: `${p.attributed_owner_name ?? 'Pending attribution'} · ${formatISTDateTime(p.payment_ts ?? p.created_at)}`,
        ts: new Date(p.payment_ts ?? p.created_at).getTime(),
      });
    }
    if (detail.ownership_history[0]) {
      const oh = detail.ownership_history[0];
      items.push({
        id: `oh-${oh.id}`,
        title: oh.released_at ? 'Ownership released' : 'Ownership assigned',
        subtitle: `${oh.owner_name} (${oh.owner_code}) · ${formatISTDateTime(oh.assigned_at)}`,
        ts: new Date(oh.assigned_at).getTime(),
      });
    }
    items.push({
      id: `created-${c.id}`,
      title: 'Master record registered',
      subtitle: `${c.client_name} · ${formatISTDateTime(c.created_at)}`,
      ts: new Date(c.created_at).getTime(),
    });

    return items.sort((a, b) => b.ts - a.ts).slice(0, 5);
  }, [detail, c, casePayments]);

  const tabs = [
    { key: 'overview', label: 'Overview' },
    { key: 'payments', label: `Payments (${casePayments.length})` },
    { key: 'ownership', label: `Ownership (${detail?.ownership_history.length ?? 0})` },
    { key: 'feedback', label: `Feedback & Notes (${(detail?.feedback.length ?? 0) + (detail?.notes.length ?? 0)})` },
    { key: 'workflows', label: `Releases & Transfers (${workflowCount})` },
  ];
  if (isManagement) {
    tabs.push({ key: 'attributes', label: `Attribute History (${detail?.attribute_history.length ?? 0})` });
    tabs.push({ key: 'audit', label: `Audit (${detail?.audit_logs.length ?? 0})` });
  }

  const isEmployeeOwnerActive =
    !isManagement &&
    Boolean(c) &&
    c?.current_owner_id === user?.id &&
    c?.case_status === 'ACTIVE' &&
    !c?.is_locked &&
    c?.settlement_status !== 'CONFIRMED_SETTLED';

  return (
    <Drawer
      open={Boolean(caseId)}
      onClose={onClose}
      title={c ? `Agreement ${c.agreement_id}` : 'Loading case…'}
      subtitle={c ? `${c.customer_name} · ${c.client_name}` : undefined}
      tabs={detail ? tabs : undefined}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      headerActions={
        c ? (
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={handleCopyAgreement} iconLeft={<Copy className="w-3.5 h-3.5" />}>
              Copy ID
            </Button>
            {isManagement && (
              <Button
                variant="secondary"
                size="sm"
                loading={togglingLock}
                onClick={handleToggleLock}
                iconLeft={c.is_locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              >
                {c.is_locked ? 'Unlock' : 'Lock'}
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {loading && (
        <div className="flex flex-col gap-3 animate-pulse">
          <div className="h-20 rounded-[8px] bg-[var(--bg-subtle)]" />
          <div className="h-32 rounded-[8px] bg-[var(--bg-subtle)]" />
        </div>
      )}

      {!loading && error && (
        <div className="p-4 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[13px]">
          {error}
        </div>
      )}

      {!loading && c && activeTab === 'overview' && (
        <div className="flex flex-col gap-5">
          {/* Status & Owner Strip */}
          <div className="p-4 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={c.case_status} />
              {c.is_locked && c.case_status !== 'RESTRICTED' && <StatusBadge status="RESTRICTED" />}
            </div>
            <div className="flex items-center gap-2 text-[13px]">
              {c.owner_name ? (
                <>
                  <span
                    style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[11px] font-semibold"
                  >
                    {getInitials(c.owner_name)}
                  </span>
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{c.owner_name}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono">{c.owner_code}</div>
                  </div>
                </>
              ) : (
                <span className="text-[var(--text-muted)]">No active owner</span>
              )}
            </div>
          </div>

          {/* Prototype-aligned Case Summary Detail Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12px]">
            <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
              <span className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">Customer</span>
              <strong className="text-[13px] text-[var(--text-primary)] truncate block">{c.customer_name}</strong>
            </div>
            <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
              <span className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">Bucket</span>
              <strong className="text-[13px] font-mono text-[var(--text-primary)]">{c.bucket}</strong>
            </div>
            <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
              <span className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">POS</span>
              <strong className="text-[13px] tabular-nums text-[var(--brand-primary)]">
                {formatINR(c.principal_outstanding)}
              </strong>
            </div>
            <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
              <span className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">EMI</span>
              <strong className="text-[13px] tabular-nums text-[var(--text-primary)]">
                {formatINR(c.emi_amount)}
              </strong>
            </div>
          </div>

          {((detail?.reassignment_history && detail.reassignment_history.length > 0) ||
            (isManagement && (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED'))) && (
            <div
              style={{
                backgroundColor: 'var(--brand-tint)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border-default)',
              }}
              className="p-3.5 rounded-[8px] border flex flex-wrap items-center justify-between gap-3 text-[12px]"
            >
              <div className="min-w-0 flex items-start gap-2">
                <UserCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--brand-primary)]" aria-hidden="true" />
                <div>
                  {detail?.reassignment_history && detail.reassignment_history.length > 0 ? (
                    <>
                      <div className="font-semibold">
                        Reassigned Paid Case · {detail.reassignment_history[0].reassignment_code}
                      </div>
                      <div className="text-[var(--text-secondary)] mt-0.5">
                        Assigned to {detail.reassignment_history[0].new_executive_name ?? 'Executive'} ({detail.reassignment_history[0].new_executive_code ?? ''}) on {detail.reassignment_history[0].reassigned_date_ist}. Historical DAC credit remains with prior owner(s).
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="font-semibold">Previously Paid Case</div>
                      <div className="text-[var(--text-secondary)] mt-0.5">
                        Management can reassign this Paid case for additional follow-up collection without altering historical DAC or settlement status.
                      </div>
                    </>
                  )}
                </div>
              </div>
              {isManagement && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {c.settlement_status === 'CONFIRMED_SETTLED' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      iconLeft={<Unlock className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => {
                        setReopenReason('');
                        setReopenOpen(true);
                      }}
                    >
                      Reopen Settled
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      onClose();
                      navigate(`/reassign-paid-cases?caseId=${c.id}`);
                    }}
                  >
                    Reassign Paid Case
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Contact & Quick Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] flex flex-col gap-2">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">Customer &amp; 3-Contact Directory</div>
                <div className="text-[15px] font-semibold text-[var(--text-primary)] mt-0.5">
                  {c.customer_name}
                </div>
                <div className="text-[13px] font-mono text-[var(--text-secondary)] mt-0.5">
                  Main: +91 {c.mobile_number}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {buildTelHref(c.mobile_number) && (
                  <a
                    href={buildTelHref(c.mobile_number)!}
                    className="focus-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                  >
                    <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
                  </a>
                )}
                {buildWhatsAppHref(c) ? (
                  <a
                    href={buildWhatsAppHref(c)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open pre-filled WhatsApp payment reminder"
                    className="focus-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp Reminder
                  </a>
                ) : (
                  <span
                    title={canSendWhatsAppReminder(c).reason ?? 'WhatsApp unavailable'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[12px] text-[var(--text-muted)] opacity-60 cursor-not-allowed"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" /> WA Disabled
                  </span>
                )}
              </div>
              <div className="pt-2 border-t border-[var(--border-default)] text-[12px] text-[var(--text-secondary)] flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    <span className="text-[var(--text-muted)]">REF 1:</span>{' '}
                    {c.ref1_name || c.ref1_mobile ? (
                      <span className="font-mono">
                        {c.ref1_name ?? 'Unnamed'} · {c.ref1_mobile ? `+91 ${c.ref1_mobile}` : 'No mobile'}
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">Not added</span>
                    )}
                  </span>
                  {buildTelHref(c.ref1_mobile) && (
                    <a
                      href={buildTelHref(c.ref1_mobile)!}
                      className="focus-ring inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-default)] text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                    >
                      <Phone className="w-3 h-3" aria-hidden="true" /> Call
                    </a>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>
                    <span className="text-[var(--text-muted)]">REF 2:</span>{' '}
                    {c.ref2_name || c.ref2_mobile ? (
                      <span className="font-mono">
                        {c.ref2_name ?? 'Unnamed'} · {c.ref2_mobile ? `+91 ${c.ref2_mobile}` : 'No mobile'}
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">Not added</span>
                    )}
                  </span>
                  {buildTelHref(c.ref2_mobile) && (
                    <a
                      href={buildTelHref(c.ref2_mobile)!}
                      className="focus-ring inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-default)] text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                    >
                      <Phone className="w-3 h-3" aria-hidden="true" /> Call
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] flex flex-col justify-between">
              <div className="grid grid-cols-2 gap-3 text-[13px]">
                <div>
                  <span className="text-[12px] text-[var(--text-muted)] block">City &amp; State</span>
                  <span className="font-medium text-[var(--text-primary)]">{c.city}</span>
                  {editingState && isManagement ? (
                    <div className="mt-1 flex items-center gap-1.5">
                      <input
                        value={stateInput}
                        onChange={(e) => setStateInput(e.target.value)}
                        placeholder="e.g. Madhya Pradesh"
                        className="focus-ring w-full min-h-[28px] px-2 text-[12px] rounded border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                      <button
                        type="button"
                        disabled={savingState}
                        onClick={handleSaveState}
                        className="px-2 py-1 text-[11px] font-medium rounded bg-[var(--brand-primary)] text-[var(--brand-on-primary)] cursor-pointer shrink-0"
                      >
                        {savingState ? '…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingState(false)}
                        className="px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:underline cursor-pointer shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                      <span>{c.state ?? 'Unmapped'}</span>
                      {isManagement && (
                        <button
                          type="button"
                          onClick={() => {
                            setStateInput(c.state ?? '');
                            setEditingState(true);
                          }}
                          className="text-[11px] text-[var(--brand-primary)] hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <span className="text-[12px] text-[var(--text-muted)] block">Bucket</span>
                  <span className="font-medium text-[var(--text-primary)]">{c.bucket}</span>
                </div>
                <div>
                  <span className="text-[12px] text-[var(--text-muted)] block">Client</span>
                  <span className="font-medium text-[var(--text-primary)]">{c.client_name}</span>
                </div>
                <div>
                  <span className="text-[12px] text-[var(--text-muted)] block">Settlement</span>
                  <span className="inline-block mt-0.5">
                    <StatusBadge status={c.settlement_status} />
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Loan Financial Values (Exact Decimal INR) */}
          <div className="border border-[var(--border-default)] rounded-[8px] overflow-hidden">
            <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[12px] font-semibold text-[var(--text-muted)] flex flex-wrap justify-between gap-2">
              <span>Loan Financial Values (Exact INR)</span>
              <span className="font-normal">Approx. Foreclosure = POS + BCC + Penal</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-default)]">
              <div className="p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">EMI Amount</div>
                <div className="text-[15px] font-semibold tabular-nums mt-0.5">{formatINR(c.emi_amount)}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">Principal Outstanding</div>
                <div className="text-[15px] font-semibold tabular-nums mt-0.5 text-[var(--brand-primary)]">
                  {formatINR(c.principal_outstanding)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">BCC Pending</div>
                <div className="text-[15px] font-semibold tabular-nums mt-0.5">{formatINR(c.bcc_pending ?? '0.00')}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">Penal Pending</div>
                <div className="text-[15px] font-semibold tabular-nums mt-0.5">{formatINR(c.penal_pending ?? '0.00')}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">Approx. Foreclosure</div>
                <div className="text-[15px] font-semibold tabular-nums mt-0.5">
                  {formatINR(c.approximate_foreclosure_amount)}
                </div>
              </div>
            </div>
          </div>

          {detail?.emi_analytics && (
            <div className="border border-[var(--border-default)] rounded-[8px] overflow-hidden">
              <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[12px] font-semibold text-[var(--text-muted)] flex flex-wrap justify-between gap-2">
                <span>Total Payment &amp; EMI Resolution (Main vs Team)</span>
                <span className="font-mono text-[var(--text-primary)] tabular-nums">
                  Total EMI: {detail.emi_analytics.total_emis} ({detail.emi_analytics.full_emis_paid} / {detail.emi_analytics.required_emis} full)
                </span>
              </div>
              <div className="p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] bg-[var(--bg-canvas)]">
                <div>
                  <span className="text-[var(--text-muted)] block">DAC Paid</span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--pay-dac)' }}>
                    {formatINR(detail.emi_analytics.dac_paid)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">ECS Paid</span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--pay-ecs)' }}>
                    {formatINR(detail.emi_analytics.ecs_paid)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">SPECIAL Paid</span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--pay-special)' }}>
                    {formatINR(detail.emi_analytics.special_paid)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">Total Paid (DAC+ECS+Spec)</span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatINR(detail.emi_analytics.total_paid_amount)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">Remaining POS</span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatINR(detail.emi_analytics.remaining_pos)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">Remaining Foreclosure</span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatINR(detail.emi_analytics.remaining_foreclosure)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">Main Paid / Rollback</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {detail.emi_analytics.qualifies_main_paid ? 'Paid YES' : 'Paid NO'} ·{' '}
                    {detail.emi_analytics.qualifies_main_rollback ? 'RB YES' : 'RB NO'}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">
                    Team / {detail.emi_analytics.next_emi_step ? `${detail.emi_analytics.next_emi_step} EMI Short` : 'Shortfall'}
                  </span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                    {detail.emi_analytics.qualifies_team_paid ? 'YES' : 'NO'} /{' '}
                    {detail.emi_analytics.qualifies_team_rollback ? 'RB' : '—'}
                    {detail.emi_analytics.total_next_shortfall !== '0.00'
                      ? ` · ${formatINR(detail.emi_analytics.total_next_shortfall)}`
                      : ''}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Latest Feedback & Metadata */}
          <div className="text-[13px] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">Latest Structured Feedback</div>
              {c.last_standard_feedback && (
                <div className="text-[12px] font-medium text-[var(--text-primary)]">
                  {c.last_standard_feedback}
                  {c.last_non_contactable_reason ? ` · ${c.last_non_contactable_reason}` : ''}
                  {c.last_availability ? ` · Avail: ${c.last_availability}` : ''}
                  {c.last_feedback_type ? ` · Type: ${c.last_feedback_type}` : ''}
                </div>
              )}
            </div>
            <div className="text-[var(--text-primary)]">
              {c.last_feedback_text ?? 'No feedback recorded yet.'}
            </div>
            {(c.last_ref1_standard_feedback || c.last_ref2_standard_feedback) && (
              <div className="text-[12px] text-[var(--text-secondary)]">
                {c.last_ref1_standard_feedback && (
                  <span>
                    REF 1: {c.last_ref1_standard_feedback}
                    {c.last_ref1_non_contactable_reason ? ` (${c.last_ref1_non_contactable_reason})` : ''}
                  </span>
                )}
                {c.last_ref1_standard_feedback && c.last_ref2_standard_feedback && ' · '}
                {c.last_ref2_standard_feedback && (
                  <span>
                    REF 2: {c.last_ref2_standard_feedback}
                    {c.last_ref2_non_contactable_reason ? ` (${c.last_ref2_non_contactable_reason})` : ''}
                  </span>
                )}
              </div>
            )}
            <div className="text-[12px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-default)] flex flex-wrap justify-between gap-2">
              <span>Record version: v{c.row_version}</span>
              <span>Updated: {formatISTDateTime(c.updated_at)}</span>
            </div>
          </div>

          {/* Recent Activity Timeline (Real Backend Events) */}
          {recentTimeline.length > 0 && (
            <div className="border border-[var(--border-default)] rounded-[8px] p-4">
              <div className="text-[12px] font-semibold text-[var(--text-muted)] mb-3 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[var(--brand-primary)]" aria-hidden="true" />
                Activity Timeline
              </div>
              <div className="border-l-2 border-[var(--brand-tint)] ml-1.5 pl-4 flex flex-col gap-3.5">
                {recentTimeline.map((item) => (
                  <div key={item.id} className="relative text-[12px]">
                    <span
                      className="w-2.5 h-2.5 rounded-full bg-[var(--brand-primary)] border-2 border-[var(--bg-surface)] absolute -left-[22px] top-1"
                      aria-hidden="true"
                    />
                    <div className="font-semibold text-[var(--text-primary)]">{item.title}</div>
                    <div className="text-[11.5px] text-[var(--text-muted)] tabular-nums mt-0.5">
                      {item.subtitle}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Prototype-aligned Quick Actions */}
          <div className="border border-[var(--border-default)] rounded-[8px] p-3.5 bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-muted)]">Quick Actions</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => setActiveTab('feedback')}
                iconLeft={<MessageSquarePlus className="w-3.5 h-3.5" />}
              >
                Record Feedback
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setActiveTab('workflows')}
                iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
              >
                Reassign / Release
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setActiveTab('payments')}
                iconLeft={<IndianRupee className="w-3.5 h-3.5" />}
              >
                Payments
              </Button>
              {isManagement && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setActiveTab('audit')}
                  iconLeft={<FileClock className="w-3.5 h-3.5" />}
                >
                  View Audit Log
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {!loading && detail && c && activeTab === 'payments' && (
        <div className="flex flex-col gap-4">
          {detail.settlement && detail.settlement.is_active && (
            <div className="p-4 rounded-[8px] border border-[var(--status-ok-bg)] bg-[var(--status-ok-bg)]/35 flex flex-col gap-1.5 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--status-ok-fg)] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  Confirmed Settled (ALREADY_PAID · Case Locked)
                </span>
                <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                  {formatISTDateTime(detail.settlement.confirmed_at)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[12px] mt-1">
                <div>
                  <span className="text-[var(--text-muted)]">Settled Amount:</span>{' '}
                  <strong className="tabular-nums">{formatINR(detail.settlement.settlement_amount)}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Confirmed By:</span>{' '}
                  <strong>{detail.settlement.confirmed_by_name ?? 'Management'}</strong>
                </div>
              </div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                {detail.settlement.settlement_notes}
              </div>
            </div>
          )}

          {/* Separated DAC / ECS / SPECIAL Paid Totals */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">DAC Paid</span>
                <StatusBadge status="DAC" />
              </div>
              <div className="text-[16px] font-semibold tabular-nums mt-1 text-[var(--text-primary)]">
                {formatINR(paidByType.dac)}
              </div>
            </div>
            <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">ECS Paid</span>
                <StatusBadge status="ECS" />
              </div>
              <div className="text-[16px] font-semibold tabular-nums mt-1 text-[var(--text-primary)]">
                {formatINR(paidByType.ecs)}
              </div>
            </div>
            <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">SPECIAL Paid</span>
                <StatusBadge status="SPECIAL" />
              </div>
              <div className="text-[16px] font-semibold tabular-nums mt-1 text-[var(--text-primary)]">
                {formatINR(paidByType.special)}
              </div>
            </div>
          </div>

          {detail.emi_analytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)]/40 text-[12px]">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Total Paid (DAC+ECS+SPECIAL)</div>
                <div className="text-[14px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {formatINR(detail.emi_analytics.total_paid_amount)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Remaining POS (POS − Total)</div>
                <div className="text-[14px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {formatINR(detail.emi_analytics.remaining_pos)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Remaining FC (FC − Total)</div>
                <div className="text-[14px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {formatINR(detail.emi_analytics.remaining_foreclosure)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Total EMI (Total / EMI)</div>
                <div className="text-[14px] font-semibold tabular-nums text-[var(--brand-primary)] mt-0.5">
                  {detail.emi_analytics.total_emis} EMI ({detail.emi_analytics.full_emis_paid} full)
                </div>
              </div>
            </div>
          )}

          {/* Management Settlement & Workbench Bar */}
          {isManagement && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)]/60">
              <div className="text-[12px] text-[var(--text-secondary)]">
                Approx. Foreclosure: <strong className="tabular-nums">{formatINR(c.approximate_foreclosure_amount)}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  iconLeft={<IndianRupee className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={() => {
                    onClose();
                    navigate(`/payments?q=${encodeURIComponent(c.agreement_id)}`);
                  }}
                >
                  Open Payments Workbench
                </Button>
                {!c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED' && paidByType.paidCount > 0 && (
                  <Button
                    variant="primary"
                    size="sm"
                    iconLeft={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => {
                      setSettleAmount(paidByType.totalAllPaid);
                      setSettleNotes('');
                      setSettleOpen(true);
                    }}
                  >
                    Confirm Full Settlement
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Payment Transactions List */}
          {casePayments.length === 0 ? (
            <div className="p-8 text-center border border-[var(--border-default)] rounded-[8px] text-[13px] text-[var(--text-muted)]">
              No payment transactions recorded for this agreement yet.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {casePayments.map((p) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-2 text-[13px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-[var(--text-primary)]">{p.transaction_code}</span>
                      <StatusBadge status={p.payment_type} />
                      <StatusBadge status={p.decision_status} />
                      <StatusBadge status={p.attribution_status} />
                    </div>
                    <span className="text-[15px] font-semibold tabular-nums text-[var(--text-primary)]">
                      {formatINR(p.amount)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px] text-[var(--text-secondary)]">
                    <div>
                      <span className="text-[var(--text-muted)]">Ref:</span>{' '}
                      <span className="font-mono">{p.source_reference}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Paid At (IST):</span>{' '}
                      <span className="tabular-nums">
                        {p.payment_ts ? formatISTDateTime(p.payment_ts) : p.raw_timestamp_string}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Attributed Owner:</span>{' '}
                      <span>
                        {p.attributed_owner_name
                          ? `${p.attributed_owner_name} (${p.attributed_owner_code})`
                          : 'Unattributed Exception'}
                      </span>
                    </div>
                    {p.decision_reason && (
                      <div>
                        <span className="text-[var(--text-muted)]">Decision Note:</span> {p.decision_reason}
                      </div>
                    )}
                  </div>
                  {isManagement && p.decision_status === 'PENDING_REVIEW' && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-default)]">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={decidingTxId === p.id}
                        onClick={() => handleQuickPaymentDecision(p.id, 'UNPAID')}
                      >
                        Mark Unpaid
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={decidingTxId === p.id}
                        onClick={() => handleQuickPaymentDecision(p.id, 'PAID')}
                      >
                        Mark Paid
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && detail && activeTab === 'ownership' && (
        <div className="flex flex-col gap-4">
          <div className="text-[12px] text-[var(--text-muted)]">
            Immutable half-open UTC intervals <code className="font-mono">[assigned_at, released_at)</code> displayed in IST. Payment attribution uses these exact intervals.
          </div>

          {detail.ownership_history.length === 0 ? (
            <div className="p-8 text-center border border-[var(--border-default)] rounded-[8px] text-[13px] text-[var(--text-muted)]">
              No ownership intervals recorded yet. Case is currently unassigned.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {detail.ownership_history.map((oh) => {
                const isOpen = oh.released_at === null;
                return (
                  <div
                    key={oh.id}
                    className={`p-4 rounded-[8px] border ${
                      isOpen
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)]/35'
                        : 'border-[var(--border-default)] bg-[var(--bg-canvas)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">{oh.owner_name}</span>
                        <span className="text-[12px] font-mono text-[var(--text-muted)]">{oh.owner_code}</span>
                      </div>
                      <StatusBadge status={isOpen ? 'ACTIVE' : 'INACTIVE'} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2.5 text-[12px] text-[var(--text-secondary)]">
                      <div>
                        <span className="text-[var(--text-muted)]">Assigned:</span>{' '}
                        <span className="tabular-nums">{formatISTDateTime(oh.assigned_at)}</span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Released:</span>{' '}
                        <span className="tabular-nums">
                          {oh.released_at ? formatISTDateTime(oh.released_at) : 'Current active owner'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Type:</span> {oh.assignment_type}
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Duration:</span>{' '}
                        <span className="tabular-nums">{formatIntervalDuration(oh.assigned_at, oh.released_at)}</span> · By {oh.assigned_by_name}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {detail.reassignment_history && detail.reassignment_history.length > 0 && (
            <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-2.5">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                Paid Case Reassignment History ({detail.reassignment_history.length})
              </div>
              {detail.reassignment_history.map((rh) => (
                <div
                  key={rh.id}
                  className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] flex flex-col gap-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--brand-primary)]">
                      {rh.reassignment_code}
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums">
                      {rh.reassigned_date_ist} · {rh.reassigned_time_ist}
                    </span>
                  </div>
                  <div className="text-[var(--text-primary)] font-medium">
                    {rh.previous_executive_name
                      ? `${rh.previous_executive_name} (${rh.previous_executive_code ?? ''})`
                      : 'Unassigned'}{' '}
                    → {rh.new_executive_name} ({rh.new_executive_code})
                  </div>
                  <div className="text-[var(--text-secondary)]">Reason: {rh.reason}</div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)] flex flex-wrap gap-3">
                    <span>Prev Ref: {rh.previous_ownership_history_id ? `OH-${rh.previous_ownership_history_id}` : '—'}</span>
                    <span>New Ref: OH-{rh.new_ownership_history_id}</span>
                    <span>By: {rh.reassigned_by_name}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && detail && c && activeTab === 'feedback' && (
        <div className="flex flex-col gap-5">
          {/* Structured 3-Contact Feedback Form */}
          <StructuredFeedbackForm
            caseRecord={c}
            onContactsUpdated={async () => {
              await loadDetail();
              onUpdated?.();
            }}
            onSaved={async (result) => {
              if (result.feedback.auto_release_status === 'OPENED') {
                notifyQueuesUpdated();
              }
              await loadDetail();
              onUpdated?.();
            }}
          />

          {/* Feedback Timeline */}
          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">
              3-Contact Feedback History ({detail.feedback.length})
            </div>
            {detail.feedback.length === 0 ? (
              <p className="text-[13px] text-[var(--text-muted)] m-0">No feedback recorded yet.</p>
            ) : (
              detail.feedback.map((f) => (
                <div key={f.id} className="p-3 rounded-[8px] border border-[var(--border-default)] text-[13px] flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {f.standard_feedback ?? f.contact_status}
                      {f.non_contactable_reason ? ` · ${f.non_contactable_reason}` : ''}
                      {f.availability ? ` · Avail: ${f.availability}` : ''}
                      {f.feedback_type ? ` · Type: ${f.feedback_type}` : ''}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                      {formatISTDateTime(f.created_at)}
                    </span>
                  </div>
                  <p className="my-0 text-[var(--text-secondary)]">{f.detailed_feedback ?? f.remarks}</p>
                  {(f.ref1_standard_feedback || f.ref2_standard_feedback) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 text-[12px] text-[var(--text-muted)] border-t border-[var(--border-default)]">
                      <div>
                        <strong className="text-[var(--text-secondary)]">REF 1:</strong>{' '}
                        {f.ref1_standard_feedback
                          ? `${f.ref1_availability ?? ''} · ${f.ref1_standard_feedback}${f.ref1_non_contactable_reason ? ` (${f.ref1_non_contactable_reason})` : ''} — ${f.ref1_detailed_feedback ?? ''}`
                          : '—'}
                      </div>
                      <div>
                        <strong className="text-[var(--text-secondary)]">REF 2:</strong>{' '}
                        {f.ref2_standard_feedback
                          ? `${f.ref2_availability ?? ''} · ${f.ref2_standard_feedback}${f.ref2_non_contactable_reason ? ` (${f.ref2_non_contactable_reason})` : ''} — ${f.ref2_detailed_feedback ?? ''}`
                          : '—'}
                      </div>
                    </div>
                  )}
                  <div className="text-[11px] text-[var(--text-muted)]">
                    By {f.user_name} ({f.employee_code})
                    {f.next_follow_up_at ? ` · Follow-up: ${formatISTDateTime(f.next_follow_up_at)}` : ''}
                    {f.auto_release_request_id ? ` · Auto Release Request #${f.auto_release_request_id}` : ''}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Internal Notes */}
          <form onSubmit={handleNoteSubmit} className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--text-muted)]">Internal Notes</span>
              {isManagement && (
                <select
                  aria-label="Note visibility"
                  value={noteVisibility}
                  onChange={(e) => setNoteVisibility(e.target.value as 'ALL_AUTHORIZED' | 'MANAGEMENT_ONLY')}
                  className="text-[12px] px-2 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)]"
                >
                  <option value="ALL_AUTHORIZED">Visible to Assigned Executive</option>
                  <option value="MANAGEMENT_ONLY">Management Only</option>
                </select>
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Add internal case note…"
                className="focus-ring flex-1 min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
              <Button type="submit" variant="secondary" size="sm" loading={submittingNote}>
                Add Note
              </Button>
            </div>
            {detail.notes.map((n) => (
              <div key={n.id} className="p-2.5 rounded-[6px] bg-[var(--bg-subtle)] text-[13px]">
                <div className="flex justify-between text-[11px] text-[var(--text-muted)] mb-1">
                  <span>
                    {n.user_name} ({n.visibility === 'MANAGEMENT_ONLY' ? 'Management Only' : 'Shared'})
                  </span>
                  <span>{formatISTDateTime(n.created_at)}</span>
                </div>
                <div>{n.note_text}</div>
              </div>
            ))}
          </form>
        </div>
      )}

      {!loading && detail && c && activeTab === 'workflows' && (
        <div className="flex flex-col gap-5">
          {/* Employee Quick Actions for ACTIVE owned case */}
          {isEmployeeOwnerActive && (
            <div className="grid grid-cols-1 gap-4">
              <form
                onSubmit={handleSubmitRelease}
                className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3"
              >
                <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <UploadCloud className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Request Case Release
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cd-rel-reason" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Release Reason *
                  </label>
                  <select
                    id="cd-rel-reason"
                    required
                    value={relReasonId}
                    onChange={(e) => setRelReasonId(e.target.value)}
                    className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select reason…</option>
                    {reasons.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cd-rel-fb" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Last Action / Field Feedback *
                  </label>
                  <input
                    id="cd-rel-fb"
                    required
                    value={relLastFeedback}
                    onChange={(e) => setRelLastFeedback(e.target.value)}
                    placeholder="Summarize last visit/call outcome…"
                    className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cd-rel-remarks" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Release Remarks *
                  </label>
                  <textarea
                    id="cd-rel-remarks"
                    required
                    rows={2}
                    value={relRemarks}
                    onChange={(e) => setRelRemarks(e.target.value)}
                    placeholder="Provide justification for Management review…"
                    className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" size="sm" loading={submittingRel}>
                    Submit Release Request
                  </Button>
                </div>
              </form>

              <form
                onSubmit={handleSubmitTransfer}
                className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3"
              >
                <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ArrowRightLeft className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Request Transfer to Colleague
                </div>
                {authorizedRecipients.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)] m-0">
                    No other active executives are authorized for {c.client_name}.
                  </p>
                ) : (
                  <>
                    <select
                      aria-label="Select transfer recipient"
                      required
                      value={trRecipientId}
                      onChange={(e) => setTrRecipientId(e.target.value)}
                      className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                    >
                      <option value="">Select receiving executive…</option>
                      {authorizedRecipients.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({u.employee_code}) · {u.city ?? 'Any city'}
                        </option>
                      ))}
                    </select>
                    <input
                      required
                      value={trReason}
                      onChange={(e) => setTrReason(e.target.value)}
                      placeholder="Mandatory transfer reason (e.g., territory coverage)…"
                      className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                    />
                    <div className="flex justify-end">
                      <Button type="submit" variant="secondary" size="sm" loading={submittingTr}>
                        Send Transfer Request
                      </Button>
                    </div>
                  </>
                )}
              </form>
            </div>
          )}

          {/* Management Direct Reassign Quick Form */}
          {isManagement && !c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED' && c.case_status !== 'RELEASE_REQUESTED' && (
            <form
              onSubmit={handleDirectReassign}
              className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3"
            >
              <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <ArrowRightLeft className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                Management Direct Reassignment
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  aria-label="Target executive"
                  required
                  value={directExecId}
                  onChange={(e) => setDirectExecId(e.target.value)}
                  className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">Select executive…</option>
                  {mgmtExecs.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.employee_code})
                    </option>
                  ))}
                </select>
                <input
                  required
                  value={directReason}
                  onChange={(e) => setDirectReason(e.target.value)}
                  placeholder="Mandatory reassignment reason…"
                  className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" loading={submittingDirect}>
                  Reassign Immediately
                </Button>
              </div>
            </form>
          )}

          {/* Release Request History */}
          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">
              Release Requests ({detail.release_requests?.length ?? 0})
            </div>
            {(detail.release_requests ?? []).length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)] m-0">No release requests for this case.</p>
            ) : (
              detail.release_requests?.map((rr) => (
                <div key={rr.id} className="p-3 rounded-[8px] border border-[var(--border-default)] text-[12px] flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      #{rr.id} · {rr.reason_text}
                    </span>
                    <StatusBadge status={rr.status} />
                  </div>
                  <div className="text-[var(--text-secondary)]">{rr.remarks}</div>
                  {rr.clarification_message && (
                    <div className="text-[var(--status-warn-fg)]">
                      Clarification requested: {rr.clarification_message}
                    </div>
                  )}
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    By {rr.requested_by_name} · {formatISTDateTime(rr.submitted_at)}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Transfer Request History */}
          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">
              Transfer Requests ({detail.transfer_requests?.length ?? 0})
            </div>
            {(detail.transfer_requests ?? []).length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)] m-0">No transfer requests for this case.</p>
            ) : (
              detail.transfer_requests?.map((tr) => (
                <div key={tr.id} className="p-3 rounded-[8px] border border-[var(--border-default)] text-[12px] flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      #{tr.id} · {tr.requesting_user_name} → {tr.receiving_user_name}
                    </span>
                    <StatusBadge status={tr.status} />
                  </div>
                  <div className="text-[var(--text-secondary)]">Reason: {tr.reason}</div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    Requested {formatISTDateTime(tr.created_at)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {!loading && detail && activeTab === 'attributes' && isManagement && (
        <div className="flex flex-col gap-3">
          <div className="text-[12px] text-[var(--text-muted)]">
            Effective-dated attribute changes from Master Allocation imports.
          </div>
          {detail.attribute_history.length === 0 ? (
            <div className="p-8 text-center border border-[var(--border-default)] rounded-[8px] text-[13px] text-[var(--text-muted)]">
              No attribute changes recorded after initial import.
            </div>
          ) : (
            detail.attribute_history.map((ah) => (
              <div key={ah.id} className="p-3.5 rounded-[8px] border border-[var(--border-default)] text-[13px]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-mono font-semibold text-[var(--text-primary)]">{ah.field_name}</span>
                  <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    {formatISTDateTime(ah.effective_from)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[12px]">
                  <div className="p-2 rounded bg-[var(--status-danger-bg)]/50">
                    <span className="text-[var(--text-muted)] block">Before</span>
                    <span className="font-mono">{ah.old_value ?? '—'}</span>
                  </div>
                  <div className="p-2 rounded bg-[var(--status-ok-bg)]/50">
                    <span className="text-[var(--text-muted)] block">After</span>
                    <span className="font-mono font-semibold">{ah.new_value ?? '—'}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {!loading && detail && activeTab === 'audit' && isManagement && (
        <div className="flex flex-col gap-2.5">
          {detail.audit_logs.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">No case-level audit events in this session.</p>
          ) : (
            detail.audit_logs.map((a) => (
              <div key={a.id} className="p-3 rounded-[8px] border border-[var(--border-default)] text-[12px]">
                <div className="flex justify-between gap-2 font-medium text-[var(--text-primary)]">
                  <span>{a.action}</span>
                  <span className="text-[var(--text-muted)] tabular-nums">{formatISTDateTime(a.created_at)}</span>
                </div>
                <div className="font-mono text-[11px] text-[var(--text-muted)] mt-1">Ref: {a.request_id}</div>
              </div>
            ))
          )}
        </div>
      )}

      <ConfirmDialog
        open={settleOpen && Boolean(c)}
        onClose={() => setSettleOpen(false)}
        onConfirm={handleConfirmSettlement}
        title="Confirm Full Case Settlement"
        description="Explicit Management settlement transitions the case to ALREADY_PAID, marks settlement CONFIRMED_SETTLED, locks the case, and closes any open ownership interval."
        confirmLabel="Confirm Settlement (ALREADY_PAID)"
        impactSummary={
          c
            ? [
                { label: 'Agreement ID', value: c.agreement_id },
                { label: 'Approx. Foreclosure', value: formatINR(c.approximate_foreclosure_amount) },
                { label: 'Confirmed Paid Total', value: formatINR(paidByType.totalAllPaid) },
                { label: 'Final Case Status', value: 'ALREADY_PAID (Locked)' },
              ]
            : undefined
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="cd-settle-amt" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Settlement Amount (INR)
            </label>
            <input
              id="cd-settle-amt"
              value={settleAmount}
              onChange={(e) => setSettleAmount(e.target.value)}
              className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="cd-settle-notes" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Settlement Remarks (Mandatory)
            </label>
            <textarea
              id="cd-settle-notes"
              rows={2}
              value={settleNotes}
              onChange={(e) => setSettleNotes(e.target.value)}
              placeholder="e.g. Foreclosure / NOC verified against bank ledger"
              className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={reopenOpen && Boolean(c)}
        onClose={() => {
          setReopenOpen(false);
          setReopenReason('');
        }}
        onConfirm={handleReopenSettled}
        title="Explicitly Reopen Confirmed Settled Case"
        description="Reassignment never reopens confirmed settled cases automatically. Confirming this Management action deactivates the active settlement record, unlocks the case, and records an audit entry."
        confirmLabel="Confirm Reopen Case"
        confirmVariant="danger"
        impactSummary={
          c
            ? [
                { label: 'Agreement ID', value: c.agreement_id },
                { label: 'Current Status', value: `${c.case_status} (${c.settlement_status})` },
                {
                  label: 'New Status',
                  value: c.current_owner_id ? 'ACTIVE (Unlocked)' : 'READY_TO_ASSIGN (Unlocked)',
                },
              ]
            : undefined
        }
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="cd-reopen-reason" className="text-[12px] font-medium text-[var(--text-secondary)]">
            Mandatory Reopening Reason (min 5 characters) *
          </label>
          <textarea
            id="cd-reopen-reason"
            rows={2}
            value={reopenReason}
            onChange={(e) => setReopenReason(e.target.value)}
            placeholder="Explain why additional collection requires reopening this confirmed settled case…"
            className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>
      </ConfirmDialog>
    </Drawer>
  );
}
