import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Download, ExternalLink, FileSpreadsheet, SlidersHorizontal, Target } from 'lucide-react';
import { Button } from '../ui/Button';
import { formatCount, formatINR, formatINRCompact } from '../../lib/format';
import type {
  BankingResolutionSummary,
  BucketPerformanceRow,
  CityPerformanceRow,
  MonthlyTargetRecord,
  ShortfallAgreementRow,
  TeamPerformanceRow,
} from '../../types/domain';

interface BankingPerformanceSectionProps {
  loading: boolean;
  summary?: BankingResolutionSummary;
  activeTargets?: MonthlyTargetRecord[];
  cityPerformance?: CityPerformanceRow[];
  teamPerformance?: TeamPerformanceRow[];
  bucketPerformance?: BucketPerformanceRow[];
  shortfallCases?: ShortfallAgreementRow[];
  targetMonth: string;
  onTargetMonthChange: (month: string) => void;
  onOpenTargets: () => void;
  onOpenBucketRules: () => void;
  onSelectCity: (city: string) => void;
  onSelectBucket: (bucket: string) => void;
  activeSection?: 'all' | 'cities' | 'executives' | 'targets';
  onExportXlsx?: () => void;
  exportingXlsx?: boolean;
}

type PerfTab = 'city' | 'team' | 'bucket' | 'shortfall';
type CityColPreset = 'drr' | 'resolution' | 'shortfall' | 'all';
type ExecFilterMode = 'ALL' | 'ASSIGNED' | 'UNASSIGNED';

