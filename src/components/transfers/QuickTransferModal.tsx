import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, X } from 'lucide-react';
import { ApiRequestError, apiRequest } from '../../lib/api';
import { formatCount, formatINR } from '../../lib/format';
import type { CaseRecord, TransferRecipientRecord } from '../../types/domain';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

export interface QuickTransferModalProps {
  open: boolean;
  onClose: () => void;
  cases: CaseRecord[];
  contextLabel?: string;
  onTransferred?: () => void | Promise<void>;
}

export function QuickTransferModal({
  open,
  onClose,
  cases,
  contextLabel,
  onTransferred,
}: QuickTransferModalProps) {
  const { pushToast } = useToast();
  const [recipients, setRecipients] = useState<TransferRecipientRecord[]>([]);
  const [loadingRecipients, setLoadingRecipients] = useState(false);
  const [receivingUserId, setReceivingUserId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoadingRecipients(true);
    apiRequest<TransferRecipientRecord[]>('/transfers/recipients')
      .then((res) => {
        setRecipients(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        setRecipients([]);
      })
      .finally(() => setLoadingRecipients(false));
  }, [open]);

  const eligibleCases = useMemo(
    () =>
      cases.filter(
        (c) =>
          c.case_status === 'ACTIVE' &&
          !c.is_locked &&
          c.settlement_status !== 'CONFIRMED_SETTLED'
      ),
    [cases]
  );

  const ineligibleCount = cases.length - eligibleCases.length;

  const eligiblePos = useMemo(
    () => eligibleCases.reduce((sum, c) => sum + Number(c.principal_outstanding || 0), 0),
    [eligibleCases]
  );

  const selectedRecipient = useMemo(
    () => recipients.find((r) => String(r.id) === receivingUserId) ?? null,
    [recipients, receivingUserId]
  );

  const missingClientNames = useMemo(() => {
    if (!selectedRecipient) return [] as string[];
    const allowed = new Set(selectedRecipient.authorized_client_ids);
    const missing = new Set<string>();
    for (const c of eligibleCases) {
      if (!allowed.has(c.client_id)) missing.add(c.client_name || `Client #${c.client_id}`);
    }
    return Array.from(missing);
  }, [selectedRecipient, eligibleCases]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (eligibleCases.length === 0) {
      pushToast({ kind: 'error', title: 'No eligible cases selected', message: 'Only unlocked ACTIVE cases can be transferred.' });
      return;
    }
    if (!selectedRecipient) {
      pushToast({ kind: 'error', title: 'Select a colleague', message: 'Choose the executive receiving these cases.' });
      return;
    }
    if (missingClientNames.length > 0) {
      pushToast({
        kind: 'error',
        title: 'Recipient lacks client authorization',
        message: `${selectedRecipient.full_name} is not authorized for: ${missingClientNames.join(', ')}.`,
      });
      return;
    }
    if (!reason.trim()) {
      pushToast({ kind: 'error', title: 'Transfer reason required', message: 'Enter a clear handover note.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ id: number; status: string }>('/transfers', {
        method: 'POST',
        body: {
          receiving_user_id: selectedRecipient.id,
          case_ids: eligibleCases.map((c) => c.id),
          reason: reason.trim(),
        },
      });
      pushToast({
        kind: 'success',
        title: 'Transfer request sent',
        message: `${eligibleCases.length} case(s) sent to ${selectedRecipient.full_name} (${res.data.status.replace(/_/g, ' ')}).`,
        requestId: res.requestId,
      });
      window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
      setReason('');
      setReceivingUserId('');
      await onTransferred?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Transfer request failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-transfer-title"
    >
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="w-full max-w-[540px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 id="quick-transfer-title" className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
              Transfer Cases to Colleague
            </h2>
            {contextLabel && (
              <p className="text-[11.5px] text-[var(--text-muted)] m-0 mt-0.5 truncate">{contextLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer dialog"
            className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 overflow-y-auto flex flex-col gap-3.5 text-[13px]">
          {/* Impact Preview */}
          <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-1.5 tabular-nums">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-[var(--text-secondary)]">Eligible ACTIVE cases:</span>
              <strong className="text-[var(--text-primary)]">
                {formatCount(eligibleCases.length)} ({formatINR(eligiblePos)})
              </strong>
            </div>
            {ineligibleCount > 0 && (
              <div className="text-[11.5px] text-[var(--status-warn-fg)] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {ineligibleCount} selected case(s) skipped (already paid, locked, or in pending release).
              </div>
            )}
          </div>

          {/* Sample Case Preview */}
          {eligibleCases.length > 0 && (
            <div className="max-h-[120px] overflow-y-auto rounded-[6px] border border-[var(--border-default)] divide-y divide-[var(--border-default)] text-[11.5px]">
              {eligibleCases.slice(0, 8).map((c) => (
                <div key={c.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    <span className="font-mono">{c.agreement_id}</span> · {c.customer_name}
                  </span>
                  <span className="text-[var(--text-muted)] shrink-0 tabular-nums">
                    {c.city} · {c.bucket} · {formatINR(c.principal_outstanding)}
                  </span>
                </div>
              ))}
              {eligibleCases.length > 8 && (
                <div className="px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] bg-[var(--bg-canvas)]">
                  + {eligibleCases.length - 8} more case(s) included
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="quick-transfer-recipient" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Transfer To Executive *
            </label>
            <select
              id="quick-transfer-recipient"
              value={receivingUserId}
              onChange={(e) => setReceivingUserId(e.target.value)}
              disabled={loadingRecipients}
              className="focus-ring min-h-[42px] px-3 py-1.5 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px]"
            >
              <option value="">{loadingRecipients ? 'Loading authorized colleagues…' : 'Select receiving executive…'}</option>
              {recipients.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.full_name} ({r.employee_code}){r.city ? ` · ${r.city}` : ''}
                </option>
              ))}
            </select>
          </div>

          {selectedRecipient && (
            missingClientNames.length > 0 ? (
              <div className="p-2.5 rounded-[6px] border border-[var(--status-danger-fg)]/40 bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {selectedRecipient.full_name} is not authorized for: <strong>{missingClientNames.join(', ')}</strong>. Pick another executive or filter by client first.
                </span>
              </div>
            ) : (
              <div className="p-2.5 rounded-[6px] border border-[var(--status-ok-fg)]/35 bg-[var(--status-ok-bg)]/50 text-[var(--status-ok-fg)] text-[12px] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{selectedRecipient.full_name} is authorized for all selected accounts.</span>
              </div>
            )
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="quick-transfer-reason" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Transfer Reason / Handover Note *
            </label>
            <textarea
              id="quick-transfer-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Example: Non-contactable from desk calling; handing over for field visit in Indore."
              className="focus-ring px-3 py-2 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-default)]">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={submitting}
              disabled={eligibleCases.length === 0 || !selectedRecipient || missingClientNames.length > 0 || !reason.trim()}
              iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
            >
              Confirm Transfer ({formatCount(eligibleCases.length)})
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
