import { useMemo, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, PhoneCall, RotateCcw, Shuffle, UserPlus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatCount, formatINR, formatINRCompact } from '../../lib/format';
import type { FeedbackAnalyticsBundle, FeedbackCategoryRow } from '../../types/domain';
import { Button } from '../ui/Button';
import {
  BulkDirectReassignModal,
  BulkQuickAssignModal,
  BulkReleaseConfirmModal,
  type ExecutiveOption,
} from './BulkCaseOperationsModal';

type FeedbackDimension =
  | 'main_standard'
  | 'ref1_standard'
  | 'ref2_standard'
  | 'reachability_combo'
  | 'nc_reason'
  | 'feedback_type'
  | 'availability';

export interface FeedbackAnalyticsSectionProps {
  analytics?: FeedbackAnalyticsBundle;
  loading: boolean;
  buildCaseRegisterLink: (overrides?: Record<string, string | null>) => string;
  telecallingQueryString?: string;
  isManagement?: boolean;
  executives?: ExecutiveOption[];
  baseFilterParams?: Record<string, string>;
  onBulkCompleted?: () => void;
  onExportPivotCsv?: () => void;
  onExportXlsx?: () => void;
  exportingPivot?: boolean;
  exportingXlsx?: boolean;
}

function parseDrillParams(drillParams: string): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const qs = new URLSearchParams(drillParams);
  for (const [k, v] of qs.entries()) {
    out[k] = v;
  }
  return out;
}

function toBulkFilterRecord(
  base: Record<string, string> | undefined,
  drillParams: string
): Record<string, string> {
  const merged: Record<string, string> = { ...(base ?? {}) };
  const qs = new URLSearchParams(drillParams);
  for (const [k, v] of qs.entries()) {
    if (v) merged[k] = v;
  }
  return merged;
}

