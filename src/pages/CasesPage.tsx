import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  Download,
  Filter,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatRelativeTime } from '../lib/format';
import type { CaseRecord, ClientRecord, SavedViewRecord } from '../types/domain';

interface CaseFacets {
  buckets: string[];
  cities: string[];
  owners: Array<{ id: number; full_name: string; employee_code: string }>;
}

const FILTER_KEYS = [
  'q',
  'client_id',
  'assignment_state',
  'case_status',
  'settlement_status',
  'payment_state',
  'bucket',
  'city',
  'owner_id',
  'pos_min',
  'pos_max',
  'emi_min',
  'emi_max',
] as const;

const CASE_STATUS_OPTIONS = [
  'UNASSIGNED',
  'ACTIVE',
  'RELEASE_REQUESTED',
  'READY_TO_ASSIGN',
  'ALREADY_PAID',
  'ROLLBACK_ASSIGNED',
  'ROLLBACK_CLOSED',
  'RESTRICTED',
];

function sumDecimalStrings(values: string[]): string {
  let totalPaise = 0n;
  for (const val of values) {
    const clean = (val || '0').trim();
    const neg = clean.startsWith('-');
    const unsigned = neg ? clean.slice(1) : clean;
    const [whole, frac = ''] = unsigned.split('.');
    const padded = (frac + '00').slice(0, 2);
    const paise = BigInt(whole || '0') * 100n + BigInt(padded);
    totalPaise += neg ? -paise : paise;
  }
  const sign = totalPaise < 0n ? '-' : '';
  const abs = totalPaise < 0n ? -totalPaise : totalPaise;
  const w = abs / 100n;
  const f = (abs % 100n).toString().padStart(2, '0');
  return `${sign}${w.toString()}.${f}`;
}

