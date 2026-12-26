import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRightLeft,
  BarChart3,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileBarChart2,
  FileSpreadsheet,
  Filter,
  History,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Table2,
  Wallet,
  X,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Drawer } from '../components/ui/Drawer';
import { KpiCard } from '../components/ui/KpiCard';
import { PieChartCard } from '../components/ui/PieChartCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { BankingPerformanceSection } from '../components/banking/BankingPerformanceSection';
import { ClientBucketRulesDrawer } from '../components/banking/ClientBucketRulesDrawer';
import { MonthlyTargetsDrawer } from '../components/banking/MonthlyTargetsDrawer';
import { FeedbackAnalyticsSection } from '../components/cases/FeedbackAnalyticsSection';
import { BucketCityMatrix } from '../components/dashboard/BucketCityMatrix';
import { MasterPivotSection } from '../components/dashboard/MasterPivotSection';
import { useAuth } from '../context/AuthContext';
import {
  ApiRequestError,
  apiRequest,
  downloadAuthenticatedFile,
  generateIdempotencyKey,
} from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  ClientRecord,
  DashboardSortBy,
  HierarchyAgreementRow,
  HierarchyBreakdownRow,
  IntelligenceInsight,
  ManagementDashboardResponse,
  ReconciliationSummary,
} from '../types/domain';

type DrillLevel = 'AUTO' | 'ASSIGNMENT' | 'BUCKET' | 'CITY' | 'EXECUTIVE' | 'PAYMENT_STATE' | 'AGREEMENTS';
type OverviewTab = 'summary' | 'pivot' | 'cities' | 'executives' | 'feedback' | 'hierarchy' | 'targets';

function getCurrentIstMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

function toPaise(val: string): bigint {
  const clean = (val || '0').trim();
  const neg = clean.startsWith('-');
  const unsigned = neg ? clean.slice(1) : clean;
  const [w, f = ''] = unsigned.split('.');
  const p = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  return neg ? -p : p;
}

function isAgreementRow(
  row: HierarchyBreakdownRow | HierarchyAgreementRow
): row is HierarchyAgreementRow {
  return 'agreement_id' in row;
}

