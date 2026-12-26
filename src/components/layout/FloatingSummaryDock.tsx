import { useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Layers, X } from 'lucide-react';
import { useSummaryDock } from '../../context/SummaryDockContext';
import { formatCount, formatINR, formatINRCompact } from '../../lib/format';
import { Button } from '../ui/Button';

export function FloatingSummaryDock() {
  const { payload } = useSummaryDock();
  const [open, setOpen] = useState(false);

  if (!payload || !payload.summary) return null;

  const { title, subtitle, summary, activeFilterLabels = [], quickActions = [] } = payload;

  return (
    <div className="fixed bottom-[64px] lg:bottom-4 left-4 z-20 max-w-[calc(100vw-2rem)] pointer-events-none">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded="false"
          aria-label="Open live filter summary inspector"
          style={{ boxShadow: 'var(--shadow-overlay)' }}
          className="pointer-events-auto focus-ring min-h-[40px] px-3 py-1.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--text-primary)] flex items-center gap-2 cursor-pointer"
        >
          <span
            style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
            className="w-6 h-6 rounded-[6px] inline-flex items-center justify-center shrink-0"
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <span className="font-semibold truncate max-w-[140px]">{title}</span>
          <span className="text-[var(--text-muted)] tabular-nums">
            {formatCount(summary.total_cases)} · {formatINRCompact(summary.total_pos)}
          </span>
          <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <aside
          aria-label="Live filter summary inspector"
          style={{ boxShadow: 'var(--shadow-overlay)' }}
          className="pointer-events-auto w-[350px] max-w-[calc(100vw-2rem)] max-h-[72vh] flex flex-col rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
                {title}
              </div>
              {subtitle && (
                <div className="text-[11px] text-[var(--text-muted)] truncate">{subtitle}</div>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Minimize live summary"
                className="focus-ring min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close live summary"
                className="focus-ring min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3 text-[12px]">
            {activeFilterLabels.length > 0 && (
              <div className="text-[11px] px-2.5 py-1.5 rounded-[6px] bg-[var(--brand-tint)]/55 text-[var(--brand-primary)] font-medium">
                Active Filters: {activeFilterLabels.join(' · ')}
              </div>
            )}

            {/* Totals & Paid/Unpaid Split */}
            <div className="grid grid-cols-2 gap-2 tabular-nums">
              <div className="p-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[10.5px] text-[var(--text-muted)] uppercase">Filtered Total</div>
                <div className="text-[14px] font-bold text-[var(--text-primary)]">
                  {formatCount(summary.total_cases)} Cases
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  {formatINR(summary.total_pos)}
                </div>
              </div>
              <div className="p-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[10.5px] text-[var(--text-muted)] uppercase">Unpaid / Paid</div>
                <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Unpaid: {formatCount(summary.unpaid_cases)} ({formatINRCompact(summary.unpaid_pos)})
                </div>
                <div className="text-[11.5px] text-[var(--status-ok-fg)] font-medium">
                  Paid: {formatCount(summary.paid_cases)} ({formatINRCompact(summary.paid_pos)})
                </div>
              </div>
            </div>

            {/* Bucket -> City Bifurcated Note */}
            <div className="flex flex-col gap-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Bucket-Wise &amp; City Breakdown
              </div>
              {summary.by_bucket.length === 0 ? (
                <div className="text-[11.5px] text-[var(--text-muted)]">No matching cases in current view.</div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {summary.by_bucket.map((b) => (
                    <div
                      key={b.bucket}
                      className="p-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">Bucket {b.bucket}</span>
                        <span className="font-semibold tabular-nums text-[var(--brand-primary)]">
                          {formatCount(b.count)} · {formatINRCompact(b.pos)}
                        </span>
                      </div>
                      {b.cities.length > 0 && (
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums leading-relaxed">
                          {b.cities
                            .map((c) => `${c.city}: ${formatCount(c.count)} (${formatINRCompact(c.pos)})`)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Feedback Split */}
            {summary.by_feedback.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  By Latest Feedback
                </div>
                <div className="flex flex-wrap gap-1.5 tabular-nums">
                  {summary.by_feedback.slice(0, 8).map((fb) => (
                    <span
                      key={fb.label}
                      className="px-2 py-0.5 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]"
                    >
                      {fb.label}: <strong className="text-[var(--text-primary)]">{formatCount(fb.count)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Contextual Actions */}
            {quickActions.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-default)] flex flex-wrap gap-2">
                {quickActions.map((act) => (
                  <Button
                    key={act.id}
                    type="button"
                    variant={act.variant ?? 'secondary'}
                    size="sm"
                    disabled={act.disabled}
                    onClick={() => {
                      act.onClick();
                    }}
                  >
                    {act.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