export function CasesPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  // Filters & pagination parsed from URL
  const qParam = searchParams.get('q') ?? '';
  const clientParam = searchParams.get('client_id') ?? '';
  const assignParam = searchParams.get('assignment_state') ?? '';
  const statusParam = searchParams.get('case_status') ?? '';
  const settlementParam = searchParams.get('settlement_status') ?? '';
  const paymentStateParam = searchParams.get('payment_state') ?? '';
  const bucketParam = searchParams.get('bucket') ?? '';
  const cityParam = searchParams.get('city') ?? '';
  const ownerParam = searchParams.get('owner_id') ?? '';
  const posMinParam = searchParams.get('pos_min') ?? '';
  const posMaxParam = searchParams.get('pos_max') ?? '';
  const emiMinParam = searchParams.get('emi_min') ?? '';
  const emiMaxParam = searchParams.get('emi_max') ?? '';
  const sortKey = searchParams.get('sort') ?? 'principal_outstanding';
  const sortOrder = (searchParams.get('order') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(25, Number(searchParams.get('per_page') ?? 25) || 25));
  const activeCaseId = searchParams.get('caseId') ? Number(searchParams.get('caseId')) : null;

  const effectiveClientId =
    clientParam || (selectedClientId !== 'ALL' ? String(selectedClientId) : '');

  const [searchInput, setSearchInput] = useState(qParam);
  const [showRangeFilters, setShowRangeFilters] = useState(
    Boolean(posMinParam || posMaxParam || emiMinParam || emiMaxParam)
  );

  // Data state
  const [rows, setRows] = useState<CaseRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPos, setTotalPos] = useState('0.00');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [facets, setFacets] = useState<CaseFacets>({ buckets: [], cities: [], owners: [] });
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [savedViews, setSavedViews] = useState<SavedViewRecord[]>([]);

  // Selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);
  const [bulkLockAction, setBulkLockAction] = useState<'lock' | 'unlock' | null>(null);
  const [exporting, setExporting] = useState(false);

  // Save view modal/inline popover
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [viewShared, setViewShared] = useState(true);
  const [savingView, setSavingView] = useState(false);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === '') next.delete(k);
        else next.set(k, v);
      }
      if (resetPage) next.set('page', '1');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // Debounce text search into URL
  useEffect(() => {
    if (searchInput === qParam) return;
    const t = setTimeout(() => {
      updateParams({ q: searchInput.trim() || null });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, qParam, updateParams]);

  const buildApiQueryString = useCallback(() => {
    const qs = new URLSearchParams();
    if (qParam) qs.set('q', qParam);
    if (effectiveClientId) qs.set('client_id', effectiveClientId);
    if (assignParam) qs.set('assignment_state', assignParam);
    if (statusParam) qs.set('case_status', statusParam);
    if (settlementParam) qs.set('settlement_status', settlementParam);
    if (paymentStateParam) qs.set('payment_state', paymentStateParam);
    if (bucketParam) qs.set('bucket', bucketParam);
    if (cityParam) qs.set('city', cityParam);
    if (ownerParam) qs.set('owner_id', ownerParam);
    if (posMinParam) qs.set('pos_min', posMinParam);
    if (posMaxParam) qs.set('pos_max', posMaxParam);
    if (emiMinParam) qs.set('emi_min', emiMinParam);
    if (emiMaxParam) qs.set('emi_max', emiMaxParam);
    qs.set('sort', sortKey);
    qs.set('order', sortOrder);
    qs.set('page', String(page));
    qs.set('per_page', String(perPage));
    return qs.toString();
  }, [
    qParam,
    effectiveClientId,
    assignParam,
    statusParam,
    settlementParam,
    paymentStateParam,
    bucketParam,
    cityParam,
    ownerParam,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    sortKey,
    sortOrder,
    page,
    perPage,
  ]);

  const loadMeta = useCallback(async () => {
    if (!isManagement) return;
    try {
      const [fRes, cRes, vRes] = await Promise.all([
        apiRequest<CaseFacets>('/cases/facets'),
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
        apiRequest<SavedViewRecord[]>('/saved-views?entity_type=cases'),
      ]);
      setFacets(fRes.data);
      setClients(cRes.data);
      setSavedViews(vRes.data);
    } catch {
      // Non-fatal metadata load
    }
  }, [isManagement]);

  const loadCases = useCallback(async () => {
    if (!isManagement) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<CaseRecord[]>(`/cases?${buildApiQueryString()}`);
      setRows(res.data);
      setTotal(res.meta?.total ?? res.data.length);
      setTotalPos(res.meta?.total_pos ?? '0.00');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cases.');
    } finally {
      setLoading(false);
    }
  }, [isManagement, buildApiQueryString]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const handleSortChange = (key: string) => {
    const nextOrder = sortKey === key && sortOrder === 'desc' ? 'asc' : 'desc';
    updateParams({ sort: key, order: nextOrder }, false);
  };

  const resetFilters = () => {
    const next = new URLSearchParams();
    next.set('page', '1');
    next.set('per_page', String(perPage));
    setSearchInput('');
    setSearchParams(next, { replace: true });
  };

  const handleApplySavedView = (view: SavedViewRecord) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(view.config)) {
      if (v) next.set(k, String(v));
    }
    next.set('page', '1');
    next.set('per_page', String(perPage));
    setSearchInput(view.config.q ?? '');
    setSearchParams(next, { replace: true });
    pushToast({ kind: 'info', title: `Applied view: ${view.name}` });
  };

  const handleSaveView = async (e: FormEvent) => {
    e.preventDefault();
    if (!viewName.trim()) return;
    setSavingView(true);
    try {
      const config: Record<string, string> = {};
      for (const k of FILTER_KEYS) {
        const val = k === 'client_id' ? effectiveClientId : searchParams.get(k) ?? '';
        if (val) config[k] = val;
      }
      if (sortKey !== 'principal_outstanding') config.sort = sortKey;
      if (sortOrder !== 'desc') config.order = sortOrder;

      const res = await apiRequest<SavedViewRecord>('/saved-views', {
        method: 'POST',
        body: {
          name: viewName.trim(),
          entity_type: 'cases',
          is_shared: viewShared,
          config,
        },
      });
      setSavedViews((prev) => [...prev, res.data]);
      setViewName('');
      setSaveViewOpen(false);
      pushToast({ kind: 'success', title: 'Saved view created', requestId: res.requestId });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Failed to save view', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSavingView(false);
    }
  };

  const handleDeleteView = async (view: SavedViewRecord) => {
    try {
      await apiRequest(`/saved-views/${view.id}`, { method: 'DELETE' });
      setSavedViews((prev) => prev.filter((v) => v.id !== view.id));
      pushToast({ kind: 'info', title: `Removed view: ${view.name}` });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not delete view', message: err.message });
      }
    }
  };

  const handleExportCsv = async (onlySelected = false) => {
    setExporting(true);
    try {
      const qs = new URLSearchParams(buildApiQueryString());
      if (onlySelected && selectedIds.length > 0) {
        qs.set('ids', selectedIds.join(','));
      }
      const reqId = await downloadAuthenticatedFile(
        `/cases/export?${qs.toString()}`,
        'mahavtaar_cases_export.csv'
      );
      pushToast({
        kind: 'success',
        title: onlySelected
          ? `Exported ${selectedIds.length} selected cases`
          : `Exported ${formatCount(total)} filtered cases`,
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'Unable to export CSV.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleBulkLockConfirm = async () => {
    if (!bulkLockAction || selectedIds.length === 0) return;
    let succeeded = 0;
    let lastReqId = '';
    for (const id of selectedIds) {
      const res = await apiRequest(`/cases/${id}/${bulkLockAction}`, { method: 'POST', body: {} });
      lastReqId = res.requestId;
      succeeded++;
    }
    pushToast({
      kind: 'success',
      title: `${bulkLockAction === 'lock' ? 'Locked' : 'Unlocked'} ${succeeded} cases`,
      requestId: lastReqId,
    });
    setBulkLockAction(null);
    setSelectedIds([]);
    await loadCases();
  };

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (qParam) chips.push({ key: 'q', label: `Search: "${qParam}"`, clear: () => updateParams({ q: null }) });
    if (clientParam) {
      const name = clients.find((c) => String(c.id) === clientParam)?.code ?? clientParam;
      chips.push({ key: 'client', label: `Client: ${name}`, clear: () => updateParams({ client_id: null }) });
    }
    if (assignParam) {
      chips.push({ key: 'assign', label: `Assignment: ${assignParam}`, clear: () => updateParams({ assignment_state: null }) });
    }
    if (statusParam) {
      chips.push({ key: 'status', label: `Status: ${statusParam}`, clear: () => updateParams({ case_status: null }) });
    }
    if (settlementParam) {
      chips.push({ key: 'settlement', label: `Settlement: ${settlementParam}`, clear: () => updateParams({ settlement_status: null }) });
    }
    if (paymentStateParam) {
      chips.push({ key: 'payment_state', label: `Payment: ${paymentStateParam}`, clear: () => updateParams({ payment_state: null }) });
    }
    if (bucketParam) {
      chips.push({ key: 'bucket', label: `Bucket: ${bucketParam}`, clear: () => updateParams({ bucket: null }) });
    }
    if (cityParam) {
      chips.push({ key: 'city', label: `City: ${cityParam}`, clear: () => updateParams({ city: null }) });
    }
    if (ownerParam) {
      const name = facets.owners.find((o) => String(o.id) === ownerParam)?.full_name ?? ownerParam;
      chips.push({ key: 'owner', label: `Owner: ${name}`, clear: () => updateParams({ owner_id: null }) });
    }
    if (posMinParam || posMaxParam) {
      chips.push({
        key: 'pos',
        label: `POS: ${posMinParam || '0'} – ${posMaxParam || '∞'}`,
        clear: () => updateParams({ pos_min: null, pos_max: null }),
      });
    }
    if (emiMinParam || emiMaxParam) {
      chips.push({
        key: 'emi',
        label: `EMI: ${emiMinParam || '0'} – ${emiMaxParam || '∞'}`,
        clear: () => updateParams({ emi_min: null, emi_max: null }),
      });
    }
    return chips;
  }, [
    qParam,
    clientParam,
    assignParam,
    statusParam,
    settlementParam,
    paymentStateParam,
    bucketParam,
    cityParam,
    ownerParam,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    clients,
    facets.owners,
    updateParams,
  ]);

  const selectedPosSum = useMemo(() => {
    const selectedRows = rows.filter((r) => selectedIds.includes(r.id));
    return sumDecimalStrings(selectedRows.map((r) => r.principal_outstanding));
  }, [rows, selectedIds]);

  const columns: DataTableColumn<CaseRecord>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      sortable: true,
      hideable: false,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>
          {r.is_locked && (
            <span title="Locked" className="text-[var(--status-danger-fg)] inline-flex">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          )}
        </div>
      ),
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">Unique Total ({formatCount(total)})</span>,
    },
    {
      key: 'customer_name',
      header: 'Customer',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[12px] text-[var(--text-muted)] tabular-nums">{r.mobile_number}</div>
        </div>
      ),
    },
    {
      key: 'client_name',
      header: 'Client',
      render: (r) => (
        <div>
          <div className="text-[var(--text-primary)]">{r.client_name}</div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.client_code}</div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'City / Bucket',
      sortable: true,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span className="text-[var(--text-primary)]">{r.city}</span>
          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
            {r.bucket}
          </span>
        </div>
      ),
    },
    {
      key: 'owner_name',
      header: 'Current Owner',
      render: (r) =>
        r.owner_name ? (
          <div>
            <div className="text-[var(--text-primary)]">{r.owner_name}</div>
            <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.owner_code}</div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">Unassigned</span>
        ),
    },
    {
      key: 'case_status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={r.case_status} />
          {r.case_status !== 'ALREADY_PAID' &&
            (r.settlement_status === 'PARTIAL_PAID' ||
              r.settlement_status === 'PENDING_CONFIRMATION') && (
              <StatusBadge status={r.settlement_status} />
            )}
        </div>
      ),
    },
    {
      key: 'emi_amount',
      header: 'EMI',
      align: 'right',
      sortable: true,
      render: (r) => <span className="tabular-nums">{formatINR(r.emi_amount)}</span>,
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      sortable: true,
      hideable: false,
      render: (r) => <span className="font-semibold tabular-nums">{formatINR(r.principal_outstanding)}</span>,
      footerRender: () => (
        <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(totalPos)}</span>
      ),
    },
    {
      key: 'last_feedback_text',
      header: 'Latest Feedback',
      render: (r) =>
        r.last_feedback_text ? (
          <div className="max-w-[200px]">
            <div className="truncate text-[var(--text-secondary)] text-[12px]">{r.last_feedback_text}</div>
            <div className="text-[11px] text-[var(--text-muted)]">{formatRelativeTime(r.last_feedback_at)}</div>
          </div>
        ) : (
          <span className="text-[12px] text-[var(--text-muted)]">—</span>
        ),
    },
  ];

  if (!isManagement) {
    return <Navigate to="/my-cases" replace />;
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">Case Register</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Canonical loan accounts across authorized clients · Unique POS{' '}
            <strong className="font-semibold text-[var(--text-primary)] tabular-nums" title={formatINR(totalPos)}>
              {formatINRCompact(totalPos)}
            </strong>{' '}
            across <strong className="font-semibold text-[var(--text-primary)] tabular-nums">{formatCount(total)}</strong> cases
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={loadCases}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleExportCsv(false)}
            loading={exporting}
            iconLeft={<Download className="w-3.5 h-3.5" />}
          >
            Export CSV
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/imports')}
            iconLeft={<Upload className="w-3.5 h-3.5" />}
          >
            Import Master
          </Button>
        </div>
      </div>

      {/* Saved Views Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-muted)] mr-1">
            <Bookmark className="w-3.5 h-3.5" aria-hidden="true" /> Views:
          </span>
          {savedViews.map((v) => (
            <div
              key={v.id}
              className="inline-flex items-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
            >
              <button
                type="button"
                onClick={() => handleApplySavedView(v)}
                className="focus-ring px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-l-[6px] cursor-pointer whitespace-nowrap"
              >
                {v.name}
                {v.is_shared && <span className="ml-1 text-[10px] text-[var(--text-muted)]">(Shared)</span>}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteView(v)}
                aria-label={`Delete saved view ${v.name}`}
                className="focus-ring px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--status-danger-fg)] border-l border-[var(--border-default)] rounded-r-[6px] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>

        <div className="relative">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSaveViewOpen((o) => !o)}
            iconLeft={<Plus className="w-3.5 h-3.5" />}
          >
            Save Current View
          </Button>
          {saveViewOpen && (
            <form
              onSubmit={handleSaveView}
              style={{ boxShadow: 'var(--shadow-overlay)' }}
              className="absolute right-0 mt-1.5 w-72 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 z-20 flex flex-col gap-2.5"
            >
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">Save Filter View</div>
              <input
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
                required
                placeholder="e.g. Indore High POS Unassigned"
                className="focus-ring w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
              />
              <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={viewShared}
                  onChange={(e) => setViewShared(e.target.checked)}
                />
                Share with Management team
              </label>
              <div className="flex justify-end gap-1.5">
                <Button type="button" variant="secondary" size="sm" onClick={() => setSaveViewOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingView}>
                  Save
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
          <div className="lg:col-span-2 relative">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              aria-label="Search cases"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Agreement ID, customer, mobile, owner…"
              className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>

          <select
            aria-label="Filter by client"
            value={clientParam}
            onChange={(e) => updateParams({ client_id: e.target.value || null })}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assignment"
            value={assignParam}
            onChange={(e) => updateParams({ assignment_state: e.target.value || null })}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Assignment</option>
            <option value="ASSIGNED">Assigned</option>
            <option value="UNASSIGNED">Unassigned</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusParam}
            onChange={(e) => updateParams({ case_status: e.target.value || null })}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Statuses</option>
            {CASE_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by bucket"
            value={bucketParam}
            onChange={(e) => updateParams({ bucket: e.target.value || null })}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Buckets</option>
            {facets.buckets.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by city"
            value={cityParam}
            onChange={(e) => updateParams({ city: e.target.value || null })}
            className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Cities</option>
            {facets.cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by payment state"
              value={paymentStateParam}
              onChange={(e) => updateParams({ payment_state: e.target.value || null })}
              className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">All Payment States</option>
              <option value="PAID">Paid (Confirmed Settled)</option>
              <option value="UNPAID">Unpaid</option>
              <option value="UNCLASSIFIED">Unclassified / Exceptions</option>
              <option value="PARTIAL">Has Partial Payment</option>
            </select>

            <select
              aria-label="Filter by owner"
              value={ownerParam}
              onChange={(e) => updateParams({ owner_id: e.target.value || null })}
              className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">Any Owner</option>
              {facets.owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.full_name} ({o.employee_code})
                </option>
              ))}
            </select>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowRangeFilters((v) => !v)}
              iconLeft={<SlidersHorizontal className="w-3.5 h-3.5" />}
            >
              {showRangeFilters ? 'Hide POS / EMI Range' : 'POS / EMI Range'}
            </Button>
          </div>

          {activeChips.length > 0 && (
            <Button variant="ghost" size="sm" onClick={resetFilters} iconLeft={<Filter className="w-3.5 h-3.5" />}>
              Reset filters
            </Button>
          )}
        </div>

        {showRangeFilters && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--border-default)]">
            <input
              type="number"
              min="0"
              placeholder="Min POS (₹)"
              value={posMinParam}
              onChange={(e) => updateParams({ pos_min: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
            <input
              type="number"
              min="0"
              placeholder="Max POS (₹)"
              value={posMaxParam}
              onChange={(e) => updateParams({ pos_max: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
            <input
              type="number"
              min="0"
              placeholder="Min EMI (₹)"
              value={emiMinParam}
              onChange={(e) => updateParams({ emi_min: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
            <input
              type="number"
              min="0"
              placeholder="Max EMI (₹)"
              value={emiMaxParam}
              onChange={(e) => updateParams({ emi_max: e.target.value || null })}
              className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>
        )}

        {activeChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {activeChips.map((ch) => (
              <span
                key={ch.key}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] bg-[var(--brand-tint)] text-[var(--brand-primary)] text-[12px] font-medium"
              >
                {ch.label}
                <button
                  type="button"
                  onClick={ch.clear}
                  aria-label={`Remove ${ch.label}`}
                  className="hover:opacity-75 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* DataTable */}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadCases}
        hasActiveFilters={activeChips.length > 0}
        onResetFilters={resetFilters}
        emptyTitle="No cases found"
        emptyDescription="Import a Master Allocation file to register loan accounts."
        emptyAction={
          <Button variant="primary" size="sm" onClick={() => navigate('/imports')}>
            Go to Master Import
          </Button>
        }
        onRowClick={(r) => updateParams({ caseId: String(r.id) }, false)}
        page={page}
        perPage={perPage}
        total={total}
        onPageChange={(p) => updateParams({ page: String(p) }, false)}
        onPerPageChange={(pp) => updateParams({ per_page: String(pp), page: '1' }, false)}
        sortKey={sortKey}
        sortOrder={sortOrder}
        onSortChange={handleSortChange}
        selectable
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        showFooterTotals
        bulkActionsRender={() => (
          <>
            <Button
              variant="primary"
              size="sm"
              onClick={() => navigate(`/allocation?ids=${selectedIds.join(',')}`)}
              iconLeft={<Shuffle className="w-3.5 h-3.5" />}
            >
              Assign selected
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleExportCsv(true)}
              loading={exporting}
              iconLeft={<Download className="w-3.5 h-3.5" />}
            >
              Export Selected
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setBulkLockAction('lock')}
              iconLeft={<Lock className="w-3.5 h-3.5" />}
            >
              Lock
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setBulkLockAction('unlock')}
              iconLeft={<Unlock className="w-3.5 h-3.5" />}
            >
              Unlock
            </Button>
          </>
        )}
        renderMobileCard={(r) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono font-semibold text-[13px] text-[var(--brand-primary)]">
                  {r.agreement_id}
                </div>
                <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
              </div>
              <StatusBadge status={r.case_status} />
            </div>
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>
                {r.city} · {r.bucket} · {r.client_code}
              </span>
              <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                {formatINR(r.principal_outstanding)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
              <span>Owner: {r.owner_name ?? 'Unassigned'}</span>
              <span>EMI {formatINR(r.emi_amount)}</span>
            </div>
          </div>
        )}
      />

      {/* 360° Case Drawer */}
      <CaseDrawer
        caseId={activeCaseId}
        onClose={() => updateParams({ caseId: null }, false)}
        onUpdated={loadCases}
      />

      {/* Bulk Lock / Unlock Confirmation */}
      <ConfirmDialog
        open={Boolean(bulkLockAction)}
        onClose={() => setBulkLockAction(null)}
        onConfirm={handleBulkLockConfirm}
        title={bulkLockAction === 'lock' ? 'Lock Selected Cases' : 'Unlock Selected Cases'}
        description={
          bulkLockAction === 'lock'
            ? 'Locked cases cannot be reassigned or released until unlocked by management.'
            : 'Unlocked cases become eligible for allocation and transfer workflows.'
        }
        impactSummary={[
          { label: 'Selected Cases', value: formatCount(selectedIds.length) },
          { label: 'Visible Selection POS', value: formatINR(selectedPosSum) },
        ]}
        confirmLabel={bulkLockAction === 'lock' ? 'Confirm Lock' : 'Confirm Unlock'}
        confirmVariant={bulkLockAction === 'lock' ? 'danger' : 'primary'}
      />
    </div>
  );
}
