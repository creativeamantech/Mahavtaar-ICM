import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  Download,
  ExternalLink,
  FileBarChart2,
  FileSpreadsheet,
  Filter,
  Printer,
  RefreshCw,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { BrandSpectrumBar, MahavtaarLogo } from '../components/brand/MahavtaarLogo';
import { Button } from '../components/ui/Button';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatCount, formatINR, formatINRCompact } from '../lib/format';
import type {
  ClientRecord,
  DashboardSortBy,
  ReportCatalogItem,
  ReportDetailResponse,
} from '../types/domain';

interface FacetPayload {
  buckets: string[];
  cities: string[];
}

function toPaiseNum(val: unknown): number {
  const s = String(val ?? '0').trim();
  const [w, f = ''] = s.split('.');
  const cleanW = Number(w || '0');
  const cleanF = Number((f + '00').slice(0, 2));
  return Number.isFinite(cleanW) ? cleanW * 100 + cleanF : 0;
}

export function ReportsPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  // URL-serialized filters & active report key
  const reportKey = searchParams.get('report') ?? 'city_case_allocation';
  const urlClientId = searchParams.get('client_id') ?? '';
  const effectiveClientId =
    urlClientId || (selectedClientId !== 'ALL' ? String(selectedClientId) : '');
  const bucket = searchParams.get('bucket') ?? '';
  const city = searchParams.get('city') ?? '';
  const dateFrom = searchParams.get('date_from') ?? '';
  const dateTo = searchParams.get('date_to') ?? '';
  const qParam = searchParams.get('q') ?? '';
  const sortBy = (searchParams.get('sort_by') ?? 'pos_desc') as DashboardSortBy;
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(25, Number(searchParams.get('per_page') ?? 25) || 25));

  const [catalogSearch, setCatalogSearch] = useState('');
  const [searchInput, setSearchInput] = useState(qParam);
  const [viewMode, setViewMode] = useState<'table' | 'chart'>('table');

  const [catalog, setCatalog] = useState<ReportCatalogItem[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [facets, setFacets] = useState<FacetPayload>({ buckets: [], cities: [] });
  const [detail, setDetail] = useState<ReportDetailResponse | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPivot, setExportingPivot] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v) next.delete(k);
        else next.set(k, v);
      }
      if (resetPage && !('page' in patch)) {
        next.set('page', '1');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // Debounce keyword search
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== qParam) {
        updateParams({ q: searchInput.trim() || null });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, qParam, updateParams]);

  // Load catalog + facets + clients
  useEffect(() => {
    if (!isManagement) return;
    Promise.all([
      apiRequest<ReportCatalogItem[]>('/reports/catalog'),
      apiRequest<ClientRecord[]>('/clients?per_page=200'),
      apiRequest<FacetPayload>('/cases/facets'),
    ])
      .then(([catRes, cliRes, facRes]) => {
        setCatalog(catRes.data);
        setClients(cliRes.data);
        setFacets({ buckets: facRes.data.buckets ?? [], cities: facRes.data.cities ?? [] });
      })
      .catch(() => {
        // Handled cleanly if report request also fails
      });
  }, [isManagement]);

  const loadReport = useCallback(async () => {
    if (!isManagement) return;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
      });
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      if (qParam) q.set('q', qParam);
      if (sortBy) q.set('sort_by', sortBy);

      const res = await apiRequest<ReportDetailResponse>(
        `/reports/${encodeURIComponent(reportKey)}?${q.toString()}`
      );
      setDetail(res.data);
      setTotal(res.meta?.total ?? res.data.rows.length);
      if (!res.data.chart && viewMode === 'chart') {
        setViewMode('table');
      }
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [
    isManagement,
    reportKey,
    effectiveClientId,
    bucket,
    city,
    dateFrom,
    dateTo,
    qParam,
    sortBy,
    page,
    perPage,
    viewMode,
  ]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const q = new URLSearchParams();
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      if (sortBy) q.set('sort_by', sortBy);

      await downloadAuthenticatedFile(
        `/reports/${encodeURIComponent(reportKey)}/export${q.toString() ? `?${q.toString()}` : ''}`,
        `mahavtaar_report_${reportKey}.csv`
      );
      pushToast({ kind: 'success', title: 'Report CSV exported & audited' });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: err instanceof ApiRequestError ? err.message : 'CSV export failed.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleExportPivotCsv = async () => {
    setExportingPivot(true);
    try {
      const q = new URLSearchParams();
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);

      const reqId = await downloadAuthenticatedFile(
        `/exports/pivot-master.csv${q.toString() ? `?${q.toString()}` : ''}`,
        'mahavtaar_pivot_master.csv'
      );
      pushToast({
        kind: 'success',
        title: 'Pivot Master CSV exported',
        message: 'Plain-number Excel PivotTable dataset downloaded.',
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
      if (bucket) q.set('bucket', bucket);
      if (city) q.set('city', city);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);

      const reqId = await downloadAuthenticatedFile(
        `/exports/mis-workbook.xlsx${q.toString() ? `?${q.toString()}` : ''}`,
        `mahavtaar_mis_workbook_${new Date().toISOString().slice(0, 10)}.xlsx`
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

  const groupedCatalog = useMemo(() => {
    const qLower = catalogSearch.trim().toLowerCase();
    const filtered = catalog.filter(
      (item) =>
        !qLower ||
        item.title.toLowerCase().includes(qLower) ||
        item.category.toLowerCase().includes(qLower) ||
        item.description.toLowerCase().includes(qLower)
    );
    const map = new Map<string, ReportCatalogItem[]>();
    for (const item of filtered) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return Array.from(map.entries());
  }, [catalog, catalogSearch]);

  const tableColumns = useMemo<DataTableColumn<Record<string, unknown>>[]>(() => {
    const metaCols = detail?.columns ?? [];
    const cols: DataTableColumn<Record<string, unknown>>[] = metaCols.map((col) => ({
      key: col.key,
      header: col.label,
      align:
        col.type === 'count' || col.type === 'currency' || col.type === 'percent' || col.type === 'decimal'
          ? 'right'
          : 'left',
      render: (row) => {
        const val = row[col.key];
        if (col.type === 'currency') {
          const isDac = col.key.includes('dac');
          const isEcs = col.key.includes('ecs');
          const isSpecial = col.key.includes('special');
          return (
            <span
              style={
                isDac
                  ? { color: 'var(--pay-dac)' }
                  : isEcs
                    ? { color: 'var(--pay-ecs)' }
                    : isSpecial
                      ? { color: 'var(--pay-special)' }
                      : undefined
              }
              className="tabular-nums font-medium whitespace-nowrap"
            >
              {formatINR(String(val ?? '0.00'))}
            </span>
          );
        }
        if (col.type === 'decimal') {
          return <span className="tabular-nums font-medium">{String(val ?? '0.00')}</span>;
        }
        if (col.type === 'count') {
          return <span className="tabular-nums font-medium">{formatCount(Number(val ?? 0))}</span>;
        }
        if (col.type === 'percent') {
          return <span className="tabular-nums">{String(val ?? '0')}%</span>;
        }
        if (col.type === 'code') {
          return (
            <span className="font-mono text-[12px] text-[var(--text-secondary)]">
              {String(val ?? '—')}
            </span>
          );
        }
        return <span className="text-[var(--text-primary)]">{String(val ?? '—')}</span>;
      },
    }));

    cols.push({
      key: '_drill',
      header: 'Action',
      align: 'right',
      render: (row) => {
        const route = typeof row.drill_route === 'string' ? row.drill_route : null;
        if (!route) return <span className="text-[var(--text-muted)] text-[12px]">—</span>;
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              navigate(route);
            }}
            className="focus-ring inline-flex items-center gap-1 text-[12px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer whitespace-nowrap"
          >
            Drill Down <ExternalLink className="w-3 h-3" />
          </button>
        );
      },
    });

    return cols;
  }, [detail?.columns, navigate]);

  const summaryEntries = useMemo(() => {
    if (!detail?.summary) return [];
    const entries: Array<{ label: string; value: string; colorVar?: string }> = [];
    for (const [k, v] of Object.entries(detail.summary)) {
      const label = k
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (m) => m.toUpperCase());
      const isDecimal = k.includes('emi');
      const isCurrency =
        !isDecimal &&
        (k.includes('pos') ||
          k.includes('paid') ||
          k.includes('amount') ||
          k.includes('collection') ||
          k.includes('foreclosure') ||
          k.includes('dac') ||
          k.includes('ecs') ||
          k.includes('special'));
      const isCount = k.includes('count') || k.includes('cases') || k.includes('rows');
      const formatted = isDecimal
        ? String(v ?? '0.00')
        : isCurrency && !isCount
          ? formatINR(String(v))
          : formatCount(Number(v));
      const colorVar = k.includes('dac')
        ? 'var(--pay-dac)'
        : k.includes('ecs')
          ? 'var(--pay-ecs)'
          : k.includes('special')
            ? 'var(--pay-special)'
            : undefined;
      entries.push({ label, value: formatted, colorVar });
    }
    return entries;
  }, [detail?.summary]);

  if (!isManagement) {
    return <Navigate to="/employee" replace />;
  }

  const hasFilters = Boolean(urlClientId || bucket || city || dateFrom || dateTo || qParam || sortBy !== 'pos_desc');

  return (
    <div className="flex flex-col gap-5">
      {/* Branded Report Header */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden">
        <BrandSpectrumBar heightClass="h-[2px]" />
        <div className="p-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3.5">
            <MahavtaarLogo size="md" showText={false} />
            <div>
              <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
                Collection Reports Hub
              </h1>
              <p className="text-[13px] text-[var(--text-muted)] mt-0.5 mb-0">
                All 29 operational, allocation, timestamp-attribution, EMI resolution, reassignment, ownership &amp; Excel
                Pivot reports · DAC, ECS &amp; SPECIAL columns never combined
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button
              variant="secondary"
              size="sm"
              onClick={loadReport}
              loading={loading}
              iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => window.print()}
              iconLeft={<Printer className="w-3.5 h-3.5" />}
            >
              Print Report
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
              variant="primary"
              size="sm"
              onClick={handleExportCsv}
              loading={exporting}
              iconLeft={<Download className="w-3.5 h-3.5" />}
            >
              Export CSV
            </Button>
          </div>
        </div>
      </div>

      {/* Layout: Left Catalog Selector | Right Report Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Catalog Sidebar (22 Reports) */}
        <aside className="lg:col-span-3 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
          <div className="p-3 border-b border-[var(--border-default)]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <FileBarChart2 className="w-4 h-4 text-[var(--brand-primary)]" />
                Report Catalog ({catalog.length})
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Find report…"
                aria-label="Search report catalog"
                className="focus-ring w-full pl-8 pr-2.5 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="max-h-[620px] overflow-y-auto p-2 flex flex-col gap-3">
            {groupedCatalog.map(([category, list]) => (
              <div key={category} className="flex flex-col gap-1">
                <div className="px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
                  {category}
                </div>
                {list.map((item) => {
                  const selected = item.key === reportKey;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => updateParams({ report: item.key })}
                      className={`focus-ring w-full text-left px-2.5 py-2 rounded-[6px] text-[12px] cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="truncate">{item.title}</div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>

        {/* Active Report Workspace */}
        <div className="lg:col-span-9 flex flex-col gap-4 min-w-0">
          {/* Selected Report Banner & Filter Bar */}
          <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold text-[var(--brand-primary)]">
                  {detail?.report.category ?? 'Collection Report'}
                </div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)] m-0 mt-0.5">
                  {detail?.report.title ?? reportKey}
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                  {detail?.report.description}
                </p>
              </div>

              {detail?.chart && (
                <div className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`px-3 py-1.5 text-[12px] cursor-pointer flex items-center gap-1.5 ${
                      viewMode === 'table'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" /> Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('chart')}
                    className={`px-3 py-1.5 text-[12px] cursor-pointer flex items-center gap-1.5 border-l border-[var(--border-default)] ${
                      viewMode === 'chart'
                        ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" /> Chart
                  </button>
                </div>
              )}
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end pt-2 border-t border-[var(--border-default)]">
              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium flex items-center gap-1">
                  <Filter className="w-3 h-3" /> Client
                </span>
                <select
                  aria-label="Report client filter"
                  value={urlClientId}
                  onChange={(e) => updateParams({ client_id: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="">
                    {selectedClientId !== 'ALL' ? 'Header Client Scope' : 'All Clients'}
                  </option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium">Bucket</span>
                <select
                  aria-label="Report bucket filter"
                  value={bucket}
                  onChange={(e) => updateParams({ bucket: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="">All Buckets</option>
                  {facets.buckets.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium">City</span>
                <select
                  aria-label="Report city filter"
                  value={city}
                  onChange={(e) => updateParams({ city: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="">All Cities</option>
                  {facets.cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium">From Date</span>
                <input
                  type="date"
                  aria-label="Report date from"
                  value={dateFrom}
                  onChange={(e) => updateParams({ date_from: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium">To Date</span>
                <input
                  type="date"
                  aria-label="Report date to"
                  value={dateTo}
                  onChange={(e) => updateParams({ date_to: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-medium">Sort By</span>
                <select
                  aria-label="Sort report rows"
                  value={sortBy}
                  onChange={(e) =>
                    updateParams({ sort_by: e.target.value === 'pos_desc' ? null : e.target.value })
                  }
                  className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="pos_desc">Highest POS</option>
                  <option value="case_count_desc">Highest Case Count</option>
                  <option value="unpaid_count_desc">Highest Unpaid Count</option>
                  <option value="unpaid_pos_desc">Highest Unpaid POS</option>
                  <option value="paid_count_desc">Highest Paid Count</option>
                  <option value="bucket_asc">Bucket Order</option>
                  <option value="city_asc">City Name (A–Z)</option>
                  <option value="executive_asc">Executive Name (A–Z)</option>
                  <option value="lowest_assigned_asc">Lowest Assigned First</option>
                </select>
              </label>

              <div className="flex items-end gap-1.5">
                <label className="flex-1 flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                  <span className="font-medium">Search Rows</span>
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Filter rows…"
                    aria-label="Search report rows"
                    className="focus-ring min-h-[34px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
                  />
                </label>
                {hasFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      updateParams({
                        client_id: null,
                        bucket: null,
                        city: null,
                        date_from: null,
                        date_to: null,
                        q: null,
                        sort_by: null,
                      })
                    }
                    title="Reset filters"
                    aria-label="Reset report filters"
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </section>

          {/* Summary Strip (Count+POS or strictly separated DAC / ECS / SPECIAL) */}
          {summaryEntries.length > 0 && (
            <section
              aria-label="Report summary metrics"
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3"
            >
              {summaryEntries.map((item) => (
                <div
                  key={item.label}
                  style={
                    item.colorVar
                      ? { borderTopColor: item.colorVar, borderTopWidth: '3px' }
                      : undefined
                  }
                  className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-3.5 py-2.5"
                >
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</div>
                  <div className="text-[16px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                    {item.value}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Chart View (when enabled & toggled) */}
          {viewMode === 'chart' && detail?.chart ? (
            <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                  Visual Breakdown — {detail.report.title}
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                  {detail.chart.series.map((s) => (
                    <span key={s.key} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px]"
                        style={{ backgroundColor: s.color }}
                      />
                      {s.label}
                    </span>
                  ))}
                </div>
              </div>

              {detail.rows.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                  No rows available to chart.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {(() => {
                    const chartRows = detail.rows.slice(0, 12);
                    const series = detail.chart!.series;
                    const maxVal = Math.max(
                      1,
                      ...chartRows.flatMap((r) => series.map((s) => toPaiseNum(r[s.key])))
                    );
                    return chartRows.map((row, idx) => {
                      const label = String(row[detail.chart!.xKey] ?? `Row ${idx + 1}`);
                      const drillRoute =
                        typeof row.drill_route === 'string' ? row.drill_route : null;
                      return (
                        <div
                          key={`${label}-${idx}`}
                          onClick={() => drillRoute && navigate(drillRoute)}
                          className={`p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] ${
                            drillRoute ? 'cursor-pointer hover:border-[var(--brand-primary)]' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[12px] mb-1.5">
                            <span className="font-medium text-[var(--text-primary)] truncate">
                              {label}
                            </span>
                            <div className="flex flex-wrap items-center gap-3 tabular-nums text-[11px]">
                              {series.map((s) => (
                                <span key={s.key} style={{ color: s.color }} className="font-medium">
                                  {s.label}: {formatINRCompact(String(row[s.key] ?? '0'))}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div className="flex flex-col gap-1">
                            {series.map((s) => {
                              const valNum = toPaiseNum(row[s.key]);
                              const pct =
                                valNum > 0 ? Math.max(3, Math.round((valNum / maxVal) * 100)) : 0;
                              return (
                                <div
                                  key={s.key}
                                  className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden"
                                >
                                  <div
                                    style={{ width: `${pct}%`, backgroundColor: s.color }}
                                    className="h-full rounded-full"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}
            </section>
          ) : (
            <DataTable
              columns={tableColumns}
              rows={detail?.rows ?? []}
              rowKey={(row, idx) =>
                `${reportKey}-${idx}-${String(
                  row.reassignment_code ??
                    row.transaction_code ??
                    row.id ??
                    row.case_id ??
                    row.agreement_id ??
                    row.batch_id ??
                    row.dimension ??
                    row.executive_code ??
                    row.client_code ??
                    row.month ??
                    row.age_band ??
                    row.exception_status ??
                    row.file_name ??
                    'row'
                )}`
              }
              loading={loading}
              error={error}
              onRetry={loadReport}
              emptyTitle="No report rows"
              emptyDescription="No matching records were found for this report and filter selection."
              hasActiveFilters={hasFilters}
              onResetFilters={() =>
                updateParams({
                  client_id: null,
                  bucket: null,
                  city: null,
                  date_from: null,
                  date_to: null,
                  q: null,
                })
              }
              onRowClick={(row) => {
                if (typeof row.drill_route === 'string') {
                  navigate(row.drill_route);
                }
              }}
              page={page}
              perPage={perPage}
              total={total}
              onPageChange={(nextPage) => updateParams({ page: String(nextPage) }, false)}
              onPerPageChange={(nextPer) =>
                updateParams({ per_page: String(nextPer), page: '1' }, false)
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
