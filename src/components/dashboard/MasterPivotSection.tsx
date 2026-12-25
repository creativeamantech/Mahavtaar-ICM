import { useEffect, useState } from 'react';
import { CalendarDays, ExternalLink, Layers, RefreshCw, Scale } from 'lucide-react';
import { Button } from '../ui/Button';
import { apiRequest } from '../../lib/api';
import { formatCount, formatINR, formatINRCompact } from '../../lib/format';
import type { MasterPivotResponse } from '../../types/domain';

interface MasterPivotSectionProps {
  clientId?: string;
  bucket?: string;
  sizeClass?: string;
  posRange?: string;
  onDrillCases: (params: Record<string, string | null>) => void;
  onSelectSizeFilter?: (patch: { size_class?: string | null; pos_range?: string | null; bucket?: string | null }) => void;
}

export function MasterPivotSection({
  clientId,
  bucket,
  sizeClass,
  posRange,
  onDrillCases,
  onSelectSizeFilter,
}: MasterPivotSectionProps) {
  const [data, setData] = useState<MasterPivotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localSizeClass, setLocalSizeClass] = useState(sizeClass ?? '');
  const [localPosRange, setLocalPosRange] = useState(posRange ?? '');

  useEffect(() => {
    setLocalSizeClass(sizeClass ?? '');
  }, [sizeClass]);

  useEffect(() => {
    setLocalPosRange(posRange ?? '');
  }, [posRange]);

  const loadPivot = async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams();
      if (clientId) q.set('client_id', clientId);
      if (bucket) q.set('bucket', bucket);
      if (localSizeClass) q.set('size_class', localSizeClass);
      if (localPosRange) q.set('pos_range', localPosRange);
      const res = await apiRequest<MasterPivotResponse>(
        `/dashboard/master-pivot${q.toString() ? `?${q.toString()}` : ''}`
      );
      setData(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Master Pivot view.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPivot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, bucket, localSizeClass, localPosRange]);

  const funnel = data?.funnel;

  return (
    <div className="flex flex-col gap-5">
      {/* Controls & Active Small Case Rule Strip */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
            <Scale className="w-4 h-4 text-[var(--brand-primary)]" />
            Master Allocation Funnel &amp; Size Pivot Matrix
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0">
            {data?.small_rule_summary
              ? `Active Small-Case Rule: ${data.small_rule_summary}`
              : 'Configure POS & EMI limits per client in Clients → Edit Client.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter pivot by case size class"
            value={localSizeClass}
            onChange={(e) => {
              const v = e.target.value;
              setLocalSizeClass(v);
              onSelectSizeFilter?.({ size_class: v || null });
            }}
            className="focus-ring min-h-[34px] px-2.5 text-[12.5px] rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
          >
            <option value="">All Sizes (Small + Large)</option>
            <option value="SMALL">Small Cases Only</option>
            <option value="LARGE">Large Cases Only</option>
          </select>

          <select
            aria-label="Filter pivot by POS range"
            value={localPosRange}
            onChange={(e) => {
              const v = e.target.value;
              setLocalPosRange(v);
              onSelectSizeFilter?.({ pos_range: v || null });
            }}
            className="focus-ring min-h-[34px] px-2.5 text-[12.5px] rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
          >
            <option value="">All POS Ranges</option>
            <option value="0_10K">₹0 – ₹10K</option>
            <option value="10K_25K">₹10K – ₹25K</option>
            <option value="25K_50K">₹25K – ₹50K</option>
            <option value="50K_1L">₹50K – ₹1L</option>
            <option value="1L_5L">₹1L – ₹5L</option>
            <option value="5L_PLUS">₹5L+</option>
          </select>

          <Button
            variant="secondary"
            size="sm"
            onClick={loadPivot}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[13px]">
          {error}
        </div>
      )}

      {/* Master Funnel Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => onDrillCases({})}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Master Uploaded
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--text-primary)] mt-1">
            {formatCount(funnel?.total_uploaded ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {formatINRCompact(funnel?.total_uploaded_pos ?? '0')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onDrillCases({ assignment_state: 'ASSIGNED' })}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Assigned Pending
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--brand-primary)] mt-1">
            {formatCount(funnel?.assigned_active ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {formatINRCompact(funnel?.assigned_active_pos ?? '0')} · +{formatCount(funnel?.release_requested ?? 0)} rel req
          </div>
        </button>

        <button
          type="button"
          onClick={() => onDrillCases({ assignment_state: 'UNASSIGNED' })}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Remaining Unassigned
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--status-warn-fg)] mt-1">
            {formatCount(funnel?.unassigned_remaining ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            Fresh: {formatCount(funnel?.fresh_unassigned ?? 0)} · Pool: {formatCount(funnel?.ready_to_assign ?? 0)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onDrillCases({ payment_state: 'PAID' })}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Already Paid / Closed
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--status-ok-fg)] mt-1">
            {formatCount(funnel?.already_paid_or_settled ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {formatINRCompact(funnel?.already_paid_pos ?? '0')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onDrillCases({ size_class: 'SMALL' })}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--brand-tint)]/30 hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--brand-primary)]">
            Small Cases (Auto-Rule)
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--text-primary)] mt-1">
            {formatCount(funnel?.small_cases_count ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {formatINRCompact(funnel?.small_cases_pos ?? '0')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onDrillCases({ size_class: 'LARGE' })}
          className="text-left p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Large Cases
          </div>
          <div className="text-[20px] font-bold tabular-nums text-[var(--text-primary)] mt-1">
            {formatCount(funnel?.large_cases_count ?? 0)}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {formatINRCompact(funnel?.large_cases_pos ?? '0')}
          </div>
        </button>
      </div>

      {/* Excel-style Bucket × Lifecycle Pivot Table */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between gap-2 bg-[var(--bg-subtle)]">
          <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Layers className="w-4 h-4 text-[var(--brand-primary)]" />
            Bucket &times; Lifecycle Status Pivot Table (Click any row to open in Cases 360&deg;)
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
              <tr>
                <th className="px-3.5 py-2.5">Bucket</th>
                <th className="px-3 py-2.5 text-right">Total Cases</th>
                <th className="px-3 py-2.5 text-right">Total POS</th>
                <th className="px-3 py-2.5 text-right">Fresh Unassigned</th>
                <th className="px-3 py-2.5 text-right">Ready Pool</th>
                <th className="px-3 py-2.5 text-right">Active Pending</th>
                <th className="px-3 py-2.5 text-right">Release Req</th>
                <th className="px-3 py-2.5 text-right">Closed / Paid</th>
                <th className="px-3 py-2.5 text-right">Small / Large</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {(data?.bucket_pivot ?? []).length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-[var(--text-muted)]">
                    {loading ? 'Calculating pivot matrix…' : 'No cases match selected pivot filters.'}
                  </td>
                </tr>
              ) : (
                (data?.bucket_pivot ?? []).map((row) => (
                  <tr
                    key={row.bucket}
                    onClick={() => onDrillCases({ bucket: row.bucket })}
                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  >
                    <td className="px-3.5 py-2.5 font-mono font-semibold text-[var(--brand-primary)]">
                      {row.bucket}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                      {formatCount(row.total_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums" title={formatINR(row.total_pos)}>
                      {formatINRCompact(row.total_pos)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[var(--status-warn-fg)]">
                      {formatCount(row.unassigned_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatCount(row.ready_pool_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[var(--brand-primary)] font-medium">
                      {formatCount(row.active_pending_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatCount(row.release_requested_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[var(--status-ok-fg)] font-medium">
                      {formatCount(row.closed_paid_cases)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                      <span className="font-semibold text-[var(--brand-primary)]">{formatCount(row.small_cases)}</span>
                      {' / '}
                      <span>{formatCount(row.large_cases)}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Size Range Breakdown & Date-Wise Allocation History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[13px] font-semibold text-[var(--text-primary)]">
            POS Range Breakdown (Click range to open sorted cases)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-3.5 py-2">POS Range</th>
                  <th className="px-3 py-2 text-right">Cases</th>
                  <th className="px-3 py-2 text-right">POS</th>
                  <th className="px-3 py-2 text-right">Pending / Closed</th>
                  <th className="px-3 py-2 text-right">Small</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {(data?.size_ranges ?? []).map((sr) => (
                  <tr
                    key={sr.range_key}
                    onClick={() => onDrillCases({ pos_range: sr.range_key })}
                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  >
                    <td className="px-3.5 py-2 font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                      <span>{sr.label}</span>
                      <ExternalLink className="w-3 h-3 text-[var(--text-muted)]" />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {formatCount(sr.case_count)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatINRCompact(sr.total_pos)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      <span className="text-[var(--brand-primary)]">{formatCount(sr.pending_count)}</span>
                      {' / '}
                      <span className="text-[var(--status-ok-fg)]">{formatCount(sr.closed_paid_count)}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCount(sr.small_rule_matched_count)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[var(--brand-primary)]" />
            Date-Wise Assignment History (IST)
          </div>
          <div className="overflow-x-auto max-h-[340px]">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] uppercase text-[var(--text-muted)] sticky top-0">
                <tr>
                  <th className="px-3.5 py-2">Date (IST)</th>
                  <th className="px-3 py-2 text-right">Assigned Cases</th>
                  <th className="px-3 py-2 text-right">Assigned POS</th>
                  <th className="px-3 py-2 text-right">Batches</th>
                  <th className="px-3 py-2 text-right">Execs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {(data?.date_assignments ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                      No committed allocation batches recorded yet for current filter.
                    </td>
                  </tr>
                ) : (
                  (data?.date_assignments ?? []).map((da) => (
                    <tr key={da.date_ist}>
                      <td className="px-3.5 py-2 font-mono font-medium">{da.date_ist}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">
                        {formatCount(da.assigned_cases)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatINRCompact(da.assigned_pos)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCount(da.batches_count)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCount(da.executives_count)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
