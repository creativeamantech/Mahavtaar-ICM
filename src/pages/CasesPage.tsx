import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bookmark,
  Briefcase,
  ChevronDown,
  Download,
  FileSpreadsheet,
  IndianRupee,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  BulkDirectReassignModal,
  BulkQuickAssignModal,
  BulkReleaseConfirmModal,
  BulkZeroCreditPaidModal,
  type ExecutiveOption,
} from '../components/cases/BulkCaseOperationsModal';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { CustomFeedbackOptionsModal } from '../components/cases/CustomFeedbackOptionsModal';
import { FilterSummaryNote } from '../components/cases/FilterSummaryNote';
import { SingleCaseModal } from '../components/cases/SingleCaseModal';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import {
  DataTable,
  type DataTableColumn,
  type DataTableColumnPreset,
} from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { MultiSelectDropdown } from '../components/ui/MultiSelectDropdown';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { useSummaryDock } from '../context/SummaryDockContext';
import { useFeedbackOptions } from '../hooks/useFeedbackOptions';
import { ApiRequestError, apiRequest, downloadAuthenticatedFile } from '../lib/api';
import {
  formatCount,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  formatRelativeTime,
  getInitials,
} from '../lib/format';
import type {
  CaseRecord,
  ClientRecord,
  FilterSummaryMeta,
  ManagementDashboardKpis,
  ManagementDashboardResponse,
  ReachabilityCombo,
  RoleCode,
  SavedViewRecord,
} from '../types/domain';

interface CaseFacets {
  buckets: string[];
  cities: string[];
  states?: string[];
  owners: Array<{ id: number; full_name: string; employee_code: string; city?: string | null; role?: RoleCode }>;
  management_owners?: Array<{ id: number; full_name: string; employee_code: string; city?: string | null; role?: RoleCode }>;
}

const REACHABILITY_COMBO_META: Record<
  ReachabilityCombo,
  { label: string; shortLabel: string; bgVar: string; fgVar: string }
> = {
  ALL_3_UNREACHABLE: {
    label: 'All 3 Unreachable (Main + REF 1 + REF 2 NC/No)',
    shortLabel: 'ALL 3 NC/NO',
    bgVar: 'var(--status-danger-bg)',
    fgVar: 'var(--status-danger-fg)',
  },
  MAIN_NC_REF_REACHABLE: {
    label: 'Main NC · REF 1 or REF 2 Reachable',
    shortLabel: 'MAIN NC · REF OK',
    bgVar: 'var(--status-warn-bg)',
    fgVar: 'var(--status-warn-fg)',
  },
  MAIN_NC_REF_PENDING: {
    label: 'Main NC · REF Pending / Partial',
    shortLabel: 'MAIN NC · REF ?',
    bgVar: 'var(--bg-subtle)',
    fgVar: 'var(--text-secondary)',
  },
  MAIN_REACHABLE: {
    label: 'Main Contactable',
    shortLabel: 'MAIN OK',
    bgVar: 'var(--status-ok-bg)',
    fgVar: 'var(--status-ok-fg)',
  },
  NEVER_CALLED: {
    label: 'Never Called',
    shortLabel: 'NEVER CALLED',
    bgVar: 'var(--bg-subtle)',
    fgVar: 'var(--text-muted)',
  },
};

const FILTER_KEYS = [
  'q',
  'client_id',
  'client_ids',
  'assignment_state',
  'ownership_depth',
  'case_status',
  'case_statuses',
  'settlement_status',
  'payment_state',
  'bucket',
  'buckets',
  'city',
  'cities',
  'state',
  'states',
  'owner_id',
  'executive_ids',
  'pos_min',
  'pos_max',
  'emi_min',
  'emi_max',
  'standard_feedback',
  'standard_feedbacks',
  'non_contactable_reason',
  'non_contactable_reasons',
  'availability',
  'feedback_type',
  'feedback_today',
  'ref1_standard_feedback',
  'ref2_standard_feedback',
  'reachability_combo',
] as const;

const CASE_STATUS_OPTIONS = [
  'UNASSIGNED',
  'ACTIVE',
  'RELEASE_REQUESTED',
  'READY_TO_ASSIGN',
  'ALREADY_PAID',
  'RESTRICTED',
];

const COLUMN_PRESETS: DataTableColumnPreset[] = [
  { key: 'all', label: 'Full Register', hiddenColumns: [] },
  {
    key: 'ops_core',
    label: 'Ops Core',
    hiddenColumns: ['client_name', 'owner_count', 'held_since'],
  },
  {
    key: 'calling',
    label: 'Calling & 3-Contact',
    hiddenColumns: ['client_name', 'emi_amount', 'owner_count', 'held_since'],
  },
];

