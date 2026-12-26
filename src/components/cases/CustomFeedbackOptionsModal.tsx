import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Lock, Plus, Settings2, ToggleLeft, ToggleRight, X } from 'lucide-react';
import { ApiRequestError, apiRequest } from '../../lib/api';
import type { CustomFeedbackOptionCategory, FeedbackOptionsPayload } from '../../types/domain';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

export interface CustomFeedbackOptionsModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (payload: FeedbackOptionsPayload) => void;
}

const CATEGORY_LABELS: Record<CustomFeedbackOptionCategory, string> = {
  STANDARD_FEEDBACK: 'Standard Feedback',
  NON_CONTACTABLE_REASON: 'Non Contactable Reason',
  FEEDBACK_TYPE: 'Case Action Type',
};

export function CustomFeedbackOptionsModal({
  open,
  onClose,
  onUpdated,
}: CustomFeedbackOptionsModalProps) {
  const { pushToast } = useToast();
  const [payload, setPayload] = useState<FeedbackOptionsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<CustomFeedbackOptionCategory>('STANDARD_FEEDBACK');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const loadOptions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<FeedbackOptionsPayload>('/feedback-options');
      setPayload(res.data);
      onUpdated?.(res.data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not load feedback format', message: err.message, requestId: err.requestId });
      }
    } finally {
      setLoading(false);
    }
  }, [onUpdated, pushToast]);

  useEffect(() => {
    if (open) {
      void loadOptions();
    }
  }, [open, loadOptions]);

  if (!open) return null;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (label.trim().length < 2) {
      pushToast({ kind: 'error', title: 'Enter at least 2 characters' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest('/feedback-options', {
        method: 'POST',
        body: { category, label: label.trim() },
      });
      pushToast({
        kind: 'success',
        title: 'Custom option added',
        message: `"${label.trim()}" is now active across feedback forms.`,
        requestId: res.requestId,
      });
      setLabel('');
      await loadOptions();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not add option', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (id: number, currentActive: boolean) => {
    setTogglingId(id);
    try {
      const res = await apiRequest(`/feedback-options/${id}`, {
        method: 'PATCH',
        body: { is_active: !currentActive },
      });
      pushToast({
        kind: 'info',
        title: !currentActive ? 'Option enabled' : 'Option disabled',
        requestId: res.requestId,
      });
      await loadOptions();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Update failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-fb-modal-title"
    >
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="w-full max-w-[660px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
          <div>
            <h2 id="custom-fb-modal-title" className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
              Manage Feedback Format (Management Only)
            </h2>
            <p className="text-[11.5px] text-[var(--text-muted)] m-0 mt-0.5">
              Official defaults are locked. Management can append org-wide custom options below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex flex-col gap-4 text-[12.5px]">
          <form onSubmit={handleCreate} className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div className="flex flex-col gap-1">
              <label htmlFor="custom-fb-cat" className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                Dropdown Group
              </label>
              <select
                id="custom-fb-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as CustomFeedbackOptionCategory)}
                className="focus-ring min-h-[38px] px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="STANDARD_FEEDBACK">Standard Feedback</option>
                <option value="NON_CONTACTABLE_REASON">Non Contactable Reason</option>
                <option value="FEEDBACK_TYPE">Case Action Type</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="custom-fb-label" className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                New Option Label
              </label>
              <input
                id="custom-fb-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Legal Notice Sent"
                className="focus-ring min-h-[38px] px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <Button type="submit" variant="primary" size="sm" loading={saving} iconLeft={<Plus className="w-3.5 h-3.5" />}>
              Add Custom Option
            </Button>
          </form>

          {/* Custom Options List */}
          <div className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-[var(--text-primary)]">
              Organization Custom Additions ({payload?.custom_options.length ?? 0})
            </div>
            {loading && !payload ? (
              <div className="text-[12px] text-[var(--text-muted)]">Loading options…</div>
            ) : !payload || payload.custom_options.length === 0 ? (
              <div className="p-3 rounded-[6px] border border-dashed border-[var(--border-default)] text-[12px] text-[var(--text-muted)]">
                Only the official approved feedback format is active. Add a custom option above if needed.
              </div>
            ) : (
              <div className="rounded-[6px] border border-[var(--border-default)] divide-y divide-[var(--border-default)]">
                {payload.custom_options.map((opt) => (
                  <div key={opt.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)]">{opt.label}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {CATEGORY_LABELS[opt.category]} · Added by {opt.created_by_name ?? 'Management'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={togglingId === opt.id}
                      onClick={() => void handleToggle(opt.id, opt.is_active)}
                      className={`focus-ring min-h-[34px] px-2.5 py-1 rounded-[6px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                        opt.is_active
                          ? 'border-[var(--status-ok-fg)]/35 bg-[var(--status-ok-bg)]/45 text-[var(--status-ok-fg)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      }`}
                    >
                      {opt.is_active ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                      {opt.is_active ? 'Active' : 'Disabled'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Official Locked Reference */}
          {payload && (
            <div className="pt-2 border-t border-[var(--border-default)] flex flex-col gap-2">
              <div className="text-[11.5px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                Official Read-Only Format
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
                  <div className="font-semibold text-[var(--text-primary)] mb-1">Standard Feedback ({payload.defaults.standard_feedback_options.length})</div>
                  <div className="text-[var(--text-muted)] leading-relaxed">{payload.defaults.standard_feedback_options.join(', ')}</div>
                </div>
                <div className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
                  <div className="font-semibold text-[var(--text-primary)] mb-1">Non Contactable Reasons ({payload.defaults.non_contactable_reasons.length})</div>
                  <div className="text-[var(--text-muted)] leading-relaxed">{payload.defaults.non_contactable_reasons.join(', ')}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
