import { useState } from 'react';
import { ChevronDown, ChevronUp, Layers, MapPin } from 'lucide-react';
import { formatCount, formatINRCompact } from '../../lib/format';
import type { FilterSummaryMeta } from '../../types/domain';

export interface FilterSummaryNoteProps {
  summary: FilterSummaryMeta | null | undefined;
  activeFilterLabels?: string[];
  onSelectBucket?: (bucket: string) => void;
  onSelectCity?: (city: string) => void;
  defaultExpanded?: boolean;
}

export function FilterSummaryNote({
  summary,
  activeFilterLabels = [],
  onSelectBucket,
  onSelectCity,
  defaultExpanded = false,
}: FilterSummaryNoteProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (!summary) return null;

  return (
    <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex flex-col gap-2">
      {/* Compact headline metrics */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)] tabular-nums">
            <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
            {formatCount(summary.total_cases)} Cases · {formatINRCompact(summary.total_pos)} POS
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">
            Unpaid:{' '}
            <strong className="text-[var(--text-primary)]">
              {formatCount(summary.unpaid_cases)} ({formatINRCompact(summary.unpaid_pos)})
            </strong>
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">
            Paid:{' '}
            <strong className="text-[var(--status-ok-fg)]">
              {formatCount(summary.paid_cases)} ({formatINRCompact(summary.paid_pos)})
            </strong>
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">
            Worked Today:{' '}
            <strong className="text-[var(--text-primary)]">
              {formatCount(summary.feedback_today_cases)}
            </strong>
          </span>
          {activeFilterLabels.length > 0 && (
            <span className="text-[11px] text-[var(--brand-primary)] font-medium">
              Filters: {activeFilterLabels.join(' · ')}
            </span>
          )}
        </div>

        {summary.by_bucket.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="focus-ring min-h-[32px] px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            Bucket-Wise Note ({summary.by_bucket.length})
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Inline Bucket strip always visible for instant scanning */}
      {summary.by_bucket.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {summary.by_bucket.map((b) => (
            <button
              key={b.bucket}
              type="button"
              onClick={() => onSelectBucket?.(b.bucket)}
              title={`${b.bucket}: ${formatCount(b.count)} cases, ${formatINRCompact(b.pos)} POS (${b.unpaid_count} unpaid / ${b.paid_count} paid)`}
              className={`focus-ring px-2 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)] tabular-nums inline-flex items-center gap-1.5 ${
                onSelectBucket ? 'hover:border-[var(--brand-primary)] cursor-pointer' : 'cursor-default'
              }`}
            >
              <span className="font-semibold text-[var(--brand-primary)]">{b.bucket}</span>
              <span className="text-[var(--text-secondary)]">
                {formatCount(b.count)} · {formatINRCompact(b.pos)}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Expanded Bucket -> City Bifurcated Breakdown */}
      {expanded && summary.by_bucket.length > 0 && (
        <div className="pt-2 border-t border-[var(--border-default)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
          {summary.by_bucket.map((b) => (
            <div
              key={b.bucket}
              className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-[var(--text-primary)]">Bucket {b.bucket}</span>
                <span className="font-semibold tabular-nums text-[var(--brand-primary)]">
                  {formatCount(b.count)} · {formatINRCompact(b.pos)}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                Unpaid {formatCount(b.unpaid_count)} · Paid {formatCount(b.paid_count)}
              </div>
              {b.cities.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {b.cities.map((c) => (
                    <button
                      key={`${b.bucket}-${c.city}`}
                      type="button"
                      onClick={() => onSelectCity?.(c.city)}
                      className={`px-1.5 py-0.5 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[10.5px] text-[var(--text-secondary)] tabular-nums inline-flex items-center gap-1 ${
                        onSelectCity ? 'hover:border-[var(--brand-primary)] cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <MapPin className="w-2.5 h-2.5 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>{c.city}</span>
                      <span className="text-[var(--text-primary)] font-medium">
                        {formatCount(c.count)} ({formatINRCompact(c.pos)})
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