function parseCsvParam(sp: URLSearchParams, ...keys: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    for (const raw of sp.getAll(k)) {
      for (const part of raw.split(',')) {
        const clean = part.trim();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          out.push(clean);
        }
      }
    }
  }
  return out;
}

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
  const { setSummaryDock, clearSummaryDock } = useSummaryDock();
  const { options: feedbackOptions, setOptions: setFeedbackOptions } = useFeedbackOptions();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  // URL-synced filters & pagination
  const qParam = searchParams.get('q') ?? '';
  const selectedClients = useMemo(
    () => parseCsvParam(searchParams, 'client_ids', 'client_id'),
    [searchParams]
  );
  const assignParam = searchParams.get('assignment_state') ?? '';
  const ownershipDepthParam = searchParams.get('ownership_depth') ?? '';
  const selectedStatuses = useMemo(
    () => parseCsvParam(searchParams, 'case_statuses', 'case_status'),
    [searchParams]
  );
  const settlementParam = searchParams.get('settlement_status') ?? '';
  const paymentStateParam = searchParams.get('payment_state') ?? '';
  const selectedBuckets = useMemo(
    () => parseCsvParam(searchParams, 'buckets', 'bucket'),
    [searchParams]
  );
  const selectedCities = useMemo(
    () => parseCsvParam(searchParams, 'cities', 'city'),
    [searchParams]
  );
  const selectedStates = useMemo(
    () => parseCsvParam(searchParams, 'states', 'state'),
    [searchParams]
  );
  const selectedOwners = useMemo(
    () => parseCsvParam(searchParams, 'executive_ids', 'owner_id', 'executive_id'),
    [searchParams]
  );
  const posMinParam = searchParams.get('pos_min') ?? '';
  const posMaxParam = searchParams.get('pos_max') ?? '';
  const emiMinParam = searchParams.get('emi_min') ?? '';
  const emiMaxParam = searchParams.get('emi_max') ?? '';
  const sizeClassParam = searchParams.get('size_class') ?? '';
  const posRangeParam = searchParams.get('pos_range') ?? '';
  const selectedStdFeedbacks = useMemo(
    () => parseCsvParam(searchParams, 'standard_feedbacks', 'standard_feedback'),
    [searchParams]
  );
  const selectedNcReasons = useMemo(
    () => parseCsvParam(searchParams, 'non_contactable_reasons', 'non_contactable_reason'),
    [searchParams]
  );
  const stdFbParam = selectedStdFeedbacks.join(',');
  const ncReasonParam = selectedNcReasons.join(',');
  const availParam = searchParams.get('availability') ?? '';
  const fbTypeParam = searchParams.get('feedback_type') ?? '';
  const feedbackTodayParam = searchParams.get('feedback_today') === '1';
  const ref1FbParam = searchParams.get('ref1_standard_feedback') ?? '';
  const ref2FbParam = searchParams.get('ref2_standard_feedback') ?? '';
  const reachComboParam = searchParams.get('reachability_combo') ?? '';
  const sortKey = searchParams.get('sort') ?? 'principal_outstanding';
  const sortOrder = (searchParams.get('order') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(25, Number(searchParams.get('per_page') ?? 25) || 25));
  const activeCaseId = searchParams.get('caseId') ? Number(searchParams.get('caseId')) : null;

  const effectiveClientIds = useMemo(
    () =>
      selectedClients.length > 0
        ? selectedClients
        : selectedClientId !== 'ALL'
          ? [String(selectedClientId)]
          : [],
    [selectedClients, selectedClientId]
  );
  const effectiveClientParam = effectiveClientIds.join(',');

  const hasAdvancedFilterActive = Boolean(
    selectedClients.length > 0 ||
      selectedStates.length > 0 ||
      selectedOwners.length > 0 ||
      ownershipDepthParam ||
      paymentStateParam ||
      settlementParam ||
      posMinParam ||
      posMaxParam ||
      emiMinParam ||
      emiMaxParam ||
      sizeClassParam ||
      posRangeParam ||
      selectedStdFeedbacks.length > 0 ||
      selectedNcReasons.length > 0 ||
      availParam ||
      fbTypeParam ||
      feedbackTodayParam ||
      ref1FbParam ||
      ref2FbParam ||
      reachComboParam
  );

  const [searchInput, setSearchInput] = useState(qParam);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(hasAdvancedFilterActive);
  const [activePresetKey, setActivePresetKey] = useState<string>('ops_core');

  // Popovers & Modals
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [savedViewsOpen, setSavedViewsOpen] = useState(false);
  const [addCaseOpen, setAddCaseOpen] = useState(false);
  const [feedbackFormatOpen, setFeedbackFormatOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const savedViewsRef = useRef<HTMLDivElement | null>(null);

  // Data state
  const [rows, setRows] = useState<CaseRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPos, setTotalPos] = useState('0.00');
  const [filterSummary, setFilterSummary] = useState<FilterSummaryMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mgmtKpis, setMgmtKpis] = useState<ManagementDashboardKpis | null>(null);
  const [kpiLoading, setKpiLoading] = useState(true);

  const [facets, setFacets] = useState<CaseFacets>({ buckets: [], cities: [], states: [], owners: [] });
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [savedViews, setSavedViews] = useState<SavedViewRecord[]>([]);

  // Selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);
  const [bulkLockAction, setBulkLockAction] = useState<'lock' | 'unlock' | null>(null);
  const [bulkReleaseOpen, setBulkReleaseOpen] = useState(false);
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [bulkDirectReassignOpen, setBulkDirectReassignOpen] = useState(false);
  const [bulkZeroCreditOpen, setBulkZeroCreditOpen] = useState(false);
  const [bulkFilterMode, setBulkFilterMode] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingPivot, setExportingPivot] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  // Save view form
  const [viewName, setViewName] = useState('');
  const [viewShared, setViewShared] = useState(true);
  const [savingView, setSavingView] = useState(false);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  useEffect(() => {
    if (hasAdvancedFilterActive) {
      setShowAdvancedFilters(true);
    }
  }, [hasAdvancedFilterActive]);

  useEffect(() => {
    if (!exportMenuOpen && !savedViewsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
      if (savedViewsRef.current && !savedViewsRef.current.contains(e.target as Node)) {
        setSavedViewsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setSavedViewsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [exportMenuOpen, savedViewsOpen]);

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
    if (effectiveClientParam) qs.set('client_ids', effectiveClientParam);
    if (assignParam) qs.set('assignment_state', assignParam);
    if (ownershipDepthParam) qs.set('ownership_depth', ownershipDepthParam);
    if (selectedStatuses.length > 0) qs.set('case_statuses', selectedStatuses.join(','));
    if (settlementParam) qs.set('settlement_status', settlementParam);
    if (paymentStateParam) qs.set('payment_state', paymentStateParam);
    if (selectedBuckets.length > 0) qs.set('buckets', selectedBuckets.join(','));
    if (selectedCities.length > 0) qs.set('cities', selectedCities.join(','));
    if (selectedStates.length > 0) qs.set('states', selectedStates.join(','));
    if (selectedOwners.length > 0) qs.set('executive_ids', selectedOwners.join(','));
    if (posMinParam) qs.set('pos_min', posMinParam);
    if (posMaxParam) qs.set('pos_max', posMaxParam);
    if (emiMinParam) qs.set('emi_min', emiMinParam);
    if (emiMaxParam) qs.set('emi_max', emiMaxParam);
    if (sizeClassParam) qs.set('size_class', sizeClassParam);
    if (posRangeParam) qs.set('pos_range', posRangeParam);
    if (stdFbParam) qs.set('standard_feedback', stdFbParam);
    if (ncReasonParam) qs.set('non_contactable_reason', ncReasonParam);
    if (availParam) qs.set('availability', availParam);
    if (fbTypeParam) qs.set('feedback_type', fbTypeParam);
    if (feedbackTodayParam) qs.set('feedback_today', '1');
    if (ref1FbParam) qs.set('ref1_standard_feedback', ref1FbParam);
    if (ref2FbParam) qs.set('ref2_standard_feedback', ref2FbParam);
    if (reachComboParam) qs.set('reachability_combo', reachComboParam);
    qs.set('sort', sortKey);
    qs.set('order', sortOrder);
    qs.set('page', String(page));
    qs.set('per_page', String(perPage));
    return qs.toString();
  }, [
    qParam,
    effectiveClientParam,
    assignParam,
    ownershipDepthParam,
    selectedStatuses,
    settlementParam,
    paymentStateParam,
    selectedBuckets,
    selectedCities,
    selectedStates,
    selectedOwners,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    sizeClassParam,
    posRangeParam,
    stdFbParam,
    ncReasonParam,
    availParam,
    fbTypeParam,
    feedbackTodayParam,
    ref1FbParam,
    ref2FbParam,
    reachComboParam,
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

  const loadPortfolioKpis = useCallback(async () => {
    if (!isManagement) return;
    setKpiLoading(true);
    try {
      const qs = new URLSearchParams();
      if (effectiveClientIds.length === 1) {
        qs.set('client_id', effectiveClientIds[0]);
      }
      const res = await apiRequest<ManagementDashboardResponse>(
        `/dashboard/management${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      setMgmtKpis(res.data.kpis);
    } catch {
      // Non-fatal summary KPI sync
    } finally {
      setKpiLoading(false);
    }
  }, [isManagement, effectiveClientIds]);

  const loadCases = useCallback(async () => {
    if (!isManagement) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<CaseRecord[]>(`/cases?${buildApiQueryString()}`);
      setRows(res.data);
      setTotal(res.meta?.total ?? res.data.length);
      setTotalPos(res.meta?.total_pos ?? '0.00');
      setFilterSummary(res.meta?.filter_summary ?? null);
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

  useEffect(() => {
    loadPortfolioKpis();
  }, [loadPortfolioKpis]);

  const handleRefreshAll = () => {
    loadCases();
    loadPortfolioKpis();
    loadMeta();
  };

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
    pushToast({ kind: 'info', title: 'Filters reset' });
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
    setSavedViewsOpen(false);
    pushToast({ kind: 'info', title: `Applied view: ${view.name}` });
  };

  const handleSaveView = async (e: FormEvent) => {
    e.preventDefault();
    if (!viewName.trim()) return;
    setSavingView(true);
    try {
      const config: Record<string, string> = {};
      for (const k of FILTER_KEYS) {
        const val = k === 'client_ids' ? effectiveClientParam : searchParams.get(k) ?? '';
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
      setSavedViewsOpen(false);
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
    setExportMenuOpen(false);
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

  const handleExportPivotCsv = async () => {
    setExportingPivot(true);
    setExportMenuOpen(false);
    try {
      const qs = new URLSearchParams();
      if (effectiveClientParam) qs.set('client_ids', effectiveClientParam);
      if (assignParam) qs.set('assignment_state', assignParam);
      if (selectedBuckets.length > 0) qs.set('buckets', selectedBuckets.join(','));
      if (selectedCities.length > 0) qs.set('cities', selectedCities.join(','));
      if (selectedStates.length > 0) qs.set('states', selectedStates.join(','));
      if (selectedOwners.length > 0 && assignParam === 'ASSIGNED') qs.set('executive_ids', selectedOwners.join(','));
      if (paymentStateParam) qs.set('payment_state', paymentStateParam);
      if (stdFbParam) qs.set('standard_feedback', stdFbParam);
      if (ncReasonParam) qs.set('non_contactable_reason', ncReasonParam);
      if (availParam) qs.set('availability', availParam);
      if (fbTypeParam) qs.set('feedback_type', fbTypeParam);
      if (ref1FbParam) qs.set('ref1_standard_feedback', ref1FbParam);
      if (ref2FbParam) qs.set('ref2_standard_feedback', ref2FbParam);
      if (reachComboParam) qs.set('reachability_combo', reachComboParam);
      const reqId = await downloadAuthenticatedFile(
        `/exports/pivot-master.csv${qs.toString() ? `?${qs.toString()}` : ''}`,
        'mahavtaar_pivot_master.csv'
      );
      pushToast({
        kind: 'success',
        title: 'Pivot Master CSV exported',
        message: 'Plain-number Excel PivotTable dataset ready.',
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Pivot export failed',
        message: err instanceof Error ? err.message : 'Unable to export Pivot CSV.',
      });
    } finally {
      setExportingPivot(false);
    }
  };

  const handleExportMisWorkbook = async () => {
    setExportingXlsx(true);
    setExportMenuOpen(false);
    try {
      const qs = new URLSearchParams();
      if (effectiveClientParam) qs.set('client_ids', effectiveClientParam);
      if (assignParam) qs.set('assignment_state', assignParam);
      if (selectedBuckets.length > 0) qs.set('buckets', selectedBuckets.join(','));
      if (selectedCities.length > 0) qs.set('cities', selectedCities.join(','));
      if (selectedStates.length > 0) qs.set('states', selectedStates.join(','));
      if (selectedOwners.length > 0 && assignParam === 'ASSIGNED') qs.set('executive_ids', selectedOwners.join(','));
      if (paymentStateParam) qs.set('payment_state', paymentStateParam);
      if (stdFbParam) qs.set('standard_feedback', stdFbParam);
      if (ncReasonParam) qs.set('non_contactable_reason', ncReasonParam);
      if (availParam) qs.set('availability', availParam);
      if (fbTypeParam) qs.set('feedback_type', fbTypeParam);
      if (ref1FbParam) qs.set('ref1_standard_feedback', ref1FbParam);
      if (ref2FbParam) qs.set('ref2_standard_feedback', ref2FbParam);
      if (reachComboParam) qs.set('reachability_combo', reachComboParam);
      const reqId = await downloadAuthenticatedFile(
        `/exports/mis-workbook.xlsx${qs.toString() ? `?${qs.toString()}` : ''}`,
        `mahavtaar_mis_workbook_${new Date().toISOString().slice(0, 10)}.xlsx`
      );
      pushToast({
        kind: 'success',
        title: 'Multi-sheet Excel MIS workbook exported',
        message: '5 worksheets downloaded (Summary, City, Executive Scorecard, Feedback Categories, Master Data).',
        requestId: reqId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Excel export failed',
        message: err instanceof Error ? err.message : 'Unable to export Excel workbook.',
      });
    } finally {
      setExportingXlsx(false);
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
    await loadPortfolioKpis();
  };

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (qParam) chips.push({ key: 'q', label: `Search: "${qParam}"`, clear: () => updateParams({ q: null }) });
    if (selectedClients.length > 0) {
      const labels = selectedClients.map(
        (cid) => clients.find((c) => String(c.id) === cid)?.code ?? cid
      );
      chips.push({
        key: 'client',
        label: `Client: ${labels.join(', ')}`,
        clear: () => updateParams({ client_id: null, client_ids: null }),
      });
    }
    if (assignParam) {
      chips.push({ key: 'assign', label: `Assignment: ${assignParam}`, clear: () => updateParams({ assignment_state: null }) });
    }
    if (ownershipDepthParam) {
      chips.push({
        key: 'ownership_depth',
        label: `Ownership: ${ownershipDepthParam}`,
        clear: () => updateParams({ ownership_depth: null }),
      });
    }
    if (selectedStatuses.length > 0) {
      chips.push({
        key: 'status',
        label: `Status: ${selectedStatuses.join(', ')}`,
        clear: () => updateParams({ case_status: null, case_statuses: null }),
      });
    }
    if (settlementParam) {
      chips.push({ key: 'settlement', label: `Settlement: ${settlementParam}`, clear: () => updateParams({ settlement_status: null }) });
    }
    if (paymentStateParam) {
      chips.push({ key: 'payment_state', label: `Payment: ${paymentStateParam}`, clear: () => updateParams({ payment_state: null }) });
    }
    if (selectedBuckets.length > 0) {
      chips.push({
        key: 'bucket',
        label: `Bucket: ${selectedBuckets.join(', ')}`,
        clear: () => updateParams({ bucket: null, buckets: null }),
      });
    }
    if (selectedCities.length > 0) {
      chips.push({
        key: 'city',
        label: `City: ${selectedCities.join(', ')}`,
        clear: () => updateParams({ city: null, cities: null }),
      });
    }
    if (selectedStates.length > 0) {
      chips.push({
        key: 'state',
        label: `State: ${selectedStates.join(', ')}`,
        clear: () => updateParams({ state: null, states: null }),
      });
    }
    if (selectedOwners.length > 0) {
      const names = selectedOwners.map(
        (oid) => facets.owners.find((o) => String(o.id) === oid)?.full_name ?? oid
      );
      chips.push({
        key: 'owner',
        label: `Owner: ${names.join(', ')}`,
        clear: () => updateParams({ owner_id: null, executive_ids: null, executive_id: null }),
      });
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
    if (sizeClassParam) {
      chips.push({
        key: 'size_class',
        label: `Size: ${sizeClassParam === 'SMALL' ? 'Small Cases Only' : 'Large Cases Only'}`,
        clear: () => updateParams({ size_class: null }),
      });
    }
    if (posRangeParam) {
      chips.push({
        key: 'pos_range',
        label: `POS Range: ${posRangeParam.replace('_', '–')}`,
        clear: () => updateParams({ pos_range: null }),
      });
    }
    if (selectedStdFeedbacks.length > 0) {
      chips.push({
        key: 'std_fb',
        label: `Feedback: ${selectedStdFeedbacks.join(', ')}`,
        clear: () => updateParams({ standard_feedback: null, standard_feedbacks: null }),
      });
    }
    if (selectedNcReasons.length > 0) {
      chips.push({
        key: 'nc_reason',
        label: `NC Reason: ${selectedNcReasons.join(', ')}`,
        clear: () => updateParams({ non_contactable_reason: null, non_contactable_reasons: null }),
      });
    }
    if (availParam) {
      chips.push({ key: 'avail', label: `Availability: ${availParam}`, clear: () => updateParams({ availability: null }) });
    }
    if (fbTypeParam) {
      chips.push({ key: 'fb_type', label: `Type: ${fbTypeParam}`, clear: () => updateParams({ feedback_type: null }) });
    }
    if (feedbackTodayParam) {
      chips.push({ key: 'fb_today', label: 'Worked Today (IST)', clear: () => updateParams({ feedback_today: null }) });
    }
    if (ref1FbParam) {
      chips.push({ key: 'ref1_fb', label: `REF 1: ${ref1FbParam}`, clear: () => updateParams({ ref1_standard_feedback: null }) });
    }
    if (ref2FbParam) {
      chips.push({ key: 'ref2_fb', label: `REF 2: ${ref2FbParam}`, clear: () => updateParams({ ref2_standard_feedback: null }) });
    }
    if (reachComboParam) {
      const meta = REACHABILITY_COMBO_META[reachComboParam as ReachabilityCombo];
      chips.push({
        key: 'reachability_combo',
        label: `3-Number: ${meta?.shortLabel ?? reachComboParam}`,
        clear: () => updateParams({ reachability_combo: null }),
      });
    }
    return chips;
  }, [
    qParam,
    selectedClients,
    assignParam,
    ownershipDepthParam,
    selectedStatuses,
    settlementParam,
    paymentStateParam,
    selectedBuckets,
    selectedCities,
    selectedStates,
    selectedOwners,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    sizeClassParam,
    posRangeParam,
    stdFbParam,
    ncReasonParam,
    availParam,
    fbTypeParam,
    feedbackTodayParam,
    ref1FbParam,
    ref2FbParam,
    reachComboParam,
    clients,
    facets.owners,
    updateParams,
  ]);

  const advancedActiveCount = useMemo(() => {
    let count = 0;
    if (selectedClients.length > 0) count++;
    if (selectedStates.length > 0) count++;
    if (selectedOwners.length > 0) count++;
    if (ownershipDepthParam) count++;
    if (paymentStateParam) count++;
    if (settlementParam) count++;
    if (posMinParam || posMaxParam) count++;
    if (emiMinParam || emiMaxParam) count++;
    if (sizeClassParam) count++;
    if (posRangeParam) count++;
    if (
      stdFbParam ||
      ncReasonParam ||
      availParam ||
      fbTypeParam ||
      feedbackTodayParam ||
      ref1FbParam ||
      ref2FbParam ||
      reachComboParam
    ) {
      count++;
    }
    return count;
  }, [
    selectedClients.length,
    selectedStates.length,
    selectedOwners.length,
    ownershipDepthParam,
    paymentStateParam,
    settlementParam,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    sizeClassParam,
    posRangeParam,
    stdFbParam,
    ncReasonParam,
    availParam,
    fbTypeParam,
    feedbackTodayParam,
    ref1FbParam,
    ref2FbParam,
    reachComboParam,
  ]);

  const selectedPosSum = useMemo(() => {
    const selectedRows = rows.filter((r) => selectedIds.includes(r.id));
    return sumDecimalStrings(selectedRows.map((r) => r.principal_outstanding));
  }, [rows, selectedIds]);

  const assignableOwners = useMemo<ExecutiveOption[]>(() => {
    const execs: ExecutiveOption[] = (facets.owners ?? []).map((o) => ({
      ...o,
      role: o.role ?? 'EMPLOYEE',
    }));
    const mgmt: ExecutiveOption[] = (facets.management_owners ?? [])
      .filter((m) => !execs.some((e) => e.id === m.id))
      .map((m) => ({
        ...m,
        role: m.role ?? 'MANAGEMENT',
      }));
    return [...execs, ...mgmt];
  }, [facets.owners, facets.management_owners]);

  const activeFilterScope = useMemo(() => {
    const obj: Record<string, string> = {};
    if (qParam) obj.q = qParam;
    if (effectiveClientParam) obj.client_ids = effectiveClientParam;
    if (assignParam) obj.assignment_state = assignParam;
    if (ownershipDepthParam) obj.ownership_depth = ownershipDepthParam;
    if (selectedStatuses.length > 0) obj.case_statuses = selectedStatuses.join(',');
    if (settlementParam) obj.settlement_status = settlementParam;
    if (paymentStateParam) obj.payment_state = paymentStateParam;
    if (selectedBuckets.length > 0) obj.buckets = selectedBuckets.join(',');
    if (selectedCities.length > 0) obj.cities = selectedCities.join(',');
    if (selectedStates.length > 0) obj.states = selectedStates.join(',');
    if (selectedOwners.length > 0) obj.executive_ids = selectedOwners.join(',');
    if (posMinParam) obj.pos_min = posMinParam;
    if (posMaxParam) obj.pos_max = posMaxParam;
    if (emiMinParam) obj.emi_min = emiMinParam;
    if (emiMaxParam) obj.emi_max = emiMaxParam;
    if (sizeClassParam) obj.size_class = sizeClassParam;
    if (posRangeParam) obj.pos_range = posRangeParam;
    if (stdFbParam) obj.standard_feedback = stdFbParam;
    if (ncReasonParam) obj.non_contactable_reason = ncReasonParam;
    if (availParam) obj.availability = availParam;
    if (fbTypeParam) obj.feedback_type = fbTypeParam;
    if (feedbackTodayParam) obj.feedback_today = '1';
    if (ref1FbParam) obj.ref1_standard_feedback = ref1FbParam;
    if (ref2FbParam) obj.ref2_standard_feedback = ref2FbParam;
    if (reachComboParam) obj.reachability_combo = reachComboParam;
    return obj;
  }, [
    qParam,
    effectiveClientParam,
    assignParam,
    ownershipDepthParam,
    selectedStatuses,
    settlementParam,
    paymentStateParam,
    selectedBuckets,
    selectedCities,
    selectedStates,
    selectedOwners,
    posMinParam,
    posMaxParam,
    emiMinParam,
    emiMaxParam,
    sizeClassParam,
    posRangeParam,
    stdFbParam,
    ncReasonParam,
    availParam,
    fbTypeParam,
    feedbackTodayParam,
    ref1FbParam,
    ref2FbParam,
    reachComboParam,
  ]);

  useEffect(() => {
    if (!isManagement || !filterSummary) return;
    setSummaryDock({
      title: 'Case Register Scope',
      subtitle: activeChips.length > 0 ? `${activeChips.length} active filter(s)` : 'All cases in selected client scope',
      summary: filterSummary,
      activeFilterLabels: activeChips.map((c) => c.label),
      quickActions:
        total > 0
          ? [
              {
                id: 'assign-filtered',
                label: `Assign (${formatCount(total)})`,
                variant: 'primary',
                onClick: () => {
                  setBulkFilterMode(true);
                  setBulkAssignOpen(true);
                },
              },
              {
                id: 'reassign-filtered',
                label: 'Reassign',
                variant: 'secondary',
                onClick: () => {
                  setBulkFilterMode(true);
                  setBulkDirectReassignOpen(true);
                },
              },
            ]
          : undefined,
    });
  }, [isManagement, filterSummary, activeChips, total, setSummaryDock]);

  useEffect(() => () => clearSummaryDock(), [clearSummaryDock]);

  const assignedPctLabel = useMemo(() => {
    if (!mgmtKpis || mgmtKpis.total_cases === 0) return '0% allocated';
    const pct = ((mgmtKpis.assigned_cases / mgmtKpis.total_cases) * 100).toFixed(1);
    return `${pct}% allocated`;
  }, [mgmtKpis]);

  const needsAttentionCount = useMemo(() => {
    if (!mgmtKpis) return 0;
    return (
      mgmtKpis.unassigned_cases +
      mgmtKpis.release_requested_cases +
      mgmtKpis.ready_to_assign_cases
    );
  }, [mgmtKpis]);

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
      footerRender: () => (
        <span className="text-[12px] text-[var(--text-muted)]">Unique Total ({formatCount(total)})</span>
      ),
    },
    {
      key: 'customer_name',
      header: 'Customer / Mobile',
      sortable: true,
      hideable: false,
      render: (r) => (
        <div>
          <div className="font-semibold text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[12px] text-[var(--text-muted)] tabular-nums font-mono">
            {r.mobile_number}
          </div>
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
      key: 'bucket',
      header: 'Bucket',
      sortable: true,
      render: (r) => (
        <span className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-subtle)] border border-[var(--border-default)] text-[11px] font-mono font-semibold text-[var(--text-secondary)]">
          {r.bucket}
        </span>
      ),
    },
    {
      key: 'city',
      header: 'City',
      sortable: true,
      render: (r) => (
        <div>
          <div className="text-[var(--text-primary)]">{r.city}</div>
          {r.state && <div className="text-[11px] text-[var(--text-muted)]">{r.state}</div>}
        </div>
      ),
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      sortable: true,
      hideable: false,
      render: (r) => (
        <div className="flex flex-col items-end">
          <span className="font-semibold tabular-nums text-[var(--text-primary)]">
            {formatINR(r.principal_outstanding)}
          </span>
          {r.is_small_case && (
            <span className="mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-[var(--brand-tint)] text-[var(--brand-primary)]">
              Small Case
            </span>
          )}
        </div>
      ),
      footerRender: () => (
        <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(totalPos)}</span>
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
      key: 'owner_name',
      header: 'Executive',
      render: (r) =>
        r.owner_name ? (
          <div className="flex items-center gap-2">
            <span
              style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0"
            >
              {getInitials(r.owner_name)}
            </span>
            <div>
              <div className="font-medium text-[var(--text-primary)]">{r.owner_name}</div>
              <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.owner_code}</div>
            </div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">Unassigned</span>
        ),
    },
    {
      key: 'owner_count',
      header: 'Owners (#)',
      align: 'right',
      render: (r) => {
        const cnt = r.owner_count ?? 0;
        const chain = r.prior_owner_names ?? '';
        return (
          <div title={chain || 'Never assigned'}>
            <div
              className={`tabular-nums font-medium ${
                cnt === 0
                  ? 'text-[var(--status-warn-fg)]'
                  : cnt >= 2
                    ? 'text-[var(--brand-primary)]'
                    : 'text-[var(--text-primary)]'
              }`}
            >
              {cnt === 0 ? '0 (Never)' : cnt === 1 ? '1 Owner' : `${cnt} Handovers`}
            </div>
            {chain && (
              <div className="text-[10px] text-[var(--text-muted)] max-w-[140px] truncate">{chain}</div>
            )}
          </div>
        );
      },
    },
    {
      key: 'last_feedback_text',
      header: '3-Contact Feedback',
      render: (r) => {
        const combo = r.reachability_combo;
        const meta = combo ? REACHABILITY_COMBO_META[combo] : null;
        if (!r.last_standard_feedback && !r.last_feedback_text && !r.last_feedback_at) {
          return (
            <div className="flex flex-col gap-1 min-w-[210px]">
              <span
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                className="inline-flex w-fit px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold"
              >
                NEVER CALLED
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">Main / REF 1 / REF 2 pending</span>
            </div>
          );
        }
        return (
          <div className="min-w-[250px] max-w-[310px] flex flex-col gap-1">
            <div className="flex items-center justify-between gap-1.5">
              {meta && (
                <span
                  style={{ backgroundColor: meta.bgVar, color: meta.fgVar }}
                  title={meta.label}
                  className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold whitespace-nowrap"
                >
                  {meta.shortLabel}
                </span>
              )}
              <span className="text-[10px] text-[var(--text-muted)] tabular-nums truncate">
                {r.last_feedback_type ? `${r.last_feedback_type} · ` : ''}
                {formatRelativeTime(r.last_feedback_at)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              <div
                className="px-1.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate"
                title={`Main: ${r.last_availability ?? '—'} · ${r.last_standard_feedback ?? 'Legacy'}${r.last_non_contactable_reason ? ` (${r.last_non_contactable_reason})` : ''}`}
              >
                <span className="block text-[9px] font-semibold text-[var(--text-muted)]">MAIN</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {r.last_availability ? `${r.last_availability} · ` : ''}
                  {r.last_standard_feedback ?? 'Called'}
                </span>
              </div>
              <div
                className="px-1.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate"
                title={`REF 1: ${r.last_ref1_availability ?? '—'} · ${r.last_ref1_standard_feedback ?? 'Not Logged'}`}
              >
                <span className="block text-[9px] font-semibold text-[var(--text-muted)]">REF 1</span>
                <span className={r.last_ref1_standard_feedback ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                  {r.last_ref1_standard_feedback
                    ? `${r.last_ref1_availability ? `${r.last_ref1_availability} · ` : ''}${r.last_ref1_standard_feedback}`
                    : 'Not Logged'}
                </span>
              </div>
              <div
                className="px-1.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate"
                title={`REF 2: ${r.last_ref2_availability ?? '—'} · ${r.last_ref2_standard_feedback ?? 'Not Logged'}`}
              >
                <span className="block text-[9px] font-semibold text-[var(--text-muted)]">REF 2</span>
                <span className={r.last_ref2_standard_feedback ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                  {r.last_ref2_standard_feedback
                    ? `${r.last_ref2_availability ? `${r.last_ref2_availability} · ` : ''}${r.last_ref2_standard_feedback}`
                    : 'Not Logged'}
                </span>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'case_status',
      header: 'Case Status',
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
      key: 'held_since',
      header: 'Held Since (IST)',
      render: (r) => (
        <div className="tabular-nums text-[12px]">
          {r.assigned_at ? (
            <>
              <div className="text-[var(--text-primary)]">{formatISTDateTime(r.assigned_at)}</div>
              {r.first_assigned_at && r.first_assigned_at !== r.assigned_at && (
                <div className="text-[10px] text-[var(--text-muted)]">
                  1st: {formatISTDateTime(r.first_assigned_at)}
                </div>
              )}
            </>
          ) : (
            <span className="text-[var(--text-muted)]">—</span>
          )}
        </div>
      ),
    },
    {
      key: 'updated_at',
      header: 'Last Updated',
      sortable: true,
      render: (r) => (
        <span
          title={formatISTDateTime(r.updated_at)}
          className="text-[12px] text-[var(--text-muted)] tabular-nums"
        >
          {formatRelativeTime(r.updated_at)}
        </span>
      ),
    },
    {
      key: 'row_actions',
      header: '',
      hideable: false,
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            updateParams({ caseId: String(r.id) }, false);
          }}
          aria-label={`Open details for agreement ${r.agreement_id}`}
          title="Open Case Details"
          className="focus-ring min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer bg-transparent border-0"
        >
          <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
        </button>
      ),
    },
  ];

  if (!isManagement) {
    return <Navigate to="/my-cases" replace />;
  }

  const activePanelTitle =
    assignParam === 'ASSIGNED'
      ? 'Assigned Cases'
      : assignParam === 'UNASSIGNED'
        ? 'Unassigned Cases'
        : 'All Cases';

  return (
    <div className="flex flex-col gap-5">
      {/* Prototype-aligned Page Heading & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[var(--brand-primary)]">
            Portfolio Management
          </div>
          <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-[var(--text-primary)] m-0 mt-0.5">
            Case Register
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Search, review, assign and manage your entire case portfolio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setFeedbackFormatOpen(true)}
            iconLeft={<Settings2 className="w-3.5 h-3.5" />}
          >
            Feedback Format
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/imports')}
            iconLeft={<Upload className="w-3.5 h-3.5" />}
          >
            Import Master
          </Button>

          <div ref={exportMenuRef} className="relative">
            <Button
              variant="secondary"
              size="sm"
              loading={exporting || exportingPivot || exportingXlsx}
              onClick={() => setExportMenuOpen((o) => !o)}
              iconLeft={<Download className="w-3.5 h-3.5" />}
              iconRight={<ChevronDown className="w-3.5 h-3.5" />}
            >
              Export
            </Button>
            {exportMenuOpen && (
              <div
                style={{ boxShadow: 'var(--shadow-overlay)' }}
                className="absolute right-0 mt-1.5 w-56 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-1.5 z-30 flex flex-col gap-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleExportCsv(false)}
                  className="focus-ring w-full px-3 py-2 text-left text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-[6px] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  Export Cases CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportPivotCsv}
                  className="focus-ring w-full px-3 py-2 text-left text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-[6px] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  Export Pivot Master CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportMisWorkbook}
                  className="focus-ring w-full px-3 py-2 text-left text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-[6px] flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--status-ok-fg)]" />
                  Export Excel MIS (.xlsx)
                </button>
                <div className="my-1 border-t border-[var(--border-default)]" />
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleRefreshAll();
                  }}
                  className="focus-ring w-full px-3 py-2 text-left text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] rounded-[6px] flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  Refresh Portfolio
                </button>
              </div>
            )}
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => setAddCaseOpen(true)}
            iconLeft={<Plus className="w-3.5 h-3.5" />}
          >
            Add Case
          </Button>
        </div>
      </div>

      {/* 4 Prototype KPI Cards — Live Backend Data Only */}
      <section aria-label="Portfolio summary metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Total Cases"
          value={formatCount(total)}
          secondaryValue={
            activeChips.length > 0 ? 'Matching active filters' : 'Across selected client scope'
          }
          icon={<Briefcase className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />}
          loading={loading}
          onClick={() => updateParams({ assignment_state: null })}
        />
        <KpiCard
          label="Total POS"
          value={formatINRCompact(totalPos)}
          exactValueTooltip={formatINR(totalPos)}
          secondaryValue="Unique case outstanding"
          icon={<IndianRupee className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />}
          loading={loading}
        />
        <KpiCard
          label="Assigned Cases"
          value={formatCount(mgmtKpis?.assigned_cases ?? 0)}
          secondaryValue={assignedPctLabel}
          accentColorVar="var(--status-ok-fg)"
          icon={<UserCheck className="w-4 h-4 text-[var(--status-ok-fg)]" aria-hidden="true" />}
          loading={kpiLoading && !mgmtKpis}
          onClick={() => updateParams({ assignment_state: 'ASSIGNED' })}
        />
        <KpiCard
          label="Needs Attention"
          value={formatCount(needsAttentionCount)}
          secondaryValue="Unassigned · Release · Ready"
          accentColorVar="var(--brand-orange)"
          icon={<AlertCircle className="w-4 h-4 text-[var(--status-warn-fg)]" aria-hidden="true" />}
          loading={kpiLoading && !mgmtKpis}
          onClick={() => updateParams({ assignment_state: 'UNASSIGNED' })}
        />
      </section>

      {/* Panel Header (Assignment Tabs) + Streamlined Search/Filter Toolbar */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] shadow-[var(--shadow-card)]">
        {/* Panel Head + Segmented Tabs */}
        <div className="px-4 py-3.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
              {activePanelTitle}{' '}
              <span className="font-normal text-[var(--text-muted)] tabular-nums">
                · {formatCount(total)} records
              </span>
            </h2>
            <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5 mb-0">
              Use filters to narrow the portfolio. Select rows for bulk actions.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Assignment scope"
            className="inline-flex items-center gap-1 p-1 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)]"
          >
            {[
              { key: '', label: 'All Cases' },
              { key: 'ASSIGNED', label: 'Assigned' },
              { key: 'UNASSIGNED', label: 'Unassigned' },
            ].map((t) => {
              const active = assignParam === t.key;
              return (
                <button
                  key={t.label}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => updateParams({ assignment_state: t.key || null })}
                  className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Prototype Primary Toolbar */}
        <div className="p-3.5 sm:px-4 flex flex-col gap-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 lg:max-w-[360px]">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                aria-label="Search cases"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search Agreement ID, customer, mobile…"
                className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <MultiSelectDropdown
                ariaLabel="Filter by buckets"
                allLabel="All Buckets"
                placeholder="buckets"
                compact
                className="min-w-[130px]"
                options={facets.buckets.map((b) => ({ value: b, label: b }))}
                selected={selectedBuckets}
                onChange={(next) =>
                  updateParams({ bucket: null, buckets: next.length > 0 ? next.join(',') : null })
                }
              />

              <MultiSelectDropdown
                ariaLabel="Filter by cities"
                allLabel="All Cities"
                placeholder="cities"
                compact
                className="min-w-[135px]"
                options={facets.cities.map((c) => ({ value: c, label: c }))}
                selected={selectedCities}
                onChange={(next) =>
                  updateParams({ city: null, cities: next.length > 0 ? next.join(',') : null })
                }
              />

              <MultiSelectDropdown
                ariaLabel="Filter by case statuses"
                allLabel="All Status"
                placeholder="statuses"
                compact
                className="min-w-[140px]"
                options={CASE_STATUS_OPTIONS.map((st) => ({ value: st, label: st }))}
                selected={selectedStatuses}
                onChange={(next) =>
                  updateParams({
                    case_status: null,
                    case_statuses: next.length > 0 ? next.join(',') : null,
                  })
                }
              />

              <select
                aria-label="Sort cases by"
                value={`${sortKey}:${sortOrder}`}
                onChange={(e) => {
                  const [nextSort, nextOrder] = e.target.value.split(':');
                  updateParams({ sort: nextSort, order: nextOrder }, false);
                }}
                className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="principal_outstanding:desc">Sort: Highest POS</option>
                <option value="principal_outstanding:asc">Sort: Lowest POS</option>
                <option value="last_feedback_at:desc">Sort: Latest Feedback</option>
                <option value="last_standard_feedback:asc">Sort: Feedback Category (A-Z)</option>
                <option value="last_feedback_type:asc">Sort: Action Type</option>
                <option value="paid_status:asc">Sort: Paid Status</option>
                <option value="updated_at:desc">Sort: Recently Updated</option>
              </select>

              <Button
                variant={showAdvancedFilters || advancedActiveCount > 0 ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setShowAdvancedFilters((v) => !v)}
                iconLeft={<SlidersHorizontal className="w-3.5 h-3.5" />}
              >
                More Filters{advancedActiveCount > 0 ? ` (${advancedActiveCount})` : ''}
              </Button>

              <div ref={savedViewsRef} className="relative">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSavedViewsOpen((o) => !o)}
                  iconLeft={<Bookmark className="w-3.5 h-3.5" />}
                >
                  Views{savedViews.length > 0 ? ` (${savedViews.length})` : ''}
                </Button>
                {savedViewsOpen && (
                  <div
                    style={{ boxShadow: 'var(--shadow-overlay)' }}
                    className="absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-24px)] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-3 z-30 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                        Saved Filter Views
                      </span>
                      <button
                        type="button"
                        onClick={() => setSavedViewsOpen(false)}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        aria-label="Close saved views"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {savedViews.length === 0 ? (
                      <div className="text-[12px] text-[var(--text-muted)] py-1">
                        No saved views yet. Apply filters and save a preset below.
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                        {savedViews.map((v) => (
                          <div
                            key={v.id}
                            className="flex items-center justify-between gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
                          >
                            <button
                              type="button"
                              onClick={() => handleApplySavedView(v)}
                              className="focus-ring flex-1 px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-l-[6px] cursor-pointer truncate"
                            >
                              {v.name}
                              {v.is_shared && (
                                <span className="ml-1 text-[10px] text-[var(--text-muted)]">(Shared)</span>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteView(v)}
                              aria-label={`Delete saved view ${v.name}`}
                              className="focus-ring px-2 py-1.5 text-[var(--text-muted)] hover:text-[var(--status-danger-fg)] border-l border-[var(--border-default)] rounded-r-[6px] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <form
                      onSubmit={handleSaveView}
                      className="pt-2.5 border-t border-[var(--border-default)] flex flex-col gap-2"
                    >
                      <input
                        value={viewName}
                        onChange={(e) => setViewName(e.target.value)}
                        required
                        placeholder="Save current filters as…"
                        className="focus-ring w-full px-2.5 py-1.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={viewShared}
                            onChange={(e) => setViewShared(e.target.checked)}
                          />
                          Share with Management
                        </label>
                        <Button type="submit" variant="primary" size="sm" loading={savingView}>
                          Save
                        </Button>
                      </div>
                    </form>
                  </div>
                )}
              </div>

              <Button
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                disabled={activeChips.length === 0}
                iconLeft={<RotateCcw className="w-3.5 h-3.5" />}
              >
                Reset
              </Button>
            </div>
          </div>

          {/* Expandable Advanced Portfolio & 3-Contact Reachability Filters */}
          {showAdvancedFilters && (
            <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <MultiSelectDropdown
                  ariaLabel="Filter by clients"
                  allLabel="All Clients"
                  placeholder="clients"
                  compact
                  className="min-w-[165px]"
                  options={clients.map((c) => ({ value: String(c.id), label: c.name, sublabel: c.code }))}
                  selected={selectedClients}
                  onChange={(next) =>
                    updateParams({ client_id: null, client_ids: next.length > 0 ? next.join(',') : null })
                  }
                />

                <MultiSelectDropdown
                  ariaLabel="Filter by states"
                  allLabel="All States"
                  placeholder="states"
                  compact
                  className="min-w-[140px]"
                  options={(facets.states ?? []).map((st) => ({ value: st, label: st }))}
                  selected={selectedStates}
                  onChange={(next) =>
                    updateParams({ state: null, states: next.length > 0 ? next.join(',') : null })
                  }
                />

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

                <MultiSelectDropdown
                  ariaLabel="Filter by owners"
                  allLabel="Any Executive"
                  placeholder="owners"
                  compact
                  className="min-w-[165px]"
                  options={facets.owners.map((o) => ({
                    value: String(o.id),
                    label: o.full_name,
                    sublabel: o.employee_code,
                  }))}
                  selected={selectedOwners}
                  onChange={(next) =>
                    updateParams({
                      owner_id: null,
                      executive_id: null,
                      executive_ids: next.length > 0 ? next.join(',') : null,
                    })
                  }
                />

                <select
                  aria-label="Filter by ownership depth"
                  value={ownershipDepthParam}
                  onChange={(e) => updateParams({ ownership_depth: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All Ownership Depths</option>
                  <option value="NEVER_ASSIGNED">Never Assigned (0 Owners)</option>
                  <option value="SINGLE_OWNER">Single Owner (1)</option>
                  <option value="MULTI_OWNER">Multi-Owner Handovers (2+)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <select
                  aria-label="Filter by 3-Number Reachability"
                  value={reachComboParam}
                  onChange={(e) => updateParams({ reachability_combo: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 py-1 text-[12px] font-medium rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All 3-Number Reachability</option>
                  <option value="ALL_3_UNREACHABLE">All 3 Unreachable (NC / No)</option>
                  <option value="MAIN_NC_REF_REACHABLE">Main NC · REF 1/2 Reachable</option>
                  <option value="MAIN_NC_REF_PENDING">Main NC · REF Pending</option>
                  <option value="MAIN_REACHABLE">Main Contactable</option>
                  <option value="NEVER_CALLED">Never Called</option>
                </select>

                <MultiSelectDropdown
                  ariaLabel="Filter by Main Standard Feedback"
                  allLabel="All Main Feedback"
                  placeholder="feedback"
                  compact
                  options={[
                    { value: 'NEVER_CALLED', label: 'Never Called' },
                    ...feedbackOptions.standard_feedback_options.map((opt) => ({ value: opt, label: opt })),
                  ]}
                  selected={selectedStdFeedbacks}
                  onChange={(next) =>
                    updateParams({
                      standard_feedback: null,
                      standard_feedbacks: next.length > 0 ? next.join(',') : null,
                    })
                  }
                />

                <MultiSelectDropdown
                  ariaLabel="Filter by Non Contactable reason"
                  allLabel="All NC Reasons"
                  placeholder="NC reasons"
                  compact
                  options={feedbackOptions.non_contactable_reasons.map((r) => ({ value: r, label: r }))}
                  selected={selectedNcReasons}
                  onChange={(next) =>
                    updateParams({
                      non_contactable_reason: null,
                      non_contactable_reasons: next.length > 0 ? next.join(',') : null,
                    })
                  }
                />

                <select
                  aria-label="Filter by Availability"
                  value={availParam}
                  onChange={(e) => updateParams({ availability: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All Availability</option>
                  {feedbackOptions.availability_options.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by Feedback Type"
                  value={fbTypeParam}
                  onChange={(e) => updateParams({ feedback_type: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All Action Types</option>
                  {feedbackOptions.feedback_type_options.map((t) => (
                    <option key={t} value={t}>
                      Type: {t}
                    </option>
                  ))}
                </select>

                <label className="focus-within:ring-2 inline-flex items-center gap-2 min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={feedbackTodayParam}
                    onChange={(e) => updateParams({ feedback_today: e.target.checked ? '1' : null })}
                  />
                  <span>Worked Today (IST)</span>
                </label>

                <select
                  aria-label="Filter by REF 1 Feedback"
                  value={ref1FbParam}
                  onChange={(e) => updateParams({ ref1_standard_feedback: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All REF 1 Feedback</option>
                  <option value="NOT_LOGGED">REF 1 Not Logged</option>
                  {feedbackOptions.standard_feedback_options.map((opt) => (
                    <option key={opt} value={opt}>
                      R1: {opt}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by REF 2 Feedback"
                  value={ref2FbParam}
                  onChange={(e) => updateParams({ ref2_standard_feedback: e.target.value || null })}
                  className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All REF 2 Feedback</option>
                  <option value="NOT_LOGGED">REF 2 Not Logged</option>
                  {feedbackOptions.standard_feedback_options.map((opt) => (
                    <option key={opt} value={opt}>
                      R2: {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                <select
                  aria-label="Filter by case size rule"
                  value={sizeClassParam}
                  onChange={(e) => updateParams({ size_class: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All Sizes (Small + Large)</option>
                  <option value="SMALL">Small Cases Only (Rule)</option>
                  <option value="LARGE">Large Cases Only</option>
                </select>
                <select
                  aria-label="Filter by POS range bracket"
                  value={posRangeParam}
                  onChange={(e) => updateParams({ pos_range: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">All POS Brackets</option>
                  <option value="0_10K">₹0 – ₹10K</option>
                  <option value="10K_25K">₹10K – ₹25K</option>
                  <option value="25K_50K">₹25K – ₹50K</option>
                  <option value="50K_1L">₹50K – ₹1L</option>
                  <option value="1L_5L">₹1L – ₹5L</option>
                  <option value="5L_PLUS">₹5L+</option>
                </select>
                <input
                  type="number"
                  min="0"
                  placeholder="Min POS (₹)"
                  value={posMinParam}
                  onChange={(e) => updateParams({ pos_min: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Max POS (₹)"
                  value={posMaxParam}
                  onChange={(e) => updateParams({ pos_max: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Min EMI (₹)"
                  value={emiMinParam}
                  onChange={(e) => updateParams({ emi_min: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Max EMI (₹)"
                  value={emiMaxParam}
                  onChange={(e) => updateParams({ emi_max: e.target.value || null })}
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
            </div>
          )}

          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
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
              {total > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBulkFilterMode(true);
                      setBulkAssignOpen(true);
                    }}
                    iconLeft={<UserPlus className="w-3.5 h-3.5" />}
                  >
                    Assign Filtered ({formatCount(total)})
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBulkFilterMode(true);
                      setBulkDirectReassignOpen(true);
                    }}
                    iconLeft={<Shuffle className="w-3.5 h-3.5" />}
                  >
                    Reassign Filtered ({formatCount(total)})
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBulkFilterMode(true);
                      setBulkReleaseOpen(true);
                    }}
                    iconLeft={<RotateCcw className="w-3.5 h-3.5" />}
                  >
                    Release Filtered
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {filterSummary && (activeChips.length > 0 || filterSummary.by_bucket.length > 0) && (
        <FilterSummaryNote
          summary={filterSummary}
          activeFilterLabels={activeChips.map((c) => c.label)}
          onSelectBucket={(b) => {
            const next = selectedBuckets.includes(b)
              ? selectedBuckets.filter((x) => x !== b)
              : [b];
            updateParams({ bucket: null, buckets: next.length > 0 ? next.join(',') : null });
          }}
          onSelectCity={(c) => {
            const next = selectedCities.includes(c)
              ? selectedCities.filter((x) => x !== c)
              : [c];
            updateParams({ city: null, cities: next.length > 0 ? next.join(',') : null });
          }}
        />
      )}

      {/* Case Register Grid & Mobile Cards */}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadCases}
        columnPresets={COLUMN_PRESETS}
        activePresetKey={activePresetKey}
        onPresetChange={setActivePresetKey}
        initialHiddenColumns={['client_name', 'owner_count', 'held_since']}
        hasActiveFilters={activeChips.length > 0}
        onResetFilters={resetFilters}
        emptyTitle="No cases found"
        emptyDescription="Add a single case or import a Master Allocation file to register loan accounts."
        emptyAction={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => setAddCaseOpen(true)}>
              Add Single Case
            </Button>
            <Button variant="secondary" size="sm" onClick={() => navigate('/imports')}>
              Go to Master Import
            </Button>
          </div>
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
              onClick={() => {
                setBulkFilterMode(false);
                setBulkAssignOpen(true);
              }}
              iconLeft={<UserPlus className="w-3.5 h-3.5" />}
            >
              Quick Assign
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setBulkFilterMode(false);
                setBulkDirectReassignOpen(true);
              }}
              iconLeft={<Shuffle className="w-3.5 h-3.5" />}
            >
              Bulk Reassign
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setBulkFilterMode(false);
                setBulkReleaseOpen(true);
              }}
              iconLeft={<RotateCcw className="w-3.5 h-3.5" />}
            >
              Bulk Release
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setBulkFilterMode(false);
                setBulkZeroCreditOpen(true);
              }}
              iconLeft={<ShieldCheck className="w-3.5 h-3.5" />}
            >
              Mark Paid (0 Credit)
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
                <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.mobile_number}</div>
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
              <span>Executive: {r.owner_name ?? 'Unassigned'}</span>
              <span>EMI {formatINR(r.emi_amount)}</span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px] pt-1 border-t border-[var(--border-default)]">
              <div className="truncate">
                <span className="text-[var(--text-muted)]">M: </span>
                <span className="font-medium text-[var(--text-primary)]">{r.last_standard_feedback ?? '—'}</span>
              </div>
              <div className="truncate">
                <span className="text-[var(--text-muted)]">R1: </span>
                <span className="font-medium text-[var(--text-primary)]">{r.last_ref1_standard_feedback ?? '—'}</span>
              </div>
              <div className="truncate">
                <span className="text-[var(--text-muted)]">R2: </span>
                <span className="font-medium text-[var(--text-primary)]">{r.last_ref2_standard_feedback ?? '—'}</span>
              </div>
            </div>
          </div>
        )}
      />

      {/* Guided Single-Case Modal */}
      <SingleCaseModal
        open={addCaseOpen}
        onClose={() => setAddCaseOpen(false)}
        clients={clients}
        defaultClientId={effectiveClientIds[0] ?? ''}
        buckets={facets.buckets}
        cities={facets.cities}
        onCreated={() => {
          loadCases();
          loadPortfolioKpis();
          loadMeta();
        }}
      />

      {/* 360° Case Drawer */}
      <CaseDrawer
        caseId={activeCaseId}
        onClose={() => updateParams({ caseId: null }, false)}
        onUpdated={() => {
          loadCases();
          loadPortfolioKpis();
        }}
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

      <BulkReleaseConfirmModal
        open={bulkReleaseOpen}
        onClose={() => {
          setBulkReleaseOpen(false);
          setBulkFilterMode(false);
        }}
        titleLabel={
          bulkFilterMode ? `Filtered Scope (${formatCount(total)})` : `${formatCount(selectedIds.length)} Selected Cases`
        }
        caseIds={
          bulkFilterMode
            ? undefined
            : selectedIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0)
        }
        filters={bulkFilterMode ? activeFilterScope : undefined}
        onSuccess={() => {
          setSelectedIds([]);
          loadCases();
          loadPortfolioKpis();
        }}
      />

      <BulkQuickAssignModal
        open={bulkAssignOpen}
        onClose={() => {
          setBulkAssignOpen(false);
          setBulkFilterMode(false);
        }}
        titleLabel={
          bulkFilterMode ? `Filtered Scope (${formatCount(total)})` : `${formatCount(selectedIds.length)} Selected Cases`
        }
        executives={assignableOwners}
        caseIds={
          bulkFilterMode
            ? undefined
            : selectedIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0)
        }
        filters={bulkFilterMode ? activeFilterScope : undefined}
        onSuccess={() => {
          setSelectedIds([]);
          loadCases();
          loadPortfolioKpis();
        }}
      />

      <BulkDirectReassignModal
        open={bulkDirectReassignOpen}
        onClose={() => {
          setBulkDirectReassignOpen(false);
          setBulkFilterMode(false);
        }}
        titleLabel={
          bulkFilterMode ? `Filtered Scope (${formatCount(total)})` : `${formatCount(selectedIds.length)} Selected Cases`
        }
        executives={assignableOwners}
        caseIds={
          bulkFilterMode
            ? undefined
            : selectedIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0)
        }
        filters={bulkFilterMode ? activeFilterScope : undefined}
        onSuccess={() => {
          setSelectedIds([]);
          loadCases();
          loadPortfolioKpis();
        }}
      />

      <BulkZeroCreditPaidModal
        open={bulkZeroCreditOpen}
        onClose={() => {
          setBulkZeroCreditOpen(false);
          setBulkFilterMode(false);
        }}
        titleLabel={
          bulkFilterMode ? `Filtered Scope (${formatCount(total)})` : `${formatCount(selectedIds.length)} Selected Cases`
        }
        caseIds={
          bulkFilterMode
            ? undefined
            : selectedIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0)
        }
        filters={bulkFilterMode ? activeFilterScope : undefined}
        onSuccess={() => {
          setSelectedIds([]);
          loadCases();
          loadPortfolioKpis();
        }}
      />

      <CustomFeedbackOptionsModal
        open={feedbackFormatOpen}
        onClose={() => setFeedbackFormatOpen(false)}
        onUpdated={(payload) => setFeedbackOptions(payload)}
      />
    </div>
  );
}
