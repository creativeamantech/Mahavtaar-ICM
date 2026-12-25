import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { MultiSelectDropdown } from '../components/ui/MultiSelectDropdown';
import { StatusBadge, type DomainStatus } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import {
  ApiRequestError,
  apiRequest,
  downloadAuthenticatedFile,
  generateIdempotencyKey,
} from '../lib/api';
import { parseDelimitedText } from '../lib/csv';
import { parseSpreadsheetFile } from '../lib/spreadsheet';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  AllocationBatchDetailResponse,
  AllocationBatchRecord,
  AllocationDateLedgerResponse,
  AllocationMethodCode,
  AllocationPreviewResponse,
  AllocationStrategyRecord,
  BulkAllocationPreviewResponse,
  CaseRecord,
  ClientRecord,
  UserRecord,
} from '../types/domain';

interface CaseFacets {
  buckets: string[];
  cities: string[];
  states?: string[];
  owners: Array<{ id: number; full_name: string; employee_code: string }>;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;
type InputTab = 'SMART_FILTERS' | 'READY_POOL' | 'BULK_PASTE' | 'BULK_UPLOAD';

interface MethodMeta {
  code: AllocationMethodCode;
  name: string;
  summary: string;
}

const ALLOCATION_METHODS: MethodMeta[] = [
  { code: 'EQUAL', name: 'Equal Distribution', summary: 'Split cases evenly by count across executives.' },
  { code: 'ROUND_ROBIN', name: 'Round Robin', summary: 'Deterministic rotating sequence from highest POS.' },
  { code: 'ABC_RATIO', name: 'ABC Ratio (%)', summary: 'Exact percentage targets totaling 100%.' },
  { code: 'LOWER_MIDDLE_UPPER', name: 'Lower / Middle / Upper', summary: 'Divide by metric quantiles or value thresholds.' },
  { code: 'POS_BALANCED', name: 'POS-Balanced', summary: 'Minimize total POS spread via LPT + swaps.' },
  { code: 'WEIGHTED', name: 'Weighted', summary: 'Proportional split by executive weights.' },
  { code: 'RANDOM_SHUFFLE', name: 'Random Shuffle', summary: 'Auditable SHA-256 seeded Fisher-Yates shuffle.' },
  { code: 'BUCKET_WISE', name: 'Bucket-Wise', summary: 'Distribute independently within each DPD bucket.' },
  { code: 'CITY_WISE', name: 'City-Wise', summary: 'Route accounts to city-eligible executives.' },
  { code: 'CAPACITY_BASED', name: 'Capacity-Based', summary: 'Prioritize executives with most headroom.' },
  { code: 'CUSTOM', name: 'Custom Quota', summary: 'Explicit per-executive case counts or %.' },
  { code: 'HYBRID', name: 'Hybrid Pipeline', summary: 'Ordered stack of grouping, filters & balancing.' },
];

const HYBRID_RULE_LABELS: Record<string, string> = {
  GROUP_BY_BUCKET: 'Group by Bucket',
  FILTER_BY_CITY: 'Match Executive City Eligibility',
  FILTER_BY_BUCKET: 'Match Executive Bucket Eligibility',
  BALANCE_POS: 'Balance Principal Outstanding (POS)',
  ENFORCE_CAPACITY: 'Enforce Active Case & POS Limits',
  ROUND_ROBIN_FALLBACK: 'Round Robin Fallback if Pool Exhausted',
};

const DEFAULT_HYBRID_RULES = [
  'GROUP_BY_BUCKET',
  'FILTER_BY_CITY',
  'BALANCE_POS',
  'ENFORCE_CAPACITY',
  'ROUND_ROBIN_FALLBACK',
];

const LMU_METRIC_LABELS: Record<string, string> = {
  principal_outstanding: 'Principal Outstanding',
  emi_amount: 'EMI Amount',
  approximate_foreclosure_amount: 'Approx. Foreclosure Amount',
  case_age_days: 'Case Age (Days)',
};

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
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

function batchStatusBadge(status: string): DomainStatus {
  if (status === 'COMMITTED') return 'ACTIVE';
  if (status === 'PREVIEWED') return 'PENDING_REVIEW';
  if (status === 'INVALIDATED') return 'RESTRICTED';
  return 'INACTIVE';
}

export function AllocationPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';
  const preselectedIdsParam = searchParams.get('ids') ?? '';
  const initialStepParam = Number(searchParams.get('step') ?? 1);
  const initialPoolParam = searchParams.get('pool') === '1';

  const initialViewParam = (searchParams.get('view') ?? '').toLowerCase();
  const initialActiveView: 'WIZARD' | 'LEDGER' | 'HISTORY' =
    initialViewParam === 'ledger' ? 'LEDGER' : initialViewParam === 'history' ? 'HISTORY' : 'WIZARD';

  // Top-level View: Wizard vs Date-Wise Ledger vs History
  const [activeView, setActiveView] = useState<'WIZARD' | 'LEDGER' | 'HISTORY'>(initialActiveView);
  const [step, setStep] = useState<WizardStep>(
    initialStepParam >= 1 && initialStepParam <= 5 ? (initialStepParam as WizardStep) : 1
  );
  const [inputTab, setInputTab] = useState<InputTab>(initialPoolParam ? 'READY_POOL' : 'SMART_FILTERS');

  useEffect(() => {
    const v = (searchParams.get('view') ?? '').toLowerCase();
    const mapped: 'WIZARD' | 'LEDGER' | 'HISTORY' =
      v === 'ledger' ? 'LEDGER' : v === 'history' ? 'HISTORY' : 'WIZARD';
    setActiveView((prev) => (prev === mapped ? prev : mapped));
  }, [searchParams]);

  const switchTopView = (nextView: 'WIZARD' | 'LEDGER' | 'HISTORY') => {
    setActiveView(nextView);
    const next = new URLSearchParams(searchParams);
    if (nextView === 'WIZARD') next.delete('view');
    else if (nextView === 'LEDGER') next.set('view', 'ledger');
    else next.set('view', 'history');
    setSearchParams(next, { replace: true });
  };

  // Metadata
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [facets, setFacets] = useState<CaseFacets>({ buckets: [], cities: [], owners: [] });
  const [employees, setEmployees] = useState<UserRecord[]>([]);
  const [strategies, setStrategies] = useState<AllocationStrategyRecord[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);

  // Step 1: Filter & Candidate Cases
  const [caseFilters, setCaseFilters] = useState(() => ({
    q: searchParams.get('q') ?? '',
    client_id:
      searchParams.get('client_id') ??
      (selectedClientId !== 'ALL' ? String(selectedClientId) : ''),
    assignment_state: searchParams.get('assignment_state') ?? 'UNASSIGNED',
    case_status: searchParams.get('case_status') ?? '',
    bucket: searchParams.get('bucket') ?? '',
    city: searchParams.get('city') ?? '',
    state: searchParams.get('state') ?? '',
    exclude_paid: searchParams.get('exclude_paid') === '0' ? '0' : '1',
    owner_id: searchParams.get('owner_id') ?? '',
    previous_owner_id: '',
    pos_min: '',
    pos_max: '',
    emi_min: '',
    emi_max: '',
    foreclosure_min: '',
    foreclosure_max: '',
    case_age_min: '',
    case_age_max: '',
    released_after: '',
  }));
  const [showAdvancedRanges, setShowAdvancedRanges] = useState(false);
  const [candidateCases, setCandidateCases] = useState<CaseRecord[]>([]);
  const [totalCandidateCases, setTotalCandidateCases] = useState(0);
  const [skippedPaidMeta, setSkippedPaidMeta] = useState<{ count: number; pos: string }>({
    count: 0,
    pos: '0.00',
  });
  const [loadingCases, setLoadingCases] = useState(false);
  const [selectedCaseIds, setSelectedCaseIds] = useState<number[]>([]);

  // Step 1 Bulk Paste & CSV Upload
  const [pasteMode, setPasteMode] = useState<'PAIRS' | 'SINGLE_EXEC'>('PAIRS');
  const [pasteText, setPasteText] = useState('');
  const [bulkDefaultExecId, setBulkDefaultExecId] = useState<number | ''>('');
  const [bulkFileName, setBulkFileName] = useState<string | null>(null);
  const [uploadHeaders, setUploadHeaders] = useState<string[]>([]);
  const [uploadRows, setUploadRows] = useState<Array<Record<string, string>>>([]);
  const [uploadAidCol, setUploadAidCol] = useState<number>(0);
  const [uploadExecCol, setUploadExecCol] = useState<number>(1);
  const [uploadUseSingleExec, setUploadUseSingleExec] = useState(false);
  const [bulkAllowReassign, setBulkAllowReassign] = useState(false);
  const [bulkAllowCapOverride, setBulkAllowCapOverride] = useState(false);
  const [bulkExcludeInvalid, setBulkExcludeInvalid] = useState(false);

  // Step 2: Selected Executives
  const [execSearch, setExecSearch] = useState('');
  const [execCityFilter, setExecCityFilter] = useState('');
  const [execClientFilter, setExecClientFilter] = useState('');
  const [execOnlyHeadroom, setExecOnlyHeadroom] = useState(false);
  const [selectedExecIds, setSelectedExecIds] = useState<number[]>([]);

  // Step 3: Method & Configuration
  const [methodCode, setMethodCode] = useState<AllocationMethodCode>('POS_BALANCED');
  const [selectedStrategyId, setSelectedStrategyId] = useState<number | null>(null);
  const [startExecId, setStartExecId] = useState<number | ''>('');
  const [ratiosMap, setRatiosMap] = useState<Record<number, string>>({});
  const [customMode, setCustomMode] = useState<'COUNT' | 'PERCENTAGE'>('COUNT');
  const [customCountsMap, setCustomCountsMap] = useState<Record<number, string>>({});
  const [weightsMap, setWeightsMap] = useState<Record<number, string>>({});
  const [lmuMetric, setLmuMetric] = useState('principal_outstanding');
  const [lmuMode, setLmuMode] = useState<'QUANTILE' | 'VALUE_RANGE'>('QUANTILE');
  const [lmuKeepTies, setLmuKeepTies] = useState(true);
  const [lmuThresholdLow, setLmuThresholdLow] = useState('200000.00');
  const [lmuThresholdMid, setLmuThresholdMid] = useState('500000.00');
  const [lmuTierExecs, setLmuTierExecs] = useState<Record<'Lower' | 'Middle' | 'Upper', number[]>>({
    Lower: [],
    Middle: [],
    Upper: [],
  });
  const [includeExistingWorkload, setIncludeExistingWorkload] = useState(true);
  const [countTolerancePct, setCountTolerancePct] = useState('25');
  const [seedHexInput, setSeedHexInput] = useState('');
  const [withinBucketMode, setWithinBucketMode] = useState<'POS_BALANCED' | 'EQUAL'>('POS_BALANCED');
  const [cityEligMap, setCityEligMap] = useState<Record<number, string[]>>({});
  const [bucketEligMap, setBucketEligMap] = useState<Record<number, string[]>>({});
  const [hybridRules, setHybridRules] = useState<string[]>(DEFAULT_HYBRID_RULES);
  const [allowReassignExisting, setAllowReassignExisting] = useState(false);
  const [allowCapacityOverride, setAllowCapacityOverride] = useState(false);

  // Save strategy popover/modal state
  const [saveStrategyOpen, setSaveStrategyOpen] = useState(false);
  const [strategyName, setStrategyName] = useState('');
  const [strategyDesc, setStrategyDesc] = useState('');
  const [savingStrategy, setSavingStrategy] = useState(false);

  // Step 4 & 5: Previews & Commit
  const [generatingPreview, setGeneratingPreview] = useState(false);
  const [enginePreview, setEnginePreview] = useState<AllocationPreviewResponse | null>(null);
  const [bulkPreview, setBulkPreview] = useState<BulkAllocationPreviewResponse | null>(null);
  const [lastBulkRows, setLastBulkRows] = useState<Array<{ agreement_id: string; executive_identifier?: string }>>([]);
  const [lastBulkSource, setLastBulkSource] = useState<'BULK_UPLOAD' | 'BULK_PASTE'>('BULK_UPLOAD');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [staleError, setStaleError] = useState<{ message: string; agreements?: string } | null>(null);
  const [commitResult, setCommitResult] = useState<{
    batch_id: number;
    method_code: string;
    source_mode: string;
    allocated_cases_count: number;
    allocated_pos: string;
    seed_hex?: string | null;
  } | null>(null);

  // History & Date-Wise Ledger State
  const [historyRows, setHistoryRows] = useState<AllocationBatchRecord[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [inspectBatchId, setInspectBatchId] = useState<number | null>(null);
  const [inspectDetail, setInspectDetail] = useState<AllocationBatchDetailResponse | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);