export function ManagementOverviewPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { organization, selectedClientId } = useAuth();
  const { pushToast } = useToast();

  // Strict cascading URL-serialized filters
  const urlClientId = searchParams.get('client_id') ?? '';
  const effectiveClientId =
    urlClientId || (selectedClientId !== 'ALL' ? String(selectedClientId) : '');
  const assignmentState = (searchParams.get('assignment_state') ?? 'ALL').toUpperCase();
  const bucket = searchParams.get('bucket') ?? '';
  const city = searchParams.get('city') ?? '';
  const stateFilter = searchParams.get('state') ?? '';
  const caseStatus = searchParams.get('case_status') ?? '';
  // Executive filter ONLY applies when assignment_state === 'ASSIGNED'
  const executiveId = assignmentState === 'ASSIGNED' ? searchParams.get('executive_id') ?? '' : '';
  const paymentState = (searchParams.get('payment_state') ?? 'ALL').toUpperCase();
  const dateFrom = searchParams.get('date_from') ?? '';
  const dateTo = searchParams.get('date_to') ?? '';
  const drillLevel = (searchParams.get('drill_level') ?? 'AUTO').toUpperCase() as DrillLevel;
  const sortBy = (searchParams.get('sort_by') ?? 'pos_desc') as DashboardSortBy;
  const targetMonth = searchParams.get('target_month') ?? getCurrentIstMonth();
  const rawTab = (searchParams.get('tab') ?? 'summary').toLowerCase();
  const activeTab: OverviewTab =
    rawTab === 'pivot' ||
    rawTab === 'cities' ||
    rawTab === 'executives' ||
    rawTab === 'feedback' ||
    rawTab === 'hierarchy' ||
    rawTab === 'targets'
      ? rawTab
      : 'summary';

  const [dashboard, setDashboard] = useState<ManagementDashboardResponse | null>(null);
  const [insights, setInsights] = useState<IntelligenceInsight[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [insightsLoading, setInsightsLoading] = useState(true);
  const [exportingPivot, setExportingPivot] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Banking Rules & Monthly Targets Drawers
  const [targetsDrawerOpen, setTargetsDrawerOpen] = useState(false);
  const [bucketRulesDrawerOpen, setBucketRulesDrawerOpen] = useState(false);

  // Reconciliation check
  const [reconciling, setReconciling] = useState(false);
  const [reconcileDrawerOpen, setReconcileDrawerOpen] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<ReconciliationSummary | null>(null);

  // Expandable supporting agreement panels inside Intelligence cards
  const [expandedInsightIds, setExpandedInsightIds] = useState<Record<string, boolean>>({});
  const [expandedPipelineCities, setExpandedPipelineCities] = useState<Record<string, boolean>>({});

  // Accessible Chart / Table toggles for Section 20.5 charts
  const [chartViewMode, setChartViewMode] = useState<{
    workload: 'chart' | 'table';
    unpaidCity: 'chart' | 'table';
    bucketGap: 'chart' | 'table';
    ageing: 'chart' | 'table';
  }>({
    workload: 'chart',
    unpaidCity: 'chart',
    bucketGap: 'chart',
    ageing: 'chart',
  });

  const updateFilterParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v || v === 'ALL' || (k === 'drill_level' && v === 'AUTO')) {
          next.delete(k);
        } else {
          next.set(k, v);
        }
      }
      // Strict cascading rule: Executive filter must be cleared & hidden unless Assigned is selected
      const nextAssign = (next.get('assignment_state') ?? 'ALL').toUpperCase();
      if (nextAssign !== 'ASSIGNED') {
        next.delete('executive_id');
        if (next.get('drill_level') === 'EXECUTIVE') {
          next.delete('drill_level');
        }
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const resetAllFilters = useCallback(() => {
    setSearchParams(new URLSearchParams(), { replace: true });
  }, [setSearchParams]);

  const buildCaseRegisterLink = useCallback(
    (overrides?: Record<string, string | null>) => {
      const p = new URLSearchParams();
      if (effectiveClientId) p.set('client_id', effectiveClientId);
      if (assignmentState === 'ASSIGNED' || assignmentState === 'UNASSIGNED') {
        p.set('assignment_state', assignmentState);
      }
      if (bucket) p.set('bucket', bucket);
      if (city) p.set('city', city);
      if (stateFilter) p.set('state', stateFilter);
      if (caseStatus) p.set('case_status', caseStatus);
      if (assignmentState === 'ASSIGNED' && executiveId) p.set('owner_id', executiveId);
      if (
        paymentState === 'PAID' ||
        paymentState === 'UNPAID' ||
        paymentState === 'UNCLASSIFIED' ||
        paymentState === 'PENDING_UNKNOWN' ||
        paymentState === 'PARTIAL'
      ) {
        p.set('payment_state', paymentState);
      }
      if (overrides) {
        for (const [k, v] of Object.entries(overrides)) {
          if (!v) p.delete(k);
          else p.set(k, v);
        }
      }
      const qs = p.toString();
      return qs ? `/cases?${qs}` : '/cases';
    },
    [effectiveClientId, assignmentState, bucket, city, stateFilter, caseStatus, executiveId, paymentState]
  );

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams();
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (assignmentState !== 'ALL') q.set('assignment_state', assignmentState);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (stateFilter) q.set('state', stateFilter);
      if (caseStatus) q.set('case_status', caseStatus);
      if (assignmentState === 'ASSIGNED' && executiveId) q.set('executive_id', executiveId);
      if (paymentState !== 'ALL') q.set('payment_state', paymentState);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      if (drillLevel !== 'AUTO') q.set('drill_level', drillLevel);
      if (sortBy) q.set('sort_by', sortBy);
      if (targetMonth) q.set('target_month', targetMonth);

      const res = await apiRequest<ManagementDashboardResponse>(
        `/dashboard/management${q.toString() ? `?${q.toString()}` : ''}`
      );
      setDashboard(res.data);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Failed to load management dashboard.');
    } finally {
      setLoading(false);
    }
  }, [
    effectiveClientId,
    assignmentState,
    bucket,
    city,
    stateFilter,
    caseStatus,
    executiveId,
    paymentState,
    dateFrom,
    dateTo,
    drillLevel,
    sortBy,
    targetMonth,
  ]);

  const loadInsightsAndClients = useCallback(async () => {
    setInsightsLoading(true);
    try {
      const q = effectiveClientId ? `?client_id=${encodeURIComponent(effectiveClientId)}` : '';
      const [intRes, cliRes] = await Promise.all([
        apiRequest<{ insights: IntelligenceInsight[]; generated_at_utc: string }>(`/intelligence${q}`),
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
      ]);
      setInsights(Array.isArray(intRes.data?.insights) ? intRes.data.insights : []);
      setClients(cliRes.data);
    } catch {
      // Non-fatal; surfaced cleanly in intelligence panel if empty
    } finally {
      setInsightsLoading(false);
    }
  }, [effectiveClientId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    loadInsightsAndClients();
  }, [loadInsightsAndClients]);

  const handleRunReconcile = async () => {
    setReconciling(true);
    try {
      const res = await apiRequest<ReconciliationSummary>('/dashboard/reconcile', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: effectiveClientId ? { client_id: Number(effectiveClientId) } : {},
      });
      setReconcileResult(res.data);
      setReconcileDrawerOpen(true);
      pushToast({
        kind: res.data.is_reconciled ? 'success' : 'error',
        title: res.data.is_reconciled
          ? 'Portfolio & financial invariants reconciled'
          : 'Reconciliation found discrepancies',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: err instanceof ApiRequestError ? err.message : 'Reconciliation check failed.',
      });
    } finally {
      setReconciling(false);
    }
  };

  const handleExportPivotCsv = async () => {
    setExportingPivot(true);
    try {
      const q = new URLSearchParams();
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (assignmentState !== 'ALL') q.set('assignment_state', assignmentState);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (stateFilter) q.set('state', stateFilter);
      if (caseStatus) q.set('case_status', caseStatus);
      if (assignmentState === 'ASSIGNED' && executiveId) q.set('executive_id', executiveId);
      if (paymentState !== 'ALL') q.set('payment_state', paymentState);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);

      const reqId = await downloadAuthenticatedFile(
        `/exports/pivot-master.csv${q.toString() ? `?${q.toString()}` : ''}`,
        `mahavtaar_pivot_master_${targetMonth}.csv`
      );
      pushToast({
        kind: 'success',
        title: 'Pivot Master CSV downloaded',
        message: 'Plain-number Excel PivotTable dataset exported.',
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: err instanceof ApiRequestError ? err.message : 'Pivot CSV export failed.',
      });
    } finally {
      setExportingPivot(false);
    }
  };

  const handleExportMisWorkbook = async () => {
    setExportingXlsx(true);
    try {
      const q = new URLSearchParams();
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (assignmentState !== 'ALL') q.set('assignment_state', assignmentState);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (stateFilter) q.set('state', stateFilter);
      if (caseStatus) q.set('case_status', caseStatus);
      if (assignmentState === 'ASSIGNED' && executiveId) q.set('executive_id', executiveId);
      if (paymentState !== 'ALL') q.set('payment_state', paymentState);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      if (targetMonth) q.set('target_month', targetMonth);

      const reqId = await downloadAuthenticatedFile(
        `/exports/mis-workbook.xlsx${q.toString() ? `?${q.toString()}` : ''}`,
        `mahavtaar_mis_workbook_${targetMonth}.xlsx`
      );
      pushToast({
        kind: 'success',
        title: 'Multi-sheet Excel MIS workbook downloaded',
        message: '5 worksheets exported (Summary, City, Executive Scorecard, Feedback Categories, Master Data).',
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: err instanceof ApiRequestError ? err.message : 'Excel workbook export failed.',
      });
    } finally {
      setExportingXlsx(false);
    }
  };

  const kpis = dashboard?.kpis;
  const activeReconciliation = reconcileResult ?? dashboard?.reconciliation ?? null;

  const hasActiveFilters = Boolean(
    urlClientId ||
      assignmentState !== 'ALL' ||
      bucket ||
      city ||
      stateFilter ||
      caseStatus ||
      executiveId ||
      paymentState !== 'ALL' ||
      dateFrom ||
      dateTo ||
      drillLevel !== 'AUTO' ||
      sortBy !== 'pos_desc'
  );

  // Drill-down breadcrumbs representing the strict hierarchy path
  const hierarchyBreadcrumbs = useMemo(() => {
    const items: Array<{ label: string; onClick: () => void; current?: boolean }> = [
      {
        label: 'Portfolio Overview',
        onClick: () =>
          updateFilterParams({
            assignment_state: null,
            bucket: null,
            city: null,
            executive_id: null,
            payment_state: null,
            drill_level: 'ASSIGNMENT',
          }),
      },
    ];
    if (assignmentState !== 'ALL') {
      items.push({
        label: assignmentState === 'ASSIGNED' ? 'Assigned' : 'Unassigned',
        onClick: () =>
          updateFilterParams({
            bucket: null,
            city: null,
            executive_id: null,
            payment_state: null,
            drill_level: 'BUCKET',
          }),
      });
    }
    if (bucket) {
      items.push({
        label: `Bucket: ${bucket}`,
        onClick: () =>
          updateFilterParams({
            city: null,
            executive_id: null,
            payment_state: null,
            drill_level: 'CITY',
          }),
      });
    }
    if (city) {
      items.push({
        label: `City: ${city}`,
        onClick: () =>
          updateFilterParams({
            executive_id: null,
            payment_state: null,
            drill_level: assignmentState === 'ASSIGNED' ? 'EXECUTIVE' : 'PAYMENT_STATE',
          }),
      });
    }
    if (assignmentState === 'ASSIGNED' && executiveId) {
      const exec = dashboard?.facets.executives.find((e) => String(e.id) === executiveId);
      items.push({
        label: exec ? `${exec.full_name} (${exec.employee_code})` : `Executive #${executiveId}`,
        onClick: () =>
          updateFilterParams({
            payment_state: null,
            drill_level: 'PAYMENT_STATE',
          }),
      });
    }
    if (paymentState !== 'ALL') {
      items.push({
        label:
          paymentState === 'PAID'
            ? 'Paid (Confirmed Settled)'
            : paymentState === 'UNPAID'
              ? 'Unpaid'
              : paymentState === 'PARTIAL'
                ? 'Has Partial Payment'
                : 'Unclassified / Exceptions',
        onClick: () => updateFilterParams({ drill_level: 'AGREEMENTS' }),
      });
    }
    if (items.length > 0) {
      items[items.length - 1].current = true;
    }
    return items;
  }, [assignmentState, bucket, city, executiveId, paymentState, dashboard?.facets.executives, updateFilterParams]);

  const handleDrillRow = (row: HierarchyBreakdownRow) => {
    const lvl = dashboard?.hierarchy.level;
    if (lvl === 'ASSIGNMENT') {
      updateFilterParams({
        assignment_state: row.dim_key,
        drill_level: 'BUCKET',
      });
    } else if (lvl === 'BUCKET') {
      updateFilterParams({
        bucket: row.dim_key,
        drill_level: 'CITY',
      });
    } else if (lvl === 'CITY') {
      updateFilterParams({
        city: row.dim_key,
        drill_level: assignmentState === 'ASSIGNED' ? 'EXECUTIVE' : 'PAYMENT_STATE',
      });
    } else if (lvl === 'EXECUTIVE') {
      updateFilterParams({
        assignment_state: 'ASSIGNED',
        executive_id: row.dim_key,
        drill_level: 'PAYMENT_STATE',
      });
    } else if (lvl === 'PAYMENT_STATE') {
      updateFilterParams({
        payment_state: row.dim_key,
        drill_level: 'AGREEMENTS',
      });
    }
  };

  const maxBreakdownPos = useMemo(() => {
    const rows = dashboard?.hierarchy.rows ?? [];
    if (rows.length === 0) return 1;
    let maxVal = 1;
    for (const r of rows) {
      const p = Number(toPaise(isAgreementRow(r) ? r.principal_outstanding : r.total_pos));
      if (p > maxVal) maxVal = p;
    }
    return maxVal;
  }, [dashboard?.hierarchy.rows]);

  const selectedExecutiveName = useMemo(() => {
    if (!executiveId) return '';
    return dashboard?.facets.executives.find((e) => String(e.id) === executiveId)?.full_name ?? '';
  }, [executiveId, dashboard?.facets.executives]);

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
              Management Dashboard &amp; Intelligence
            </h1>
            {activeReconciliation && (
              <button
                type="button"
                onClick={() => {
                  setReconcileResult(activeReconciliation);
                  setReconcileDrawerOpen(true);
                }}
                className="focus-ring cursor-pointer rounded-[6px]"
                title="View portfolio and financial reconciliation checks"
              >
                <StatusBadge status={activeReconciliation.is_reconciled ? 'ACTIVE' : 'RESTRICTED'} />
              </button>
            )}
          </div>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {organization?.name} · Unique-case POS accounting · DAC, ECS &amp; SPECIAL tracked
            separately
            {dashboard?.generated_at_utc
              ? ` · Updated ${formatISTDateTime(dashboard.generated_at_utc)} IST`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/ownership-ledger')}
            iconLeft={<History className="w-3.5 h-3.5" />}
          >
            Ownership Ledger
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportPivotCsv}
            loading={exportingPivot}
            iconLeft={<Download className="w-3.5 h-3.5" />}
          >
            Export Pivot Master CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportMisWorkbook}
            loading={exportingXlsx}
            iconLeft={<FileSpreadsheet className="w-3.5 h-3.5" />}
          >
            Export Excel (.xlsx)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRunReconcile}
            loading={reconciling}
            iconLeft={<ShieldCheck className="w-3.5 h-3.5" />}
          >
            Reconcile Check
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              loadDashboard();
              loadInsightsAndClients();
            }}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/reports')}
            iconLeft={<FileBarChart2 className="w-3.5 h-3.5" />}
          >
            29 Reports
          </Button>
        </div>
      </div>

      {/* Portfolio Headline Bar (4 Key Metrics) + 4 Interactive SVG Donut Charts */}
      <section aria-label="Portfolio summary and distribution visuals" className="flex flex-col gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Total Portfolio Cases"
            value={formatCount(kpis?.total_cases ?? 0)}
            secondaryValue={`${formatCount(kpis?.assigned_cases ?? 0)} Assigned · ${formatCount(kpis?.unassigned_cases ?? 0)} Unassigned`}
            definitionTooltip="Unique canonical cases matching current dashboard filters (Paid + Unpaid + Unclassified)."
            icon={<Briefcase className="w-4 h-4" />}
            loading={loading}
            error={error}
            onRetry={loadDashboard}
            onClick={() => navigate(buildCaseRegisterLink())}
          />
          <KpiCard
            label="Total Portfolio POS"
            value={formatINRCompact(kpis?.total_pos ?? '0.00')}
            exactValueTooltip={formatINR(kpis?.total_pos ?? '0.00')}
            secondaryValue={`Assigned ${formatINRCompact(kpis?.assigned_pos ?? '0.00')} · Pool ${formatINRCompact(kpis?.unassigned_pos ?? '0.00')}`}
            definitionTooltip="Principal Outstanding summed strictly over unique cases, never payment joins."
            icon={<Wallet className="w-4 h-4" />}
            loading={loading}
            error={error}
            onRetry={loadDashboard}
            onClick={() => navigate(buildCaseRegisterLink())}
          />
          <KpiCard
            label="Settled Cases & Collections"
            value={`${formatCount(kpis?.paid_cases ?? 0)} Paid`}
            exactValueTooltip={kpis ? `Paid POS ${formatINR(kpis.paid_pos)} · DAC ${formatINR(kpis.total_dac_collection)} · ECS ${formatINR(kpis.total_ecs_collection)} · SPECIAL ${formatINR(kpis.total_special_collection)}` : undefined}
            secondaryValue={
              kpis
                ? `DAC ${formatINRCompact(kpis.total_dac_collection)} · ECS ${formatINRCompact(kpis.total_ecs_collection)} · SPL ${formatINRCompact(kpis.total_special_collection)}`
                : 'DAC · ECS · SPECIAL tracked separately'
            }
            definitionTooltip="Management-confirmed settled cases and strictly separated verified Paid DAC, ECS, and SPECIAL collections."
            icon={<CheckCircle2 className="w-4 h-4" />}
            loading={loading}
            onClick={() => navigate(buildCaseRegisterLink({ payment_state: 'PAID' }))}
          />
          <KpiCard
            label="Pending Action Queues"
            value={formatCount(
              (kpis?.pending_settlement_review_cases ?? 0) +
                (kpis?.release_requests_count ?? 0) +
                (kpis?.ready_to_assign_cases ?? 0)
            )}
            secondaryValue={`${formatCount(kpis?.release_requests_count ?? 0)} Releases · ${formatCount(kpis?.ready_to_assign_cases ?? 0)} Ready · ${formatCount(kpis?.pending_settlement_review_cases ?? 0)} Settlements`}
            definitionTooltip="Open operational queues across Release Requests, Ready-to-Assign Pool, and Settlement Review."
            icon={<Clock className="w-4 h-4" />}
            loading={loading}
            onClick={() => navigate('/releases')}
          />
        </div>

        {/* 4 Interactive SVG Donut Charts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <PieChartCard
            title="Assignment Coverage Split"
            subtitle="Active ownership vs Ready-to-Assign Pool vs Unassigned"
            centerLabel="Total Cases"
            centerValue={formatCount(kpis?.total_cases ?? 0)}
            slices={[
              {
                key: 'ASSIGNED',
                label: 'Assigned to Staff',
                value: kpis?.assigned_cases ?? 0,
                amountInr: kpis?.assigned_pos ?? '0.00',
                color: 'var(--brand-primary)',
                sublabel: 'Active ownership interval',
              },
              {
                key: 'READY_POOL',
                label: 'Ready-to-Assign Pool',
                value: kpis?.ready_to_assign_cases ?? 0,
                amountInr: kpis?.ready_to_assign_pos ?? '0.00',
                color: '#079BD2',
                sublabel: 'Released & ready for distribution',
              },
              {
                key: 'UNASSIGNED_RAW',
                label: 'Unassigned (Fresh / Hold)',
                value: Math.max(0, (kpis?.unassigned_cases ?? 0) - (kpis?.ready_to_assign_cases ?? 0)),
                color: '#F59E0B',
                sublabel: 'Awaiting initial allocation',
              },
            ]}
            onSliceClick={(slice) => {
              if (slice.key === 'READY_POOL') navigate('/releases?tab=ready');
              else if (slice.key === 'ASSIGNED') navigate(buildCaseRegisterLink({ assignment_state: 'ASSIGNED' }));
              else navigate(buildCaseRegisterLink({ assignment_state: 'UNASSIGNED' }));
            }}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Staff active: {(dashboard?.team_performance ?? []).filter((e) => e.is_assigned).length} of{' '}
                  {dashboard?.team_performance.length ?? 0}
                </span>
                <button
                  type="button"
                  onClick={() => updateFilterParams({ tab: 'executives' })}
                  className="text-[var(--brand-primary)] hover:underline cursor-pointer font-medium"
                >
                  View executive coverage →
                </button>
              </div>
            }
          />

          <PieChartCard
            title="Portfolio Settlement Split"
            subtitle="Paid (Confirmed Settled) vs Unpaid Active vs Exceptions"
            centerLabel="Unpaid Active"
            centerValue={formatCount(kpis?.unpaid_cases ?? 0)}
            slices={[
              {
                key: 'PAID',
                label: 'Paid (Confirmed Settled)',
                value: kpis?.paid_cases ?? 0,
                amountInr: kpis?.paid_pos ?? '0.00',
                color: '#39A94A',
                sublabel: 'Management-confirmed settled only',
              },
              {
                key: 'UNPAID',
                label: 'Unpaid Active',
                value: kpis?.unpaid_cases ?? 0,
                amountInr: kpis?.unpaid_pos ?? '0.00',
                color: '#E52B35',
                sublabel: `${formatCount(kpis?.partial_payment_cases ?? 0)} partial-paid included`,
              },
              {
                key: 'UNCLASSIFIED',
                label: 'Unclassified / Restricted',
                value: kpis?.unclassified_cases ?? 0,
                amountInr: kpis?.unclassified_pos ?? '0.00',
                color: '#85258F',
                sublabel: 'Pending review / attribution / hold',
              },
            ]}
            onSliceClick={(slice) =>
              navigate(buildCaseRegisterLink({ payment_state: slice.key }))
            }
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Partial paid: {formatCount(kpis?.partial_payment_cases ?? 0)} (
                  {formatINRCompact(kpis?.partial_payment_pos ?? '0.00')})
                </span>
                <button
                  type="button"
                  onClick={() => navigate(buildCaseRegisterLink({ payment_state: 'PARTIAL' }))}
                  className="text-[var(--brand-primary)] hover:underline cursor-pointer font-medium"
                >
                  Open partial-paid cases →
                </button>
              </div>
            }
          />

          <PieChartCard
            title="Verified Collection Channels (DAC / ECS / SPECIAL)"
            subtitle="Strictly separated verified Paid receipts — never combined across rules"
            valueFormat="inr"
            centerLabel="Channel Mix"
            slices={[
              {
                key: 'DAC',
                label: 'DAC Verified Paid',
                value: Number(kpis?.total_dac_collection ?? 0),
                amountInr: kpis?.total_dac_collection ?? '0.00',
                color: 'var(--pay-dac)',
                sublabel: `${formatCount(kpis?.dac_paid_count ?? 0)} receipt(s) · post-reassign ${formatINRCompact(kpis?.post_reassign_dac_collection ?? '0.00')}`,
              },
              {
                key: 'ECS',
                label: 'ECS Verified Paid',
                value: Number(kpis?.total_ecs_collection ?? 0),
                amountInr: kpis?.total_ecs_collection ?? '0.00',
                color: 'var(--pay-ecs)',
                sublabel: `${formatCount(kpis?.ecs_paid_count ?? 0)} receipt(s)`,
              },
              {
                key: 'SPECIAL',
                label: 'SPECIAL Verified Paid',
                value: Number(kpis?.total_special_collection ?? 0),
                amountInr: kpis?.total_special_collection ?? '0.00',
                color: 'var(--pay-special)',
                sublabel: `${formatCount(kpis?.special_paid_count ?? 0)} receipt(s)`,
              },
            ]}
            onSliceClick={(slice) => navigate(`/payments?tab=PAID&type=${slice.key}`)}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Pending payment decisions: {formatCount(kpis?.pending_payment_decisions_count ?? 0)}
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/payments')}
                  className="text-[var(--brand-primary)] hover:underline cursor-pointer font-medium"
                >
                  Open Payments Hub →
                </button>
              </div>
            }
          />

          <PieChartCard
            title="Calling & Reachability Mix"
            subtitle="Live telecalling contact outcomes across current portfolio scope"
            centerLabel="Called Cases"
            centerValue={formatCount(dashboard?.feedback_analytics?.called_cases ?? 0)}
            slices={(() => {
              const fa = dashboard?.feedback_analytics;
              if (!fa) return [];
              const otherContacted = Math.max(
                0,
                fa.called_cases - fa.ptp_pipeline_cases - fa.unreachable_cases
              );
              return [
                {
                  key: 'PTP',
                  label: 'PTP / Promise Pipeline',
                  value: fa.ptp_pipeline_cases,
                  amountInr: fa.ptp_pipeline_pos,
                  color: '#3730A3',
                  sublabel: 'Active follow-ups & promises',
                },
                {
                  key: 'RNR',
                  label: 'RNR / Non-Contactable',
                  value: fa.unreachable_cases,
                  amountInr: fa.unreachable_pos,
                  color: '#F7941D',
                  sublabel: `${formatCount(fa.ref_verified_on_unreachable)} ref-verified`,
                },
                {
                  key: 'OTHER',
                  label: 'Other Contacted (Paid/Refuse/Hold)',
                  value: otherContacted,
                  color: '#18B8D0',
                  sublabel: `${formatCount(fa.paid_tagged_cases)} paid-tagged · ${formatCount(fa.hold_cases)} hold`,
                },
                {
                  key: 'NEVER',
                  label: 'Never Called',
                  value: fa.never_called_cases,
                  amountInr: fa.never_called_pos,
                  color: '#94A3B8',
                  sublabel: 'Zero calling activity logged',
                },
              ];
            })()}
            onSliceClick={(slice) => {
              if (slice.key === 'NEVER') {
                navigate(buildCaseRegisterLink({ feedback_filter: 'NEVER_CALLED' }));
              } else {
                updateFilterParams({ tab: 'feedback' });
              }
            }}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  All-3 unreachable: {formatCount(dashboard?.feedback_analytics?.all_3_unreachable_cases ?? 0)}
                </span>
                <button
                  type="button"
                  onClick={() => updateFilterParams({ tab: 'feedback' })}
                  className="text-[var(--brand-primary)] hover:underline cursor-pointer font-medium"
                >
                  Open Feedback Analytics →
                </button>
              </div>
            }
          />
        </div>

        {/* Compact Action Queues Ribbon */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-4 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px]">
          <span className="font-semibold text-[var(--text-primary)]">Quick Queues:</span>
          <button
            type="button"
            onClick={() => navigate(buildCaseRegisterLink({ settlement_status: 'PENDING_CONFIRMATION' }))}
            className="focus-ring text-[var(--text-secondary)] hover:text-[var(--brand-primary)] cursor-pointer tabular-nums"
          >
            Settlement Review: <strong>{formatCount(kpis?.pending_settlement_review_cases ?? 0)}</strong>
          </button>
          <button
            type="button"
            onClick={() => navigate('/releases?tab=ready')}
            className="focus-ring text-[var(--text-secondary)] hover:text-[var(--brand-primary)] cursor-pointer tabular-nums"
          >
            Ready Pool: <strong>{formatCount(kpis?.ready_to_assign_cases ?? 0)}</strong> (
            {formatINRCompact(kpis?.ready_to_assign_pos ?? '0.00')})
          </button>
          <button
            type="button"
            onClick={() => navigate('/releases')}
            className="focus-ring text-[var(--text-secondary)] hover:text-[var(--brand-primary)] cursor-pointer tabular-nums"
          >
            Release Requests: <strong>{formatCount(kpis?.release_requests_count ?? 0)}</strong>
          </button>
          <button
            type="button"
            onClick={() => navigate('/releases?tab=no_work')}
            className="focus-ring text-[var(--text-secondary)] hover:text-[var(--brand-primary)] cursor-pointer tabular-nums"
          >
            NO/NC Paid Audit →
          </button>
          <button
            type="button"
            onClick={() => navigate('/reassign-paid-cases')}
            className="focus-ring text-[var(--text-secondary)] hover:text-[var(--brand-primary)] cursor-pointer tabular-nums"
          >
            Reassigned Paid: <strong>{formatCount(kpis?.reassigned_paid_cases ?? 0)}</strong>
          </button>
        </div>
      </section>

      {/* Section 16.2: Strict Cascading Filter Strip */}
      <section
        aria-label="Cascading portfolio filters"
        className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
            <Filter className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            <span>Cascading Hierarchy Filters</span>
            <span className="text-[12px] font-normal text-[var(--text-muted)]">
              1. Assigned / Unassigned → 2. Bucket → 3. City
              {assignmentState === 'ASSIGNED' ? ' → 4. Executive' : ' (select Assigned for Executive)'}
            </span>
          </div>
          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={resetAllFilters}
              iconLeft={<X className="w-3.5 h-3.5" />}
            >
              Reset Filters
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5 items-end">
          {/* Client Filter */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Client</span>
            <select
              aria-label="Filter by client"
              value={urlClientId}
              onChange={(e) => updateFilterParams({ client_id: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="">
                {selectedClientId !== 'ALL' ? 'Header Client Scope' : 'All Authorized Clients'}
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          {/* Step 1: Assigned / Unassigned */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">1. Assignment State</span>
            <select
              aria-label="Filter by assignment state"
              value={assignmentState}
              onChange={(e) =>
                updateFilterParams({
                  assignment_state: e.target.value === 'ALL' ? null : e.target.value,
                  executive_id: null,
                })
              }
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="ALL">All (Assigned &amp; Unassigned)</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="UNASSIGNED">Unassigned</option>
            </select>
          </label>

          {/* Step 2: Bucket */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">2. Bucket</span>
            <select
              aria-label="Filter by bucket"
              value={bucket}
              onChange={(e) => updateFilterParams({ bucket: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="">All Buckets</option>
              {(dashboard?.facets.buckets ?? []).map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>

          {/* Step 3: City */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">3. City</span>
            <select
              aria-label="Filter by city"
              value={city}
              onChange={(e) => updateFilterParams({ city: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="">All Cities</option>
              {(dashboard?.facets.cities ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          {/* Step 3b: Geo State */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Geo State</span>
            <select
              aria-label="Filter by geo state"
              value={stateFilter}
              onChange={(e) => updateFilterParams({ state: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="">All States</option>
              {(dashboard?.facets.states ?? []).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>

          {/* Step 4: Executive — STRICTLY HIDDEN unless Assigned is selected */}
          {assignmentState === 'ASSIGNED' && dashboard?.facets.executive_selector_visible !== false && (
            <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
              <span className="font-medium">4. Executive</span>
              <select
                aria-label="Filter by executive"
                value={executiveId}
                onChange={(e) => updateFilterParams({ executive_id: e.target.value || null })}
                className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
              >
                <option value="">All Assigned Executives</option>
                {(dashboard?.facets.executives ?? []).map((exec) => (
                  <option key={exec.id} value={exec.id}>
                    {exec.full_name} ({exec.employee_code})
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Case Status */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Case Status</span>
            <select
              aria-label="Filter by case status"
              value={caseStatus}
              onChange={(e) => updateFilterParams({ case_status: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="">All Case Statuses</option>
              <option value="UNASSIGNED">Unassigned</option>
              <option value="ACTIVE">Active</option>
              <option value="RELEASE_REQUESTED">Release Requested</option>
              <option value="READY_TO_ASSIGN">Ready to Assign</option>
              <option value="ALREADY_PAID">Already Paid</option>
              <option value="RESTRICTED">Restricted / Hold</option>
            </select>
          </label>

          {/* Payment State */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Payment State</span>
            <select
              aria-label="Filter by payment state"
              value={paymentState}
              onChange={(e) =>
                updateFilterParams({
                  payment_state: e.target.value === 'ALL' ? null : e.target.value,
                })
              }
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              <option value="ALL">All Payment States</option>
              <option value="PAID">Paid (Confirmed Settled)</option>
              <option value="UNPAID">Unpaid</option>
              <option value="UNCLASSIFIED">Unclassified / Exceptions</option>
              <option value="PARTIAL">Has Partial Payment</option>
            </select>
          </label>

          {/* Date From / Date To */}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Payment Date From</span>
            <input
              type="date"
              aria-label="Payment date from"
              value={dateFrom}
              onChange={(e) => updateFilterParams({ date_from: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            />
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-medium">Payment Date To</span>
            <input
              type="date"
              aria-label="Payment date to"
              value={dateTo}
              onChange={(e) => updateFilterParams({ date_to: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            />
          </label>
        </div>

        {/* Active filter summary line (clean inline text) */}
        {hasActiveFilters && (
          <div className="text-[12px] text-[var(--text-secondary)] flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-default)]">
            <span className="text-[var(--text-muted)]">Scope:</span>
            {assignmentState !== 'ALL' && <span>Assignment = {assignmentState}</span>}
            {bucket && <span>· Bucket = {bucket}</span>}
            {city && <span>· City = {city}</span>}
            {stateFilter && <span>· State = {stateFilter}</span>}
            {caseStatus && <span>· Status = {caseStatus}</span>}
            {selectedExecutiveName && <span>· Executive = {selectedExecutiveName}</span>}
            {paymentState !== 'ALL' && <span>· Payment = {paymentState}</span>}
            {(dateFrom || dateTo) && (
              <span>
                · Window = {dateFrom || 'Start'} to {dateTo || 'Today'}
              </span>
            )}
          </div>
        )}
      </section>

      {/* 6-Tab Workspace Navigation (Eliminates vertical sprawl across Overview) */}
      <nav
        aria-label="Overview workspace sections"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--border-default)] pb-2"
      >
        {[
          { key: 'summary' as OverviewTab, label: 'Summary & Bucket Matrix' },
          { key: 'pivot' as OverviewTab, label: 'Master Pivot & Small Rules' },
          {
            key: 'cities' as OverviewTab,
            label: `Cities & POS/EMI Ranges (${dashboard?.city_performance.length ?? 0})`,
          },
          {
            key: 'executives' as OverviewTab,
            label: `Executives Coverage (${dashboard?.team_performance.length ?? 0})`,
          },
          {
            key: 'feedback' as OverviewTab,
            label: `Feedback Categories (${formatCount(dashboard?.feedback_analytics?.called_cases ?? 0)})`,
          },
          { key: 'hierarchy' as OverviewTab, label: 'Hierarchy Drill-Down' },
          { key: 'targets' as OverviewTab, label: 'Targets, Shortfalls & Charts' },
        ].map((tabItem) => (
          <button
            key={tabItem.key}
            type="button"
            onClick={() =>
              updateFilterParams({ tab: tabItem.key === 'summary' ? null : tabItem.key })
            }
            className={`focus-ring px-3.5 py-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === tabItem.key
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </nav>

      {/* TAB 1b: Master Pivot Matrix & Small Case Rules */}
      {activeTab === 'pivot' && (
        <MasterPivotSection
          clientId={effectiveClientId}
          bucket={bucket}
          onDrillCases={(params) => navigate(buildCaseRegisterLink(params))}
        />
      )}

      {/* TAB 1: Summary, Bucket Matrix & Intelligence */}
      {activeTab === 'summary' && (
        <div className="flex flex-col gap-5">
          <BucketCityMatrix
            rows={dashboard?.bucket_matrix ?? []}
            loading={loading}
            onDrillCases={(params) => navigate(buildCaseRegisterLink(params))}
            onAllocateUnpaid={({ bucket: b, city: c }) => {
              const qp = new URLSearchParams();
              if (effectiveClientId) qp.set('client_id', effectiveClientId);
              qp.set('assignment_state', 'UNASSIGNED');
              qp.set('exclude_paid', '1');
              qp.set('bucket', b);
              if (c) qp.set('city', c);
              if (stateFilter) qp.set('state', stateFilter);
              navigate(`/allocation?${qp.toString()}`);
            }}
            onOpenReadyPool={() => navigate('/releases?tab=ready')}
          />

          {/* City × Executive × Unassigned Pipeline & Call-Switch Attribution */}
          <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  City × Executive × Unassigned Pipeline &amp; Call-Switch Attribution
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                  Per-city breakdown of executive portfolios, unassigned/ready pool, first-call ownership, and switched calls (prior feedback always preserved).
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/allocation')}
              >
                Allocate Unassigned
              </Button>
            </div>

            {loading ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-[6px] bg-[var(--bg-subtle)]" />
                ))}
              </div>
            ) : !dashboard?.city_pipeline || dashboard.city_pipeline.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-[var(--text-muted)]">
                No city pipeline rows match the active filters.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {dashboard.city_pipeline.map((cp) => {
                  const isExpanded = Boolean(expandedPipelineCities[cp.city]);
                  return (
                    <div
                      key={cp.city}
                      className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] overflow-hidden"
                    >
                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPipelineCities((prev) => ({
                              ...prev,
                              [cp.city]: !prev[cp.city],
                            }))
                          }
                          className="focus-ring flex items-center gap-2 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                          <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                            {cp.city}
                          </span>
                          <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                            {formatCount(cp.total_cases)} total · {formatINRCompact(cp.total_pos)}
                          </span>
                        </button>

                        <div className="flex flex-wrap items-center gap-3 text-[12px] tabular-nums">
                          <span>
                            Assigned: <strong className="text-[var(--text-primary)]">{formatCount(cp.assigned_cases)}</strong> ({formatINRCompact(cp.assigned_pos)})
                          </span>
                          <span className="text-[var(--status-warn-fg)]">
                            Unassigned: <strong>{formatCount(cp.unassigned_cases)}</strong> ({formatINRCompact(cp.unassigned_pos)})
                          </span>
                          {cp.ready_pool_cases > 0 && (
                            <span className="text-[var(--brand-primary)]">
                              Ready Pool: <strong>{formatCount(cp.ready_pool_cases)}</strong>
                            </span>
                          )}
                          {cp.switched_call_cases > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[var(--status-violet-bg)] text-[var(--status-violet-fg)] text-[11px] font-medium">
                              <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                              {formatCount(cp.switched_call_cases)} switched
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              navigate(buildCaseRegisterLink({ city: cp.city, assignment_state: 'UNASSIGNED' }))
                            }
                            className="focus-ring text-[11.5px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                          >
                            Pool Cases →
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[var(--border-default)] bg-[var(--bg-surface)] overflow-x-auto">
                          {cp.executives.length === 0 ? (
                            <div className="px-4 py-3 text-[12px] text-[var(--text-muted)]">
                              All cases in {cp.city} are currently unassigned.
                            </div>
                          ) : (
                            <table className="w-full text-left border-collapse text-[12.5px]">
                              <thead>
                                <tr className="border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)] bg-[var(--bg-subtle)]/50">
                                  <th className="py-2 px-3.5">Owner</th>
                                  <th className="py-2 px-3 text-right">Assigned Cases</th>
                                  <th className="py-2 px-3 text-right">Assigned POS</th>
                                  <th className="py-2 px-3 text-right">First-Call Ownership</th>
                                  <th className="py-2 px-3.5 text-right">Switched Calls (Prior Kept)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[var(--border-default)]">
                                {cp.executives.map((ex) => (
                                  <tr
                                    key={`${cp.city}-${ex.user_id}`}
                                    onClick={() =>
                                      navigate(
                                        buildCaseRegisterLink({
                                          city: cp.city,
                                          assignment_state: 'ASSIGNED',
                                          owner_id: String(ex.user_id),
                                        })
                                      )
                                    }
                                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                                  >
                                    <td className="py-2 px-3.5 font-medium text-[var(--text-primary)]">
                                      {ex.full_name}{' '}
                                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                                        ({ex.employee_code})
                                      </span>
                                      {ex.role === 'MANAGEMENT' && (
                                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--brand-tint)] text-[var(--brand-primary)] text-[10px] font-semibold">
                                          [Mgmt]
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums font-medium">
                                      {formatCount(ex.case_count)}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums">
                                      {formatINR(ex.pos)}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums text-[var(--status-ok-fg)]">
                                      {formatCount(ex.first_call_cases)}
                                    </td>
                                    <td className="py-2 px-3.5 text-right tabular-nums text-[var(--status-violet-fg)]">
                                      {formatCount(ex.switched_call_cases)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Intelligence & Analytics Feed */}
          <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                  Intelligence &amp; Analytics Feed
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                  Computed strictly from live records. Advisory cards never auto-reassign.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => navigate('/ownership-ledger')}>
                  Ownership Ledger
                </Button>
                <Button variant="secondary" size="sm" onClick={() => navigate('/reports')}>
                  All 29 Reports
                </Button>
              </div>
            </div>

            {insightsLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-28 rounded-[6px] bg-[var(--bg-subtle)]" />
                ))}
              </div>
            ) : insights.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                No intelligence alerts in the current scope.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {insights.map((insight) => {
                  const expanded = Boolean(expandedInsightIds[insight.id]);
                  return (
                    <article
                      key={insight.id}
                      className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge status={insight.category} />
                        <span className="text-[13px] font-semibold tabular-nums text-[var(--text-primary)]">
                          {insight.headline_metric}
                        </span>
                      </div>

                      <h3 className="text-[13px] font-semibold text-[var(--text-primary)] m-0">
                        {insight.title}
                      </h3>

                      <p className="text-[12px] text-[var(--text-secondary)] m-0 leading-relaxed">
                        {insight.summary}
                      </p>

                      <p className="text-[11px] text-[var(--text-muted)] m-0">
                        Basis: {insight.methodology_note}
                      </p>

                      {insight.suggested_action_note && (
                        <div className="text-[11px] px-2.5 py-1.5 rounded-[6px] bg-[var(--status-violet-bg)] text-[var(--status-violet-fg)]">
                          {insight.suggested_action_note}
                        </div>
                      )}

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-default)]">
                        {insight.supporting_cases.length > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedInsightIds((prev) => ({
                                ...prev,
                                [insight.id]: !prev[insight.id],
                              }))
                            }
                            className="focus-ring inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            Supporting ({formatCount(insight.supporting_count)})
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            POS: {formatINRCompact(insight.supporting_pos)}
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => navigate(insight.drill_to.route)}
                          className="focus-ring inline-flex items-center gap-1 text-[12px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                        >
                          {insight.drill_to.label}
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>

                      {expanded && insight.supporting_cases.length > 0 && (
                        <div className="mt-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] divide-y divide-[var(--border-default)] max-h-[210px] overflow-y-auto">
                          {insight.supporting_cases.map((sc) => (
                            <button
                              key={`${insight.id}-${sc.case_id}`}
                              type="button"
                              onClick={() => navigate(`/cases?caseId=${sc.case_id}`)}
                              className="w-full text-left px-2.5 py-2 hover:bg-[var(--bg-subtle)] cursor-pointer flex items-center justify-between gap-2 text-[12px]"
                            >
                              <div className="min-w-0">
                                <div className="font-mono font-medium text-[var(--brand-primary)] truncate">
                                  {sc.agreement_id}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] truncate">
                                  {sc.customer_name} · {sc.city} · {sc.bucket}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="tabular-nums font-medium text-[var(--text-primary)]">
                                  {formatINRCompact(sc.principal_outstanding)}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)]">
                                  {sc.metric_detail}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Cities & Expandable POS/EMI Ranges */}
      {activeTab === 'cities' && (
        <BankingPerformanceSection
          activeSection="cities"
          loading={loading}
          summary={dashboard?.banking_summary}
          activeTargets={dashboard?.active_targets}
          cityPerformance={dashboard?.city_performance}
          teamPerformance={dashboard?.team_performance}
          bucketPerformance={dashboard?.bucket_performance}
          shortfallCases={dashboard?.shortfall_cases}
          targetMonth={targetMonth}
          onTargetMonthChange={(m) => updateFilterParams({ target_month: m || null })}
          onOpenTargets={() => setTargetsDrawerOpen(true)}
          onOpenBucketRules={() => setBucketRulesDrawerOpen(true)}
          onSelectCity={(selectedCity) =>
            updateFilterParams({ city: city === selectedCity ? null : selectedCity })
          }
          onSelectBucket={(selectedBucket) =>
            updateFilterParams({ bucket: bucket === selectedBucket ? null : selectedBucket })
          }
          onExportXlsx={handleExportMisWorkbook}
          exportingXlsx={exportingXlsx}
        />
      )}

      {/* TAB 3: All Executives Coverage (0-Case Included) */}
      {activeTab === 'executives' && (
        <BankingPerformanceSection
          activeSection="executives"
          loading={loading}
          summary={dashboard?.banking_summary}
          activeTargets={dashboard?.active_targets}
          cityPerformance={dashboard?.city_performance}
          teamPerformance={dashboard?.team_performance}
          bucketPerformance={dashboard?.bucket_performance}
          shortfallCases={dashboard?.shortfall_cases}
          targetMonth={targetMonth}
          onTargetMonthChange={(m) => updateFilterParams({ target_month: m || null })}
          onOpenTargets={() => setTargetsDrawerOpen(true)}
          onOpenBucketRules={() => setBucketRulesDrawerOpen(true)}
          onSelectCity={(selectedCity) =>
            updateFilterParams({ city: city === selectedCity ? null : selectedCity })
          }
          onSelectBucket={(selectedBucket) =>
            updateFilterParams({ bucket: bucket === selectedBucket ? null : selectedBucket })
          }
          onExportXlsx={handleExportMisWorkbook}
          exportingXlsx={exportingXlsx}
        />
      )}

      {/* TAB 3B: Structured 3-Contact Feedback Categorization */}
      {activeTab === 'feedback' && (
        <FeedbackAnalyticsSection
          analytics={dashboard?.feedback_analytics}
          loading={loading}
          buildCaseRegisterLink={buildCaseRegisterLink}
          isManagement
          executives={dashboard?.facets.executives ?? []}
          baseFilterParams={(() => {
            const fp: Record<string, string> = {};
            if (effectiveClientId) fp.client_id = effectiveClientId;
            if (assignmentState !== 'ALL') fp.assignment_state = assignmentState;
            if (bucket) fp.bucket = bucket;
            if (city) fp.city = city;
            if (stateFilter) fp.state = stateFilter;
            if (caseStatus) fp.case_status = caseStatus;
            if (assignmentState === 'ASSIGNED' && executiveId) fp.owner_id = executiveId;
            if (paymentState !== 'ALL') fp.payment_state = paymentState;
            return fp;
          })()}
          onBulkCompleted={loadDashboard}
          onExportPivotCsv={handleExportPivotCsv}
          onExportXlsx={handleExportMisWorkbook}
          exportingPivot={exportingPivot}
          exportingXlsx={exportingXlsx}
          telecallingQueryString={(() => {
            const tp = new URLSearchParams();
            if (effectiveClientId) tp.set('client_id', effectiveClientId);
            if (bucket) tp.set('bucket', bucket);
            if (city) tp.set('city', city);
            if (assignmentState === 'ASSIGNED' && executiveId) tp.set('owner_id', executiveId);
            return tp.toString();
          })()}
        />
      )}

      {/* TAB 4: Hierarchy Drill-Down */}
      {activeTab === 'hierarchy' && (
        <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                  Portfolio Drill-Down Hierarchy
                </h2>
                {/* Hierarchy Breadcrumbs */}
                <nav aria-label="Hierarchy drill-down path" className="flex flex-wrap items-center gap-1 mt-1 text-[12px]">
                  {hierarchyBreadcrumbs.map((bc, idx) => (
                    <span key={bc.label} className="inline-flex items-center gap-1">
                      {idx > 0 && <ChevronRight className="w-3 h-3 text-[var(--text-muted)]" />}
                      <button
                        type="button"
                        onClick={bc.onClick}
                        className={`focus-ring rounded px-1 py-0.5 cursor-pointer ${
                          bc.current
                            ? 'font-semibold text-[var(--brand-primary)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline'
                        }`}
                      >
                        {bc.label}
                      </button>
                    </span>
                  ))}
                </nav>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Sort category rows"
                  value={sortBy}
                  onChange={(e) =>
                    updateFilterParams({
                      sort_by: e.target.value === 'pos_desc' ? null : e.target.value,
                    })
                  }
                  className="focus-ring min-h-[32px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="pos_desc">Sort: Highest POS</option>
                  <option value="case_count_desc">Sort: Highest Case Count</option>
                  <option value="unpaid_count_desc">Sort: Highest Unpaid Count</option>
                  <option value="unpaid_pos_desc">Sort: Highest Unpaid POS</option>
                  <option value="paid_count_desc">Sort: Highest Paid Count</option>
                  <option value="bucket_asc">Sort: Bucket Order</option>
                  <option value="city_asc">Sort: City Name (A–Z)</option>
                  <option value="executive_asc">Sort: Executive Name (A–Z)</option>
                  <option value="lowest_assigned_asc">Sort: Lowest Assigned First</option>
                </select>
                <select
                  aria-label="Hierarchy level"
                  value={drillLevel}
                  onChange={(e) => updateFilterParams({ drill_level: e.target.value })}
                  className="focus-ring min-h-[32px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="AUTO">
                    Auto Level ({dashboard?.hierarchy.level ?? 'ASSIGNMENT'})
                  </option>
                  <option value="ASSIGNMENT">1. Assigned / Unassigned</option>
                  <option value="BUCKET">2. Bucket</option>
                  <option value="CITY">3. City</option>
                  {assignmentState === 'ASSIGNED' && <option value="EXECUTIVE">4. Executive</option>}
                  <option value="PAYMENT_STATE">5. Paid / Unpaid / Unclassified</option>
                  <option value="AGREEMENTS">6. Agreement IDs</option>
                </select>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => navigate(buildCaseRegisterLink())}
                  iconRight={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open in Register
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto">
              {loading ? (
                <div className="p-6 space-y-2.5 animate-pulse">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-10 rounded bg-[var(--bg-subtle)]" />
                  ))}
                </div>
              ) : !dashboard || dashboard.hierarchy.rows.length === 0 ? (
                <div className="py-10 px-4 text-center text-[13px] text-[var(--text-muted)]">
                  No matching portfolio records for the current filters.
                </div>
              ) : dashboard.hierarchy.level === 'AGREEMENTS' ? (
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                      <th className="py-2.5 px-3">Agreement ID</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Bucket / City</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Owner</th>
                      <th className="py-2.5 px-3 text-right">POS</th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-dac)' }}>
                        DAC
                      </th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-ecs)' }}>
                        ECS
                      </th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-special)' }}>
                        Special
                      </th>
                      <th className="py-2.5 px-3 text-right">Total Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {(dashboard.hierarchy.rows as HierarchyAgreementRow[]).map((ag) => (
                      <tr
                        key={ag.id}
                        onClick={() => navigate(`/cases?caseId=${ag.id}`)}
                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-3 font-mono font-medium text-[var(--brand-primary)] whitespace-nowrap">
                          {ag.agreement_id}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-[var(--text-primary)]">{ag.customer_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{ag.client_name}</div>
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)] whitespace-nowrap">
                          {ag.bucket} · {ag.city}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge status={ag.case_status} />
                            {ag.has_partial_payment && (
                              <StatusBadge status="PARTIAL_PAID" />
                            )}
                            {ag.is_unclassified && (
                              <StatusBadge status="INCOMPLETE_DATA" />
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {ag.owner_name ? `${ag.owner_name} (${ag.owner_code})` : 'Unassigned'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatINR(ag.principal_outstanding)}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--pay-dac)' }}
                        >
                          {formatINR(ag.dac_collection)}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--pay-ecs)' }}
                        >
                          {formatINR(ag.ecs_collection)}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--pay-special)' }}
                        >
                          {formatINR(ag.special_collection)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-[var(--text-primary)]">{formatINR(ag.total_collection)}</div>
                          {ag.total_emis && (
                            <div className="text-[10px] text-[var(--text-muted)]">{ag.total_emis} EMI</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                      <th className="py-2.5 px-3">Dimension ({dashboard.hierarchy.level})</th>
                      <th className="py-2.5 px-3 text-right">Cases</th>
                      <th className="py-2.5 px-3 text-right">Total POS</th>
                      <th className="py-2.5 px-3 text-right">Paid (POS)</th>
                      <th className="py-2.5 px-3 text-right">Unpaid (POS)</th>
                      <th className="py-2.5 px-3 text-right">Unclassified (POS)</th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-dac)' }}>
                        DAC
                      </th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-ecs)' }}>
                        ECS
                      </th>
                      <th className="py-2.5 px-3 text-right" style={{ color: 'var(--pay-special)' }}>
                        Special
                      </th>
                      <th className="py-2.5 px-3 text-right">Total Paid</th>
                      <th className="py-2.5 px-3 text-right">Drill</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {(dashboard.hierarchy.rows as HierarchyBreakdownRow[]).map((row) => {
                      const pct = Math.max(
                        3,
                        Math.round((Number(toPaise(row.total_pos)) / maxBreakdownPos) * 100)
                      );
                      const lvl = dashboard.hierarchy.level;
                      const rowScopeOverride: Record<string, string | null> =
                        lvl === 'ASSIGNMENT'
                          ? { assignment_state: row.dim_key }
                          : lvl === 'BUCKET'
                            ? { bucket: row.dim_key }
                            : lvl === 'CITY'
                              ? { city: row.dim_key }
                              : lvl === 'EXECUTIVE'
                                ? { assignment_state: 'ASSIGNED', owner_id: row.dim_key }
                                : {};
                      return (
                        <tr
                          key={row.dim_key}
                          onClick={() => handleDrillRow(row)}
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-3 min-w-[170px]">
                            <div className="font-medium text-[var(--text-primary)]">{row.label}</div>
                            <div className="mt-1 h-1.5 w-full max-w-[160px] rounded-full bg-[var(--bg-muted)] overflow-hidden">
                              <div
                                style={{ width: `${pct}%`, backgroundColor: 'var(--brand-primary)' }}
                                className="h-full rounded-full"
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-medium">
                            {formatCount(row.case_count)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold whitespace-nowrap">
                            {formatINRCompact(row.total_pos)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(buildCaseRegisterLink({ ...rowScopeOverride, payment_state: 'PAID' }));
                              }}
                              className="hover:underline cursor-pointer"
                              title="Drill down to Paid Agreement IDs"
                            >
                              <span className="text-[var(--status-ok-fg)] font-medium">
                                {formatCount(row.paid_count)}
                              </span>{' '}
                              <span className="text-[11px] text-[var(--text-muted)]">
                                ({formatINRCompact(row.paid_pos)})
                              </span>
                            </button>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(buildCaseRegisterLink({ ...rowScopeOverride, payment_state: 'UNPAID' }));
                              }}
                              className="hover:underline cursor-pointer text-right"
                              title="Drill down to Unpaid Agreement IDs"
                            >
                              <div>
                                <span className="text-[var(--status-danger-fg)] font-medium">
                                  {formatCount(row.unpaid_count)}
                                </span>{' '}
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  ({formatINRCompact(row.unpaid_pos)})
                                </span>
                              </div>
                              {row.partial_payment_count > 0 && (
                                <div className="text-[10px] text-[var(--status-info-fg)]">
                                  {formatCount(row.partial_payment_count)} partial
                                </div>
                              )}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(
                                  buildCaseRegisterLink({ ...rowScopeOverride, payment_state: 'UNCLASSIFIED' })
                                );
                              }}
                              className="hover:underline cursor-pointer text-[var(--text-secondary)]"
                              title="Drill down to Unclassified / Exception Agreement IDs"
                            >
                              <span className="font-medium">{formatCount(row.unclassified_count)}</span>{' '}
                              <span className="text-[11px] text-[var(--text-muted)]">
                                ({formatINRCompact(row.unclassified_pos)})
                              </span>
                            </button>
                          </td>
                          <td
                            className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                            style={{ color: 'var(--pay-dac)' }}
                          >
                            <div>{formatINRCompact(row.dac_collection)}</div>
                          </td>
                          <td
                            className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                            style={{ color: 'var(--pay-ecs)' }}
                          >
                            {formatINRCompact(row.ecs_collection)}
                          </td>
                          <td
                            className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap"
                            style={{ color: 'var(--pay-special)' }}
                          >
                            {formatINRCompact(row.special_collection)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold whitespace-nowrap text-[var(--text-primary)]">
                            {formatINRCompact(row.total_collection)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--brand-primary)]">
                              Drill <ChevronRight className="w-3.5 h-3.5" />
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
      )}

      {/* TAB 5: Targets, Shortfalls & Charts */}
      {activeTab === 'targets' && (
        <div className="flex flex-col gap-5">
          <BankingPerformanceSection
            activeSection="targets"
            loading={loading}
            summary={dashboard?.banking_summary}
            activeTargets={dashboard?.active_targets}
            cityPerformance={dashboard?.city_performance}
            teamPerformance={dashboard?.team_performance}
            bucketPerformance={dashboard?.bucket_performance}
            shortfallCases={dashboard?.shortfall_cases}
            targetMonth={targetMonth}
            onTargetMonthChange={(m) => updateFilterParams({ target_month: m || null })}
            onOpenTargets={() => setTargetsDrawerOpen(true)}
            onOpenBucketRules={() => setBucketRulesDrawerOpen(true)}
            onSelectCity={(selectedCity) =>
              updateFilterParams({ city: city === selectedCity ? null : selectedCity })
            }
            onSelectBucket={(selectedBucket) =>
              updateFilterParams({ bucket: bucket === selectedBucket ? null : selectedBucket })
            }
            onExportXlsx={handleExportMisWorkbook}
            exportingXlsx={exportingXlsx}
          />

          {/* Section 20.5: 4 Interactive Analytics Charts with Table Toggles */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Chart 1: Workload by Executive */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                    Workload by Executive
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                    Assigned active cases &amp; POS (click bar to filter executive)
                  </p>
                </div>
                <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, workload: 'chart' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 ${
                      chartViewMode.workload === 'chart'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                    aria-label="Workload chart view"
                  >
                    <BarChart3 className="w-3 h-3" /> Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, workload: 'table' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 border-l border-[var(--border-default)] ${
                      chartViewMode.workload === 'table'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                    aria-label="Workload table view"
                  >
                    <Table2 className="w-3 h-3" /> Table
                  </button>
                </div>
              </div>

              {(dashboard?.charts.workload_by_executive.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                  No assigned executive workload in this filter scope.
                </div>
              ) : chartViewMode.workload === 'table' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                        <th className="py-1.5 text-left">Executive</th>
                        <th className="py-1.5 text-right">Cases</th>
                        <th className="py-1.5 text-right">Active POS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {dashboard!.charts.workload_by_executive.map((w) => (
                        <tr
                          key={w.executive_id}
                          onClick={() =>
                            updateFilterParams({
                              assignment_state: 'ASSIGNED',
                              executive_id: String(w.executive_id),
                            })
                          }
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-1.5 font-medium text-[var(--text-primary)]">
                            {w.label}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatCount(w.case_count)}
                            {w.max_active_cases ? ` / ${w.max_active_cases}` : ''}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatINRCompact(w.total_pos)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {(() => {
                    const list = dashboard!.charts.workload_by_executive.slice(0, 6);
                    const maxPos = Math.max(1, ...list.map((x) => Number(toPaise(x.total_pos))));
                    return list.map((w) => {
                      const pct = Math.max(4, Math.round((Number(toPaise(w.total_pos)) / maxPos) * 100));
                      return (
                        <button
                          key={w.executive_id}
                          type="button"
                          onClick={() =>
                            updateFilterParams({
                              assignment_state: 'ASSIGNED',
                              executive_id: String(w.executive_id),
                            })
                          }
                          className="focus-ring text-left group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[12px] mb-1">
                            <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] truncate">
                              {w.label}
                            </span>
                            <span className="tabular-nums text-[var(--text-secondary)] shrink-0">
                              {formatCount(w.case_count)} cases · {formatINRCompact(w.total_pos)}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                            <div
                              style={{ width: `${pct}%`, backgroundColor: 'var(--brand-primary)' }}
                              className="h-full rounded-full transition-all"
                            />
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              )}
            </section>

            {/* Chart 2: Unpaid POS by City */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                    Unpaid POS by City
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                    Unique unpaid principal exposure (click bar to inspect city)
                  </p>
                </div>
                <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, unpaidCity: 'chart' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 ${
                      chartViewMode.unpaidCity === 'chart'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <BarChart3 className="w-3 h-3" /> Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, unpaidCity: 'table' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 border-l border-[var(--border-default)] ${
                      chartViewMode.unpaidCity === 'table'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Table2 className="w-3 h-3" /> Table
                  </button>
                </div>
              </div>

              {(dashboard?.charts.unpaid_pos_by_city.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                  Zero unpaid cases in this filter scope.
                </div>
              ) : chartViewMode.unpaidCity === 'table' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                        <th className="py-1.5 text-left">City</th>
                        <th className="py-1.5 text-right">Unpaid Cases</th>
                        <th className="py-1.5 text-right">Unpaid POS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {dashboard!.charts.unpaid_pos_by_city.map((c) => (
                        <tr
                          key={c.label}
                          onClick={() =>
                            updateFilterParams({ city: c.label, payment_state: 'UNPAID' })
                          }
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-1.5 font-medium text-[var(--text-primary)]">{c.label}</td>
                          <td className="py-1.5 text-right tabular-nums">{formatCount(c.case_count)}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatINRCompact(c.total_pos)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {(() => {
                    const list = dashboard!.charts.unpaid_pos_by_city.slice(0, 6);
                    const maxPos = Math.max(1, ...list.map((x) => Number(toPaise(x.total_pos))));
                    return list.map((c) => {
                      const pct = Math.max(4, Math.round((Number(toPaise(c.total_pos)) / maxPos) * 100));
                      return (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() =>
                            updateFilterParams({ city: c.label, payment_state: 'UNPAID' })
                          }
                          className="focus-ring text-left group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[12px] mb-1">
                            <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--brand-primary)]">
                              {c.label}
                            </span>
                            <span className="tabular-nums text-[var(--text-secondary)]">
                              {formatCount(c.case_count)} · {formatINRCompact(c.total_pos)}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                            <div
                              style={{
                                width: `${pct}%`,
                                backgroundColor: 'var(--status-danger-fg)',
                              }}
                              className="h-full rounded-full"
                            />
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              )}
            </section>

            {/* Chart 3: Allocation Gap by Bucket */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                    Allocation Gap by Bucket
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                    Assigned vs Unassigned mix per bucket (click to filter bucket)
                  </p>
                </div>
                <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, bucketGap: 'chart' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 ${
                      chartViewMode.bucketGap === 'chart'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <BarChart3 className="w-3 h-3" /> Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, bucketGap: 'table' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 border-l border-[var(--border-default)] ${
                      chartViewMode.bucketGap === 'table'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Table2 className="w-3 h-3" /> Table
                  </button>
                </div>
              </div>

              {(dashboard?.charts.allocation_gap_by_bucket.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                  No bucket records in this scope.
                </div>
              ) : chartViewMode.bucketGap === 'table' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                        <th className="py-1.5 text-left">Bucket</th>
                        <th className="py-1.5 text-right">Assigned</th>
                        <th className="py-1.5 text-right">Unassigned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {dashboard!.charts.allocation_gap_by_bucket.map((b) => (
                        <tr
                          key={b.label}
                          onClick={() => updateFilterParams({ bucket: b.label })}
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-1.5 font-medium text-[var(--text-primary)]">{b.label}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatCount(b.assigned_cases)} ({formatINRCompact(b.assigned_pos)})
                          </td>
                          <td className="py-1.5 text-right tabular-nums text-[var(--status-warn-fg)]">
                            {formatCount(b.unassigned_cases)} ({formatINRCompact(b.unassigned_pos)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {dashboard!.charts.allocation_gap_by_bucket.map((b) => {
                    const tot = Math.max(1, b.total_cases);
                    const assignedPct = Math.round((b.assigned_cases / tot) * 100);
                    const unassignedPct = 100 - assignedPct;
                    return (
                      <button
                        key={b.label}
                        type="button"
                        onClick={() => updateFilterParams({ bucket: b.label })}
                        className="focus-ring text-left group cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-[12px] mb-1">
                          <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--brand-primary)]">
                            {b.label}
                          </span>
                          <span className="tabular-nums text-[var(--text-secondary)]">
                            {formatCount(b.assigned_cases)} assigned ·{' '}
                            <span className="text-[var(--status-warn-fg)] font-medium">
                              {formatCount(b.unassigned_cases)} unassigned
                            </span>
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-[var(--bg-muted)] overflow-hidden flex">
                          <div
                            style={{ width: `${assignedPct}%`, backgroundColor: 'var(--brand-primary)' }}
                            className="h-full"
                          />
                          <div
                            style={{
                              width: `${unassignedPct}%`,
                              backgroundColor: 'var(--status-warn-fg)',
                            }}
                            className="h-full opacity-80"
                          />
                        </div>
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-4 text-[11px] text-[var(--text-muted)] pt-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px]"
                        style={{ backgroundColor: 'var(--brand-primary)' }}
                      />
                      Assigned
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px]"
                        style={{ backgroundColor: 'var(--status-warn-fg)' }}
                      />
                      Unassigned Gap
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Chart 4: Ready-to-Assign Ageing */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                    Ready-to-Assign Ageing
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                    Released pool cases waiting for Smart Distribution
                  </p>
                </div>
                <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, ageing: 'chart' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 ${
                      chartViewMode.ageing === 'chart'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <BarChart3 className="w-3 h-3" /> Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode((m) => ({ ...m, ageing: 'table' }))}
                    className={`px-2 py-1 text-[11px] cursor-pointer flex items-center gap-1 border-l border-[var(--border-default)] ${
                      chartViewMode.ageing === 'table'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Table2 className="w-3 h-3" /> Table
                  </button>
                </div>
              </div>

              {(dashboard?.charts.ready_to_assign_ageing.length ?? 0) === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                  No ageing bands recorded.
                </div>
              ) : chartViewMode.ageing === 'table' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                        <th className="py-1.5 text-left">Age Band</th>
                        <th className="py-1.5 text-right">Pool Cases</th>
                        <th className="py-1.5 text-right">Pool POS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {dashboard!.charts.ready_to_assign_ageing.map((band) => (
                        <tr
                          key={band.label}
                          onClick={() => navigate('/releases?tab=ready')}
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-1.5 font-medium text-[var(--text-primary)]">{band.label}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatCount(band.case_count)}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {formatINRCompact(band.total_pos)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {(() => {
                    const bands = dashboard!.charts.ready_to_assign_ageing;
                    const maxCases = Math.max(1, ...bands.map((b) => b.case_count));
                    return bands.map((band) => {
                      const pct =
                        band.case_count > 0
                          ? Math.max(6, Math.round((band.case_count / maxCases) * 100))
                          : 0;
                      return (
                        <button
                          key={band.label}
                          type="button"
                          onClick={() => navigate('/releases?tab=ready')}
                          className="focus-ring text-left group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[12px] mb-1">
                            <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--brand-primary)]">
                              {band.label}
                            </span>
                            <span className="tabular-nums text-[var(--text-secondary)]">
                              {formatCount(band.case_count)} cases · {formatINRCompact(band.total_pos)}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                            <div
                              style={{
                                width: `${pct}%`,
                                backgroundColor: 'var(--status-violet-fg)',
                              }}
                              className="h-full rounded-full"
                            />
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Reconciliation Result Drawer (Section 33.11) */}
      <Drawer
        open={reconcileDrawerOpen}
        onClose={() => setReconcileDrawerOpen(false)}
        title="Dashboard Reconciliation Verification"
        subtitle="Section 33.11 Portfolio & Financial Integrity Invariants"
      >
        {reconcileResult ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div>
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Overall Verification Status
                </div>
                <div className="text-[12px] text-[var(--text-muted)] mt-0.5">
                  Audited in real time over unique cases and payment transactions.
                </div>
              </div>
              <StatusBadge status={reconcileResult.is_reconciled ? 'ACTIVE' : 'RESTRICTED'} />
            </div>

            <div className="grid grid-cols-2 gap-3 text-[13px]">
              <div className="p-3 rounded-[6px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">Unique Case POS Verified</div>
                <div className="mt-1 font-semibold text-[var(--status-ok-fg)]">
                  {reconcileResult.pos_unique_verified ? 'Passed (No Join Inflation)' : 'Check Failed'}
                </div>
              </div>
              <div className="p-3 rounded-[6px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">DAC / ECS / SPECIAL Isolated</div>
                <div className="mt-1 font-semibold text-[var(--status-ok-fg)]">
                  {reconcileResult.dac_ecs_special_isolated ? 'Passed (Separated)' : 'Check Failed'}
                </div>
              </div>
            </div>

            <div className="rounded-[8px] border border-[var(--border-default)] divide-y divide-[var(--border-default)] text-[13px]">
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Total Unique Cases</span>
                <span className="font-semibold tabular-nums">
                  {formatCount(reconcileResult.total_cases)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Total Unique POS</span>
                <span className="font-semibold tabular-nums">
                  {formatINR(reconcileResult.total_pos)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Assigned Cases</span>
                <span className="tabular-nums">{formatCount(reconcileResult.assigned_cases)}</span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Unassigned + Ready-to-Assign</span>
                <span className="tabular-nums">{formatCount(reconcileResult.unassigned_cases)}</span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Confirmed Settled (Already Paid)</span>
                <span className="tabular-nums">{formatCount(reconcileResult.settled_cases)}</span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Reassigned Paid Cases</span>
                <span className="tabular-nums">{formatCount(reconcileResult.reassigned_paid_cases)}</span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between">
                <span className="text-[var(--text-muted)]">Restricted Cases</span>
                <span className="tabular-nums">{formatCount(reconcileResult.restricted_cases)}</span>
              </div>
            </div>

            {reconcileResult.discrepancies.length > 0 ? (
              <div className="p-3.5 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[12px]">
                <div className="font-semibold mb-1">Discrepancies Detected</div>
                <ul className="m-0 pl-4 space-y-1">
                  {reconcileResult.discrepancies.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="p-3.5 rounded-[8px] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] text-[12px]">
                Zero discrepancies found. Every active bucket, ownership interval, and channel ledger
                matches canonical counts.
              </div>
            )}
          </div>
        ) : null}
      </Drawer>

      <MonthlyTargetsDrawer
        open={targetsDrawerOpen}
        onClose={() => setTargetsDrawerOpen(false)}
        clients={clients}
        buckets={dashboard?.facets.buckets ?? []}
        executives={dashboard?.facets.executives ?? []}
        selectedMonth={targetMonth}
        onChanged={loadDashboard}
      />

      <ClientBucketRulesDrawer
        open={bucketRulesDrawerOpen}
        onClose={() => setBucketRulesDrawerOpen(false)}
        clientId={effectiveClientId ? Number(effectiveClientId) : clients[0]?.id ?? null}
        clients={clients}
        onSaved={loadDashboard}
      />
    </div>
  );
}
