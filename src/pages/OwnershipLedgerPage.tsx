import { Fragment, useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Filter,
  History,
  RefreshCw,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { Button } from '../components/ui/Button';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  ClientRecord,
  OwnershipLedgerCaseRow,
  OwnershipLedgerIntervalItem,
  OwnershipLedgerResponse,
} from '../types/domain';

type LedgerViewMode = 'cases' | 'intervals';
type OwnershipDepth = 'ALL' | 'NEVER_ASSIGNED' | 'SINGLE_OWNER' | 'MULTI_OWNER';

const ASSIGNMENT_TYPES = [
  'INITIAL_ALLOCATION',
  'RELEASE_POOL_SHUFFLE',
  'TRANSFER_REASSIGNMENT',
  'DIRECT_REASSIGN',
  'REASSIGN_PAID_CASE',
  'BULK_FILE_UPLOAD',
  'MASTER_IMPORT',
];

export function OwnershipLedgerPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  const view: LedgerViewMode = searchParams.get('view') === 'intervals' ? 'intervals' : 'cases';
  const ownershipFilter = (searchParams.get('ownership_filter') ?? 'ALL').toUpperCase() as OwnershipDepth;
  const urlClientId = searchParams.get('client_id') ?? '';
  const effectiveClientId =
    urlClientId || (selectedClientId !== 'ALL' ? String(selectedClientId) : '');
  const city = searchParams.get('city') ?? '';
  const bucket = searchParams.get('bucket') ?? '';
  const executiveId = searchParams.get('executive_id') ?? '';
  const assignmentType = searchParams.get('assignment_type') ?? '';
  const dateFrom = searchParams.get('date_from') ?? '';
  const dateTo = searchParams.get('date_to') ?? '';
  const qParam = searchParams.get('q') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(25, Number(searchParams.get('per_page') ?? 25) || 25));
  const activeCaseId = searchParams.get('caseId') ? Number(searchParams.get('caseId')) : null;

  const [searchInput, setSearchInput] = useState(qParam);
  const [data, setData] = useState<OwnershipLedgerResponse | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPivot, setExportingPivot] = useState(false);
  const [expandedCaseIds, setExpandedCaseIds] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v || (k === 'ownership_filter' && v === 'ALL') || (k === 'view' && v === 'cases')) {
          next.delete(k);
        } else {
          next.set(k, v);
        }
      }
      if (resetPage && !('page' in patch)) {
        next.set('page', '1');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  useEffect(() => {
    if (searchInput === qParam) return;
    const t = setTimeout(() => {
      updateParams({ q: searchInput.trim() || null });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, qParam, updateParams]);

  useEffect(() => {
    if (!isManagement) return;
    apiRequest<ClientRecord[]>('/clients?per_page=200')
      .then((res) => setClients(res.data))
      .catch(() => {
        // Non-fatal
      });
  }, [isManagement]);

  const buildQueryString = useCallback(
    (includePaging = true) => {
      const q = new URLSearchParams();
      q.set('view', view);
      if (ownershipFilter !== 'ALL') q.set('ownership_filter', ownershipFilter);
      if (effectiveClientId) q.set('client_id', effectiveClientId);
      if (city) q.set('city', city);
      if (bucket) q.set('bucket', bucket);
      if (executiveId) q.set('executive_id', executiveId);
      if (assignmentType) q.set('assignment_type', assignmentType);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      if (qParam) q.set('q', qParam);
      if (includePaging) {
        q.set('page', String(page));
        q.set('per_page', String(perPage));
      }
      return q.toString();
    },
    [
      view,
      ownershipFilter,
      effectiveClientId,
      city,
      bucket,
      executiveId,
      assignmentType,
      dateFrom,
      dateTo,
      qParam,
      page,
      perPage,
    ]
  );

  const loadLedger = useCallback(async () => {
    if (!isManagement) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<OwnershipLedgerResponse>(`/ownership/ledger?${buildQueryString(true)}`);
      setData(res.data);
      setTotal(res.meta?.total ?? res.data.rows.length);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Unable to load ownership ledger.');
    } finally {
      setLoading(false);
    }
  }, [isManagement, buildQueryString]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handleExportLedgerCsv = async () => {
    setExporting(true);
    try {
      const reqId = await downloadAuthenticatedFile(
        `/ownership/ledger/export?${buildQueryString(false)}`,
        `mahavtaar_ownership_${view}.csv`
      );
      pushToast({
        kind: 'success',
        title: `Ownership ${view === 'intervals' ? 'Interval Timeline' : 'Handover Summary'} exported`,
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: err instanceof ApiRequestError ? err.message : 'Ownership CSV export failed.',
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
      if (city) q.set('city', city);
      if (bucket) q.set('bucket', bucket);
      if (dateFrom) q.set('date_from', dateFrom);
      if (dateTo) q.set('date_to', dateTo);
      const reqId = await downloadAuthenticatedFile(
        `/exports/pivot-master.csv${q.toString() ? `?${q.toString()}` : ''}`,
        'mahavtaar_pivot_master.csv'
      );
      pushToast({
        kind: 'success',
        title: 'Pivot Master CSV exported',
        message: 'Flat numeric-clean dataset downloaded.',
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

  if (!isManagement) {
    return <Navigate to="/employee" replace />;
  }

  const summary = data?.summary;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const hasFilters = Boolean(
    urlClientId ||
      ownershipFilter !== 'ALL' ||
      city ||
      bucket ||
      executiveId ||
      assignmentType ||
      dateFrom ||
      dateTo ||
      qParam
  );

  const toggleCaseExpand = (caseId: number) => {
    setExpandedCaseIds((prev) => ({ ...prev, [caseId]: !prev[caseId] }));
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Case Ownership &amp; Handover Ledger
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Immutable ownership history per Agreement ID · Held From / To timestamps in Asia/Kolkata (IST) ·
            Track never-assigned cases, single-owner accounts, and multi-executive handovers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={loadLedger}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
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
            variant="primary"
            size="sm"
            onClick={handleExportLedgerCsv}
            loading={exporting}
            iconLeft={<Download className="w-3.5 h-3.5" />}
          >
            Export Ownership CSV
          </Button>
        </div>
      </div>

      {/* 5 Summary KPIs */}
      <section aria-label="Ownership depth summary" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Total Cases in Scope"
          value={formatCount(summary?.total_cases ?? 0)}
          secondaryValue={summary ? `POS ${formatINRCompact(summary.total_pos)}` : 'POS ₹0'}
          icon={<Users className="w-4 h-4" />}
          loading={loading}
          onClick={() => updateParams({ ownership_filter: null })}
        />
        <KpiCard
          label="Never Assigned (0 Owners)"
          value={formatCount(summary?.never_assigned_cases ?? 0)}
          secondaryValue="Zero historical intervals"
          icon={<Clock className="w-4 h-4" />}
          loading={loading}
          onClick={() =>
            updateParams({
              ownership_filter: ownershipFilter === 'NEVER_ASSIGNED' ? null : 'NEVER_ASSIGNED',
              view: 'cases',
            })
          }
        />
        <KpiCard
          label="Single-Owner Cases (1)"
          value={formatCount(summary?.single_owner_cases ?? 0)}
          secondaryValue="Held by exactly 1 executive"
          icon={<UserCheck className="w-4 h-4" />}
          loading={loading}
          onClick={() =>
            updateParams({
              ownership_filter: ownershipFilter === 'SINGLE_OWNER' ? null : 'SINGLE_OWNER',
            })
          }
        />
        <KpiCard
          label="Multi-Owner Handovers (2+)"
          value={formatCount(summary?.multi_owner_cases ?? 0)}
          secondaryValue="Transferred or reassigned 2+ times"
          icon={<History className="w-4 h-4" />}
          loading={loading}
          onClick={() =>
            updateParams({
              ownership_filter: ownershipFilter === 'MULTI_OWNER' ? null : 'MULTI_OWNER',
            })
          }
        />
        <KpiCard
          label="Ownership Intervals"
          value={formatCount(summary?.total_intervals ?? 0)}
          secondaryValue={`${formatCount(summary?.open_intervals ?? 0)} Open · ${formatCount(summary?.closed_intervals ?? 0)} Closed`}
          icon={<History className="w-4 h-4" />}
          loading={loading}
          onClick={() => updateParams({ view: 'intervals' })}
        />
      </section>

      {/* Filter & View Switch Bar */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Ownership ledger view mode" className="inline-flex rounded-[6px] border border-[var(--border-default)] overflow-hidden">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'cases'}
              onClick={() => updateParams({ view: 'cases' })}
              className={`px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap cursor-pointer ${
                view === 'cases'
                  ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              Case Handover Summary ({formatCount(summary?.total_cases ?? 0)})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'intervals'}
              onClick={() => updateParams({ view: 'intervals' })}
              className={`px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap cursor-pointer border-l border-[var(--border-default)] ${
                view === 'intervals'
                  ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              Interval Timeline Ledger ({formatCount(summary?.total_intervals ?? 0)})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-[var(--text-muted)] flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" /> Ownership Depth:
            </span>
            {([
              { key: 'ALL', label: 'All Cases' },
              { key: 'NEVER_ASSIGNED', label: 'Never Assigned (0)' },
              { key: 'SINGLE_OWNER', label: 'Single Owner (1)' },
              { key: 'MULTI_OWNER', label: 'Multi-Owner (2+)' },
            ] as const).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => updateParams({ ownership_filter: opt.key })}
                className={`px-2.5 py-1 rounded-[6px] text-[12px] whitespace-nowrap cursor-pointer border ${
                  ownershipFilter === opt.key
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                    : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {opt.label}
              </button>
            ))}

            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}
                iconLeft={<X className="w-3.5 h-3.5" />}
              >
                Reset
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end pt-2 border-t border-[var(--border-default)]">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              aria-label="Search ownership ledger"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Agreement ID, customer, executive chain…"
              className="focus-ring w-full min-h-[36px] pl-9 pr-3 py-1 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)]"
            />
          </div>

          <select
            aria-label="Filter by client"
            value={urlClientId}
            onChange={(e) => updateParams({ client_id: e.target.value || null })}
            className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">{selectedClientId !== 'ALL' ? 'Header Client Scope' : 'All Clients'}</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by city"
            value={city}
            onChange={(e) => updateParams({ city: e.target.value || null })}
            className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">All Cities</option>
            {(data?.facets.cities ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by bucket"
            value={bucket}
            onChange={(e) => updateParams({ bucket: e.target.value || null })}
            className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">All Buckets</option>
            {(data?.facets.buckets ?? []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by executive"
            value={executiveId}
            onChange={(e) => updateParams({ executive_id: e.target.value || null })}
            className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">All Executives</option>
            {(data?.facets.executives ?? []).map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.full_name} ({ex.employee_code})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assignment type"
            value={assignmentType}
            onChange={(e) => updateParams({ assignment_type: e.target.value || null })}
            className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">All Assignment Types</option>
            {ASSIGNMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-muted)]">
          <label className="inline-flex items-center gap-1.5">
            <span>Assigned From:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => updateParams({ date_from: e.target.value || null })}
              className="focus-ring min-h-[32px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>To:</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => updateParams({ date_to: e.target.value || null })}
              className="focus-ring min-h-[32px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
            />
          </label>
        </div>
      </section>

      {/* Main Table */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-5 space-y-2 animate-pulse">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-10 rounded bg-[var(--bg-subtle)]" />
              ))}
            </div>
          ) : error ? (
            <div className="py-10 px-4 text-center">
              <div className="text-[13px] text-[var(--status-danger-fg)] mb-2">{error}</div>
              <Button variant="secondary" size="sm" onClick={loadLedger}>
                Retry
              </Button>
            </div>
          ) : !data || data.rows.length === 0 ? (
            <div className="py-10 px-4 text-center text-[13px] text-[var(--text-muted)]">
              No ownership records match the active filters.
            </div>
          ) : view === 'cases' ? (
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-2 w-8" aria-label="Expand handover intervals" />
                  <th className="py-2.5 px-3 whitespace-nowrap">Agreement ID</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Customer</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">City · Bucket</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Owners (#)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Current Owner</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">First Assigned (IST)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Current Since (IST)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Days Held</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Ownership Chain</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">POS</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {(data.rows as OwnershipLedgerCaseRow[]).map((row) => {
                  const isExpanded = Boolean(expandedCaseIds[row.case_id]);
                  return (
                    <Fragment key={row.case_id}>
                      <tr
                        onClick={() => updateParams({ caseId: String(row.case_id) }, false)}
                        className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                      >
                        <td
                          className="py-2 px-2 text-center"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (row.intervals.length > 0) toggleCaseExpand(row.case_id);
                          }}
                        >
                          {row.intervals.length > 0 ? (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`Toggle intervals for ${row.agreement_id}`}
                              className="focus-ring p-1 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer inline-flex"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>
                          ) : (
                            <span className="text-[var(--text-muted)]">·</span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-[var(--brand-primary)] whitespace-nowrap">
                          {row.agreement_id}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-medium text-[var(--text-primary)]">{row.customer_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.client_name}</div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span>{row.city}</span>
                          <span className="text-[var(--text-muted)]"> · {row.bucket}</span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <StatusBadge status={row.case_status} />
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          {row.owner_count === 0 ? (
                            <span className="text-[var(--status-warn-fg)] font-medium">0 (Never)</span>
                          ) : row.owner_count === 1 ? (
                            <span className="font-medium text-[var(--text-primary)]">1 Owner</span>
                          ) : (
                            <span className="font-semibold text-[var(--brand-primary)]">
                              {row.owner_count} Handovers
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {row.current_owner_name ? (
                            <div>
                              <div className="font-medium text-[var(--text-primary)]">
                                {row.current_owner_name}
                              </div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                {row.current_owner_code}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[var(--text-muted)]">Unassigned</span>
                          )}
                        </td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                          {row.first_assigned_at ? `${formatISTDateTime(row.first_assigned_at)}` : '—'}
                        </td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                          {row.current_assigned_at ? `${formatISTDateTime(row.current_assigned_at)}` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          {row.current_assigned_at ? `${formatCount(row.days_with_current_owner)}d` : '—'}
                        </td>
                        <td
                          className="py-2 px-3 max-w-[260px] truncate text-[var(--text-secondary)]"
                          title={row.prior_owners_chain || 'Never assigned'}
                        >
                          {row.prior_owners_chain || 'Never assigned'}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-medium whitespace-nowrap">
                          {formatINR(row.principal_outstanding)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap text-[var(--status-ok-fg)]">
                          {formatINR(row.total_paid)}
                        </td>
                      </tr>

                      {isExpanded && row.intervals.length > 0 && (
                        <tr key={`${row.case_id}-intervals`} className="bg-[var(--bg-canvas)]">
                          <td colSpan={13} className="p-3.5 border-t border-[var(--border-default)]">
                            <div className="text-[11px] font-semibold text-[var(--text-primary)] mb-2">
                              Ownership Intervals for {row.agreement_id} ({row.intervals.length} interval
                              {row.intervals.length > 1 ? 's' : ''})
                            </div>
                            <div className="border border-[var(--border-default)] rounded-[6px] bg-[var(--bg-surface)] overflow-x-auto">
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                                    <th className="py-1.5 px-2.5">Ref</th>
                                    <th className="py-1.5 px-2.5">Executive</th>
                                    <th className="py-1.5 px-2.5">Assignment Type</th>
                                    <th className="py-1.5 px-2.5">Held From (IST)</th>
                                    <th className="py-1.5 px-2.5">Held To (IST)</th>
                                    <th className="py-1.5 px-2.5 text-right">Days</th>
                                    <th className="py-1.5 px-2.5 text-right" style={{ color: 'var(--pay-dac)' }}>
                                      DAC Paid
                                    </th>
                                    <th className="py-1.5 px-2.5 text-right" style={{ color: 'var(--pay-ecs)' }}>
                                      ECS Paid
                                    </th>
                                    <th className="py-1.5 px-2.5 text-right" style={{ color: 'var(--pay-special)' }}>
                                      SPECIAL Paid
                                    </th>
                                    <th className="py-1.5 px-2.5 text-right">Total Paid</th>
                                    <th className="py-1.5 px-2.5">State</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border-default)]">
                                  {row.intervals.map((iv) => (
                                    <tr key={iv.interval_id}>
                                      <td className="py-1.5 px-2.5 font-mono text-[var(--text-muted)]">
                                        {iv.interval_ref}
                                      </td>
                                      <td className="py-1.5 px-2.5 font-medium text-[var(--text-primary)] whitespace-nowrap">
                                        {iv.executive_name} ({iv.employee_code})
                                      </td>
                                      <td className="py-1.5 px-2.5 font-mono text-[var(--text-secondary)]">
                                        {iv.assignment_type}
                                      </td>
                                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap">
                                        {iv.assigned_ist}
                                      </td>
                                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap">
                                        {iv.state === 'OPEN' ? (
                                          <span className="font-semibold text-[var(--status-ok-fg)]">
                                            Active Now
                                          </span>
                                        ) : (
                                          iv.released_ist
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right tabular-nums">
                                        {formatCount(iv.duration_days)}d
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right tabular-nums" style={{ color: 'var(--pay-dac)' }}>
                                        {formatINR(iv.interval_dac)}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right tabular-nums" style={{ color: 'var(--pay-ecs)' }}>
                                        {formatINR(iv.interval_ecs)}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right tabular-nums" style={{ color: 'var(--pay-special)' }}>
                                        {formatINR(iv.interval_special)}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right tabular-nums font-semibold">
                                        {formatINR(iv.interval_total_paid)}
                                      </td>
                                      <td className="py-1.5 px-2.5 font-medium">
                                        {iv.state === 'OPEN' ? (
                                          <span className="text-[var(--status-ok-fg)]">OPEN</span>
                                        ) : (
                                          <span className="text-[var(--text-muted)]">CLOSED</span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3 whitespace-nowrap">Interval Ref</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Agreement ID</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Customer · City · Bucket</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Executive</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Assignment Type</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Held From (IST)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Held To (IST)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Days Held</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-dac)' }}>
                    DAC Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-ecs)' }}>
                    ECS Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap" style={{ color: 'var(--pay-special)' }}>
                    SPECIAL Paid
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Interval Total</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {(data.rows as OwnershipLedgerIntervalItem[]).map((iv) => (
                  <tr
                    key={iv.interval_id}
                    onClick={() => updateParams({ caseId: String(iv.case_id) }, false)}
                    className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  >
                    <td className="py-2 px-3 font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {iv.interval_ref}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-[var(--brand-primary)] whitespace-nowrap">
                      {iv.agreement_id}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--text-primary)]">{iv.customer_name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {iv.city} · {iv.bucket}
                      </div>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--text-primary)]">{iv.executive_name}</div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">{iv.employee_code}</div>
                    </td>
                    <td className="py-2 px-3 font-mono text-[var(--text-secondary)] whitespace-nowrap">
                      {iv.assignment_type}
                    </td>
                    <td className="py-2 px-3 tabular-nums whitespace-nowrap">{iv.assigned_ist}</td>
                    <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                      {iv.state === 'OPEN' ? (
                        <span className="font-semibold text-[var(--status-ok-fg)]">Active Now</span>
                      ) : (
                        iv.released_ist
                      )}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                      {formatCount(iv.duration_days)}d
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-dac)' }}>
                      {formatINR(iv.interval_dac)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-ecs)' }}>
                      {formatINR(iv.interval_ecs)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap" style={{ color: 'var(--pay-special)' }}>
                      {formatINR(iv.interval_special)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold whitespace-nowrap">
                      {formatINR(iv.interval_total_paid)}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-medium">
                      {iv.state === 'OPEN' ? (
                        <span className="text-[var(--status-ok-fg)]">OPEN</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">CLOSED</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
          <div className="tabular-nums">
            Showing page {page} of {totalPages} ({formatCount(total)} total records)
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Rows per page"
              value={perPage}
              onChange={(e) => updateParams({ per_page: e.target.value, page: '1' }, false)}
              className="focus-ring min-h-[30px] px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
            >
              <option value="25">25 / page</option>
              <option value="50">50 / page</option>
              <option value="100">100 / page</option>
              <option value="200">200 / page</option>
            </select>
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => updateParams({ page: String(page - 1) }, false)}
            >
              Prev
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => updateParams({ page: String(page + 1) }, false)}
            >
              Next
            </Button>
          </div>
        </div>
      </section>

      {/* 360° Case Drawer */}
      <CaseDrawer
        caseId={activeCaseId}
        onClose={() => updateParams({ caseId: null }, false)}
        onUpdated={loadLedger}
      />
    </div>
  );
}