function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function BankingPerformanceSection({
  loading,
  summary,
  activeTargets = [],
  cityPerformance = [],
  teamPerformance = [],
  bucketPerformance = [],
  shortfallCases = [],
  targetMonth,
  onTargetMonthChange,
  onOpenTargets,
  onOpenBucketRules,
  onSelectCity,
  onSelectBucket,
  activeSection = 'all',
  onExportXlsx,
  exportingXlsx = false,
}: BankingPerformanceSectionProps) {
  const navigate = useNavigate();
  const [innerTab, setInnerTab] = useState<PerfTab>('city');
  const [cityPreset, setCityPreset] = useState<CityColPreset>('resolution');
  const [drrMode, setDrrMode] = useState<'MAIN' | 'TEAM'>('MAIN');
  const [expandedCities, setExpandedCities] = useState<Record<string, boolean>>({});
  const [execFilter, setExecFilter] = useState<ExecFilterMode>('ALL');

  useEffect(() => {
    if (activeSection === 'cities') {
      setInnerTab('city');
    } else if (activeSection === 'executives') {
      setInnerTab('team');
    } else if (activeSection === 'targets') {
      setInnerTab((prev) => (prev === 'shortfall' || prev === 'bucket' ? prev : 'shortfall'));
    }
  }, [activeSection]);

  const activeTab: PerfTab =
    activeSection === 'cities'
      ? 'city'
      : activeSection === 'executives'
        ? 'team'
        : activeSection === 'targets'
          ? innerTab === 'bucket' || innerTab === 'shortfall'
            ? innerTab
            : 'shortfall'
          : innerTab;

  const showResolutionCols = cityPreset === 'resolution' || cityPreset === 'all';
  const showDrrCols = cityPreset === 'drr' || cityPreset === 'all';
  const showShortfallCols = cityPreset === 'shortfall' || cityPreset === 'all';

  const activeTargetList = useMemo(
    () => summary?.target_evaluations ?? [],
    [summary?.target_evaluations]
  );

  const execCounts = useMemo(() => {
    let assigned = 0;
    let zeroCases = 0;
    for (const r of teamPerformance) {
      if (r.case_count > 0) assigned++;
      else zeroCases++;
    }
    return { total: teamPerformance.length, assigned, zeroCases };
  }, [teamPerformance]);

  const filteredExecutives = useMemo(() => {
    if (execFilter === 'ASSIGNED') {
      return teamPerformance.filter((r) => r.case_count > 0);
    }
    if (execFilter === 'UNASSIGNED') {
      return teamPerformance.filter((r) => r.case_count === 0);
    }
    return teamPerformance;
  }, [teamPerformance, execFilter]);

  const cityTableColSpan = useMemo(() => {
    let count = 9; // Expand, Priority, City, Loans, Assigned/Unassigned, Paid/Unpaid, Total POS, Main Paid, Team Paid
    if (showResolutionCols) count += 9;
    if (showShortfallCols) count += 5;
    if (showDrrCols) count += activeTargetList.length;
    return count;
  }, [showResolutionCols, showShortfallCols, showDrrCols, activeTargetList.length]);

  const toggleCityExpanded = (cityName: string) => {
    setExpandedCities((prev) => ({ ...prev, [cityName]: !prev[cityName] }));
  };

  const handleExportActiveMatrixCsv = () => {
    const lines: string[] = [];
    if (activeTab === 'city') {
      const headers = [
        'Priority Rank',
        'City',
        'Total Loans',
        'Assigned Cases',
        'Assigned %',
        'Unassigned Cases',
        'Unassigned %',
        'Paid Cases',
        'Paid %',
        'Unpaid Cases',
        'Unpaid %',
        'Unclassified Cases',
        'Total POS',
        'Approx Foreclosure',
        'DAC Paid',
        'ECS Paid',
        'SPECIAL Paid',
        'Total Paid',
        'Remaining POS',
        'Remaining Foreclosure',
        'Total EMIs',
        'Main Paid POS',
        'Main Paid %',
        'Team Paid POS',
        'Team Paid %',
        'Main Rollback POS',
        'Main Rollback %',
        'Team Rollback POS',
        'Team Rollback %',
        '1 EMI Short',
        '2 EMI Short',
        '3 EMI Short',
        '4 EMI Short',
        '5 EMI Short',
        ...activeTargetList.flatMap((t) => [
          `${t.target_name} (${t.target_percentage}%) Needed POS`,
          `${t.target_name} DRR/Day`,
        ]),
      ];
      lines.push(headers.map(csvEscape).join(','));
      for (const row of cityPerformance) {
        const vals: Array<string | number> = [
          row.priority_rank,
          row.city,
          row.case_count,
          row.assigned_cases,
          row.assigned_pct,
          row.unassigned_cases,
          row.unassigned_pct,
          row.paid_cases,
          row.paid_pct,
          row.unpaid_cases,
          row.unpaid_pct,
          row.unclassified_cases,
          row.total_pos,
          row.total_approx_foreclosure,
          row.dac_collection,
          row.ecs_collection,
          row.special_collection,
          row.total_paid_collection,
          row.total_remaining_pos,
          row.total_remaining_foreclosure,
          row.total_emis_sum,
          row.main_paid_pos,
          row.main_paid_pct,
          row.team_paid_pos,
          row.team_paid_pct,
          row.main_rollback_pos,
          row.main_rollback_pct,
          row.team_rollback_pos,
          row.team_rollback_pct,
          row.emi_1_short_total,
          row.emi_2_short_total,
          row.emi_3_short_total,
          row.emi_4_short_total,
          row.emi_5_short_total,
        ];
        for (const t of activeTargetList) {
          const ev = row.target_evaluations.find((e) => e.target_id === t.target_id);
          vals.push(
            drrMode === 'MAIN' ? ev?.main_needed_pos ?? '0.00' : ev?.team_needed_pos ?? '0.00',
            drrMode === 'MAIN' ? ev?.main_drr ?? '0.00' : ev?.team_drr ?? '0.00'
          );
        }
        lines.push(vals.map(csvEscape).join(','));
      }
    } else if (activeTab === 'team') {
      lines.push(
        [
          'Executive Code',
          'Executive Name',
          'City',
          'Assignment Status',
          'Assigned Loans',
          'Max Cap',
          'Paid Cases',
          'Unpaid Cases',
          'Unclassified Cases',
          'Total POS',
          'DAC Paid',
          'ECS Paid',
          'SPECIAL Paid',
          'Total Paid',
          'Remaining POS',
          'Remaining Foreclosure',
          'Total EMIs',
          'Full EMIs',
          'Team Paid POS',
          'Team Paid %',
          'Team Rollback POS',
          'Team Rollback %',
          'Calls Logged',
          'Calls Today (IST)',
          'Contactable %',
          'PTPs Logged',
          'PTPs Converted',
          'PTP Conversion %',
          'Overdue Follow-ups',
          'Personal Target DRR',
          '1 EMI Short',
          '2 EMI Short',
        ]
          .map(csvEscape)
          .join(',')
      );
      for (const row of filteredExecutives) {
        const topTarget = row.personal_target_evaluations?.[0];
        const drrLabel = topTarget
          ? topTarget.team_needed_pos === '0.00'
            ? `${topTarget.target_name}: Achieved`
            : `${topTarget.target_name}: Need ${topTarget.team_needed_pos} (${topTarget.team_drr}/d)`
          : '—';
        lines.push(
          [
            row.employee_code,
            row.executive_name,
            row.city ?? '',
            row.is_assigned ? 'ASSIGNED' : 'NOT_ASSIGNED_0_CASES',
            row.case_count,
            row.max_active_cases,
            row.paid_cases,
            row.unpaid_cases,
            row.unclassified_cases,
            row.total_pos,
            row.dac_collection,
            row.ecs_collection,
            row.special_collection,
            row.total_paid_collection,
            row.total_remaining_pos,
            row.total_remaining_foreclosure,
            row.total_emis_sum,
            row.full_emis_count,
            row.team_paid_pos,
            row.team_paid_pct,
            row.team_rollback_pos,
            row.team_rollback_pct,
            row.calls_logged ?? 0,
            row.calls_today_ist ?? 0,
            row.contactable_pct ?? '0.00',
            row.ptps_logged ?? 0,
            row.ptps_converted ?? 0,
            row.ptp_conversion_pct ?? '0.00',
            row.overdue_followups ?? 0,
            drrLabel,
            row.emi_1_short_total,
            row.emi_2_short_total,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    } else if (activeTab === 'bucket') {
      lines.push(
        [
          'Bucket',
          'Req EMIs',
          'Loans',
          'Total POS',
          'Main Paid POS',
          'Main Paid %',
          'Team Paid POS',
          'Team Paid %',
          'Main RB POS',
          'Main RB %',
          'Team RB POS',
          'Team RB %',
          '1-5 EMI Shortfall',
        ]
          .map(csvEscape)
          .join(',')
      );
      for (const row of bucketPerformance) {
        lines.push(
          [
            row.bucket,
            row.required_emis,
            row.case_count,
            row.total_pos,
            row.main_paid_pos,
            row.main_paid_pct,
            row.team_paid_pos,
            row.team_paid_pct,
            row.main_rollback_pos,
            row.main_rollback_pct,
            row.team_rollback_pos,
            row.team_rollback_pct,
            row.total_shortfall,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    } else {
      lines.push(
        [
          'Agreement ID',
          'Customer',
          'City',
          'Bucket',
          'EMI',
          'POS',
          'BCC Pending',
          'Penal Pending',
          'Approx Foreclosure',
          'DAC Paid',
          'ECS Paid',
          'SPECIAL Paid',
          'Total Paid',
          'Remaining POS',
          'Remaining Foreclosure',
          'Total EMI',
          'Full EMIs',
          'Req EMIs',
          'Main Paid',
          'Team Paid',
          '1 EMI Short',
          '2 EMI Short',
          '3 EMI Short',
          '4 EMI Short',
          '5 EMI Short',
        ]
          .map(csvEscape)
          .join(',')
      );
      for (const row of shortfallCases) {
        lines.push(
          [
            row.agreement_id,
            row.customer_name,
            row.city,
            row.bucket,
            row.emi_amount,
            row.principal_outstanding,
            row.bcc_pending,
            row.penal_pending,
            row.approximate_foreclosure_amount,
            row.dac_paid,
            row.ecs_paid,
            row.special_paid,
            row.total_paid_amount,
            row.remaining_pos,
            row.remaining_foreclosure,
            row.total_emis,
            row.full_emis_paid,
            row.required_emis,
            row.qualifies_main_paid ? 'YES' : 'NO',
            row.qualifies_team_paid ? 'YES' : 'NO',
            row.emi_1_short,
            row.emi_2_short,
            row.emi_3_short,
            row.emi_4_short,
            row.emi_5_short,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    }

    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mahavtaar_${activeTab}_performance_${targetMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const sectionTitle =
    activeSection === 'cities'
      ? 'City Matrix · Assignment Split, Main vs Team % & Expandable POS/EMI Ranges'
      : activeSection === 'executives'
        ? 'All Executives Coverage · Active Staff (Including 0-Case Unassigned Staff)'
        : activeSection === 'targets'
          ? 'Targets, 1–5 EMI Shortfalls & Client Bucket Rules'
          : 'Main & Team EMI Resolution Matrix · City Priority & DRR';

  return (
    <section
      aria-label="Banking EMI Resolution and City-Priority DRR Matrix"
      className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col"
    >
      {/* Top Toolbar */}
      <div className="px-4 py-3.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">{sectionTitle}</h2>
          <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5 tabular-nums">
            Approx. FC = POS + BCC + Penal · Total Paid = DAC + ECS + SPECIAL · Total EMI = Total Paid / EMI ·{' '}
            {formatCount(activeTargets.length)} target milestone(s) for {targetMonth}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(activeSection === 'all' || activeSection === 'cities' || activeSection === 'targets') && (
            <>
              <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                <span>Month</span>
                <input
                  type="month"
                  aria-label="Target calculation month"
                  value={targetMonth}
                  onChange={(e) => onTargetMonthChange(e.target.value)}
                  className="focus-ring min-h-[32px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] tabular-nums"
                />
              </label>

              <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDrrMode('MAIN')}
                  className={`px-2.5 py-1.5 text-[12px] whitespace-nowrap cursor-pointer ${
                    drrMode === 'MAIN'
                      ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  Main DRR
                </button>
                <button
                  type="button"
                  onClick={() => setDrrMode('TEAM')}
                  className={`px-2.5 py-1.5 text-[12px] whitespace-nowrap cursor-pointer border-l border-[var(--border-default)] ${
                    drrMode === 'TEAM'
                      ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  Team DRR
                </button>
              </div>
            </>
          )}

          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenTargets}
            iconLeft={<Target className="w-3.5 h-3.5" />}
          >
            Monthly Targets
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenBucketRules}
            iconLeft={<SlidersHorizontal className="w-3.5 h-3.5" />}
          >
            Bucket Rules
          </Button>
        </div>
      </div>

      {/* 6 Crisp KPI Summary Cells */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-default)] border-b border-[var(--border-default)] bg-[var(--bg-canvas)]">
        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Portfolio POS · Total Paid</div>
          <div
            title={
              summary
                ? `POS ${formatINR(summary.total_pos)} · FC ${formatINR(summary.total_approx_foreclosure)} · Total Paid ${formatINR(summary.total_paid_collection)} · Rem POS ${formatINR(summary.total_remaining_pos)}`
                : undefined
            }
            className="text-[15px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5"
          >
            {summary ? formatINRCompact(summary.total_pos) : '₹0'}{' '}
            <span className="text-[12px] font-medium text-[var(--status-ok-fg)]">
              ({summary ? formatINRCompact(summary.total_paid_collection) : '₹0'})
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            Rem. POS: {summary ? formatINRCompact(summary.total_remaining_pos) : '₹0'} · Total EMI:{' '}
            {summary?.total_emis_sum ?? '0.00'}
          </div>
        </div>

        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Main Paid POS</div>
          <div className="text-[15px] font-semibold tabular-nums text-[var(--status-ok-fg)] mt-0.5">
            {summary ? `${summary.main_paid_pct}%` : '0.00%'}{' '}
            <span className="text-[12px] font-medium text-[var(--text-primary)]">
              ({summary ? formatINRCompact(summary.main_paid_pos) : '₹0'})
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            {formatCount(summary?.main_paid_cases ?? 0)} loans (incl. POS-clr &amp; settle)
          </div>
        </div>

        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Team Paid POS</div>
          <div className="text-[15px] font-semibold tabular-nums text-[var(--brand-primary)] mt-0.5">
            {summary ? `${summary.team_paid_pct}%` : '0.00%'}{' '}
            <span className="text-[12px] font-medium text-[var(--text-primary)]">
              ({summary ? formatINRCompact(summary.team_paid_pos) : '₹0'})
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            {formatCount(summary?.team_paid_cases ?? 0)} loans (excl. POS-clr &lt; 1 EMI)
          </div>
        </div>

        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Main Rollback POS</div>
          <div className="text-[15px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
            {summary ? `${summary.main_rollback_pct}%` : '0.00%'}{' '}
            <span className="text-[12px] font-normal text-[var(--text-secondary)]">
              ({summary ? formatINRCompact(summary.main_rollback_pos) : '₹0'})
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            {formatCount(summary?.main_rollback_cases ?? 0)} loans (2+ EMI/POS-clr, excl. Settle)
          </div>
        </div>

        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Team Rollback POS</div>
          <div className="text-[15px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
            {summary ? `${summary.team_rollback_pct}%` : '0.00%'}{' '}
            <span className="text-[12px] font-normal text-[var(--text-secondary)]">
              ({summary ? formatINRCompact(summary.team_rollback_pos) : '₹0'})
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            {formatCount(summary?.team_rollback_cases ?? 0)} loans (2+ EMI/FC only)
          </div>
        </div>

        <div className="px-3.5 py-3">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">1–5 EMI Shortfall</div>
          <div className="text-[15px] font-semibold tabular-nums text-[var(--status-warn-fg)] mt-0.5">
            {summary ? formatINRCompact(summary.total_shortfall) : '₹0'}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
            {formatCount(summary?.shortfall_cases_count ?? 0)} near-milestone loans
          </div>
        </div>
      </div>

      {/* Segmented View Bar & Controls */}
      <div className="px-4 py-2.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2.5">
        {activeSection === 'all' ? (
          <div role="tablist" aria-label="Performance table views" className="flex flex-wrap items-center gap-1">
            {[
              { key: 'city' as PerfTab, label: `City Priority Matrix (${cityPerformance.length})` },
              { key: 'team' as PerfTab, label: `All Executives (${teamPerformance.length})` },
              { key: 'bucket' as PerfTab, label: `Bucket Rules Summary (${bucketPerformance.length})` },
              { key: 'shortfall' as PerfTab, label: `1–5 EMI Shortfalls (${shortfallCases.length})` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={activeTab === t.key}
                onClick={() => setInnerTab(t.key)}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === t.key
                    ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : activeSection === 'targets' ? (
          <div role="tablist" aria-label="Targets and shortfall views" className="flex flex-wrap items-center gap-1">
            {[
              { key: 'shortfall' as PerfTab, label: `1–5 EMI Shortfalls (${shortfallCases.length})` },
              { key: 'bucket' as PerfTab, label: `Bucket Rules Summary (${bucketPerformance.length})` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={activeTab === t.key}
                onClick={() => setInnerTab(t.key)}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === t.key
                    ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : activeSection === 'executives' ? (
          <div role="tablist" aria-label="Executive assignment filter" className="flex flex-wrap items-center gap-1">
            {[
              { key: 'ALL' as ExecFilterMode, label: `All Executives (${execCounts.total})` },
              { key: 'ASSIGNED' as ExecFilterMode, label: `Assigned Cases (${execCounts.assigned})` },
              { key: 'UNASSIGNED' as ExecFilterMode, label: `0 Cases / Unassigned (${execCounts.zeroCases})` },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={execFilter === item.key}
                onClick={() => setExecFilter(item.key)}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  execFilter === item.key
                    ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-[12px] text-[var(--text-muted)]">
            Click expand chevron on any City row to inspect <strong>POS Size Ranges</strong> &amp;{' '}
            <strong>EMI Size Ranges</strong> and drill straight into Case Register.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'team' && activeSection === 'all' && (
            <select
              aria-label="Filter executive assignment coverage"
              value={execFilter}
              onChange={(e) => setExecFilter(e.target.value as ExecFilterMode)}
              className="focus-ring min-h-[30px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
            >
              <option value="ALL">All Executives ({execCounts.total})</option>
              <option value="ASSIGNED">With Assigned Cases ({execCounts.assigned})</option>
              <option value="UNASSIGNED">0 Cases / Unassigned ({execCounts.zeroCases})</option>
            </select>
          )}
          {activeTab === 'city' && (
            <select
              aria-label="City matrix column preset"
              value={cityPreset}
              onChange={(e) => setCityPreset(e.target.value as CityColPreset)}
              className="focus-ring min-h-[30px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
            >
              <option value="resolution">View: Assignment, Main vs Team % &amp; Channels</option>
              <option value="drr">View: City Summary + Targets DRR</option>
              <option value="shortfall">View: 1–5 EMI Shortfalls</option>
              <option value="all">View: All Financial Columns</option>
            </select>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportActiveMatrixCsv}
            disabled={loading}
            iconLeft={<Download className="w-3.5 h-3.5" />}
          >
            Export View CSV
          </Button>
          {onExportXlsx && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onExportXlsx}
              loading={exportingXlsx}
              iconLeft={<FileSpreadsheet className="w-3.5 h-3.5" />}
            >
              Export Excel (.xlsx)
            </Button>
          )}
        </div>
      </div>

      {/* Table Area */}
      <div className="overflow-x-auto">
        {loading ? (
          <div className="p-5 space-y-2 animate-pulse">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-9 rounded bg-[var(--bg-subtle)]" />
            ))}
          </div>
        ) : activeTab === 'city' ? (
          cityPerformance.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No city performance rows match the current filter scope.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-2 w-8" aria-label="Expand city size ranges" />
                  <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Priority</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">City</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Loans</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Assigned · Unassigned</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Paid · Unpaid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total POS</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Main Paid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Team Paid</th>
                  {showResolutionCols && (
                    <>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Approx FC</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-dac)' }}>
                        DAC Paid
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-ecs)' }}>
                        ECS Paid
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-special)' }}>
                        SPECIAL Paid
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Paid</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Rem. POS / FC</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Total EMIs</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Main RB</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Team RB</th>
                    </>
                  )}
                  {showShortfallCols && (
                    <>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">1 EMI Short</th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">2 EMI Short</th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">3 EMI Short</th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">4 EMI Short</th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">5 EMI Short</th>
                    </>
                  )}
                  {showDrrCols &&
                    activeTargetList.map((t) => (
                      <th key={t.target_id} className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div>
                          {t.target_name} ({t.target_percentage}%)
                        </div>
                        <div className="text-[10px] font-normal">
                          Needed · DRR ({t.remaining_days}d)
                        </div>
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {cityPerformance.map((row) => {
                  const isExpanded = Boolean(expandedCities[row.city]);
                  return (
                    <Fragment key={row.city}>
                      <tr
                        onClick={() => onSelectCity(row.city)}
                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                        title="Click row to toggle dashboard city filter"
                      >
                        <td
                          className="py-2 px-2 text-center"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCityExpanded(row.city);
                          }}
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={`Toggle POS and EMI size ranges for ${row.city}`}
                            className="focus-ring p-1 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer inline-flex items-center justify-center"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </td>
                        <td className="py-2 px-2.5 text-right tabular-nums font-mono text-[var(--text-muted)]">
                          #{row.priority_rank}
                        </td>
                        <td className="py-2 px-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                          {row.city}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-semibold">
                          {formatCount(row.case_count)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          <div>
                            <span className="font-medium text-[var(--text-primary)]">
                              {formatCount(row.assigned_cases)}
                            </span>{' '}
                            <span className="text-[10px] text-[var(--text-muted)]">({row.assigned_pct}%)</span>
                          </div>
                          <div className="text-[10px] text-[var(--status-warn-fg)]">
                            {formatCount(row.unassigned_cases)} unass ({row.unassigned_pct}%)
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          <div>
                            <span className="font-medium text-[var(--status-ok-fg)]">
                              {formatCount(row.paid_cases)}
                            </span>{' '}
                            <span className="text-[10px] text-[var(--text-muted)]">({row.paid_pct}%)</span>
                          </div>
                          <div className="text-[10px] text-[var(--status-danger-fg)]">
                            {formatCount(row.unpaid_cases)} unpaid ({row.unpaid_pct}%)
                            {row.unclassified_cases > 0 ? ` · ${row.unclassified_cases} unc` : ''}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-medium whitespace-nowrap">
                          {formatINRCompact(row.total_pos)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          <span className="font-semibold text-[var(--status-ok-fg)]">{row.main_paid_pct}%</span>
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {formatINRCompact(row.main_paid_pos)} ({row.main_paid_cases})
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          <span className="font-semibold text-[var(--brand-primary)]">{row.team_paid_pct}%</span>
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {formatINRCompact(row.team_paid_pos)} ({row.team_paid_cases})
                          </span>
                        </td>
                        {showResolutionCols && (
                          <>
                            <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.total_approx_foreclosure)}
                            </td>
                            <td
                              className="py-2 px-3 text-right tabular-nums whitespace-nowrap"
                              style={{ color: 'var(--pay-dac)' }}
                            >
                              {formatINRCompact(row.dac_collection)}
                            </td>
                            <td
                              className="py-2 px-3 text-right tabular-nums whitespace-nowrap"
                              style={{ color: 'var(--pay-ecs)' }}
                            >
                              {formatINRCompact(row.ecs_collection)}
                            </td>
                            <td
                              className="py-2 px-3 text-right tabular-nums whitespace-nowrap"
                              style={{ color: 'var(--pay-special)' }}
                            >
                              {formatINRCompact(row.special_collection)}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap text-[var(--text-primary)]">
                              {formatINRCompact(row.total_paid_collection)}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                              <span className="font-medium text-[var(--text-primary)]">
                                {formatINRCompact(row.total_remaining_pos)}
                              </span>
                              <span className="block text-[10px] text-[var(--text-muted)]">
                                FC: {formatINRCompact(row.total_remaining_foreclosure)}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums font-medium whitespace-nowrap">
                              {row.total_emis_sum}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                              <span className="font-medium">{row.main_rollback_pct}%</span>
                              <span className="block text-[10px] text-[var(--text-muted)]">
                                {formatINRCompact(row.main_rollback_pos)} ({row.main_rollback_cases})
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                              <span className="font-medium">{row.team_rollback_pct}%</span>
                              <span className="block text-[10px] text-[var(--text-muted)]">
                                {formatINRCompact(row.team_rollback_pos)} ({row.team_rollback_cases})
                              </span>
                            </td>
                          </>
                        )}
                        {showShortfallCols && (
                          <>
                            <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.emi_1_short_total)}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.emi_2_short_total)}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.emi_3_short_total)}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.emi_4_short_total)}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {formatINRCompact(row.emi_5_short_total)}
                            </td>
                          </>
                        )}
                        {showDrrCols &&
                          activeTargetList.map((t) => {
                            const ev = row.target_evaluations.find((e) => e.target_id === t.target_id);
                            const needed =
                              drrMode === 'MAIN' ? ev?.main_needed_pos ?? '0.00' : ev?.team_needed_pos ?? '0.00';
                            const drr = drrMode === 'MAIN' ? ev?.main_drr ?? '0.00' : ev?.team_drr ?? '0.00';
                            const achieved = needed === '0.00' || needed === '0';
                            return (
                              <td key={t.target_id} className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                                <span
                                  className={`font-semibold ${
                                    achieved ? 'text-[var(--status-ok-fg)]' : 'text-[var(--text-primary)]'
                                  }`}
                                >
                                  {achieved ? 'Achieved' : formatINRCompact(needed)}
                                </span>
                                <span className="block text-[10px] text-[var(--text-muted)]">
                                  {achieved ? '₹0/day' : `${formatINRCompact(drr)}/day`}
                                </span>
                              </td>
                            );
                          })}
                      </tr>

                      {isExpanded && (
                        <tr key={`${row.city}-ranges`} className="bg-[var(--bg-canvas)]">
                          <td colSpan={cityTableColSpan} className="p-3.5 border-t border-[var(--border-default)]">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                                {row.city} · Size-Range Breakdown (Click any band to open Case Register)
                              </div>
                              <div className="flex items-center gap-3 text-[12px]">
                                <button
                                  type="button"
                                  onClick={() => navigate(`/cases?city=${encodeURIComponent(row.city)}`)}
                                  className="focus-ring inline-flex items-center gap-1 text-[var(--brand-primary)] hover:underline cursor-pointer"
                                >
                                  Open all {formatCount(row.case_count)} {row.city} cases
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(`/ownership-ledger?city=${encodeURIComponent(row.city)}`)
                                  }
                                  className="focus-ring inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
                                >
                                  Ownership Ledger for {row.city}
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              {/* POS Size Ranges */}
                              <div className="border border-[var(--border-default)] rounded-[6px] bg-[var(--bg-surface)] overflow-hidden">
                                <div className="px-3 py-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--text-primary)]">
                                  POS Size Ranges
                                </div>
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead>
                                    <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                                      <th className="py-1.5 px-2.5">POS Band</th>
                                      <th className="py-1.5 px-2 text-right">Loans</th>
                                      <th className="py-1.5 px-2 text-right">Total POS</th>
                                      <th className="py-1.5 px-2 text-right">Ass / Unass</th>
                                      <th className="py-1.5 px-2 text-right">Paid / Unpaid</th>
                                      <th className="py-1.5 px-2.5 text-right">Total Paid</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--border-default)]">
                                    {(row.pos_ranges ?? []).map((band) => (
                                      <tr
                                        key={band.band_key}
                                        onClick={() =>
                                          navigate(
                                            `/cases?city=${encodeURIComponent(row.city)}&${band.drill_params}`
                                          )
                                        }
                                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                                      >
                                        <td className="py-1.5 px-2.5 font-medium text-[var(--text-primary)] whitespace-nowrap">
                                          {band.label}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums font-medium">
                                          {formatCount(band.case_count)}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          {formatINRCompact(band.total_pos)}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          {band.assigned_cases} /{' '}
                                          <span className="text-[var(--status-warn-fg)]">
                                            {band.unassigned_cases}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          <span className="text-[var(--status-ok-fg)]">{band.paid_cases}</span> /{' '}
                                          <span className="text-[var(--status-danger-fg)]">
                                            {band.unpaid_cases}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right tabular-nums font-medium whitespace-nowrap">
                                          {formatINRCompact(band.total_paid)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              {/* EMI Size Ranges */}
                              <div className="border border-[var(--border-default)] rounded-[6px] bg-[var(--bg-surface)] overflow-hidden">
                                <div className="px-3 py-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--text-primary)]">
                                  EMI Size Ranges
                                </div>
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead>
                                    <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                                      <th className="py-1.5 px-2.5">EMI Band</th>
                                      <th className="py-1.5 px-2 text-right">Loans</th>
                                      <th className="py-1.5 px-2 text-right">EMI Demand</th>
                                      <th className="py-1.5 px-2 text-right">Total POS</th>
                                      <th className="py-1.5 px-2 text-right">Ass / Unass</th>
                                      <th className="py-1.5 px-2.5 text-right">Paid / Unpaid</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--border-default)]">
                                    {(row.emi_ranges ?? []).map((band) => (
                                      <tr
                                        key={band.band_key}
                                        onClick={() =>
                                          navigate(
                                            `/cases?city=${encodeURIComponent(row.city)}&${band.drill_params}`
                                          )
                                        }
                                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                                      >
                                        <td className="py-1.5 px-2.5 font-medium text-[var(--text-primary)] whitespace-nowrap">
                                          {band.label}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums font-medium">
                                          {formatCount(band.case_count)}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          {formatINRCompact(band.total_emi)}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          {formatINRCompact(band.total_pos)}
                                        </td>
                                        <td className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                          {band.assigned_cases} /{' '}
                                          <span className="text-[var(--status-warn-fg)]">
                                            {band.unassigned_cases}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                                          <span className="text-[var(--status-ok-fg)]">{band.paid_cases}</span> /{' '}
                                          <span className="text-[var(--status-danger-fg)]">
                                            {band.unpaid_cases}
                                          </span>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )
        ) : activeTab === 'team' ? (
          filteredExecutives.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No executives match the selected assignment coverage filter.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3">Executive</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Assignment</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Assigned / Cap</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Paid / Unpaid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total POS</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-dac)' }}>
                    DAC Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-ecs)' }}>
                    ECS Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-special)' }}>
                    Special Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Paid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Rem. POS</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total / Full EMIs</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Team Paid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Team Rollback</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Calls (Today)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Contactable %</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">PTP → Paid</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Overdue F/U</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Personal Target DRR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {filteredExecutives.map((row) => {
                  const personalTarget = row.personal_target_evaluations?.[0];
                  const targetAchieved = personalTarget?.team_needed_pos === '0.00' || personalTarget?.team_needed_pos === '0';
                  return (
                  <tr
                    key={row.executive_id}
                    onClick={() =>
                      row.is_assigned
                        ? navigate(`/cases?assignment_state=ASSIGNED&owner_id=${row.executive_id}`)
                        : navigate('/allocation')
                    }
                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                    title={
                      row.is_assigned
                        ? `Inspect cases assigned to ${row.executive_name}`
                        : `Allocate cases to ${row.executive_name}`
                    }
                  >
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--text-primary)]">{row.executive_name}</div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">
                        {row.employee_code}
                        {row.city ? ` · ${row.city}` : ''}
                      </div>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {row.is_assigned ? (
                        <span className="text-[12px] font-medium text-[var(--status-ok-fg)]">Assigned</span>
                      ) : (
                        <span className="text-[12px] font-medium text-[var(--text-muted)]">
                          Not Assigned (0 Cases)
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {formatCount(row.case_count)}
                      </span>
                      <span className="text-[var(--text-muted)]"> / {formatCount(row.max_active_cases)}</span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="text-[var(--status-ok-fg)] font-medium">{row.paid_cases}</span>
                      {' / '}
                      <span className="text-[var(--status-danger-fg)]">{row.unpaid_cases}</span>
                      {row.unclassified_cases > 0 ? (
                        <span className="block text-[10px] text-[var(--text-muted)]">
                          {row.unclassified_cases} unc
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      {formatINRCompact(row.total_pos)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-dac)' }}>
                      {formatINRCompact(row.dac_collection)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-ecs)' }}>
                      {formatINRCompact(row.ecs_collection)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-special)' }}>
                      {formatINRCompact(row.special_collection)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap text-[var(--text-primary)]">
                      {formatINRCompact(row.total_paid_collection)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                      {formatINRCompact(row.total_remaining_pos)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--text-primary)]">{row.total_emis_sum}</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatCount(row.full_emis_count)} full
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--brand-primary)]">{row.team_paid_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.team_paid_pos)} ({row.team_paid_cases})
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-medium">{row.team_rollback_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.team_rollback_pos)} ({row.team_rollback_cases})
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {formatCount(row.calls_logged ?? 0)}
                      </span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatCount(row.calls_today_ist ?? 0)} today
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-medium text-[var(--text-primary)]">
                        {row.contactable_pct ?? '0.00'}%
                      </span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatCount(row.contactable_calls ?? 0)} / {formatCount(row.rnr_nc_calls ?? 0)} RNR
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--status-ok-fg)]">
                        {row.ptp_conversion_pct ?? '0.00'}%
                      </span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatCount(row.ptps_converted ?? 0)} / {formatCount(row.ptps_logged ?? 0)} PTP
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          (row.overdue_followups ?? 0) > 0
                            ? 'text-[var(--status-danger-fg)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {formatCount(row.overdue_followups ?? 0)}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      {personalTarget ? (
                        <>
                          <span
                            className={`font-semibold ${
                              targetAchieved ? 'text-[var(--status-ok-fg)]' : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {targetAchieved ? 'On Track' : formatINRCompact(personalTarget.team_needed_pos)}
                          </span>
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {personalTarget.target_percentage}% ·{' '}
                            {targetAchieved ? '₹0/d' : `${formatINRCompact(personalTarget.team_drr)}/d`}
                          </span>
                        </>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : activeTab === 'bucket' ? (
          bucketPerformance.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No bucket rows match the current filter scope.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3">Bucket</th>
                  <th className="py-2.5 px-3 text-right">Req. EMIs</th>
                  <th className="py-2.5 px-3 text-right">Loans</th>
                  <th className="py-2.5 px-3 text-right">Total POS</th>
                  <th className="py-2.5 px-3 text-right">Main Paid</th>
                  <th className="py-2.5 px-3 text-right">Team Paid</th>
                  <th className="py-2.5 px-3 text-right">Main Rollback</th>
                  <th className="py-2.5 px-3 text-right">Team Rollback</th>
                  <th className="py-2.5 px-3 text-right">1–5 EMI Shortfall</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {bucketPerformance.map((row) => (
                  <tr
                    key={row.bucket}
                    onClick={() => onSelectBucket(row.bucket)}
                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  >
                    <td className="py-2 px-3 font-mono font-semibold text-[var(--text-primary)]">{row.bucket}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{row.required_emis} EMI(s)</td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium">{formatCount(row.case_count)}</td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      {formatINRCompact(row.total_pos)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--status-ok-fg)]">{row.main_paid_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.main_paid_pos)}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[var(--brand-primary)]">{row.team_paid_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.team_paid_pos)}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-medium">{row.main_rollback_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.main_rollback_pos)}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-medium">{row.team_rollback_pct}%</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">
                        {formatINRCompact(row.team_rollback_pos)}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium text-[var(--status-warn-fg)] whitespace-nowrap">
                      {formatINRCompact(row.total_shortfall)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : shortfallCases.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
            No partial-DAC loans currently carry a 1–5 EMI shortfall in this filter scope.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                <th className="py-2.5 px-3">Agreement ID</th>
                <th className="py-2.5 px-3">Customer · City</th>
                <th className="py-2.5 px-3">Bucket</th>
                <th className="py-2.5 px-3 text-right">EMI</th>
                <th className="py-2.5 px-3 text-right">POS</th>
                <th className="py-2.5 px-3 text-right">BCC + Penal</th>
                <th className="py-2.5 px-3 text-right">Approx FC</th>
                <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-dac)' }}>
                  DAC Paid
                </th>
                <th className="py-2.5 px-3 text-right">ECS / Special</th>
                <th className="py-2.5 px-3 text-right">Total Paid</th>
                <th className="py-2.5 px-3 text-right">Rem. POS / FC</th>
                <th className="py-2.5 px-3 text-right">Total / Full EMIs</th>
                <th className="py-2.5 px-3 text-right">1 EMI Short</th>
                <th className="py-2.5 px-3 text-right">2 EMI Short</th>
                <th className="py-2.5 px-3 text-right">3–5 EMI Short</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {shortfallCases.map((row) => (
                <tr
                  key={row.case_id}
                  onClick={() => navigate(`/cases?caseId=${row.case_id}`)}
                  className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                >
                  <td className="py-2 px-3 font-mono font-semibold text-[var(--brand-primary)] whitespace-nowrap">
                    {row.agreement_id}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="font-medium text-[var(--text-primary)]">{row.customer_name}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {row.city}
                      {row.owner_name ? ` · ${row.owner_name}` : ''}
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono whitespace-nowrap">{row.bucket}</td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                    {formatINR(row.emi_amount)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums font-medium whitespace-nowrap">
                    {formatINR(row.principal_outstanding)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                    {formatINR(row.bcc_pending)} / {formatINR(row.penal_pending)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                    {formatINR(row.approximate_foreclosure_amount)}
                  </td>
                  <td
                    className="py-2 px-3 text-right tabular-nums font-medium whitespace-nowrap"
                    style={{ color: 'var(--pay-dac)' }}
                  >
                    {formatINR(row.dac_paid)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-[11px]">
                    <span style={{ color: 'var(--pay-ecs)' }}>{formatINR(row.ecs_paid)}</span>
                    <span className="block" style={{ color: 'var(--pay-special)' }}>
                      {formatINR(row.special_paid)}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap text-[var(--text-primary)]">
                    {formatINR(row.total_paid_amount)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                    <span className="font-medium">{formatINR(row.remaining_pos)}</span>
                    <span className="block text-[10px] text-[var(--text-muted)]">
                      FC: {formatINR(row.remaining_foreclosure)}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                    <span className="font-semibold text-[var(--text-primary)]">{row.total_emis}</span>
                    <span className="block text-[10px] text-[var(--text-muted)]">
                      {row.full_emis_paid} / {row.required_emis} full
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold text-[var(--status-warn-fg)] whitespace-nowrap">
                    {row.emi_1_short !== '0.00' ? formatINR(row.emi_1_short) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                    {row.emi_2_short !== '0.00' ? formatINR(row.emi_2_short) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                    {[row.emi_3_short, row.emi_4_short, row.emi_5_short]
                      .filter((v) => v !== '0.00')
                      .map((v) => formatINR(v))
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