export function FeedbackAnalyticsSection({
  analytics,
  loading,
  buildCaseRegisterLink,
  telecallingQueryString = '',
  isManagement = false,
  executives = [],
  baseFilterParams,
  onBulkCompleted,
  onExportPivotCsv,
  onExportXlsx,
  exportingPivot = false,
  exportingXlsx = false,
}: FeedbackAnalyticsSectionProps) {
  const navigate = useNavigate();
  const [dimension, setDimension] = useState<FeedbackDimension>('main_standard');
  const [bulkReleaseTarget, setBulkReleaseTarget] = useState<{ label: string; filters: Record<string, string> } | null>(
    null
  );
  const [bulkAssignTarget, setBulkAssignTarget] = useState<{ label: string; filters: Record<string, string> } | null>(
    null
  );
  const [bulkReassignTarget, setBulkReassignTarget] = useState<{ label: string; filters: Record<string, string> } | null>(
    null
  );

  const stableReleaseFilters = useMemo(() => bulkReleaseTarget?.filters, [bulkReleaseTarget]);
  const stableAssignFilters = useMemo(() => bulkAssignTarget?.filters, [bulkAssignTarget]);
  const stableReassignFilters = useMemo(() => bulkReassignTarget?.filters, [bulkReassignTarget]);

  if (loading && !analytics) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-6 animate-pulse flex flex-col gap-3">
        <div className="h-16 rounded bg-[var(--bg-subtle)]" />
        <div className="h-48 rounded bg-[var(--bg-subtle)]" />
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-8 text-center text-[13px] text-[var(--text-muted)]">
        No feedback analytics available for the current filter scope.
      </div>
    );
  }

  const dimensionMeta: Record<FeedbackDimension, { title: string; subtitle: string; rows: FeedbackCategoryRow[] }> = {
    main_standard: {
      title: 'Main Number Standard Feedback',
      subtitle: 'Categorizes every filtered case by latest Main Customer Standard Feedback (sums to 100% of filtered cases)',
      rows: analytics.by_main_standard,
    },
    ref1_standard: {
      title: 'REF 1 Contact Standard Feedback',
      subtitle: 'Switchable breakdown by latest REF 1 Standard Feedback across the filtered portfolio',
      rows: analytics.by_ref1_standard,
    },
    ref2_standard: {
      title: 'REF 2 Contact Standard Feedback',
      subtitle: 'Switchable breakdown by latest REF 2 Standard Feedback across the filtered portfolio',
      rows: analytics.by_ref2_standard,
    },
    reachability_combo: {
      title: '3-Number Combined Reachability (Main + REF 1 + REF 2)',
      subtitle:
        'Evaluates Main, REF 1, and REF 2 side-by-side so truly All-3 Non Contactable cases are clearly separated from cases where REF 1 or REF 2 answered',
      rows: analytics.by_reachability_combo ?? [],
    },
    nc_reason: {
      title: 'Non Contactable Sub-Reasons',
      subtitle: 'Breakdown of Main Non Contactable cases across the 9 standardized reachability sub-reasons',
      rows: analytics.by_non_contactable_reason,
    },
    feedback_type: {
      title: 'Action Type (Paid / Hold / Release)',
      subtitle: 'Telecalling disposition tag split (Paid tag is disposition only; Release auto-opens pending release requests)',
      rows: analytics.by_feedback_type,
    },
    availability: {
      title: 'Main Contact Availability',
      subtitle: 'Yes, No, and Third Party reachability across filtered accounts',
      rows: analytics.by_availability,
    },
  };

  const current = dimensionMeta[dimension];

  return (
    <div className="flex flex-col gap-4">
      {/* Compact KPI Strip for Filtered Feedback Set */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">Filtered Scope</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5">{formatCount(analytics.total_filtered_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{formatINRCompact(analytics.total_filtered_pos)}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">Called</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5 text-[var(--brand-primary)]">{formatCount(analytics.called_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)]">With disposition</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">Never Called</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5 text-[var(--status-warn-fg)]">{formatCount(analytics.never_called_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{formatINRCompact(analytics.never_called_pos)}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">PTP / Multiple PTP</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5 text-[var(--status-ok-fg)]">{formatCount(analytics.ptp_pipeline_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{formatINRCompact(analytics.ptp_pipeline_pos)}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">RNR / NC</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5 text-[var(--status-danger-fg)]">{formatCount(analytics.unreachable_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{formatINRCompact(analytics.unreachable_pos)}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">REF Verified (RNR/NC)</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5">{formatCount(analytics.ref_verified_on_unreachable)}</div>
          <div className="text-[11px] text-[var(--text-muted)]">Both REF 1 &amp; 2</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">Hold Tagged</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5">{formatCount(analytics.hold_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)]">Paid tag: {formatCount(analytics.paid_tagged_cases)}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)]">Release Tagged</div>
          <div className="text-[16px] font-semibold tabular-nums mt-0.5">{formatCount(analytics.release_tagged_cases)}</div>
          <div className="text-[11px] text-[var(--text-muted)]">Contactable: {formatCount(analytics.contactable_cases)}</div>
        </div>
      </div>

      {/* 3-Number Composite Reachability Intelligence Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span
                style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)' }}
                className="px-2 py-0.5 rounded-[4px] text-[11px] font-semibold"
              >
                ALL 3 NC / NO
              </span>
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Main + REF 1 + REF 2 All Unreachable
              </span>
            </div>
            <div className="text-[12px] text-[var(--text-muted)] mt-1 tabular-nums">
              <strong className="text-[var(--text-primary)]">{formatCount(analytics.all_3_unreachable_cases ?? 0)}</strong> cases ·{' '}
              <strong className="text-[var(--text-primary)]">{formatINRCompact(analytics.all_3_unreachable_pos ?? '0.00')}</strong> POS — confirmed unreachable on all 3 numbers
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isManagement && (analytics.all_3_unreachable_cases ?? 0) > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setBulkReassignTarget({
                      label: `All 3 Unreachable (${formatCount(analytics.all_3_unreachable_cases ?? 0)})`,
                      filters: toBulkFilterRecord(baseFilterParams, 'reachability_combo=ALL_3_UNREACHABLE'),
                    })
                  }
                  className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
                >
                  <Shuffle className="w-3 h-3" /> Bulk Reassign
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBulkReleaseTarget({
                      label: `All 3 Unreachable (${formatCount(analytics.all_3_unreachable_cases ?? 0)})`,
                      filters: toBulkFilterRecord(baseFilterParams, 'reachability_combo=ALL_3_UNREACHABLE'),
                    })
                  }
                  className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--status-danger-fg)] hover:border-[var(--status-danger-fg)] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Bulk Release
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => navigate(buildCaseRegisterLink({ reachability_combo: 'ALL_3_UNREACHABLE' }))}
              className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--brand-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
            >
              View Cases <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span
                style={{ backgroundColor: 'var(--status-warn-bg)', color: 'var(--status-warn-fg)' }}
                className="px-2 py-0.5 rounded-[4px] text-[11px] font-semibold"
              >
                MAIN NC · REF OK
              </span>
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Main Unreachable but REF 1 or REF 2 Reachable
              </span>
            </div>
            <div className="text-[12px] text-[var(--text-muted)] mt-1 tabular-nums">
              <strong className="text-[var(--text-primary)]">{formatCount(analytics.main_nc_ref_reachable_cases ?? 0)}</strong> cases ·{' '}
              <strong className="text-[var(--text-primary)]">{formatINRCompact(analytics.main_nc_ref_reachable_pos ?? '0.00')}</strong> POS — follow up via reference contacts
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isManagement && (analytics.main_nc_ref_reachable_cases ?? 0) > 0 && (
              <button
                type="button"
                onClick={() =>
                  setBulkReassignTarget({
                    label: `Main NC · REF OK (${formatCount(analytics.main_nc_ref_reachable_cases ?? 0)})`,
                    filters: toBulkFilterRecord(baseFilterParams, 'reachability_combo=MAIN_NC_REF_REACHABLE'),
                  })
                }
                className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
              >
                <Shuffle className="w-3 h-3" /> Bulk Reassign
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/telecalling?feedback_filter=MAIN_NC_REF_REACHABLE')}
              className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
            >
              <PhoneCall className="w-3 h-3" /> Call Queue
            </button>
            <button
              type="button"
              onClick={() => navigate(buildCaseRegisterLink({ reachability_combo: 'MAIN_NC_REF_REACHABLE' }))}
              className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--brand-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
            >
              View Cases <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Category Table Card */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">{current.title}</h2>
            <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">{current.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onExportPivotCsv && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onExportPivotCsv}
                loading={exportingPivot}
                iconLeft={<Download className="w-3.5 h-3.5" />}
              >
                Export Pivot CSV
              </Button>
            )}
            {onExportXlsx && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onExportXlsx}
                loading={exportingXlsx}
                iconLeft={<FileSpreadsheet className="w-3.5 h-3.5" />}
              >
                Export Excel (.xlsx)
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => navigate(`/telecalling${telecallingQueryString ? `?${telecallingQueryString}` : ''}`)}
              iconLeft={<PhoneCall className="w-3.5 h-3.5" />}
            >
              Open Telecalling Queue
            </Button>
          </div>
        </div>

        {/* Switchable View Selector */}
        <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'main_standard', label: 'Main Feedback' },
              { key: 'ref1_standard', label: 'REF 1 Feedback' },
              { key: 'ref2_standard', label: 'REF 2 Feedback' },
              { key: 'reachability_combo', label: '3-Number Reachability Combo' },
              { key: 'nc_reason', label: 'Non Contactable Reasons' },
              { key: 'feedback_type', label: 'Type (Paid / Hold / Release)' },
              { key: 'availability', label: 'Availability' },
            ] as Array<{ key: FeedbackDimension; label: string }>
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setDimension(item.key)}
              className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                dimension === item.key
                  ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          {current.rows.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              No categorized cases in this view for the selected filters.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3 text-right">Cases</th>
                  <th className="py-2.5 px-3 text-right">% Cases</th>
                  <th className="py-2.5 px-3 text-right">Total POS</th>
                  <th className="py-2.5 px-3 text-right">% POS</th>
                  <th className="py-2.5 px-3 text-right">Paid (POS)</th>
                  <th className="py-2.5 px-3 text-right">Unpaid (POS)</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {current.rows.map((row) => {
                  const targetUrl = buildCaseRegisterLink(parseDrillParams(row.drill_params));
                  return (
                    <tr
                      key={row.category_key}
                      onClick={() => navigate(targetUrl)}
                      className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                        <div>{row.label}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                        {formatCount(row.case_count)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                        {row.case_pct}%
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold" title={formatINR(row.total_pos)}>
                        {formatINRCompact(row.total_pos)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                        {row.pos_pct}%
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--status-ok-fg)]">
                        {formatCount(row.paid_cases)} · {formatINRCompact(row.paid_pos)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--status-danger-fg)]">
                        {formatCount(row.unpaid_cases)} · {formatINRCompact(row.unpaid_pos)}
                      </td>
                      <td
                        className="py-2.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isManagement && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setBulkAssignTarget({
                                    label: `${row.label} (${formatCount(row.case_count)})`,
                                    filters: toBulkFilterRecord(baseFilterParams, row.drill_params),
                                  })
                                }
                                title="Quick-assign unassigned/ready cases in this category to one executive or Management"
                                className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)] cursor-pointer"
                              >
                                <UserPlus className="w-3 h-3" /> Quick Assign
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setBulkReassignTarget({
                                    label: `${row.label} (${formatCount(row.case_count)})`,
                                    filters: toBulkFilterRecord(baseFilterParams, row.drill_params),
                                  })
                                }
                                title="Bulk reassign active or pool cases matching City / Bucket / Feedback to another executive or Management"
                                className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--brand-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
                              >
                                <Shuffle className="w-3 h-3" /> Bulk Reassign
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setBulkReleaseTarget({
                                    label: `${row.label} (${formatCount(row.case_count)})`,
                                    filters: toBulkFilterRecord(baseFilterParams, row.drill_params),
                                  })
                                }
                                title="Immediately release eligible active cases in this category to Ready-to-Assign"
                                className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--status-danger-fg)] hover:border-[var(--status-danger-fg)] cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Bulk Release
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => navigate(targetUrl)}
                            className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] text-[12px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                          >
                            View <ExternalLink className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {isManagement && (
        <>
          <BulkReleaseConfirmModal
            open={Boolean(bulkReleaseTarget)}
            onClose={() => setBulkReleaseTarget(null)}
            titleLabel={bulkReleaseTarget?.label ?? 'Category'}
            filters={stableReleaseFilters}
            onSuccess={() => onBulkCompleted?.()}
          />
          <BulkQuickAssignModal
            open={Boolean(bulkAssignTarget)}
            onClose={() => setBulkAssignTarget(null)}
            titleLabel={bulkAssignTarget?.label ?? 'Category'}
            executives={executives}
            filters={stableAssignFilters}
            onSuccess={() => onBulkCompleted?.()}
          />
          <BulkDirectReassignModal
            open={Boolean(bulkReassignTarget)}
            onClose={() => setBulkReassignTarget(null)}
            titleLabel={bulkReassignTarget?.label ?? 'Category'}
            executives={executives}
            filters={stableReassignFilters}
            onSuccess={() => onBulkCompleted?.()}
          />
        </>
      )}
    </div>
  );
}

