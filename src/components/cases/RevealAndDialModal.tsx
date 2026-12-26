import { X } from 'lucide-react';
import { formatCount, formatINR } from '../../lib/format';
import type { CaseRecord } from '../../types/domain';
import { StructuredFeedbackForm } from './StructuredFeedbackForm';

export interface RevealAndDialModalProps {
  caseRecord: CaseRecord | null;
  canEditContacts?: boolean;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
  onContactsUpdated?: (updated: CaseRecord) => void;
}

export function RevealAndDialModal({
  caseRecord,
  canEditContacts = true,
  onClose,
  onSaved,
  onContactsUpdated,
}: RevealAndDialModalProps) {
  if (!caseRecord) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reveal-dial-modal-title"
    >
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="w-full max-w-[780px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="reveal-dial-modal-title" className="text-[15px] font-semibold text-[var(--text-primary)] m-0 truncate">
              {caseRecord.customer_name} · <span className="font-mono">{caseRecord.agreement_id}</span>
            </h2>
            <div className="text-[11.5px] text-[var(--text-muted)] tabular-nums mt-0.5 truncate">
              {caseRecord.client_name} · {caseRecord.city} · Bucket {caseRecord.bucket} · POS {formatINR(caseRecord.principal_outstanding)} · EMI {formatINR(caseRecord.emi_amount)} · Owners {formatCount(caseRecord.owner_count ?? 0)}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialer and feedback modal"
            className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto">
          <StructuredFeedbackForm
            caseRecord={caseRecord}
            canEditContacts={canEditContacts}
            onContactsUpdated={onContactsUpdated}
            onSaved={async () => {
              await onSaved?.();
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
}
