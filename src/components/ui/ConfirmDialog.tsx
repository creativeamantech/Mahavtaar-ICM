import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  description: string;
  impactSummary?: Array<{ label: string; value: string }>;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  requireConfirmWord?: string;
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  impactSummary,
  confirmLabel = 'Confirm',
  confirmVariant = 'primary',
  requireConfirmWord,
  children,
}: ConfirmDialogProps) {
  const [typedWord, setTypedWord] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setTypedWord('');
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const wordMatches = !requireConfirmWord || typedWord.trim() === requireConfirmWord;

  const handleConfirm = async () => {
    if (!wordMatches || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0 bg-slate-950/50"
        onClick={() => !submitting && onClose()}
        aria-hidden="true"
      />
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="relative z-10 w-full max-w-[480px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              style={{
                color:
                  confirmVariant === 'danger' ? 'var(--status-danger-fg)' : 'var(--status-warn-fg)',
                backgroundColor:
                  confirmVariant === 'danger' ? 'var(--status-danger-bg)' : 'var(--status-warn-bg)',
              }}
              className="w-8 h-8 rounded-[6px] inline-flex items-center justify-center shrink-0"
            >
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </span>
            <h3 className="text-[16px] font-semibold text-[var(--text-primary)] m-0 truncate">
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close dialog"
            className="focus-ring p-1.5 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          <p className="text-[14px] text-[var(--text-secondary)] m-0">{description}</p>

          {impactSummary && impactSummary.length > 0 && (
            <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] divide-y divide-[var(--border-default)]">
              {impactSummary.map((item) => (
                <div
                  key={item.label}
                  className="px-3.5 py-2 flex items-center justify-between gap-4 text-[13px]"
                >
                  <span className="text-[var(--text-muted)]">{item.label}</span>
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {children}

          {requireConfirmWord && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="confirm-word-input"
                className="text-[13px] text-[var(--text-secondary)]"
              >
                Type <span className="font-mono font-semibold">{requireConfirmWord}</span> to
                confirm
              </label>
              <input
                id="confirm-word-input"
                value={typedWord}
                onChange={(e) => setTypedWord(e.target.value)}
                placeholder={requireConfirmWord}
                autoComplete="off"
                className="focus-ring w-full min-h-[40px] px-3 py-2 text-[14px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)]"
              />
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant={confirmVariant}
            onClick={handleConfirm}
            disabled={!wordMatches}
            loading={submitting}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