  const [ledgerData, setLedgerData] = useState<AllocationDateLedgerResponse | null>(null);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [ledgerPreset, setLedgerPreset] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7D' | 'LAST_30D' | 'CUSTOM'>('ALL');
  const [ledgerDateFrom, setLedgerDateFrom] = useState('');
  const [ledgerDateTo, setLedgerDateTo] = useState('');
  const [ledgerClientIds, setLedgerClientIds] = useState<string[]>(() =>
    selectedClientId !== 'ALL' ? [String(selectedClientId)] : []
  );
  const [ledgerBuckets, setLedgerBuckets] = useState<string[]>([]);
  const [ledgerCities, setLedgerCities] = useState<string[]>([]);
  const [ledgerStates, setLedgerStates] = useState<string[]>([]);
  const [ledgerExecIds, setLedgerExecIds] = useState<string[]>([]);
  const [ledgerSourceMode, setLedgerSourceMode] = useState('');
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});

  const loadMetadata = useCallback(async () => {
    if (!isManagement) return;
    setLoadingMeta(true);
    try {
      const [cRes, fRes, uRes, sRes] = await Promise.all([
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
        apiRequest<CaseFacets>('/cases/facets'),
        apiRequest<UserRecord[]>('/users?role=EMPLOYEE&status=ACTIVE&per_page=200'),
        apiRequest<AllocationStrategyRecord[]>('/allocation-strategies'),
      ]);
      setClients(cRes.data);
      setFacets(fRes.data);
      setEmployees(uRes.data);
      setStrategies(sRes.data);

      // Initialize default executive weights & city eligibility
      setWeightsMap((prev) => {
        const next = { ...prev };
        for (const emp of uRes.data) {
          if (next[emp.id] === undefined) next[emp.id] = emp.allocation_weight || '1.0000';
        }
        return next;
      });
      setCityEligMap((prev) => {
        const next = { ...prev };
        for (const emp of uRes.data) {
          if (next[emp.id] === undefined) next[emp.id] = emp.city ? [emp.city] : [];
        }
        return next;
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Failed to load allocation metadata',
        message: err instanceof Error ? err.message : 'Unable to load employees or clients.',
      });
    } finally {
      setLoadingMeta(false);
    }
  }, [isManagement, pushToast]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const loadCandidateCases = useCallback(
    async (explicitIds?: string) => {
      if (!isManagement) return;
      setLoadingCases(true);
      try {
        const qs = new URLSearchParams();
        qs.set('per_page', '200');
        qs.set('sort', 'principal_outstanding');
        qs.set('order', 'desc');
        if (explicitIds) {
          qs.set('ids', explicitIds);
        } else if (inputTab === 'READY_POOL') {
          qs.set('case_status', 'READY_TO_ASSIGN');
          if (caseFilters.client_id) qs.set('client_id', caseFilters.client_id);
          if (caseFilters.city) qs.set('city', caseFilters.city);
          if (caseFilters.state) qs.set('state', caseFilters.state);
          if (caseFilters.bucket) qs.set('bucket', caseFilters.bucket);
          if (caseFilters.exclude_paid === '1') qs.set('exclude_paid', '1');
        } else {
          Object.entries(caseFilters).forEach(([k, v]) => {
            if (k === 'exclude_paid') {
              if (v === '1') qs.set('exclude_paid', '1');
              return;
            }
            if (v) qs.set(k, v);
          });
        }
        const res = await apiRequest<CaseRecord[]>(`/cases?${qs.toString()}`);
        setCandidateCases(res.data);
        setTotalCandidateCases(res.meta?.total ?? res.data.length);
        setSkippedPaidMeta({
          count: res.meta?.skipped_paid_count ?? 0,
          pos: res.meta?.skipped_paid_pos ?? '0.00',
        });
        setSelectedCaseIds(res.data.map((c) => c.id));
      } catch (err) {
        pushToast({
          kind: 'error',
          title: 'Failed to load cases',
          message: err instanceof Error ? err.message : 'Unable to fetch eligible cases.',
        });
      } finally {
        setLoadingCases(false);
      }
    },
    [isManagement, inputTab, caseFilters, pushToast]
  );

  useEffect(() => {
    if (inputTab === 'SMART_FILTERS' || inputTab === 'READY_POOL') {
      loadCandidateCases(preselectedIdsParam || undefined);
    }
  }, [inputTab, preselectedIdsParam, loadCandidateCases]);

  const loadHistory = useCallback(async () => {
    if (!isManagement) return;
    setLoadingHistory(true);
    try {
      const res = await apiRequest<AllocationBatchRecord[]>(
        `/allocations?page=${historyPage}&per_page=25`
      );
      setHistoryRows(res.data);
      setHistoryTotal(res.meta?.total ?? res.data.length);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Unable to load allocation history',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setLoadingHistory(false);
    }
  }, [isManagement, historyPage, pushToast]);

  useEffect(() => {
    if (activeView === 'HISTORY') {
      loadHistory();
    }
  }, [activeView, loadHistory]);

  const loadDateLedger = useCallback(async () => {
    if (!isManagement) return;
    setLoadingLedger(true);
    try {
      const qs = new URLSearchParams();
      if (ledgerPreset === 'CUSTOM') {
        if (ledgerDateFrom) qs.set('date_from', ledgerDateFrom);
        if (ledgerDateTo) qs.set('date_to', ledgerDateTo);
      } else {
        qs.set('date_preset', ledgerPreset);
      }
      if (ledgerClientIds.length > 0) qs.set('client_ids', ledgerClientIds.join(','));
      if (ledgerBuckets.length > 0) qs.set('buckets', ledgerBuckets.join(','));
      if (ledgerCities.length > 0) qs.set('cities', ledgerCities.join(','));
      if (ledgerStates.length > 0) qs.set('states', ledgerStates.join(','));
      if (ledgerExecIds.length > 0) qs.set('executive_ids', ledgerExecIds.join(','));
      if (ledgerSourceMode) qs.set('source_mode', ledgerSourceMode);

      const res = await apiRequest<AllocationDateLedgerResponse>(`/allocations/date-ledger?${qs.toString()}`);
      setLedgerData(res.data);
      if (res.data.days.length > 0) {
        setExpandedDates((prev) =>
          Object.keys(prev).length === 0 ? { [res.data.days[0].date_ist]: true } : prev
        );
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Unable to load Date-Wise Ledger',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setLoadingLedger(false);
    }
  }, [
    isManagement,
    ledgerPreset,
    ledgerDateFrom,
    ledgerDateTo,
    ledgerClientIds,
    ledgerBuckets,
    ledgerCities,
    ledgerStates,
    ledgerExecIds,
    ledgerSourceMode,
    pushToast,
  ]);

  useEffect(() => {
    if (activeView === 'LEDGER') {
      loadDateLedger();
    }
  }, [activeView, loadDateLedger]);

  const openInspectDrawer = async (batchId: number) => {
    setInspectBatchId(batchId);
    setLoadingInspect(true);
    setInspectDetail(null);
    try {
      const res = await apiRequest<AllocationBatchDetailResponse>(`/allocations/${batchId}`);
      setInspectDetail(res.data);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not load batch details',
        message: err instanceof Error ? err.message : 'Please retry.',
      });
    } finally {
      setLoadingInspect(false);
    }
  };

  // Selected cases summary
  const selectedCases = useMemo(
    () => candidateCases.filter((c) => selectedCaseIds.includes(c.id)),
    [candidateCases, selectedCaseIds]
  );
  const selectedCasesPos = useMemo(
    () => sumDecimalStrings(selectedCases.map((c) => c.principal_outstanding)),
    [selectedCases]
  );

  // Selected executives summary
  const selectedExecs = useMemo(
    () => employees.filter((e) => selectedExecIds.includes(e.id)),
    [employees, selectedExecIds]
  );

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (execCityFilter && (e.city ?? '') !== execCityFilter) return false;
      if (execClientFilter && !e.authorized_clients.some((c) => String(c.id) === execClientFilter))
        return false;
      if (execOnlyHeadroom && e.active_cases_count >= e.max_active_cases) return false;
      if (execSearch.trim()) {
        const q = execSearch.trim().toLowerCase();
        if (
          !e.full_name.toLowerCase().includes(q) &&
          !e.employee_code.toLowerCase().includes(q) &&
          !(e.city ?? '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [employees, execCityFilter, execClientFilter, execOnlyHeadroom, execSearch]);

  const execCities = useMemo(
    () =>
      Array.from(
        new Set([...facets.cities, ...employees.map((e) => e.city ?? '').filter(Boolean)])
      ).sort(),
    [facets.cities, employees]
  );

  // Ensure ABC_RATIO / CUSTOM defaults initialize cleanly when entering Step 3 or selecting executives
  const autoBalanceRatios = () => {
    if (selectedExecIds.length === 0) return;
    const base = Math.floor((10000 / selectedExecIds.length)) / 100;
    const next: Record<number, string> = {};
    let running = 0;
    selectedExecIds.forEach((uid, idx) => {
      if (idx === selectedExecIds.length - 1) {
        next[uid] = (100 - running).toFixed(2);
      } else {
        next[uid] = base.toFixed(2);
        running += base;
      }
    });
    setRatiosMap((prev) => ({ ...prev, ...next }));
  };

  const ratiosTotal = useMemo(
    () =>
      selectedExecIds.reduce(
        (acc, uid) => acc + (Number(ratiosMap[uid] ?? 0) || 0),
        0
      ),
    [selectedExecIds, ratiosMap]
  );

  const customCountTotal = useMemo(
    () =>
      selectedExecIds.reduce(
        (acc, uid) => acc + (Math.round(Number(customCountsMap[uid] ?? 0)) || 0),
        0
      ),
    [selectedExecIds, customCountsMap]
  );

  // Threshold for CONFIRM word (Section 10 / 12 / 20)
  const confirmWordThreshold = useMemo(() => {
    const involvedClientIds = new Set(selectedCases.map((c) => c.client_id));
    const matching = clients.filter((c) => involvedClientIds.has(c.id));
    if (matching.length === 0) return 100;
    return Math.min(...matching.map((c) => c.confirm_word_case_threshold || 100));
  }, [clients, selectedCases]);

  const activePreview = enginePreview ? 'ENGINE' : bulkPreview ? 'BULK' : null;
  const activeAllocatedCount = enginePreview
    ? enginePreview.allocated_cases_count
    : bulkPreview
      ? bulkPreview.allocated_cases_count
      : 0;
  const activeHasCapViolation = enginePreview
    ? enginePreview.has_capacity_violation
    : bulkPreview
      ? bulkPreview.executives.some((e) => e.capacity_violated)
      : false;
  const needsConfirmWord =
    activeAllocatedCount >= confirmWordThreshold || activeHasCapViolation;

  // Apply saved strategy
  const handleApplyStrategy = (strategy: AllocationStrategyRecord) => {
    setSelectedStrategyId(strategy.id);
    setMethodCode(strategy.method_code);
    const cfg = strategy.config ?? {};
    if (cfg.lmu_metric) setLmuMetric(String(cfg.lmu_metric));
    if (cfg.lmu_mode) setLmuMode(cfg.lmu_mode === 'VALUE_RANGE' ? 'VALUE_RANGE' : 'QUANTILE');
    if (cfg.lmu_keep_ties_together !== undefined) setLmuKeepTies(Boolean(cfg.lmu_keep_ties_together));
    if (cfg.lmu_threshold_low !== undefined) setLmuThresholdLow(String(cfg.lmu_threshold_low));
    if (cfg.lmu_threshold_mid !== undefined) setLmuThresholdMid(String(cfg.lmu_threshold_mid));
    if (cfg.include_existing_workload !== undefined)
      setIncludeExistingWorkload(Boolean(cfg.include_existing_workload));
    if (cfg.count_tolerance_pct !== undefined) setCountTolerancePct(String(cfg.count_tolerance_pct));
    if (cfg.within_bucket_mode)
      setWithinBucketMode(cfg.within_bucket_mode === 'EQUAL' ? 'EQUAL' : 'POS_BALANCED');
    if (Array.isArray(cfg.hybrid_rules)) setHybridRules(cfg.hybrid_rules.map(String));
    pushToast({ kind: 'info', title: `Applied strategy: ${strategy.name}` });
  };

  const buildEngineConfig = (): Record<string, unknown> => {
    const cfg: Record<string, unknown> = {
      allow_reassign_existing: allowReassignExisting,
      allow_capacity_override: allowCapacityOverride,
    };
    if (methodCode === 'ROUND_ROBIN' || methodCode === 'EQUAL') {
      if (startExecId) cfg.start_executive_id = Number(startExecId);
    }
    if (methodCode === 'ABC_RATIO' || (methodCode === 'CUSTOM' && customMode === 'PERCENTAGE')) {
      const r: Record<string, number> = {};
      selectedExecIds.forEach((uid) => {
        r[String(uid)] = Number(ratiosMap[uid] ?? 0) || 0;
      });
      cfg.ratios = r;
    }
    if (methodCode === 'CUSTOM') {
      cfg.custom_mode = customMode;
      if (customMode === 'COUNT') {
        const cc: Record<string, number> = {};
        selectedExecIds.forEach((uid) => {
          cc[String(uid)] = Math.max(0, Math.round(Number(customCountsMap[uid] ?? 0) || 0));
        });
        cfg.custom_counts = cc;
      }
    }
    if (methodCode === 'WEIGHTED') {
      const w: Record<string, number> = {};
      selectedExecIds.forEach((uid) => {
        w[String(uid)] = Number(weightsMap[uid] ?? 1) || 1;
      });
      cfg.weights = w;
    }
    if (methodCode === 'LOWER_MIDDLE_UPPER') {
      cfg.lmu_metric = lmuMetric;
      cfg.lmu_mode = lmuMode;
      cfg.lmu_keep_ties_together = lmuKeepTies;
      if (lmuMode === 'VALUE_RANGE') {
        cfg.lmu_threshold_low = lmuThresholdLow;
        cfg.lmu_threshold_mid = lmuThresholdMid;
      }
      cfg.lmu_tier_executives = lmuTierExecs;
    }
    if (methodCode === 'POS_BALANCED') {
      cfg.include_existing_workload = includeExistingWorkload;
      cfg.count_tolerance_pct = Number(countTolerancePct) || 25;
    }
    if (methodCode === 'RANDOM_SHUFFLE' && seedHexInput.trim()) {
      cfg.seed_hex = seedHexInput.trim().toLowerCase();
    }
    if (methodCode === 'BUCKET_WISE') {
      cfg.within_bucket_mode = withinBucketMode;
      cfg.bucket_eligibilities = bucketEligMap;
    }
    if (methodCode === 'CITY_WISE') {
      cfg.city_eligibilities = cityEligMap;
    }
    if (methodCode === 'HYBRID') {
      cfg.hybrid_rules = hybridRules;
      cfg.city_eligibilities = cityEligMap;
      cfg.bucket_eligibilities = bucketEligMap;
      cfg.include_existing_workload = includeExistingWorkload;
    }
    return cfg;
  };

  const handleSaveStrategy = async (e: FormEvent) => {
    e.preventDefault();
    if (!strategyName.trim()) return;
    setSavingStrategy(true);
    try {
      const res = await apiRequest<AllocationStrategyRecord>('/allocation-strategies', {
        method: 'POST',
        body: {
          name: strategyName.trim(),
          description: strategyDesc.trim() || null,
          method_code: methodCode,
          config: buildEngineConfig(),
          filters: caseFilters,
          is_shared: true,
        },
      });
      setStrategies((prev) => [res.data, ...prev]);
      setSelectedStrategyId(res.data.id);
      setStrategyName('');
      setStrategyDesc('');
      setSaveStrategyOpen(false);
      pushToast({ kind: 'success', title: 'Allocation strategy saved', requestId: res.requestId });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not save strategy',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSavingStrategy(false);
    }
  };

  const handleDeleteStrategy = async (strategyId: number) => {
    try {
      await apiRequest(`/allocation-strategies/${strategyId}`, { method: 'DELETE' });
      setStrategies((prev) => prev.filter((s) => s.id !== strategyId));
      if (selectedStrategyId === strategyId) setSelectedStrategyId(null);
      pushToast({ kind: 'info', title: 'Saved strategy deleted' });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not delete strategy',
        message: err instanceof Error ? err.message : 'Retry.',
      });
    }
  };

  const handleGenerateEnginePreview = async () => {
    if (selectedCaseIds.length === 0 || selectedExecIds.length === 0) {
      pushToast({ kind: 'error', title: 'Select at least one case and one executive.' });
      return;
    }
    if (methodCode === 'ABC_RATIO' && Math.abs(ratiosTotal - 100) > 0.01) {
      pushToast({
        kind: 'error',
        title: 'ABC Ratio total must equal 100%',
        message: `Currently ${ratiosTotal.toFixed(2)}%. Click Auto-Balance or adjust percentages.`,
      });
      return;
    }
    if (methodCode === 'CUSTOM' && customMode === 'PERCENTAGE' && Math.abs(ratiosTotal - 100) > 0.01) {
      pushToast({
        kind: 'error',
        title: 'Custom Percentage total must equal 100%',
        message: `Currently ${ratiosTotal.toFixed(2)}%.`,
      });
      return;
    }
    if (methodCode === 'LOWER_MIDDLE_UPPER' && lmuMode === 'VALUE_RANGE') {
      if (Number(lmuThresholdLow) >= Number(lmuThresholdMid)) {
        pushToast({
          kind: 'error',
          title: 'Invalid thresholds',
          message: 'Lower threshold must be strictly less than Middle threshold.',
        });
        return;
      }
    }

    setGeneratingPreview(true);
    setStaleError(null);
    setCommitResult(null);
    try {
      const res = await apiRequest<AllocationPreviewResponse>('/allocations/preview', {
        method: 'POST',
        body: {
          method_code: methodCode,
          case_ids: selectedCaseIds,
          executive_ids: selectedExecIds,
          client_id: caseFilters.client_id ? Number(caseFilters.client_id) : null,
          strategy_id: selectedStrategyId,
          config: buildEngineConfig(),
          filters: caseFilters,
        },
      });
      setBulkPreview(null);
      setEnginePreview(res.data);
      if (res.data.seed_hex && methodCode === 'RANDOM_SHUFFLE' && !seedHexInput) {
        setSeedHexInput(res.data.seed_hex);
      }
      setStep(4);
      pushToast({
        kind: 'success',
        title: `Preview generated: ${formatCount(res.data.allocated_cases_count)} cases`,
        requestId: res.requestId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Preview failed',
        message: err instanceof Error ? err.message : 'Unable to simulate allocation.',
      });
    } finally {
      setGeneratingPreview(false);
    }
  };

  // Parse Paste / Upload & Trigger Bulk Preview
  const parseBulkPasteRows = (): Array<{ agreement_id: string; executive_identifier?: string }> => {
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const out: Array<{ agreement_id: string; executive_identifier?: string }> = [];
    for (const line of lines) {
      const parts = line.includes('\t')
        ? line.split('\t')
        : line.includes(',')
          ? line.split(',')
          : [line];
      const aid = (parts[0] ?? '').trim();
      const execIdent = pasteMode === 'PAIRS' ? (parts[1] ?? '').trim() : '';
      if (aid.toLowerCase() === 'agreement_id' || aid.toLowerCase() === 'agreement id') continue;
      if (aid) {
        out.push({ agreement_id: aid, executive_identifier: execIdent || undefined });
      }
    }
    return out;
  };

  const handleBulkFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { headers, rows, sheetName } = await parseSpreadsheetFile(file);
      setBulkFileName(sheetName ? `${file.name} (${sheetName})` : file.name);
      setUploadHeaders(headers);
      setUploadRows(rows);
      const aidIdx = headers.findIndex((h) => /agreement/i.test(h));
      const exIdx = headers.findIndex((h) => /exec|owner|user|employee/i.test(h));
      setUploadAidCol(aidIdx >= 0 ? aidIdx : 0);
      if (exIdx >= 0) {
        setUploadExecCol(exIdx);
        setUploadUseSingleExec(false);
      } else {
        setUploadExecCol(headers.length > 1 ? 1 : 0);
        setUploadUseSingleExec(headers.length <= 1);
      }
      pushToast({ kind: 'info', title: `Parsed ${rows.length} rows from ${file.name}` });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not read spreadsheet',
        message: err instanceof Error ? err.message : 'Unsupported or corrupt file.',
      });
    }
  };

  const runBulkPreview = async (
    sourceMode: 'BULK_UPLOAD' | 'BULK_PASTE',
    rows: Array<{ agreement_id: string; executive_identifier?: string }>,
    excludeInvalid: boolean
  ) => {
    if (rows.length === 0) {
      pushToast({ kind: 'error', title: 'No rows found', message: 'Provide at least one Agreement ID.' });
      return;
    }
    setGeneratingPreview(true);
    setStaleError(null);
    setCommitResult(null);
    try {
      const res = await apiRequest<BulkAllocationPreviewResponse>('/allocations/bulk/preview', {
        method: 'POST',
        body: {
          source_mode: sourceMode,
          file_name: sourceMode === 'BULK_UPLOAD' ? bulkFileName : null,
          rows,
          default_executive_id: bulkDefaultExecId ? Number(bulkDefaultExecId) : null,
          allow_reassign_existing: bulkAllowReassign,
          allow_capacity_override: bulkAllowCapOverride,
          exclude_invalid_rows: excludeInvalid,
        },
      });
      setLastBulkRows(rows);
      setLastBulkSource(sourceMode);
      setBulkExcludeInvalid(excludeInvalid);
      setEnginePreview(null);
      setBulkPreview(res.data);
      setStep(4);
      pushToast({
        kind: res.data.invalid_rows_count > 0 ? 'info' : 'success',
        title: `Bulk preview: ${res.data.valid_cases_count} valid, ${res.data.invalid_rows_count} errors`,
        requestId: res.requestId,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Bulk preview failed',
        message: err instanceof Error ? err.message : 'Unable to validate bulk assignment.',
      });
    } finally {
      setGeneratingPreview(false);
    }
  };

  const handleCommitAllocation = async () => {
    const batchId = enginePreview?.batch_id ?? bulkPreview?.batch_id;
    const previewToken = enginePreview?.preview_token ?? bulkPreview?.preview_token;
    if (!batchId || !previewToken) return;

    try {
      const res = await apiRequest<{
        batch_id: number;
        method_code: string;
        source_mode: string;
        allocated_cases_count: number;
        allocated_pos: string;
        seed_hex?: string | null;
      }>(`/allocations/${batchId}/commit`, {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: {
          preview_token: previewToken,
          override_capacity_violations: enginePreview ? allowCapacityOverride : bulkAllowCapOverride,
        },
      });
      setConfirmOpen(false);
      setCommitResult(res.data);
      setStaleError(null);
      pushToast({
        kind: 'success',
        title: `Committed ${formatCount(res.data.allocated_cases_count)} assignments`,
        requestId: res.requestId,
      });
      await loadMetadata();
    } catch (err) {
      setConfirmOpen(false);
      if (err instanceof ApiRequestError && err.code === 'PREVIEW_STALE') {
        setStaleError({
          message: err.message,
          agreements: err.fields?.changed_agreement_ids,
        });
        pushToast({
          kind: 'error',
          title: 'Preview became stale',
          message: err.message,
          requestId: err.requestId,
        });
        return;
      }
      pushToast({
        kind: 'error',
        title: 'Commit failed',
        message: err instanceof Error ? err.message : 'Could not commit allocation batch.',
      });
    }
  };

  const resetWizard = () => {
    setEnginePreview(null);
    setBulkPreview(null);
    setCommitResult(null);
    setStaleError(null);
    setStep(1);
    if (preselectedIdsParam) {
      const next = new URLSearchParams(searchParams);
      next.delete('ids');
      setSearchParams(next, { replace: true });
    }
    loadCandidateCases();
  };

  const moveHybridRule = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= hybridRules.length) return;
    const copy = [...hybridRules];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setHybridRules(copy);
  };

  const toggleHybridRule = (rule: string) => {
    setHybridRules((prev) =>
      prev.includes(rule) ? prev.filter((r) => r !== rule) : [...prev, rule]
    );
  };

  const historyColumns: DataTableColumn<AllocationBatchRecord>[] = [
    {
      key: 'id',
      header: 'Batch',
      render: (b) => <span className="font-mono font-semibold text-[var(--brand-primary)]">#{b.id}</span>,
    },
    {
      key: 'method_code',
      header: 'Method / Source',
      render: (b) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{b.method_code}</div>
          <div className="text-[11px] text-[var(--text-muted)]">{b.source_mode}</div>
        </div>
      ),
    },
    {
      key: 'allocated_cases_count',
      header: 'Cases',
      align: 'right',
      render: (b) => (
        <span className="tabular-nums">
          {formatCount(b.allocated_cases_count)} / {formatCount(b.total_selected_cases)}
        </span>
      ),
    },
    {
      key: 'allocated_pos',
      header: 'Allocated POS',
      align: 'right',
      render: (b) => (
        <span className="font-semibold tabular-nums" title={formatINR(b.allocated_pos)}>
          {formatINR(b.allocated_pos)}
        </span>
      ),
    },
    {
      key: 'imbalance_cv_pct',
      header: 'Spread / CV',
      align: 'right',
      render: (b) => (
        <div className="text-[12px] tabular-nums">
          <div>{formatINRCompact(b.imbalance_spread_pos)}</div>
          <div className="text-[11px] text-[var(--text-muted)]">{b.imbalance_cv_pct}% CV</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (b) => <StatusBadge status={batchStatusBadge(b.status)} />,
    },
    {
      key: 'created_by_name',
      header: 'Operator / Time',
      render: (b) => (
        <div>
          <div className="text-[var(--text-primary)]">{b.created_by_name ?? 'Manager'}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {formatISTDateTime(b.committed_at ?? b.created_at)}
          </div>
        </div>
      ),
    },
  ];

  if (!isManagement) {
    return <Navigate to="/my-cases" replace />;
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Page Header & Top View Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Smart Distribution Engine & Bulk Assignment
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Deterministic, preview-verified allocation across active executives · Every commit updates
            immutable ownership intervals atomically
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-1">
          <button
            type="button"
            onClick={() => switchTopView('WIZARD')}
            className={`focus-ring px-3 py-1.5 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              activeView === 'WIZARD'
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Distribution Wizard
          </button>
          <button
            type="button"
            onClick={() => switchTopView('LEDGER')}
            className={`focus-ring px-3 py-1.5 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              activeView === 'LEDGER'
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
            Date-Wise Ledger (IST)
          </button>
          <button
            type="button"
            onClick={() => switchTopView('HISTORY')}
            className={`focus-ring px-3 py-1.5 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              activeView === 'HISTORY'
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            Batch &amp; Shuffle History
          </button>
        </div>
      </div>

      {activeView === 'LEDGER' ? (
        <div className="flex flex-col gap-4">
          {/* Date Presets + Multi-Select Filter Bar */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'ALL', label: 'All Dates' },
                    { key: 'TODAY', label: 'Today (IST)' },
                    { key: 'YESTERDAY', label: 'Yesterday (IST)' },
                    { key: 'LAST_7D', label: 'Last 7 Days' },
                    { key: 'LAST_30D', label: 'Last 30 Days' },
                    { key: 'CUSTOM', label: 'Custom Range' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setLedgerPreset(p.key)}
                    className={`focus-ring px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium cursor-pointer transition-colors ${
                      ledgerPreset === p.key
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-[var(--border-default)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {ledgerData && (
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    IST Today: {ledgerData.ist_today}
                  </span>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={loadDateLedger}
                  loading={loadingLedger}
                  iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  Refresh
                </Button>
              </div>
            </div>

            {ledgerPreset === 'CUSTOM' && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-default)]">
                <label className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                  <span>From (IST):</span>
                  <input
                    type="date"
                    value={ledgerDateFrom}
                    onChange={(e) => setLedgerDateFrom(e.target.value)}
                    className="focus-ring px-2 py-1 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                  />
                </label>
                <label className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                  <span>To (IST):</span>
                  <input
                    type="date"
                    value={ledgerDateTo}
                    onChange={(e) => setLedgerDateTo(e.target.value)}
                    className="focus-ring px-2 py-1 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 pt-2 border-t border-[var(--border-default)]">
              <MultiSelectDropdown
                ariaLabel="Ledger clients"
                allLabel="All Clients"
                placeholder="clients"
                compact
                options={(ledgerData?.facets.clients ?? clients).map((c) => ({
                  value: String(c.id),
                  label: c.name,
                  sublabel: c.code,
                }))}
                selected={ledgerClientIds}
                onChange={setLedgerClientIds}
              />
              <MultiSelectDropdown
                ariaLabel="Ledger buckets"
                allLabel="All Buckets"
                placeholder="buckets"
                compact
                options={(ledgerData?.facets.buckets ?? facets.buckets).map((b) => ({
                  value: b,
                  label: b,
                }))}
                selected={ledgerBuckets}
                onChange={setLedgerBuckets}
              />
              <MultiSelectDropdown
                ariaLabel="Ledger cities"
                allLabel="All Cities"
                placeholder="cities"
                compact
                options={(ledgerData?.facets.cities ?? facets.cities).map((ct) => ({
                  value: ct,
                  label: ct,
                }))}
                selected={ledgerCities}
                onChange={setLedgerCities}
              />
              <MultiSelectDropdown
                ariaLabel="Ledger states"
                allLabel="All States"
                placeholder="states"
                compact
                options={(ledgerData?.facets.states ?? facets.states ?? []).map((st) => ({
                  value: st,
                  label: st,
                }))}
                selected={ledgerStates}
                onChange={setLedgerStates}
              />
              <MultiSelectDropdown
                ariaLabel="Ledger executives"
                allLabel="All Executives"
                placeholder="executives"
                compact
                options={(ledgerData?.facets.executives ?? employees).map((ex) => ({
                  value: String(ex.id),
                  label: ex.full_name,
                  sublabel: ex.employee_code,
                }))}
                selected={ledgerExecIds}
                onChange={setLedgerExecIds}
              />
              <select
                aria-label="Ledger source mode"
                value={ledgerSourceMode}
                onChange={(e) => setLedgerSourceMode(e.target.value)}
                className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Source Modes</option>
                <option value="ENGINE">Smart Engine</option>
                <option value="MANUAL">Quick Assign / Manual</option>
                <option value="BULK_UPLOAD">Bulk Upload</option>
                <option value="BULK_PASTE">Bulk Paste</option>
              </select>
            </div>
          </div>

          {/* Comparison Summary Strip: Allocated vs Unassigned & Ready Pool */}
          {ledgerData && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">Allocated in Date Range</div>
                <div className="text-[20px] font-semibold tabular-nums mt-0.5 text-[var(--brand-primary)]">
                  {formatCount(ledgerData.summary.total_allocated_cases)}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)] tabular-nums mt-0.5">
                  {formatINRCompact(ledgerData.summary.total_allocated_pos)} ·{' '}
                  {formatCount(ledgerData.summary.total_batches)} batches ({ledgerData.summary.distinct_dates_count} IST days)
                </div>
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">Still Unassigned Backlog</div>
                <div className="text-[20px] font-semibold tabular-nums mt-0.5 text-[var(--status-warn-fg)]">
                  {formatCount(ledgerData.summary.still_unassigned_cases)}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)] tabular-nums mt-0.5">
                  {formatINRCompact(ledgerData.summary.still_unassigned_pos)} across matching scope
                </div>
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col justify-between">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">Ready-to-Assign Pool</div>
                  <div className="text-[20px] font-semibold tabular-nums mt-0.5 text-[var(--status-ok-fg)]">
                    {formatCount(ledgerData.summary.ready_to_assign_cases)}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] tabular-nums mt-0.5">
                    {formatINRCompact(ledgerData.summary.ready_to_assign_pos)} released cases
                  </div>
                </div>
                {ledgerData.summary.ready_to_assign_cases > 0 && (
                  <button
                    type="button"
                    onClick={() => navigate('/releases?tab=ready')}
                    className="focus-ring mt-2 text-[11px] font-medium text-[var(--brand-primary)] inline-flex items-center gap-1 hover:underline cursor-pointer w-fit"
                  >
                    Open Ready Pool <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col justify-between">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">Unpaid Unassigned (Allocatable)</div>
                  <div className="text-[20px] font-semibold tabular-nums mt-0.5">
                    {formatCount(ledgerData.summary.unpaid_unassigned_cases)}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] tabular-nums mt-0.5">
                    {formatINRCompact(ledgerData.summary.unpaid_unassigned_pos)} ready for distribution
                  </div>
                </div>
                {ledgerData.summary.unpaid_unassigned_cases > 0 && (
                  <button
                    type="button"
                    onClick={() => switchTopView('WIZARD')}
                    className="focus-ring mt-2 text-[11px] font-medium text-[var(--brand-primary)] inline-flex items-center gap-1 hover:underline cursor-pointer w-fit"
                  >
                    Allocate in Wizard <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Expandable IST Date Accordion */}
          {loadingLedger && !ledgerData ? (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-6 animate-pulse flex flex-col gap-3">
              <div className="h-14 rounded bg-[var(--bg-subtle)]" />
              <div className="h-14 rounded bg-[var(--bg-subtle)]" />
            </div>
          ) : !ledgerData || ledgerData.days.length === 0 ? (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-10 text-center">
              <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                No committed allocations on these IST dates
              </div>
              <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0">
                Try switching to All Dates or clear filters to review past allocation days.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {ledgerData.days.map((day) => {
                const isOpen = Boolean(expandedDates[day.date_ist]);
                const isToday = day.date_ist === ledgerData.ist_today;
                return (
                  <section
                    key={day.date_ist}
                    className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDates((prev) => ({ ...prev, [day.date_ist]: !prev[day.date_ist] }))
                      }
                      className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[14px] font-semibold text-[var(--text-primary)]">
                              {day.date_ist} (IST)
                            </span>
                            {isToday && (
                              <span
                                style={{ backgroundColor: 'var(--status-ok-bg)', color: 'var(--status-ok-fg)' }}
                                className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold"
                              >
                                TODAY IST
                              </span>
                            )}
                            {day.source_modes.map((sm) => (
                              <span
                                key={sm}
                                className="px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-subtle)] text-[10px] font-medium text-[var(--text-secondary)]"
                              >
                                {sm}
                              </span>
                            ))}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                            Buckets: {day.buckets.join(', ') || '—'} · Cities: {day.cities.slice(0, 5).join(', ')}
                            {day.cities.length > 5 ? ` +${day.cities.length - 5}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-[12px] tabular-nums">
                        <div className="text-right">
                          <div className="text-[10px] text-[var(--text-muted)]">Batches</div>
                          <div className="font-semibold">{day.batches_count}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-[var(--text-muted)]">Allocated Cases</div>
                          <div className="font-semibold text-[var(--brand-primary)]">
                            {formatCount(day.allocated_cases_count)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-[var(--text-muted)]">Allocated POS</div>
                          <div className="font-semibold" title={formatINR(day.allocated_pos)}>
                            {formatINRCompact(day.allocated_pos)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-[var(--text-muted)]">Executives</div>
                          <div className="font-semibold">{day.executives.length}</div>
                        </div>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-[var(--border-default)] bg-[var(--bg-canvas)] p-4 flex flex-col gap-3">
                        {/* Executive Daily Totals */}
                        <div>
                          <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wide mb-2">
                            Executive Allocation Split on {day.date_ist}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {day.executives.map((ex) => (
                              <div
                                key={ex.user_id}
                                className="px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[12px] flex items-center gap-2"
                              >
                                <span className="font-medium text-[var(--text-primary)]">{ex.full_name}</span>
                                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                                  ({ex.employee_code})
                                </span>
                                <span className="tabular-nums font-semibold text-[var(--brand-primary)]">
                                  {formatCount(ex.cases_count)} cases
                                </span>
                                <span className="tabular-nums text-[var(--text-secondary)]">
                                  · {formatINRCompact(ex.pos)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Individual Committed Batches Table */}
                        <div className="border border-[var(--border-default)] rounded-[8px] bg-[var(--bg-surface)] overflow-x-auto">
                          <table className="w-full text-left border-collapse text-[12px]">
                            <thead>
                              <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                                <th className="py-2 px-3">Batch</th>
                                <th className="py-2 px-3">Time (IST)</th>
                                <th className="py-2 px-3">Method / Source</th>
                                <th className="py-2 px-3">Client / Scope</th>
                                <th className="py-2 px-3 text-right">Cases</th>
                                <th className="py-2 px-3 text-right">POS</th>
                                <th className="py-2 px-3 text-right">CV %</th>
                                <th className="py-2 px-3">By</th>
                                <th className="py-2 px-3 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-default)]">
                              {day.batches.map((b) => (
                                <tr key={b.id} className="hover:bg-[var(--bg-subtle)]/50">
                                  <td className="py-2 px-3 font-mono font-semibold text-[var(--brand-primary)]">
                                    #{b.id}
                                  </td>
                                  <td className="py-2 px-3 tabular-nums">{b.committed_time_ist}</td>
                                  <td className="py-2 px-3">
                                    <div className="font-medium text-[var(--text-primary)]">{b.method_code}</div>
                                    <div className="text-[10px] text-[var(--text-muted)]">{b.source_mode}</div>
                                  </td>
                                  <td className="py-2 px-3">
                                    <div className="text-[var(--text-primary)]">{b.client_name}</div>
                                    <div className="text-[10px] text-[var(--text-muted)]">
                                      {b.buckets.join(', ')} · {b.cities.slice(0, 3).join(', ')}
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 text-right tabular-nums font-semibold">
                                    {formatCount(b.allocated_cases_count)}
                                  </td>
                                  <td className="py-2 px-3 text-right tabular-nums font-semibold" title={formatINR(b.allocated_pos)}>
                                    {formatINR(b.allocated_pos)}
                                  </td>
                                  <td className="py-2 px-3 text-right tabular-nums text-[var(--text-muted)]">
                                    {b.imbalance_cv_pct}%
                                  </td>
                                  <td className="py-2 px-3 text-[var(--text-secondary)]">{b.created_by_name}</td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openInspectDrawer(b.id)}
                                        className="focus-ring px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--brand-primary)] hover:border-[var(--brand-primary)] cursor-pointer"
                                      >
                                        Inspect
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          downloadAuthenticatedFile(
                                            `/allocations/${b.id}/sheet`,
                                            `allocation_sheet_batch_${b.id}.csv`
                                          )
                                        }
                                        className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                                      >
                                        <Download className="w-3 h-3" /> CSV
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      ) : activeView === 'HISTORY' ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="text-[13px] text-[var(--text-muted)]">
              Click any batch to inspect executive breakdown, assignments, or download the Assignment Sheet CSV.
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={loadHistory}
              loading={loadingHistory}
              iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh
            </Button>
          </div>

          <DataTable
            columns={historyColumns}
            rows={historyRows}
            rowKey={(b) => b.id}
            loading={loadingHistory}
            onRetry={loadHistory}
            emptyTitle="No allocation batches yet"
            emptyDescription="Run the Distribution Wizard or Bulk Assignment to preview and commit case allocations."
            onRowClick={(b) => openInspectDrawer(b.id)}
            page={historyPage}
            perPage={25}
            total={historyTotal}
            onPageChange={setHistoryPage}
            renderMobileCard={(b) => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[var(--brand-primary)]">
                    Batch #{b.id} · {b.method_code}
                  </span>
                  <StatusBadge status={batchStatusBadge(b.status)} />
                </div>
                <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span>{formatCount(b.allocated_cases_count)} cases</span>
                  <span className="font-semibold tabular-nums">{formatINR(b.allocated_pos)}</span>
                </div>
              </div>
            )}
          />
        </div>
      ) : (
        /* WIZARD VIEW */
        <div className="flex flex-col gap-4">
          {/* 5-Step Progress Strip */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { num: 1, label: 'Select Cases' },
                  { num: 2, label: 'Select Executives' },
                  { num: 3, label: 'Method & Config' },
                  { num: 4, label: 'Preview & Inspect' },
                  { num: 5, label: 'Confirm & Commit' },
                ] as const
              ).map((s, idx) => {
                const isCurrent = step === s.num;
                const isDone = step > s.num || Boolean(commitResult);
                const clickable =
                  !commitResult &&
                  (s.num < step ||
                    (s.num === 4 && Boolean(enginePreview || bulkPreview)) ||
                    (s.num <= 3 && !bulkPreview));
                return (
                  <div key={s.num} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => clickable && setStep(s.num)}
                      className={`focus-ring px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                        isCurrent
                          ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                          : isDone
                            ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] cursor-pointer'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                      } ${clickable && !isCurrent ? 'cursor-pointer hover:opacity-85' : ''}`}
                    >
                      <span className="tabular-nums font-semibold">{s.num}.</span>
                      <span>{s.label}</span>
                    </button>
                    {idx < 4 && (
                      <span className="text-[var(--text-muted)] text-[12px]" aria-hidden="true">
                        →
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-[12px]">
              <span className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] tabular-nums">
                Selected: <strong>{formatCount(selectedCaseIds.length)}</strong> cases ·{' '}
                <strong title={formatINR(selectedCasesPos)}>{formatINRCompact(selectedCasesPos)}</strong>
              </span>
              {selectedExecIds.length > 0 && (
                <span className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] tabular-nums">
                  Executives: <strong>{selectedExecIds.length}</strong>
                </span>
              )}
            </div>
          </div>

          {/* Preselected Cases Banner from Case Register */}
          {preselectedIdsParam && step === 1 && (
            <div className="bg-[var(--brand-tint)] border border-[var(--border-default)] rounded-[8px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-[var(--brand-primary)] font-medium">
                Loaded {formatCount(selectedCaseIds.length)} cases sent from Case Register.
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const next = new URLSearchParams(searchParams);
                  next.delete('ids');
                  setSearchParams(next, { replace: true });
                }}
              >
                Switch to Full Filter Mode
              </Button>
            </div>
          )}

          {/* STEP 1: SELECT CASES OR BULK INPUT */}
          {step === 1 && (
            <div className="flex flex-col gap-4">
              {/* Input Mode Tabs */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-1.5 inline-flex flex-wrap gap-1 self-start">
                {(
                  [
                    { id: 'SMART_FILTERS', label: 'Smart Filters', icon: Search },
                    { id: 'READY_POOL', label: 'Ready-to-Assign Pool', icon: Layers },
                    { id: 'BULK_PASTE', label: 'Bulk Paste (Excel / IDs)', icon: ClipboardList },
                    { id: 'BULK_UPLOAD', label: 'Bulk CSV Upload', icon: FileSpreadsheet },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = inputTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setInputTab(t.id)}
                      className={`focus-ring px-3 py-1.5 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {(inputTab === 'SMART_FILTERS' || inputTab === 'READY_POOL') && (
                <div className="flex flex-col gap-4">
                  <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                      <input
                        aria-label="Search Agreement ID or customer"
                        value={caseFilters.q}
                        onChange={(e) => setCaseFilters((f) => ({ ...f, q: e.target.value }))}
                        placeholder="Search Agreement ID, name, mobile…"
                        className="focus-ring lg:col-span-2 min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      />
                      <select
                        aria-label="Client"
                        value={caseFilters.client_id}
                        onChange={(e) =>
                          setCaseFilters((f) => ({ ...f, client_id: e.target.value }))
                        }
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        <option value="">All Clients</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>

                      {inputTab === 'SMART_FILTERS' && (
                        <select
                          aria-label="Assignment state"
                          value={caseFilters.assignment_state}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, assignment_state: e.target.value }))
                          }
                          className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                        >
                          <option value="">All Assignment States</option>
                          <option value="UNASSIGNED">Unassigned Only</option>
                          <option value="ASSIGNED">Currently Assigned</option>
                        </select>
                      )}

                      <select
                        aria-label="Bucket"
                        value={caseFilters.bucket}
                        onChange={(e) => setCaseFilters((f) => ({ ...f, bucket: e.target.value }))}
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
                        aria-label="City"
                        value={caseFilters.city}
                        onChange={(e) => setCaseFilters((f) => ({ ...f, city: e.target.value }))}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        <option value="">All Cities</option>
                        {facets.cities.map((ct) => (
                          <option key={ct} value={ct}>
                            {ct}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="State"
                        value={caseFilters.state}
                        onChange={(e) => setCaseFilters((f) => ({ ...f, state: e.target.value }))}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        <option value="">All States</option>
                        {(facets.states ?? []).map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={caseFilters.exclude_paid === '1'}
                            onChange={(e) =>
                              setCaseFilters((f) => ({
                                ...f,
                                exclude_paid: e.target.checked ? '1' : '0',
                              }))
                            }
                          />
                          <span>Protect Paid Cases (Skip Already Paid / Settled)</span>
                        </label>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowAdvancedRanges((v) => !v)}
                        >
                          {showAdvancedRanges
                            ? 'Hide POS / EMI / Foreclosure / Age Filters'
                            : 'POS / EMI / Foreclosure / Age / Owner Filters'}
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => loadCandidateCases(preselectedIdsParam || undefined)}
                          loading={loadingCases}
                          iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
                        >
                          Apply Filters
                        </Button>
                      </div>
                    </div>

                    {showAdvancedRanges && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-3 border-t border-[var(--border-default)]">
                        <input
                          type="number"
                          placeholder="Min POS (₹)"
                          value={caseFilters.pos_min}
                          onChange={(e) => setCaseFilters((f) => ({ ...f, pos_min: e.target.value }))}
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Max POS (₹)"
                          value={caseFilters.pos_max}
                          onChange={(e) => setCaseFilters((f) => ({ ...f, pos_max: e.target.value }))}
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Min EMI (₹)"
                          value={caseFilters.emi_min}
                          onChange={(e) => setCaseFilters((f) => ({ ...f, emi_min: e.target.value }))}
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Max EMI (₹)"
                          value={caseFilters.emi_max}
                          onChange={(e) => setCaseFilters((f) => ({ ...f, emi_max: e.target.value }))}
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Min Foreclosure (₹)"
                          value={caseFilters.foreclosure_min}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, foreclosure_min: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Max Foreclosure (₹)"
                          value={caseFilters.foreclosure_max}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, foreclosure_max: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Min Case Age (Days)"
                          value={caseFilters.case_age_min}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, case_age_min: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <input
                          type="number"
                          placeholder="Max Case Age (Days)"
                          value={caseFilters.case_age_max}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, case_age_max: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                        <select
                          aria-label="Previous Owner"
                          value={caseFilters.previous_owner_id}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, previous_owner_id: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        >
                          <option value="">Any Previous Owner</option>
                          {employees.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              Prev: {emp.full_name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="date"
                          aria-label="Released after"
                          title="Released after date"
                          value={caseFilters.released_after}
                          onChange={(e) =>
                            setCaseFilters((f) => ({ ...f, released_after: e.target.value }))
                          }
                          className="focus-ring min-h-[36px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                      </div>
                    )}
                  </div>

                  {/* Pre-Allocation Paid-Case Protection Guardrail Banner */}
                  {caseFilters.exclude_paid === '1' && skippedPaidMeta.count > 0 && !preselectedIdsParam && (
                    <div
                      style={{
                        backgroundColor: 'var(--status-ok-bg)',
                        color: 'var(--status-ok-fg)',
                      }}
                      className="rounded-[8px] px-4 py-2.5 border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                    >
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          <strong>Paid-Case Guardrail Active:</strong> Automatically skipped{' '}
                          <strong className="tabular-nums">{formatCount(skippedPaidMeta.count)}</strong>{' '}
                          settled/paid case(s) (
                          <strong className="tabular-nums">{formatINR(skippedPaidMeta.pos)}</strong>{' '}
                          POS) so paid accounts are not allocated.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCaseFilters((f) => ({ ...f, exclude_paid: '0' }))}
                        className="underline font-medium cursor-pointer text-[12px]"
                      >
                        Show Paid Cases in List
                      </button>
                    </div>
                  )}

                  {/* Candidate Cases Selection Table */}
                  <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-canvas)]">
                      <div className="text-[13px] font-medium">
                        Matching Cases: <span className="tabular-nums">{formatCount(totalCandidateCases)}</span>{' '}
                        · Included in batch:{' '}
                        <span className="font-semibold text-[var(--brand-primary)] tabular-nums">
                          {formatCount(selectedCaseIds.length)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedCaseIds(candidateCases.map((c) => c.id))}
                        >
                          Select All ({candidateCases.length})
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedCaseIds([])}
                        >
                          Clear
                        </Button>
                      </div>
                    </div>

                    <div className="max-h-[340px] overflow-auto">
                      <table className="w-full text-[12.5px] border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)] sticky top-0">
                            <th className="px-3 py-2 w-10">
                              <input
                                type="checkbox"
                                aria-label="Toggle all visible cases"
                                checked={
                                  candidateCases.length > 0 &&
                                  selectedCaseIds.length === candidateCases.length
                                }
                                onChange={(e) =>
                                  setSelectedCaseIds(
                                    e.target.checked ? candidateCases.map((c) => c.id) : []
                                  )
                                }
                              />
                            </th>
                            <th className="px-3 py-2 font-medium">Agreement ID</th>
                            <th className="px-3 py-2 font-medium">Customer</th>
                            <th className="px-3 py-2 font-medium">City / Bucket</th>
                            <th className="px-3 py-2 font-medium">Current Owner</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                            <th className="px-3 py-2 font-medium text-right">POS</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-default)]">
                          {loadingCases ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                                Loading matching cases…
                              </td>
                            </tr>
                          ) : candidateCases.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                                No cases match your current filter criteria. Adjust filters above or switch to Bulk Paste/Upload.
                              </td>
                            </tr>
                          ) : (
                            candidateCases.map((c) => {
                              const checked = selectedCaseIds.includes(c.id);
                              return (
                                <tr
                                  key={c.id}
                                  onClick={() =>
                                    setSelectedCaseIds((prev) =>
                                      prev.includes(c.id)
                                        ? prev.filter((id) => id !== c.id)
                                        : [...prev, c.id]
                                    )
                                  }
                                  className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                                >
                                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setSelectedCaseIds((prev) =>
                                          prev.includes(c.id)
                                            ? prev.filter((id) => id !== c.id)
                                            : [...prev, c.id]
                                        )
                                      }
                                    />
                                  </td>
                                  <td className="px-3 py-2 font-mono font-semibold text-[var(--brand-primary)]">
                                    {c.agreement_id}
                                  </td>
                                  <td className="px-3 py-2">{c.customer_name}</td>
                                  <td className="px-3 py-2">
                                    {c.city} ·{' '}
                                    <span className="font-mono text-[11px] bg-[var(--bg-subtle)] px-1.5 py-0.5 rounded">
                                      {c.bucket}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-[var(--text-secondary)]">
                                    {c.owner_name ?? 'Unassigned'}
                                  </td>
                                  <td className="px-3 py-2">
                                    <StatusBadge status={c.case_status} />
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                                    {formatINR(c.principal_outstanding)}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      disabled={selectedCaseIds.length === 0}
                      onClick={() => {
                        setBulkPreview(null);
                        setStep(2);
                      }}
                      iconRight={<ArrowRight className="w-4 h-4" />}
                    >
                      Next: Select Executives ({formatCount(selectedCaseIds.length)} cases)
                    </Button>
                  </div>
                </div>
              )}

              {inputTab === 'BULK_PASTE' && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-[15px] font-semibold m-0">Bulk Paste Assignment</h2>
                      <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                        Paste rows directly from Excel or Google Sheets. Validated atomically with full row error reporting.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[6px] p-1">
                      <button
                        type="button"
                        onClick={() => setPasteMode('PAIRS')}
                        className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                          pasteMode === 'PAIRS'
                            ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Agreement ID + Executive
                      </button>
                      <button
                        type="button"
                        onClick={() => setPasteMode('SINGLE_EXEC')}
                        className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                          pasteMode === 'SINGLE_EXEC'
                            ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Agreement IDs + Target Executive
                      </button>
                    </div>
                  </div>

                  {pasteMode === 'SINGLE_EXEC' && (
                    <div className="max-w-sm">
                      <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Target Executive for all pasted Agreement IDs
                      </label>
                      <select
                        value={bulkDefaultExecId}
                        onChange={(e) =>
                          setBulkDefaultExecId(e.target.value ? Number(e.target.value) : '')
                        }
                        className="focus-ring w-full min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      >
                        <option value="">Select Executive…</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.full_name} ({emp.employee_code}) · {emp.city ?? '—'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <textarea
                    rows={8}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={
                      pasteMode === 'PAIRS'
                        ? '180100731, Rahul Verma\n180101462\tEMP-DEMO-02'
                        : '180100731\n180101462\n180102193'
                    }
                    className="focus-ring w-full p-3 font-mono text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  />

                  <div className="flex flex-wrap items-center gap-4 text-[13px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkAllowReassign}
                        onChange={(e) => setBulkAllowReassign(e.target.checked)}
                      />
                      Allow reassigning already-assigned cases
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkAllowCapOverride}
                        onChange={(e) => setBulkAllowCapOverride(e.target.checked)}
                      />
                      Allow capacity limit override
                    </label>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      loading={generatingPreview}
                      disabled={
                        !pasteText.trim() || (pasteMode === 'SINGLE_EXEC' && !bulkDefaultExecId)
                      }
                      onClick={() => runBulkPreview('BULK_PASTE', parseBulkPasteRows(), false)}
                      iconRight={<ArrowRight className="w-4 h-4" />}
                    >
                      Validate & Preview Bulk Paste ({parseBulkPasteRows().length} rows)
                    </Button>
                  </div>
                </div>
              )}

              {inputTab === 'BULK_UPLOAD' && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-[15px] font-semibold m-0">Bulk CSV / TSV Assignment</h2>
                      <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                        Upload a spreadsheet mapping Agreement IDs to executive names, codes, or emails.
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      iconLeft={<Download className="w-3.5 h-3.5" />}
                      onClick={() =>
                        downloadAuthenticatedFile(
                          '/allocations/bulk/template',
                          'bulk_allocation_template.csv'
                        )
                      }
                    >
                      Download CSV Template
                    </Button>
                  </div>

                  <label className="border-2 border-dashed border-[var(--border-strong)] rounded-[8px] p-6 text-center cursor-pointer hover:bg-[var(--bg-canvas)] transition-colors">
                    <Upload className="w-6 h-6 mx-auto text-[var(--brand-primary)] mb-2" />
                    <div className="text-[13px] font-medium">
                      {bulkFileName
                        ? `${bulkFileName} (${uploadRows.length} rows parsed)`
                        : 'Click to choose an Excel (.xlsx / .xls) or CSV / TSV file'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1">
                      Supports Excel workbooks (.xlsx, .xls) and comma, semicolon, or tab-separated files
                    </div>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv,.tsv,.txt"
                      onChange={handleBulkFileChange}
                      className="sr-only"
                    />
                  </label>

                  {uploadHeaders.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                          Agreement ID Column
                        </label>
                        <select
                          value={uploadAidCol}
                          onChange={(e) => setUploadAidCol(Number(e.target.value))}
                          className="focus-ring w-full min-h-[36px] px-2 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        >
                          {uploadHeaders.map((h, idx) => (
                            <option key={h + idx} value={idx}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                          Executive Column
                        </label>
                        <select
                          disabled={uploadUseSingleExec}
                          value={uploadExecCol}
                          onChange={(e) => setUploadExecCol(Number(e.target.value))}
                          className="focus-ring w-full min-h-[36px] px-2 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] disabled:opacity-50"
                        >
                          {uploadHeaders.map((h, idx) => (
                            <option key={h + idx} value={idx}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                          Fallback / Single Executive
                        </label>
                        <select
                          value={bulkDefaultExecId}
                          onChange={(e) =>
                            setBulkDefaultExecId(e.target.value ? Number(e.target.value) : '')
                          }
                          className="focus-ring w-full min-h-[36px] px-2 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        >
                          <option value="">Use Executive Column Only</option>
                          {employees.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              {emp.full_name} ({emp.employee_code})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-4 text-[13px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkAllowReassign}
                        onChange={(e) => setBulkAllowReassign(e.target.checked)}
                      />
                      Allow reassigning already-assigned cases
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkAllowCapOverride}
                        onChange={(e) => setBulkAllowCapOverride(e.target.checked)}
                      />
                      Allow capacity limit override
                    </label>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      loading={generatingPreview}
                      disabled={uploadRows.length === 0}
                      onClick={() => {
                        const aidHeader = uploadHeaders[uploadAidCol] ?? '';
                        const execHeader = uploadHeaders[uploadExecCol] ?? '';
                        const mapped = uploadRows.map((r) => ({
                          agreement_id: (r[aidHeader] ?? '').trim(),
                          executive_identifier: uploadUseSingleExec
                            ? undefined
                            : (r[execHeader] ?? '').trim() || undefined,
                        }));
                        runBulkPreview('BULK_UPLOAD', mapped, false);
                      }}
                      iconRight={<ArrowRight className="w-4 h-4" />}
                    >
                      Validate & Preview Upload ({uploadRows.length} rows)
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: SELECT EXECUTIVES */}
          {step === 2 && (
            <div className="flex flex-col gap-4">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  <input
                    value={execSearch}
                    onChange={(e) => setExecSearch(e.target.value)}
                    placeholder="Search executive name, code, city…"
                    className="focus-ring lg:col-span-2 min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                  />
                  <select
                    aria-label="Filter executives by client scope"
                    value={execClientFilter}
                    onChange={(e) => setExecClientFilter(e.target.value)}
                    className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                  >
                    <option value="">Any Client Scope</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter executives by city"
                    value={execCityFilter}
                    onChange={(e) => setExecCityFilter(e.target.value)}
                    className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                  >
                    <option value="">All Cities</option>
                    {execCities.map((ct) => (
                      <option key={ct} value={ct}>
                        {ct}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-2 px-2.5 min-h-[38px] rounded-[6px] border border-[var(--border-default)] text-[12px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={execOnlyHeadroom}
                      onChange={(e) => setExecOnlyHeadroom(e.target.checked)}
                    />
                    Has Remaining Capacity
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[12px] text-[var(--text-muted)]">
                    Showing {filteredEmployees.length} active employees · Selected:{' '}
                    <strong className="text-[var(--brand-primary)]">{selectedExecIds.length}</strong>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSelectedExecIds(
                          Array.from(new Set([...selectedExecIds, ...filteredEmployees.map((e) => e.id)]))
                        )
                      }
                    >
                      Select All Visible
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedExecIds([])}>
                      Clear
                    </Button>
                  </div>
                </div>
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)] text-[12px]">
                      <th className="px-3 py-2.5 w-10">
                        <input
                          type="checkbox"
                          aria-label="Toggle all visible executives"
                          checked={
                            filteredEmployees.length > 0 &&
                            filteredEmployees.every((e) => selectedExecIds.includes(e.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedExecIds(filteredEmployees.map((x) => x.id));
                            } else {
                              setSelectedExecIds([]);
                            }
                          }}
                        />
                      </th>
                      <th className="px-3 py-2.5 font-medium">Executive</th>
                      <th className="px-3 py-2.5 font-medium">City</th>
                      <th className="px-3 py-2.5 font-medium">Authorized Clients</th>
                      <th className="px-3 py-2.5 font-medium text-right">Active / Max Cases</th>
                      <th className="px-3 py-2.5 font-medium text-right">Active / Max POS</th>
                      <th className="px-3 py-2.5 font-medium text-right">Weight</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {loadingMeta ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          Loading active employees…
                        </td>
                      </tr>
                    ) : filteredEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No active employees match your filters.
                        </td>
                      </tr>
                    ) : (
                      filteredEmployees.map((emp) => {
                        const checked = selectedExecIds.includes(emp.id);
                        const remCases = Math.max(0, emp.max_active_cases - emp.active_cases_count);
                        return (
                          <tr
                            key={emp.id}
                            onClick={() =>
                              setSelectedExecIds((prev) =>
                                prev.includes(emp.id)
                                  ? prev.filter((id) => id !== emp.id)
                                  : [...prev, emp.id]
                              )
                            }
                            className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedExecIds((prev) =>
                                    prev.includes(emp.id)
                                      ? prev.filter((id) => id !== emp.id)
                                      : [...prev, emp.id]
                                  )
                                }
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-[var(--text-primary)]">
                                {emp.full_name}
                              </div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                {emp.employee_code}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">{emp.city ?? '—'}</td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap gap-1">
                                {emp.authorized_clients.map((cl) => (
                                  <span
                                    key={cl.id}
                                    className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[11px] font-mono"
                                  >
                                    {cl.code}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              <span>
                                {emp.active_cases_count} / {emp.max_active_cases}
                              </span>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {remCases} remaining
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              <div>{formatINRCompact(emp.active_pos)}</div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                Max {formatINRCompact(emp.max_active_pos)}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-mono">
                              {emp.allocation_weight}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between">
                <Button
                  variant="secondary"
                  onClick={() => setStep(1)}
                  iconLeft={<ArrowLeft className="w-4 h-4" />}
                >
                  Back to Cases
                </Button>
                <Button
                  variant="primary"
                  disabled={selectedExecIds.length === 0}
                  onClick={() => {
                    if (Object.keys(ratiosMap).length === 0) autoBalanceRatios();
                    setStep(3);
                  }}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Next: Choose Distribution Method ({selectedExecIds.length} executives)
                </Button>
              </div>
            </div>
          )}

          {/* STEP 3: METHOD & CONFIGURATION */}
          {step === 3 && (
            <div className="flex flex-col gap-4">
              {/* Saved Strategies Strip */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-muted)]">
                    <Bookmark className="w-3.5 h-3.5" aria-hidden="true" /> Saved Strategies:
                  </span>
                  {strategies.map((st) => (
                    <div
                      key={st.id}
                      className={`inline-flex items-center rounded-[6px] border text-[12px] ${
                        selectedStrategyId === st.id
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-canvas)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleApplyStrategy(st)}
                        className="px-2.5 py-1 text-left cursor-pointer hover:opacity-85"
                        title={st.description ?? undefined}
                      >
                        <span className="font-medium">{st.name}</span>
                        {st.is_demo && (
                          <span className="ml-1.5 text-[10px] font-semibold text-[var(--status-warn-fg)]">
                            [DEMO]
                          </span>
                        )}
                      </button>
                      {!st.is_demo && (
                        <button
                          type="button"
                          onClick={() => handleDeleteStrategy(st.id)}
                          aria-label={`Delete strategy ${st.name}`}
                          className="px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--status-danger-fg)] border-l border-[var(--border-default)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="relative">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSaveStrategyOpen((v) => !v)}
                  >
                    Save as Strategy
                  </Button>
                  {saveStrategyOpen && (
                    <form
                      onSubmit={handleSaveStrategy}
                      style={{ boxShadow: 'var(--shadow-overlay)' }}
                      className="absolute right-0 mt-1.5 w-72 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 z-20 flex flex-col gap-2.5"
                    >
                      <div className="text-[12px] font-semibold">Save Allocation Strategy</div>
                      <input
                        required
                        value={strategyName}
                        onChange={(e) => setStrategyName(e.target.value)}
                        placeholder="Strategy name…"
                        className="focus-ring w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                      <input
                        value={strategyDesc}
                        onChange={(e) => setStrategyDesc(e.target.value)}
                        placeholder="Optional description"
                        className="focus-ring w-full px-2.5 py-1.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setSaveStrategyOpen(false)}
                        >
                          Cancel
                        </Button>
                        <Button type="submit" variant="primary" size="sm" loading={savingStrategy}>
                          Save
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              </div>

              {/* 12 Methods Selector Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {ALLOCATION_METHODS.map((m) => {
                  const selected = methodCode === m.code;
                  return (
                    <button
                      key={m.code}
                      type="button"
                      onClick={() => {
                        setMethodCode(m.code);
                        if (m.code === 'ABC_RATIO') autoBalanceRatios();
                      }}
                      className={`focus-ring text-left p-3.5 rounded-[8px] border transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[13px] font-semibold ${
                            selected ? 'text-[var(--brand-primary)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {m.name}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--text-muted)]">
                          {m.code}
                        </span>
                      </div>
                      <p className="text-[12px] text-[var(--text-muted)] m-0 mt-1">{m.summary}</p>
                    </button>
                  );
                })}
              </div>

              {/* Dynamic Method Configuration Panel */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-default)]">
                  <div>
                    <h2 className="text-[15px] font-semibold m-0">
                      Configure {ALLOCATION_METHODS.find((m) => m.code === methodCode)?.name}
                    </h2>
                    <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                      {ALLOCATION_METHODS.find((m) => m.code === methodCode)?.summary}
                    </p>
                  </div>
                </div>

                {(methodCode === 'EQUAL' || methodCode === 'ROUND_ROBIN') && (
                  <div className="max-w-sm">
                    <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                      Starting Executive (Optional rotation offset)
                    </label>
                    <select
                      value={startExecId}
                      onChange={(e) => setStartExecId(e.target.value ? Number(e.target.value) : '')}
                      className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                    >
                      <option value="">Default (Lowest Executive ID)</option>
                      {selectedExecs.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.full_name} ({ex.employee_code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {methodCode === 'ABC_RATIO' && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`text-[13px] font-medium tabular-nums ${
                          Math.abs(ratiosTotal - 100) <= 0.01
                            ? 'text-[var(--status-ok-fg)]'
                            : 'text-[var(--status-danger-fg)]'
                        }`}
                      >
                        Ratio Total: {ratiosTotal.toFixed(2)}% (must equal 100.00%)
                      </span>
                      <Button variant="secondary" size="sm" onClick={autoBalanceRatios}>
                        Auto-Balance 100%
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {selectedExecs.map((ex) => (
                        <div
                          key={ex.id}
                          className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{ex.full_name}</div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                              {ex.employee_code}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="100"
                              value={ratiosMap[ex.id] ?? '0'}
                              onChange={(e) =>
                                setRatiosMap((p) => ({ ...p, [ex.id]: e.target.value }))
                              }
                              className="focus-ring w-20 px-2 py-1 text-right tabular-nums text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                            />
                            <span className="text-[12px] text-[var(--text-muted)]">%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {methodCode === 'LOWER_MIDDLE_UPPER' && (
                  <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                          Classification Metric
                        </label>
                        <select
                          value={lmuMetric}
                          onChange={(e) => setLmuMetric(e.target.value)}
                          className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        >
                          {Object.entries(LMU_METRIC_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                          Splitting Mode
                        </label>
                        <select
                          value={lmuMode}
                          onChange={(e) =>
                            setLmuMode(e.target.value === 'VALUE_RANGE' ? 'VALUE_RANGE' : 'QUANTILE')
                          }
                          className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        >
                          <option value="QUANTILE">Quantile (33% Lower / 33% Middle / 33% Upper)</option>
                          <option value="VALUE_RANGE">Explicit Value Range Thresholds</option>
                        </select>
                      </div>
                    </div>

                    {lmuMode === 'QUANTILE' ? (
                      <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={lmuKeepTies}
                          onChange={(e) => setLmuKeepTies(e.target.checked)}
                        />
                        Keep equal metric values together in the same tier
                      </label>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
                        <div>
                          <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                            Lower Cutoff (&lt; Value)
                          </label>
                          <input
                            type="number"
                            value={lmuThresholdLow}
                            onChange={(e) => setLmuThresholdLow(e.target.value)}
                            className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                            Middle Cutoff (&lt; Value)
                          </label>
                          <input
                            type="number"
                            value={lmuThresholdMid}
                            onChange={(e) => setLmuThresholdMid(e.target.value)}
                            className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                      {(['Lower', 'Middle', 'Upper'] as const).map((tier) => (
                        <div
                          key={tier}
                          className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]"
                        >
                          <div className="text-[12px] font-semibold mb-2">
                            {tier} values of {LMU_METRIC_LABELS[lmuMetric]}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mb-2">
                            Optional tier-specific executives (leave all unchecked to rotate all selected):
                          </div>
                          <div className="flex flex-col gap-1 max-h-[120px] overflow-y-auto">
                            {selectedExecs.map((ex) => {
                              const active = lmuTierExecs[tier].includes(ex.id);
                              return (
                                <label
                                  key={ex.id}
                                  className="inline-flex items-center gap-2 text-[12px] cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={active}
                                    onChange={() =>
                                      setLmuTierExecs((prev) => ({
                                        ...prev,
                                        [tier]: active
                                          ? prev[tier].filter((id) => id !== ex.id)
                                          : [...prev[tier], ex.id],
                                      }))
                                    }
                                  />
                                  <span className="truncate">{ex.full_name}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {methodCode === 'POS_BALANCED' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                    <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeExistingWorkload}
                        onChange={(e) => setIncludeExistingWorkload(e.target.checked)}
                      />
                      Include each executive&apos;s existing active POS workload when balancing
                    </label>
                    <div className="max-w-xs">
                      <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Case Count Tolerance (%) for POS Swaps
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="200"
                        value={countTolerancePct}
                        onChange={(e) => setCountTolerancePct(e.target.value)}
                        className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                    </div>
                  </div>
                )}

                {methodCode === 'WEIGHTED' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {selectedExecs.map((ex) => (
                      <div
                        key={ex.id}
                        className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium truncate">{ex.full_name}</div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">
                            Default: {ex.allocation_weight}
                          </div>
                        </div>
                        <input
                          type="number"
                          step="0.25"
                          min="0.1"
                          value={weightsMap[ex.id] ?? ex.allocation_weight}
                          onChange={(e) =>
                            setWeightsMap((p) => ({ ...p, [ex.id]: e.target.value }))
                          }
                          className="focus-ring w-20 px-2 py-1 text-right tabular-nums text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {methodCode === 'RANDOM_SHUFFLE' && (
                  <div className="flex flex-col gap-2 max-w-lg">
                    <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                      Cryptographic Seed Hex (Optional — leave blank to generate a fresh 16-byte seed)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        value={seedHexInput}
                        onChange={(e) => setSeedHexInput(e.target.value)}
                        placeholder="Auto-generated 32-char SHA-256 seed if blank"
                        className="focus-ring flex-1 min-h-[38px] px-3 font-mono text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      />
                      {seedHexInput && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setSeedHexInput('')}
                        >
                          New Random Seed
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {methodCode === 'BUCKET_WISE' && (
                  <div className="flex flex-col gap-3">
                    <div className="max-w-xs">
                      <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                        Distribution Within Each Bucket
                      </label>
                      <select
                        value={withinBucketMode}
                        onChange={(e) =>
                          setWithinBucketMode(e.target.value === 'EQUAL' ? 'EQUAL' : 'POS_BALANCED')
                        }
                        className="focus-ring w-full min-h-[38px] px-2.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      >
                        <option value="POS_BALANCED">POS-Balanced per Bucket</option>
                        <option value="EQUAL">Equal Round-Robin per Bucket</option>
                      </select>
                    </div>
                  </div>
                )}

                {methodCode === 'CITY_WISE' && (
                  <div className="flex flex-col gap-3">
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Select which cities each executive can receive (defaults to their home city):
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {selectedExecs.map((ex) => {
                        const list = cityEligMap[ex.id] ?? [];
                        return (
                          <div
                            key={ex.id}
                            className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]"
                          >
                            <div className="text-[13px] font-medium mb-2">
                              {ex.full_name}{' '}
                              <span className="text-[11px] text-[var(--text-muted)]">
                                (Home: {ex.city ?? '—'})
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {execCities.map((ct) => {
                                const has = list.includes(ct);
                                return (
                                  <label
                                    key={ct}
                                    className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={has}
                                      onChange={() =>
                                        setCityEligMap((prev) => ({
                                          ...prev,
                                          [ex.id]: has
                                            ? list.filter((x) => x !== ct)
                                            : [...list, ct],
                                        }))
                                      }
                                    />
                                    {ct}
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {methodCode === 'CAPACITY_BASED' && (
                  <div className="text-[13px] text-[var(--text-secondary)]">
                    Cases will be assigned dynamically to whichever eligible executive currently has the
                    largest remaining active case headroom.
                  </div>
                )}

                {methodCode === 'CUSTOM' && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setCustomMode('COUNT')}
                          className={`px-3 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer border ${
                            customMode === 'COUNT'
                              ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                              : 'border-[var(--border-default)]'
                          }`}
                        >
                          Exact Case Counts
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomMode('PERCENTAGE');
                            if (Math.abs(ratiosTotal - 100) > 0.1) autoBalanceRatios();
                          }}
                          className={`px-3 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer border ${
                            customMode === 'PERCENTAGE'
                              ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                              : 'border-[var(--border-default)]'
                          }`}
                        >
                          Percentage Quotas
                        </button>
                      </div>
                      <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                        {customMode === 'COUNT'
                          ? `Assigned Quota: ${customCountTotal} / ${selectedCaseIds.length} selected cases`
                          : `Percentage Total: ${ratiosTotal.toFixed(2)}% / 100.00%`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {selectedExecs.map((ex) => (
                        <div
                          key={ex.id}
                          className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{ex.full_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              Rem. Cap: {Math.max(0, ex.max_active_cases - ex.active_cases_count)}
                            </div>
                          </div>
                          {customMode === 'COUNT' ? (
                            <input
                              type="number"
                              min="0"
                              value={customCountsMap[ex.id] ?? '0'}
                              onChange={(e) =>
                                setCustomCountsMap((p) => ({ ...p, [ex.id]: e.target.value }))
                              }
                              className="focus-ring w-20 px-2 py-1 text-right tabular-nums text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                            />
                          ) : (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="100"
                                value={ratiosMap[ex.id] ?? '0'}
                                onChange={(e) =>
                                  setRatiosMap((p) => ({ ...p, [ex.id]: e.target.value }))
                                }
                                className="focus-ring w-20 px-2 py-1 text-right tabular-nums text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                              />
                              <span className="text-[12px]">%</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {methodCode === 'HYBRID' && (
                  <div className="flex flex-col gap-3">
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Order and enable the rules applied during Hybrid allocation:
                    </div>
                    <div className="flex flex-col gap-1.5 max-w-xl">
                      {Object.keys(HYBRID_RULE_LABELS).map((ruleKey) => {
                        const idx = hybridRules.indexOf(ruleKey);
                        const enabled = idx !== -1;
                        return (
                          <div
                            key={ruleKey}
                            className="px-3 py-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3"
                          >
                            <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={() => toggleHybridRule(ruleKey)}
                              />
                              <span>{HYBRID_RULE_LABELS[ruleKey]}</span>
                            </label>
                            {enabled && (
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-mono text-[var(--text-muted)] mr-1">
                                  #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => moveHybridRule(idx, -1)}
                                  aria-label={`Move ${ruleKey} up`}
                                  className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveHybridRule(idx, 1)}
                                  aria-label={`Move ${ruleKey} down`}
                                  className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Common Execution Controls */}
                <div className="pt-3 border-t border-[var(--border-default)] flex flex-wrap items-center gap-5 text-[13px]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowReassignExisting}
                      onChange={(e) => setAllowReassignExisting(e.target.checked)}
                    />
                    Allow reassigning cases that already have an active owner
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowCapacityOverride}
                      onChange={(e) => setAllowCapacityOverride(e.target.checked)}
                    />
                    Allow exceeding executive capacity limits (requires override confirmation)
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <Button
                  variant="secondary"
                  onClick={() => setStep(2)}
                  iconLeft={<ArrowLeft className="w-4 h-4" />}
                >
                  Back to Executives
                </Button>
                <Button
                  variant="primary"
                  loading={generatingPreview}
                  onClick={handleGenerateEnginePreview}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Generate Allocation Preview
                </Button>
              </div>
            </div>
          )}

          {/* STEP 4: PREVIEW & IMBALANCE INSPECTOR */}
          {step === 4 && (enginePreview || bulkPreview) && (
            <div className="flex flex-col gap-4">
              {/* Top Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                  <div className="text-[12px] text-[var(--text-muted)]">Proposed Allocations</div>
                  <div className="text-[20px] font-semibold tabular-nums mt-1">
                    {formatCount(activeAllocatedCount)}
                    <span className="text-[13px] font-normal text-[var(--text-muted)]">
                      {' '}
                      / {formatCount(enginePreview?.total_selected_cases ?? bulkPreview?.total_selected_cases ?? 0)}
                    </span>
                  </div>
                </div>

                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                  <div className="text-[12px] text-[var(--text-muted)]">Allocated POS</div>
                  <div
                    className="text-[20px] font-semibold tabular-nums mt-1"
                    title={formatINR(enginePreview?.allocated_pos ?? bulkPreview?.allocated_pos ?? '0')}
                  >
                    {formatINRCompact(enginePreview?.allocated_pos ?? bulkPreview?.allocated_pos ?? '0')}
                  </div>
                </div>

                {enginePreview ? (
                  <>
                    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                      <div className="text-[12px] text-[var(--text-muted)]">
                        POS Spread (Max − Min)
                      </div>
                      <div className="text-[20px] font-semibold tabular-nums mt-1">
                        {formatINRCompact(enginePreview.imbalance_spread_pos)}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        CV: {enginePreview.imbalance_cv_pct}%
                      </div>
                    </div>

                    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                      <div className="text-[12px] text-[var(--text-muted)]">
                        Excluded / Unallocated
                      </div>
                      <div className="text-[20px] font-semibold tabular-nums mt-1">
                        {enginePreview.excluded.length + enginePreview.unallocated.length}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        Seed: {enginePreview.seed_hex.slice(0, 12)}…
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                      <div className="text-[12px] text-[var(--text-muted)]">Valid Rows</div>
                      <div className="text-[20px] font-semibold tabular-nums text-[var(--status-ok-fg)] mt-1">
                        {formatCount(bulkPreview!.valid_cases_count)}
                      </div>
                    </div>
                    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                      <div className="text-[12px] text-[var(--text-muted)]">Validation Errors</div>
                      <div
                        className={`text-[20px] font-semibold tabular-nums mt-1 ${
                          bulkPreview!.invalid_rows_count > 0
                            ? 'text-[var(--status-danger-fg)]'
                            : 'text-[var(--status-ok-fg)]'
                        }`}
                      >
                        {formatCount(bulkPreview!.invalid_rows_count)}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Paid-Case Skip Guardrail Summary */}
              {enginePreview && (enginePreview.skipped_paid_count ?? 0) > 0 && (
                <div
                  style={{
                    backgroundColor: 'var(--status-ok-bg)',
                    color: 'var(--status-ok-fg)',
                  }}
                  className="rounded-[8px] px-4 py-3 flex items-start gap-2.5 text-[13px]"
                >
                  <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <strong>Paid-Case Guardrail:</strong> Protected and skipped{' '}
                    <strong className="tabular-nums">{formatCount(enginePreview.skipped_paid_count ?? 0)}</strong>{' '}
                    already paid / confirmed settled case(s) (
                    <strong className="tabular-nums">{formatINR(enginePreview.skipped_paid_pos ?? '0.00')}</strong>{' '}
                    POS) from allocation.
                  </div>
                </div>
              )}

              {/* Capacity Warning Banner */}
              {activeHasCapViolation && (
                <div
                  style={{
                    backgroundColor: 'var(--status-warn-bg)',
                    color: 'var(--status-warn-fg)',
                  }}
                  className="rounded-[8px] px-4 py-3 flex items-start gap-2.5 text-[13px]"
                >
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <strong>Capacity Threshold Warning:</strong> One or more executives will exceed
                    their configured active case or POS ceiling. Explicit typed confirmation (
                    <code>CONFIRM</code>) is required to commit with capacity override.
                  </div>
                </div>
              )}

              {/* Current vs Proposed Executive Comparison */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
                <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold m-0">
                    Current vs. Proposed Executive Workload
                  </h3>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    Batch #{enginePreview?.batch_id ?? bulkPreview?.batch_id}
                  </span>
                </div>
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[12px] text-[var(--text-muted)]">
                      <th className="px-3 py-2 font-medium">Executive</th>
                      <th className="px-3 py-2 font-medium text-right">Current Cases</th>
                      <th className="px-3 py-2 font-medium text-right">+New</th>
                      <th className="px-3 py-2 font-medium text-right">Projected / Max</th>
                      <th className="px-3 py-2 font-medium text-right">Current POS</th>
                      <th className="px-3 py-2 font-medium text-right">+New POS</th>
                      <th className="px-3 py-2 font-medium text-right">Projected POS</th>
                      <th className="px-3 py-2 font-medium">Capacity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {(enginePreview?.executives ?? bulkPreview?.executives ?? []).map((ex) => (
                      <tr key={ex.user_id}>
                        <td className="px-3 py-2.5">
                          <div className="font-medium">{ex.full_name}</div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">
                            {ex.employee_code} {ex.city ? `· ${ex.city}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{ex.current_cases}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-[var(--brand-primary)]">
                          +{ex.new_cases}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {ex.projected_cases} / {ex.max_cases}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {formatINRCompact(ex.current_pos)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[var(--brand-primary)] font-medium">
                          +{formatINR(ex.new_pos)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                          {formatINR(ex.projected_pos)}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge
                            status={ex.capacity_violated ? 'RESTRICTED' : 'ACTIVE'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Engine Breakdown Matrices (LMU / Bucket / City) */}
              {enginePreview &&
                (enginePreview.lmu_breakdown.length > 0 ||
                  enginePreview.bucket_matrix.length > 0 ||
                  enginePreview.city_matrix.length > 0) && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {enginePreview.lmu_breakdown.length > 0 && (
                      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                        <h4 className="text-[13px] font-semibold m-0 mb-2.5">L / M / U Tier Breakdown</h4>
                        <div className="divide-y divide-[var(--border-default)] text-[12px]">
                          {enginePreview.lmu_breakdown.map((g) => (
                            <div key={g.group_label} className="py-1.5 flex justify-between gap-2">
                              <span className="truncate">{g.group_label}</span>
                              <span className="tabular-nums font-medium shrink-0">
                                {g.count} · {formatINRCompact(g.pos)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {enginePreview.bucket_matrix.length > 0 && (
                      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                        <h4 className="text-[13px] font-semibold m-0 mb-2.5">Bucket Distribution</h4>
                        <div className="divide-y divide-[var(--border-default)] text-[12px]">
                          {enginePreview.bucket_matrix.map((b) => (
                            <div key={b.bucket} className="py-1.5 flex justify-between gap-2">
                              <span className="font-mono">{b.bucket}</span>
                              <span className="tabular-nums font-medium">
                                {b.count} · {formatINRCompact(b.pos)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {enginePreview.city_matrix.length > 0 && (
                      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4">
                        <h4 className="text-[13px] font-semibold m-0 mb-2.5">City Distribution</h4>
                        <div className="divide-y divide-[var(--border-default)] text-[12px]">
                          {enginePreview.city_matrix.map((ct) => (
                            <div key={ct.city} className="py-1.5 flex justify-between gap-2">
                              <span>{ct.city}</span>
                              <span className="tabular-nums font-medium">
                                {ct.count} · {formatINRCompact(ct.pos)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {/* Bulk Validation Errors Panel */}
              {bulkPreview && bulkPreview.errors.length > 0 && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 bg-[var(--status-danger-bg)]">
                    <div className="text-[13px] font-semibold text-[var(--status-danger-fg)]">
                      {bulkPreview.errors.length} invalid row(s) blocked commit
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        iconLeft={<Download className="w-3.5 h-3.5" />}
                        onClick={() =>
                          downloadAuthenticatedFile(
                            `/allocations/${bulkPreview.batch_id}/errors`,
                            `allocation_errors_batch_${bulkPreview.batch_id}.csv`
                          )
                        }
                      >
                        Download Error CSV
                      </Button>
                      {bulkPreview.valid_cases_count > 0 && !bulkExcludeInvalid && (
                        <Button
                          variant="primary"
                          size="sm"
                          loading={generatingPreview}
                          onClick={() => runBulkPreview(lastBulkSource, lastBulkRows, true)}
                        >
                          Exclude Invalid Rows & Regenerate ({bulkPreview.valid_cases_count} valid)
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[220px] overflow-auto">
                    <table className="w-full text-[12px] border-collapse">
                      <thead>
                        <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)] sticky top-0">
                          <th className="px-3 py-2 font-medium">Row</th>
                          <th className="px-3 py-2 font-medium">Agreement ID</th>
                          <th className="px-3 py-2 font-medium">Executive Input</th>
                          <th className="px-3 py-2 font-medium">Error Code</th>
                          <th className="px-3 py-2 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-default)]">
                        {bulkPreview.errors.map((err, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 tabular-nums">{err.row_number}</td>
                            <td className="px-3 py-1.5 font-mono">{err.agreement_id || '—'}</td>
                            <td className="px-3 py-1.5">{err.executive_identifier || '—'}</td>
                            <td className="px-3 py-1.5 font-mono text-[var(--status-danger-fg)]">
                              {err.error_code}
                            </td>
                            <td className="px-3 py-1.5">{err.error_message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Engine Excluded / Unallocated Table */}
              {enginePreview &&
                (enginePreview.excluded.length > 0 || enginePreview.unallocated.length > 0) && (
                  <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] font-semibold">
                      Excluded / Unallocated Cases ({enginePreview.excluded.length + enginePreview.unallocated.length})
                    </div>
                    <div className="max-h-[200px] overflow-auto">
                      <table className="w-full text-[12px] border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)]">
                            <th className="px-3 py-2">Agreement ID</th>
                            <th className="px-3 py-2">City / Bucket</th>
                            <th className="px-3 py-2 text-right">POS</th>
                            <th className="px-3 py-2">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-default)]">
                          {[...enginePreview.excluded, ...enginePreview.unallocated].map((item) => (
                            <tr key={item.case_id}>
                              <td className="px-3 py-1.5 font-mono">{item.agreement_id}</td>
                              <td className="px-3 py-1.5">
                                {item.city} · {item.bucket}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {formatINR(item.principal_outstanding)}
                              </td>
                              <td className="px-3 py-1.5 text-[var(--text-secondary)]">
                                <span className="font-mono text-[11px] mr-1.5">[{item.reason_code}]</span>
                                {item.reason}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

              {/* Sample Assignments Table */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between">
                  <span className="text-[13px] font-semibold">
                    Proposed Assignments Preview (showing first{' '}
                    {(enginePreview?.sample_assignments ?? bulkPreview?.sample_assignments ?? []).length})
                  </span>
                </div>
                <div className="max-h-[260px] overflow-auto">
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)] sticky top-0">
                        <th className="px-3 py-2">Seq</th>
                        <th className="px-3 py-2">Agreement ID</th>
                        <th className="px-3 py-2">Customer</th>
                        <th className="px-3 py-2">City / Bucket</th>
                        <th className="px-3 py-2 text-right">POS</th>
                        <th className="px-3 py-2">Assigned Executive</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {(enginePreview?.sample_assignments ?? bulkPreview?.sample_assignments ?? []).map(
                        (a) => (
                          <tr key={a.sequence_order}>
                            <td className="px-3 py-1.5 tabular-nums text-[var(--text-muted)]">
                              {a.sequence_order}
                            </td>
                            <td className="px-3 py-1.5 font-mono font-semibold text-[var(--brand-primary)]">
                              {a.agreement_id}
                            </td>
                            <td className="px-3 py-1.5">{a.customer_name}</td>
                            <td className="px-3 py-1.5">
                              {a.city} · {a.bucket}
                              {a.group_label ? ` (${a.group_label})` : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {formatINR(a.principal_outstanding)}
                            </td>
                            <td className="px-3 py-1.5 font-medium">
                              {a.executive_name}{' '}
                              <span className="text-[11px] font-mono text-[var(--text-muted)]">
                                ({a.executive_code})
                              </span>
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setStep(enginePreview ? 3 : 1)}
                  iconLeft={<ArrowLeft className="w-4 h-4" />}
                >
                  {enginePreview ? 'Back & Edit Config' : 'Back to Bulk Input'}
                </Button>
                <div className="flex items-center gap-2">
                  {enginePreview && (
                    <Button
                      variant="secondary"
                      loading={generatingPreview}
                      onClick={handleGenerateEnginePreview}
                      iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
                    >
                      Regenerate Preview
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    disabled={
                      activeAllocatedCount === 0 || (Boolean(bulkPreview) && !bulkPreview?.can_commit)
                    }
                    onClick={() => setStep(5)}
                    iconRight={<ArrowRight className="w-4 h-4" />}
                  >
                    Continue to Commit ({formatCount(activeAllocatedCount)} cases)
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: CONFIRM & COMMIT */}
          {step === 5 && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-6 max-w-2xl mx-auto w-full flex flex-col gap-5">
              {commitResult ? (
                <div className="flex flex-col items-center text-center gap-4 py-4">
                  <span
                    style={{
                      backgroundColor: 'var(--status-ok-bg)',
                      color: 'var(--status-ok-fg)',
                    }}
                    className="w-12 h-12 rounded-full inline-flex items-center justify-center"
                  >
                    <CheckCircle2 className="w-6 h-6" />
                  </span>
                  <div>
                    <h2 className="text-[18px] font-semibold m-0">
                      Allocation Batch #{commitResult.batch_id} Committed
                    </h2>
                    <p className="text-[13px] text-[var(--text-muted)] m-0 mt-1">
                      Assigned{' '}
                      <strong className="text-[var(--text-primary)]">
                        {formatCount(commitResult.allocated_cases_count)}
                      </strong>{' '}
                      cases totaling{' '}
                      <strong className="text-[var(--text-primary)] tabular-nums">
                        {formatINR(commitResult.allocated_pos)}
                      </strong>{' '}
                      with immutable ownership intervals.
                    </p>
                    {commitResult.seed_hex && (
                      <div className="text-[11px] font-mono text-[var(--text-muted)] mt-2">
                        Audit Seed Hex: {commitResult.seed_hex}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                    <Button
                      variant="primary"
                      iconLeft={<Download className="w-4 h-4" />}
                      onClick={() =>
                        downloadAuthenticatedFile(
                          `/allocations/${commitResult.batch_id}/sheet`,
                          `allocation_sheet_batch_${commitResult.batch_id}.csv`
                        )
                      }
                    >
                      Download Assignment Sheet CSV
                    </Button>
                    <Button variant="secondary" onClick={() => navigate('/cases')}>
                      Open Case Register
                    </Button>
                    <Button variant="secondary" onClick={() => navigate('/audit')}>
                      View Audit Log
                    </Button>
                    <Button variant="ghost" onClick={resetWizard}>
                      Start New Allocation
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-3">
                    <span
                      style={{
                        backgroundColor: 'var(--brand-tint)',
                        color: 'var(--brand-primary)',
                      }}
                      className="w-10 h-10 rounded-[8px] inline-flex items-center justify-center shrink-0"
                    >
                      <ShieldCheck className="w-5 h-5" />
                    </span>
                    <div>
                      <h2 className="text-[16px] font-semibold m-0">
                        Confirm & Execute Atomic Allocation
                      </h2>
                      <p className="text-[13px] text-[var(--text-muted)] m-0 mt-1">
                        Committing verifies every case&apos;s live row version, closes any previous open
                        ownership interval, and records a new immutable interval in UTC.
                      </p>
                    </div>
                  </div>

                  {staleError && (
                    <div
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        color: 'var(--status-danger-fg)',
                      }}
                      className="rounded-[8px] p-4 flex flex-col gap-2 text-[13px]"
                    >
                      <div className="font-semibold">Preview Stale — Commit Blocked</div>
                      <div>{staleError.message}</div>
                      {staleError.agreements && (
                        <div className="font-mono text-[12px]">
                          Changed Agreement IDs: {staleError.agreements}
                        </div>
                      )}
                      <div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setStaleError(null);
                            if (enginePreview) handleGenerateEnginePreview();
                            else runBulkPreview(lastBulkSource, lastBulkRows, bulkExcludeInvalid);
                          }}
                        >
                          Regenerate Fresh Preview
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] divide-y divide-[var(--border-default)] text-[13px]">
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-[var(--text-muted)]">Batch Reference</span>
                      <span className="font-mono font-semibold">
                        #{enginePreview?.batch_id ?? bulkPreview?.batch_id}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-[var(--text-muted)]">Method / Mode</span>
                      <span className="font-medium">
                        {enginePreview ? methodCode : `${lastBulkSource} (BULK_DIRECT)`}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-[var(--text-muted)]">Cases to Assign</span>
                      <span className="font-semibold tabular-nums">
                        {formatCount(activeAllocatedCount)}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-[var(--text-muted)]">Allocated POS</span>
                      <span className="font-semibold tabular-nums">
                        {formatINR(
                          enginePreview?.allocated_pos ?? bulkPreview?.allocated_pos ?? '0.00'
                        )}
                      </span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-[var(--text-muted)]">Typed Confirmation Required</span>
                      <span className="font-medium">
                        {needsConfirmWord
                          ? `Yes (CONFIRM — >= ${confirmWordThreshold} cases or capacity override)`
                          : 'No'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <Button
                      variant="secondary"
                      onClick={() => setStep(4)}
                      iconLeft={<ArrowLeft className="w-4 h-4" />}
                    >
                      Back to Preview
                    </Button>
                    <Button
                      variant="primary"
                      disabled={Boolean(staleError)}
                      onClick={() => setConfirmOpen(true)}
                      iconLeft={
                        activePreview === 'ENGINE' && methodCode === 'RANDOM_SHUFFLE' ? (
                          <Shuffle className="w-4 h-4" />
                        ) : (
                          <Users className="w-4 h-4" />
                        )
                      }
                    >
                      Commit Allocation
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Final Confirm Dialog */}
          <ConfirmDialog
            open={confirmOpen}
            onClose={() => setConfirmOpen(false)}
            onConfirm={handleCommitAllocation}
            title="Commit Allocation Batch"
            description="This writes live ownership intervals across all previewed cases in a single atomic transaction."
            impactSummary={[
              {
                label: 'Batch ID',
                value: `#${enginePreview?.batch_id ?? bulkPreview?.batch_id ?? '—'}`,
              },
              { label: 'Cases Assigned', value: formatCount(activeAllocatedCount) },
              {
                label: 'Total Allocated POS',
                value: formatINR(
                  enginePreview?.allocated_pos ?? bulkPreview?.allocated_pos ?? '0.00'
                ),
              },
            ]}
            confirmLabel="Commit Assignments"
            confirmVariant={activeHasCapViolation ? 'danger' : 'primary'}
            requireConfirmWord={needsConfirmWord ? 'CONFIRM' : undefined}
          />
        </div>
      )}

      {/* Shared Batch Inspect Drawer (for both Date-Wise Ledger and Allocation History) */}
      <Drawer
        open={inspectBatchId !== null}
        onClose={() => setInspectBatchId(null)}
        title={inspectBatchId ? `Allocation Batch #${inspectBatchId}` : 'Batch Details'}
        subtitle={
          inspectDetail
            ? `${inspectDetail.batch.method_code} · ${inspectDetail.batch.source_mode} · ${inspectDetail.batch.status}`
            : undefined
        }
        widthClass="w-full sm:w-[680px] lg:w-[760px]"
        footer={
          inspectDetail && (
            <div className="flex items-center justify-between w-full gap-2">
              <Button variant="secondary" onClick={() => setInspectBatchId(null)}>
                Close
              </Button>
              <div className="flex items-center gap-2">
                {inspectDetail.errors.length > 0 && (
                  <Button
                    variant="secondary"
                    iconLeft={<Download className="w-3.5 h-3.5" />}
                    onClick={() =>
                      downloadAuthenticatedFile(
                        `/allocations/${inspectDetail.batch.id}/errors`,
                        `allocation_errors_batch_${inspectDetail.batch.id}.csv`
                      )
                    }
                  >
                    Error CSV
                  </Button>
                )}
                <Button
                  variant="primary"
                  iconLeft={<Download className="w-3.5 h-3.5" />}
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/allocations/${inspectDetail.batch.id}/sheet`,
                      `allocation_sheet_batch_${inspectDetail.batch.id}.csv`
                    )
                  }
                >
                  Assignment Sheet CSV
                </Button>
              </div>
            </div>
          )
        }
      >
        {loadingInspect || !inspectDetail ? (
          <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
            Loading batch details…
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[11px] text-[var(--text-muted)]">Allocated Cases</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">
                  {formatCount(inspectDetail.batch.allocated_cases_count)}
                </div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[11px] text-[var(--text-muted)]">Allocated POS</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">
                  {formatINRCompact(inspectDetail.batch.allocated_pos)}
                </div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[11px] text-[var(--text-muted)]">POS Spread / CV</div>
                <div className="text-[14px] font-semibold tabular-nums mt-0.5">
                  {formatINRCompact(inspectDetail.batch.imbalance_spread_pos)} ({inspectDetail.batch.imbalance_cv_pct}%)
                </div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                <div className="text-[11px] text-[var(--text-muted)]">Seed Hex</div>
                <div className="text-[12px] font-mono truncate mt-1">
                  {inspectDetail.batch.seed_hex ?? '—'}
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-[14px] font-semibold m-0 mb-2">Executive Impact Breakdown</h3>
              <div className="border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)]">
                      <th className="px-3 py-2 font-medium">Executive</th>
                      <th className="px-3 py-2 font-medium text-right">+Cases</th>
                      <th className="px-3 py-2 font-medium text-right">Projected Cases</th>
                      <th className="px-3 py-2 font-medium text-right">+POS</th>
                      <th className="px-3 py-2 font-medium text-right">Projected POS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {inspectDetail.executives.map((ex) => (
                      <tr key={ex.user_id}>
                        <td className="px-3 py-2 font-medium">
                          {ex.full_name}{' '}
                          <span className="text-[11px] font-mono text-[var(--text-muted)]">
                            ({ex.employee_code})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[var(--brand-primary)] font-semibold">
                          +{ex.new_cases}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {ex.projected_cases} / {ex.max_cases}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatINR(ex.new_pos)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">
                          {formatINR(ex.projected_pos)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="text-[14px] font-semibold m-0 mb-2">
                Assignments ({inspectDetail.preview_results.length})
              </h3>
              <div className="border border-[var(--border-default)] rounded-[8px] overflow-x-auto max-h-[280px] overflow-y-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[var(--text-muted)] sticky top-0">
                      <th className="px-3 py-2 font-medium">#</th>
                      <th className="px-3 py-2 font-medium">Agreement ID</th>
                      <th className="px-3 py-2 font-medium">City / Bucket</th>
                      <th className="px-3 py-2 font-medium text-right">POS</th>
                      <th className="px-3 py-2 font-medium">Assigned To</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {inspectDetail.preview_results.slice(0, 100).map((r) => (
                      <tr key={r.sequence_order}>
                        <td className="px-3 py-1.5 tabular-nums text-[var(--text-muted)]">
                          {r.sequence_order}
                        </td>
                        <td className="px-3 py-1.5 font-mono font-medium">{r.agreement_id}</td>
                        <td className="px-3 py-1.5">
                          {r.city} · {r.bucket}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {formatINR(r.principal_outstanding)}
                        </td>
                        <td className="px-3 py-1.5">{r.executive_name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
