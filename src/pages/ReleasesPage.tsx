import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Filter,
  HelpCircle,
  Layers,
  MessageSquareReply,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Undo2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { BulkReleaseConfirmModal, BulkZeroCreditPaidModal } from '../components/cases/BulkCaseOperationsModal';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { FilterSummaryNote } from '../components/cases/FilterSummaryNote';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { MultiSelectDropdown } from '../components/ui/MultiSelectDropdown';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { useSummaryDock } from '../context/SummaryDockContext';
import { ApiRequestError, apiRequest, downloadAuthenticatedFile, generateIdempotencyKey } from '../lib/api';
import {
  formatCount,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  formatRelativeTime,
} from '../lib/format';
import type {
  AllocationBatchRecord,
  CaseStatus,
  ClientRecord,
  FilterSummaryMeta,
  ReadyPoolCaseRecord,
  ReleaseHubItem,
  ReleaseHubResponse,
  ReleaseReasonRecord,
  ReleaseRequestDetailResponse,
  ReleaseRequestRecord,
  UserRecord,
} from '../types/domain';

type HubPageTab = 'paid' | 'hold' | 'release' | 'ready' | 'no_work' | 'shuffle' | 'ledger';
type HoldActionType = 'RESTRICT' | 'RETURN_ACTIVE' | 'RELEASE_TO_POOL';

const CASE_STATUS_FILTER_OPTIONS: CaseStatus[] = [
  'ACTIVE',
  'RELEASE_REQUESTED',
  'READY_TO_ASSIGN',
  'UNASSIGNED',
  'RESTRICTED',
  'ALREADY_PAID',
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
  const neg = totalPaise < 0n;
  const abs = neg ? -totalPaise : totalPaise;
  return `${neg ? '-' : ''}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

function formatDurationDays(startIso: string | null | undefined, endIso?: string | null): string {
  if (!startIso) return '—';
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  const days = Math.max(0, Math.floor((end - start) / 86400000));
  if (days === 0) {
    const hrs = Math.max(1, Math.floor((end - start) / 3600000));
    return `${hrs}h`;
  }
  return `${days}d`;
}

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

export function ReleasesPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const { setSummaryDock, clearSummaryDock } = useSummaryDock();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';
  const rawTab = (searchParams.get('tab') ?? 'release').toLowerCase();
  const activeTab: HubPageTab = isManagement
    ? rawTab === 'paid' ||
      rawTab === 'hold' ||
      rawTab === 'ready' ||
      rawTab === 'no_work' ||
      rawTab === 'shuffle' ||
      rawTab === 'ledger'
      ? rawTab
      : 'release'
    : 'release';

  const setTab = (tab: HubPageTab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  // Shared metadata
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [executives, setExecutives] = useState<UserRecord[]>([]);
  const [reasons, setReasons] = useState<ReleaseReasonRecord[]>([]);
  const [facets, setFacets] = useState<{
    buckets: string[];
    states: string[];
    cities: string[];
    reasons: string[];
  }>({ buckets: [], states: [], cities: [], reasons: [] });

  // Unified Multi-Select Hub Filters (Management) & Employee filters
  const [filterSearch, setFilterSearch] = useState('');
  const [filterClients, setFilterClients] = useState<string[]>(
    selectedClientId !== 'ALL' ? [String(selectedClientId)] : []
  );
  const [filterBuckets, setFilterBuckets] = useState<string[]>([]);
  const [filterStates, setFilterStates] = useState<string[]>([]);
  const [filterCities, setFilterCities] = useState<string[]>([]);
  const [filterCaseStatuses, setFilterCaseStatuses] = useState<string[]>([]);
  const [filterExecutives, setFilterExecutives] = useState<string[]>([]);
  const [filterReasons, setFilterReasons] = useState<string[]>([]);
  const [filterPosMin, setFilterPosMin] = useState('');
  const [filterPosMax, setFilterPosMax] = useState('');
  const [reqFilterStatus, setReqFilterStatus] = useState<string>('OPEN');
  const [poolDateFrom, setPoolDateFrom] = useState('');
  const [poolDateTo, setPoolDateTo] = useState('');

  // Hub summary & Paid/Hold tab state
  const [hubData, setHubData] = useState<ReleaseHubResponse | null>(null);
  const [hubFilterSummary, setHubFilterSummary] = useState<FilterSummaryMeta | null>(null);
  const [hubLoading, setHubLoading] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const [hubPage, setHubPage] = useState(1);
  const [hubPerPage, setHubPerPage] = useState(25);
  const [hubTotal, setHubTotal] = useState(0);
  const [hubTotalPos, setHubTotalPos] = useState('0.00');
  const [noWorkSelectedIds, setNoWorkSelectedIds] = useState<Array<string | number>>([]);
  const [zeroCreditTargetIds, setZeroCreditTargetIds] = useState<number[] | null>(null);
  const [zeroCreditTitle, setZeroCreditTitle] = useState('');
  const [holdSelectedIds, setHoldSelectedIds] = useState<Array<string | number>>([]);

  // Release Requests Master-Detail state
  const [requests, setRequests] = useState<ReleaseRequestRecord[]>([]);
  const [reqLoading, setReqLoading] = useState(true);
  const [reqError, setReqError] = useState<string | null>(null);
  const [selectedReqId, setSelectedReqId] = useState<number | null>(null);
  const [reqDetail, setReqDetail] = useState<ReleaseRequestDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<number[]>([]);

  // Release action modals
  const [approveTargetIds, setApproveTargetIds] = useState<number[] | null>(null);
  const [approveDecisionNote, setApproveDecisionNote] = useState('');
  const [rejectTargetId, setRejectTargetId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [clarifyTargetId, setClarifyTargetId] = useState<number | null>(null);
  const [clarifyMsg, setClarifyMsg] = useState('');
  const [replyTargetId, setReplyTargetId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [withdrawTargetId, setWithdrawTargetId] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Hold / Paid disposition action modal
  const [holdModalTarget, setHoldModalTarget] = useState<{
    item: ReleaseHubItem;
    action: HoldActionType;
  } | null>(null);
  const [holdModalReason, setHoldModalReason] = useState('');
  const [bulkReleaseCaseIds, setBulkReleaseCaseIds] = useState<number[] | null>(null);
  const [bulkReleaseTitle, setBulkReleaseTitle] = useState('Selected Cases');

  // Release Reasons drawer (Management)
  const [reasonsDrawerOpen, setReasonsDrawerOpen] = useState(false);
  const [allReasons, setAllReasons] = useState<ReleaseReasonRecord[]>([]);
  const [newReasonLabel, setNewReasonLabel] = useState('');
  const [savingReason, setSavingReason] = useState(false);

  // Ready to Assign state (Management)
  const [poolRows, setPoolRows] = useState<ReadyPoolCaseRecord[]>([]);
  const [poolTotal, setPoolTotal] = useState(0);
  const [poolTotalPos, setPoolTotalPos] = useState('0.00');
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [poolPage, setPoolPage] = useState(1);
  const [poolPerPage, setPoolPerPage] = useState(25);
  const [poolSelectedIds, setPoolSelectedIds] = useState<Array<string | number>>([]);
  const [inspectCaseId, setInspectCaseId] = useState<number | null>(null);

  // Shuffle History state (Management)
  const [shuffleBatches, setShuffleBatches] = useState<AllocationBatchRecord[]>([]);
  const [shuffleLoading, setShuffleLoading] = useState(false);
  const [shuffleOnly, setShuffleOnly] = useState(true);

  const loadMetadata = useCallback(async () => {
    try {
      const [rRes, cRes] = await Promise.all([
        apiRequest<ReleaseReasonRecord[]>('/release-reasons'),
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
      ]);
      setReasons(rRes.data);
      setClients(cRes.data);
      if (isManagement) {
        const [uRes, fRes] = await Promise.all([
          apiRequest<UserRecord[]>('/users?role=EMPLOYEE&per_page=200'),
          apiRequest<{ cities: string[]; buckets: string[]; states?: string[] }>('/cases/facets'),
        ]);
        setExecutives(uRes.data);
        setFacets((prev) => ({
          buckets: fRes.data.buckets ?? prev.buckets,
          cities: fRes.data.cities ?? prev.cities,
          states: fRes.data.states ?? prev.states,
          reasons: prev.reasons,
        }));
      }
    } catch {
      // Non-fatal metadata load
    }
  }, [isManagement]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const buildSharedFilterParams = useCallback(
    (forPool = false) => {
      const qs = new URLSearchParams();
      if (isManagement && filterClients.length > 0) qs.set('client_ids', filterClients.join(','));
      if (isManagement && filterBuckets.length > 0) qs.set('buckets', filterBuckets.join(','));
      if (isManagement && filterStates.length > 0) qs.set('states', filterStates.join(','));
      if (isManagement && filterCities.length > 0) qs.set('cities', filterCities.join(','));
      if (isManagement && filterCaseStatuses.length > 0 && !forPool) {
        qs.set('case_statuses', filterCaseStatuses.join(','));
      }
      if (isManagement && filterExecutives.length > 0) {
        qs.set(forPool ? 'previous_owner_ids' : 'executive_ids', filterExecutives.join(','));
      }
      if (filterReasons.length > 0) {
        qs.set('reasons', filterReasons.join(','));
      }
      if (filterPosMin.trim()) qs.set('pos_min', filterPosMin.trim());
      if (filterPosMax.trim()) qs.set('pos_max', filterPosMax.trim());
      if (filterSearch.trim()) qs.set('q', filterSearch.trim());
      return qs;
    },
    [
      isManagement,
      filterClients,
      filterBuckets,
      filterStates,
      filterCities,
      filterCaseStatuses,
      filterExecutives,
      filterReasons,
      filterPosMin,
      filterPosMax,
      filterSearch,
    ]
  );

  const loadHub = useCallback(
    async (tabParam: 'PAID' | 'HOLD' | 'RELEASE' | 'READY' | 'NO_WORK_PAID') => {
      if (!isManagement) return;
      setHubLoading(true);
      setHubError(null);
      try {
        const qs = buildSharedFilterParams(false);
        qs.set('tab', tabParam);
        qs.set('page', String(hubPage));
        qs.set('per_page', String(hubPerPage));
        if (tabParam === 'RELEASE' && reqFilterStatus) {
          qs.set('release_status', reqFilterStatus);
        }
        const res = await apiRequest<ReleaseHubResponse>(`/releases/hub?${qs.toString()}`);
        setHubData(res.data);
        setHubTotal(res.meta?.total ?? res.data.items.length);
        setHubTotalPos(res.meta?.total_pos ?? '0.00');
        setHubFilterSummary(res.meta?.filter_summary ?? null);
        if (res.data.facets) {
          setFacets({
            buckets: res.data.facets.buckets,
            states: res.data.facets.states,
            cities: res.data.facets.cities,
            reasons: res.data.facets.reasons,
          });
        }
      } catch (err) {
        setHubError(err instanceof Error ? err.message : 'Unable to load disposition hub.');
      } finally {
        setHubLoading(false);
      }
    },
    [isManagement, buildSharedFilterParams, hubPage, hubPerPage, reqFilterStatus]
  );

  const loadRequests = useCallback(async () => {
    setReqLoading(true);
    setReqError(null);
    try {
      const qs = buildSharedFilterParams(false);
      qs.set('per_page', '100');
      if (reqFilterStatus) qs.set('status', reqFilterStatus);

      const res = await apiRequest<ReleaseRequestRecord[]>(`/releases?${qs.toString()}`);
      setRequests(res.data);
      setSelectedBulkIds((prev) =>
        prev.filter((id) =>
          res.data.some((r) => r.id === id && (r.status === 'PENDING' || r.status === 'NEEDS_CLARIFICATION'))
        )
      );
      setSelectedReqId((curr) => {
        if (curr && res.data.some((r) => r.id === curr)) return curr;
        return res.data[0]?.id ?? null;
      });
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Unable to load release requests.');
    } finally {
      setReqLoading(false);
    }
  }, [buildSharedFilterParams, reqFilterStatus]);

  const loadRequestDetail = useCallback(
    async (id: number | null) => {
      if (!id) {
        setReqDetail(null);
        return;
      }
      setDetailLoading(true);
      try {
        const res = await apiRequest<ReleaseRequestDetailResponse>(`/releases/${id}`);
        setReqDetail(res.data);
      } catch (err) {
        if (err instanceof ApiRequestError) {
          pushToast({ kind: 'error', title: 'Unable to load release details', message: err.message });
        }
        setReqDetail(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [pushToast]
  );

  const loadReadyPool = useCallback(async () => {
    if (!isManagement) return;
    setPoolLoading(true);
    setPoolError(null);
    try {
      const qs = buildSharedFilterParams(true);
      qs.set('page', String(poolPage));
      qs.set('per_page', String(poolPerPage));
      if (poolDateFrom) qs.set('released_from', poolDateFrom);
      if (poolDateTo) qs.set('released_to', poolDateTo);

      const res = await apiRequest<ReadyPoolCaseRecord[]>(`/ready-to-assign?${qs.toString()}`);
      setPoolRows(res.data);
      setPoolTotal(res.meta?.total ?? res.data.length);
      setPoolTotalPos(res.meta?.total_pos ?? '0.00');
    } catch (err) {
      setPoolError(err instanceof Error ? err.message : 'Unable to load Ready-to-Assign pool.');
    } finally {
      setPoolLoading(false);
    }
  }, [isManagement, buildSharedFilterParams, poolPage, poolPerPage, poolDateFrom, poolDateTo]);

  const loadShuffleHistory = useCallback(async () => {
    if (!isManagement) return;
    setShuffleLoading(true);
    try {
      const res = await apiRequest<AllocationBatchRecord[]>('/allocations?per_page=100');
      setShuffleBatches(res.data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Unable to load shuffle history', message: err.message });
      }
    } finally {
      setShuffleLoading(false);
    }
  }, [isManagement, pushToast]);

  const refreshActiveTab = useCallback(() => {
    if (!isManagement) {
      loadRequests();
      return;
    }
    if (activeTab === 'paid') {
      loadHub('PAID');
    } else if (activeTab === 'hold') {
      loadHub('HOLD');
    } else if (activeTab === 'no_work') {
      loadHub('NO_WORK_PAID');
    } else if (activeTab === 'release' || activeTab === 'ledger') {
      loadRequests();
      loadHub('RELEASE');
    } else if (activeTab === 'ready') {
      loadReadyPool();
      loadHub('READY');
    } else if (activeTab === 'shuffle') {
      loadShuffleHistory();
      loadHub('RELEASE');
    }
  }, [isManagement, activeTab, loadHub, loadRequests, loadReadyPool, loadShuffleHistory]);

  useEffect(() => {
    refreshActiveTab();
  }, [refreshActiveTab]);

  useEffect(() => {
    if (activeTab === 'release') loadRequestDetail(selectedReqId);
  }, [activeTab, selectedReqId, loadRequestDetail]);

  useEffect(() => {
    if (
      isManagement &&
      (activeTab === 'paid' || activeTab === 'hold' || activeTab === 'no_work' || activeTab === 'ready') &&
      hubFilterSummary
    ) {
      setSummaryDock({
        title: `Dispositions · ${activeTab.replace('_', ' ').toUpperCase()}`,
        summary: hubFilterSummary,
        activeFilterLabels: [
          ...(filterBuckets.length > 0 ? [`Buckets: ${filterBuckets.join(', ')}`] : []),
          ...(filterCities.length > 0 ? [`Cities: ${filterCities.join(', ')}`] : []),
        ],
      });
    } else {
      clearSummaryDock();
    }
  }, [
    isManagement,
    activeTab,
    hubFilterSummary,
    filterBuckets,
    filterCities,
    setSummaryDock,
    clearSummaryDock,
  ]);

  useEffect(() => () => clearSummaryDock(), [clearSummaryDock]);

  const loadAllReasonsForDrawer = useCallback(async () => {
    if (!isManagement) return;
    try {
      const res = await apiRequest<ReleaseReasonRecord[]>('/release-reasons?include_inactive=1');
      setAllReasons(res.data);
    } catch {
      // Ignore
    }
  }, [isManagement]);

  useEffect(() => {
    if (reasonsDrawerOpen) loadAllReasonsForDrawer();
  }, [reasonsDrawerOpen, loadAllReasonsForDrawer]);

  const activeReq = reqDetail?.request ?? requests.find((r) => r.id === selectedReqId) ?? null;
  const canMgmtDecideActive =
    isManagement &&
    Boolean(activeReq) &&
    (activeReq?.status === 'PENDING' || activeReq?.status === 'NEEDS_CLARIFICATION') &&
    activeReq?.requested_by !== user?.id;

  // Keyboard shortcuts for Management Release queue (J/K/A/R/C)
  useEffect(() => {
    if (!isManagement || activeTab !== 'release') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        approveTargetIds ||
        rejectTargetId ||
        clarifyTargetId ||
        holdModalTarget ||
        bulkReleaseCaseIds ||
        reasonsDrawerOpen ||
        inspectCaseId ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'j' && requests.length > 0) {
        e.preventDefault();
        const idx = requests.findIndex((r) => r.id === selectedReqId);
        const next = requests[Math.min(requests.length - 1, idx + 1)] ?? requests[0];
        if (next) setSelectedReqId(next.id);
      } else if (key === 'k' && requests.length > 0) {
        e.preventDefault();
        const idx = requests.findIndex((r) => r.id === selectedReqId);
        const prev = requests[Math.max(0, idx - 1)] ?? requests[0];
        if (prev) setSelectedReqId(prev.id);
      } else if (key === 'a' && canMgmtDecideActive && activeReq) {
        e.preventDefault();
        setApproveDecisionNote('');
        setApproveTargetIds([activeReq.id]);
      } else if (key === 'r' && canMgmtDecideActive && activeReq) {
        e.preventDefault();
        setRejectReason('');
        setRejectTargetId(activeReq.id);
      } else if (key === 'c' && canMgmtDecideActive && activeReq) {
        e.preventDefault();
        setClarifyMsg('');
        setClarifyTargetId(activeReq.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isManagement,
    activeTab,
    requests,
    selectedReqId,
    canMgmtDecideActive,
    activeReq,
    approveTargetIds,
    rejectTargetId,
    clarifyTargetId,
    holdModalTarget,
    bulkReleaseCaseIds,
    reasonsDrawerOpen,
    inspectCaseId,
  ]);

  const handleConfirmApprove = async () => {
    if (!approveTargetIds || approveTargetIds.length === 0) return;
    try {
      if (approveTargetIds.length === 1) {
        const res = await apiRequest(`/releases/${approveTargetIds[0]}/approve`, {
          method: 'POST',
          body: { decision_reason: approveDecisionNote.trim() || undefined },
          idempotencyKey: generateIdempotencyKey(),
        });
        pushToast({
          kind: 'success',
          title: 'Release approved',
          message: 'Ownership interval closed and case moved to Ready to Assign.',
          requestId: res.requestId,
        });
      } else {
        const res = await apiRequest<{ approved_count: number }>('/releases/bulk-approve', {
          method: 'POST',
          body: {
            request_ids: approveTargetIds,
            decision_reason: approveDecisionNote.trim() || 'Bulk approved by management.',
          },
          idempotencyKey: generateIdempotencyKey(),
        });
        pushToast({
          kind: 'success',
          title: `Approved ${res.data.approved_count} release requests`,
          message: 'All selected cases moved atomically to Ready to Assign.',
          requestId: res.requestId,
        });
      }
      setApproveTargetIds(null);
      setSelectedBulkIds([]);
      notifyQueuesUpdated();
      refreshActiveTab();
      if (activeTab === 'release') await loadRequestDetail(selectedReqId);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Approval failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleRejectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTargetId || !rejectReason.trim()) return;
    setActionBusy(true);
    try {
      const res = await apiRequest(`/releases/${rejectTargetId}/reject`, {
        method: 'POST',
        body: { reason: rejectReason.trim() },
      });
      pushToast({
        kind: 'info',
        title: 'Release request rejected',
        message: 'Case reverted to ACTIVE with original executive ownership preserved.',
        requestId: res.requestId,
      });
      setRejectTargetId(null);
      setRejectReason('');
      notifyQueuesUpdated();
      refreshActiveTab();
      if (activeTab === 'release') await loadRequestDetail(selectedReqId);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Rejection failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleClarifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!clarifyTargetId || !clarifyMsg.trim()) return;
    setActionBusy(true);
    try {
      const res = await apiRequest(`/releases/${clarifyTargetId}/clarify`, {
        method: 'POST',
        body: { message: clarifyMsg.trim() },
      });
      pushToast({
        kind: 'info',
        title: 'Returned for clarification',
        message: 'Executive notified to submit clarification.',
        requestId: res.requestId,
      });
      setClarifyTargetId(null);
      setClarifyMsg('');
      notifyQueuesUpdated();
      refreshActiveTab();
      if (activeTab === 'release') await loadRequestDetail(selectedReqId);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Action failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleReplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyTargetId || !replyText.trim()) return;
    setActionBusy(true);
    try {
      const res = await apiRequest(`/releases/${replyTargetId}/reply`, {
        method: 'POST',
        body: { reply: replyText.trim() },
      });
      pushToast({
        kind: 'success',
        title: 'Clarification reply sent',
        message: 'Request returned to Management PENDING queue.',
        requestId: res.requestId,
      });
      setReplyTargetId(null);
      setReplyText('');
      notifyQueuesUpdated();
      await loadRequests();
      await loadRequestDetail(selectedReqId);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Reply failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmWithdraw = async () => {
    if (!withdrawTargetId) return;
    try {
      const res = await apiRequest(`/releases/${withdrawTargetId}/withdraw`, {
        method: 'POST',
        body: {},
      });
      pushToast({
        kind: 'info',
        title: 'Release request withdrawn',
        message: 'Case returned to your ACTIVE queue.',
        requestId: res.requestId,
      });
      setWithdrawTargetId(null);
      notifyQueuesUpdated();
      await loadRequests();
      await loadRequestDetail(selectedReqId);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Withdraw failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleHoldActionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!holdModalTarget || !holdModalReason.trim()) return;
    setActionBusy(true);
    try {
      const res = await apiRequest(`/cases/${holdModalTarget.item.case_id}/hold-action`, {
        method: 'POST',
        body: {
          action: holdModalTarget.action,
          reason: holdModalReason.trim(),
        },
      });
      const verb =
        holdModalTarget.action === 'RESTRICT'
          ? 'Locked & moved to Restricted Hold'
          : holdModalTarget.action === 'RETURN_ACTIVE'
            ? 'Returned to Active working queue'
            : 'Moved to Ready-to-Assign Pool';
      pushToast({
        kind: 'success',
        title: `${holdModalTarget.item.agreement_id}: ${verb}`,
        requestId: res.requestId,
      });
      setHoldModalTarget(null);
      setHoldModalReason('');
      notifyQueuesUpdated();
      refreshActiveTab();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Disposition update failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddReason = async (e: FormEvent) => {
    e.preventDefault();
    if (!newReasonLabel.trim()) return;
    setSavingReason(true);
    try {
      const res = await apiRequest<ReleaseReasonRecord>('/release-reasons', {
        method: 'POST',
        body: { label: newReasonLabel.trim() },
      });
      setNewReasonLabel('');
      pushToast({ kind: 'success', title: `Added reason "${res.data.label}"`, requestId: res.requestId });
      await loadAllReasonsForDrawer();
      await loadMetadata();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not add reason', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSavingReason(false);
    }
  };

  const handleToggleReasonActive = async (reason: ReleaseReasonRecord) => {
    try {
      const res = await apiRequest<ReleaseReasonRecord>(`/release-reasons/${reason.id}`, {
        method: 'PATCH',
        body: { is_active: !reason.is_active },
      });
      pushToast({
        kind: 'info',
        title: res.data.is_active ? 'Release reason enabled' : 'Release reason disabled',
        requestId: res.requestId,
      });
      await loadAllReasonsForDrawer();
      await loadMetadata();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Update failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const openRequestsForBulk = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.status === 'PENDING' || r.status === 'NEEDS_CLARIFICATION') &&
          r.requested_by !== user?.id
      ),
    [requests, user?.id]
  );

  const approveImpact = useMemo(() => {
    if (!approveTargetIds) return [];
    const matched = requests.filter((r) => approveTargetIds.includes(r.id));
    const hubMatched =
      matched.length === 0 && hubData
        ? hubData.items.filter(
            (it) => it.release_request_id !== null && approveTargetIds.includes(it.release_request_id)
          )
        : [];
    const totalPos =
      matched.length > 0
        ? sumDecimalStrings(matched.map((r) => r.principal_outstanding ?? '0.00'))
        : sumDecimalStrings(hubMatched.map((h) => h.principal_outstanding ?? '0.00'));
    return [
      { label: 'Requests to Approve', value: formatCount(approveTargetIds.length) },
      { label: 'Total Principal Outstanding', value: formatINR(totalPos) },
      { label: 'Target Case Status', value: 'READY_TO_ASSIGN (owner cleared)' },
    ];
  }, [approveTargetIds, requests, hubData]);

  const hasSharedFilters = Boolean(
    filterSearch.trim() ||
      filterClients.length > 0 ||
      filterBuckets.length > 0 ||
      filterStates.length > 0 ||
      filterCities.length > 0 ||
      filterCaseStatuses.length > 0 ||
      filterExecutives.length > 0 ||
      filterReasons.length > 0 ||
      filterPosMin ||
      filterPosMax ||
      poolDateFrom ||
      poolDateTo
  );

  const resetAllFilters = () => {
    setFilterSearch('');
    setFilterClients([]);
    setFilterBuckets([]);
    setFilterStates([]);
    setFilterCities([]);
    setFilterCaseStatuses([]);
    setFilterExecutives([]);
    setFilterReasons([]);
    setFilterPosMin('');
    setFilterPosMax('');
    setPoolDateFrom('');
    setPoolDateTo('');
    setHubPage(1);
    setPoolPage(1);
  };

  const executiveOptions = useMemo(
    () =>
      executives.map((u) => ({
        value: String(u.id),
        label: u.full_name,
        sublabel: u.employee_code,
      })),
    [executives]
  );

  const reasonOptions = useMemo(() => {
    const merged = Array.from(
      new Set([...reasons.map((r) => r.label), ...(facets.reasons ?? [])])
    ).sort((a, b) => a.localeCompare(b));
    return merged.map((label) => ({ value: label, label }));
  }, [reasons, facets.reasons]);

  const paidColumns: DataTableColumn<ReleaseHubItem>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>,
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">Total ({formatCount(hubTotal)})</span>,
    },
    {
      key: 'customer_name',
      header: 'Customer & Client',
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {r.mobile_number} · <span className="font-mono">{r.client_code}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'City / State / Bucket',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span>{r.city}</span>
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
              {r.bucket}
            </span>
          </div>
          {r.state && <div className="text-[11px] text-[var(--text-muted)]">{r.state}</div>}
        </div>
      ),
    },
    {
      key: 'current_owner_name',
      header: 'Owner',
      render: (r) =>
        r.current_owner_name ? (
          <div>
            <div className="text-[var(--text-primary)]">{r.current_owner_name}</div>
            <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.current_owner_code}</div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">{r.previous_owner_name ? `Prev: ${r.previous_owner_name}` : 'Unassigned'}</span>
        ),
    },
    {
      key: 'last_feedback_text',
      header: 'Telecalling Feedback',
      render: (r) => (
        <div className="max-w-[210px]">
          <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
            {r.last_feedback_type ? `Type: ${r.last_feedback_type}` : 'No feedback type'}
            {r.last_standard_feedback ? ` · ${r.last_standard_feedback}` : ''}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] truncate">
            {r.last_feedback_text || r.release_reason || 'Marked via settlement/release'}
          </div>
        </div>
      ),
    },
    {
      key: 'dac_paid',
      header: 'Collections (DAC / ECS / SPL)',
      render: (r) => (
        <div className="text-[11px] tabular-nums flex flex-col gap-0.5">
          <span>
            DAC: <strong className="text-[var(--text-primary)]">{formatINR(r.dac_paid)}</strong>
          </span>
          <span>
            ECS: <strong className="text-[var(--text-primary)]">{formatINR(r.ecs_paid)}</strong>
          </span>
          <span>
            SPL: <strong className="text-[var(--text-primary)]">{formatINR(r.special_paid)}</strong>
          </span>
        </div>
      ),
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      hideable: false,
      render: (r) => <span className="font-semibold tabular-nums">{formatINR(r.principal_outstanding)}</span>,
      footerRender: () => <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(hubTotalPos)}</span>,
    },
    {
      key: 'case_status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={r.case_status} />
          {r.settlement_status !== 'UNSETTLED' && <StatusBadge status={r.settlement_status} />}
          {r.release_status && <StatusBadge status={r.release_status} />}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => {
        const hasOpenRel =
          r.release_request_id !== null &&
          (r.release_status === 'PENDING' || r.release_status === 'NEEDS_CLARIFICATION');
        const canApproveRel = hasOpenRel && r.requested_by !== user?.id && !r.is_locked && r.case_status !== 'ALREADY_PAID';
        const canDirectRelease =
          !hasOpenRel &&
          r.current_owner_id !== null &&
          !r.is_locked &&
          r.case_status !== 'ALREADY_PAID' &&
          r.settlement_status !== 'CONFIRMED_SETTLED';

        return (
          <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Button variant="secondary" size="sm" onClick={() => setInspectCaseId(r.case_id)}>
              Open 360° / Settle
            </Button>
            {(canApproveRel || canDirectRelease) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (canApproveRel && r.release_request_id) {
                    setApproveDecisionNote('');
                    setApproveTargetIds([r.release_request_id]);
                  } else {
                    setBulkReleaseTitle(r.agreement_id);
                    setBulkReleaseCaseIds([r.case_id]);
                  }
                }}
              >
                Release to Pool
              </Button>
            )}
            {r.case_status !== 'ALREADY_PAID' && r.settlement_status !== 'CONFIRMED_SETTLED' && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (hasOpenRel && r.release_request_id && r.requested_by !== user?.id) {
                    setRejectReason('');
                    setRejectTargetId(r.release_request_id);
                  } else {
                    setHoldModalReason('');
                    setHoldModalTarget({ item: r, action: 'RETURN_ACTIVE' });
                  }
                }}
              >
                Return Active
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const holdColumns: DataTableColumn<ReleaseHubItem>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>,
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">Total ({formatCount(hubTotal)})</span>,
    },
    {
      key: 'customer_name',
      header: 'Customer & Client',
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {r.mobile_number} · <span className="font-mono">{r.client_code}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'City / State / Bucket',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span>{r.city}</span>
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
              {r.bucket}
            </span>
          </div>
          {r.state && <div className="text-[11px] text-[var(--text-muted)]">{r.state}</div>}
        </div>
      ),
    },
    {
      key: 'current_owner_name',
      header: 'Owner',
      render: (r) =>
        r.current_owner_name ? (
          <div>
            <div className="text-[var(--text-primary)]">{r.current_owner_name}</div>
            <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.current_owner_code}</div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">{r.previous_owner_name ? `Prev: ${r.previous_owner_name}` : 'Unassigned'}</span>
        ),
    },
    {
      key: 'last_standard_feedback',
      header: '3-Number Contact Status',
      render: (r) => (
        <div className="text-[11px] max-w-[230px]">
          <div className="truncate font-medium text-[var(--text-primary)]">
            Main: {r.last_standard_feedback ?? 'Never called'}
            {r.last_non_contactable_reason ? ` (${r.last_non_contactable_reason})` : ''}
          </div>
          <div className="truncate text-[var(--text-muted)]">
            R1: {r.last_ref1_standard_feedback ?? '—'} · R2: {r.last_ref2_standard_feedback ?? '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      hideable: false,
      render: (r) => <span className="font-semibold tabular-nums">{formatINR(r.principal_outstanding)}</span>,
      footerRender: () => <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(hubTotalPos)}</span>,
    },
    {
      key: 'case_status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={r.case_status} />
          {r.release_status && <StatusBadge status={r.release_status} />}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => {
        const hasOpenRel =
          r.release_request_id !== null &&
          (r.release_status === 'PENDING' || r.release_status === 'NEEDS_CLARIFICATION');
        return (
          <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Button variant="secondary" size="sm" onClick={() => setInspectCaseId(r.case_id)}>
              Open 360°
            </Button>
            {r.case_status !== 'RESTRICTED' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setHoldModalReason('');
                  setHoldModalTarget({ item: r, action: 'RESTRICT' });
                }}
              >
                Restrict Hold
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setHoldModalReason('');
                setHoldModalTarget({ item: r, action: 'RETURN_ACTIVE' });
              }}
            >
              Return Active
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setHoldModalReason('');
                setHoldModalTarget({ item: r, action: 'RELEASE_TO_POOL' });
              }}
            >
              Move to Pool
            </Button>
            {hasOpenRel && r.release_request_id && r.requested_by !== user?.id && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setClarifyMsg('');
                  setClarifyTargetId(r.release_request_id);
                }}
              >
                Clarify
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const readyPoolColumns: DataTableColumn<ReadyPoolCaseRecord>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>,
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">Pool Total ({formatCount(poolTotal)})</span>,
    },
    {
      key: 'client_name',
      header: 'Client',
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.client_name}</div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.client_code}</div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'City / State / Bucket',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span>{r.city}</span>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">{r.bucket}</span>
          </div>
          {r.state && <div className="text-[11px] text-[var(--text-muted)]">{r.state}</div>}
        </div>
      ),
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      hideable: false,
      render: (r) => <span className="font-semibold tabular-nums">{formatINR(r.principal_outstanding)}</span>,
      footerRender: () => <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(poolTotalPos)}</span>,
    },
    {
      key: 'emi_amount',
      header: 'EMI',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatINR(r.emi_amount)}</span>,
    },
    {
      key: 'previous_owner_name',
      header: 'Previous Executive',
      render: (r) =>
        r.previous_owner_name ? (
          <div>
            <div className="text-[var(--text-primary)]">{r.previous_owner_name}</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Assigned {formatISTDateTime(r.previous_assigned_at)}
            </div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">—</span>
        ),
    },
    {
      key: 'release_reason',
      header: 'Release Reason & Approval',
      render: (r) => (
        <div className="max-w-[230px]">
          <div className="truncate text-[var(--text-primary)]">{r.release_reason}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {formatISTDateTime(r.release_approved_at)}
          </div>
        </div>
      ),
    },
    {
      key: 'days_in_pool',
      header: 'Pool Age',
      align: 'right',
      render: (r) => {
        const tone =
          r.days_in_pool > 10
            ? { fg: 'var(--status-danger-fg)', bg: 'var(--status-danger-bg)' }
            : r.days_in_pool >= 4
              ? { fg: 'var(--status-warn-fg)', bg: 'var(--status-warn-bg)' }
              : { fg: 'var(--text-secondary)', bg: 'var(--bg-subtle)' };
        return (
          <span
            style={{ color: tone.fg, backgroundColor: tone.bg }}
            className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[12px] font-semibold tabular-nums"
          >
            {r.days_in_pool}d
          </span>
        );
      },
    },
  ];

  const noWorkColumns: DataTableColumn<ReleaseHubItem>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>,
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">Total ({formatCount(hubTotal)})</span>,
    },
    {
      key: 'customer_name',
      header: 'Customer & Client',
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {r.mobile_number} · <span className="font-mono">{r.client_code}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'City / Bucket',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span>{r.city}</span>
          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
            {r.bucket}
          </span>
        </div>
      ),
    },
    {
      key: 'current_owner_name',
      header: 'Current / Prev Owner',
      render: (r) =>
        r.current_owner_name ? (
          <div>
            <div className="text-[var(--text-primary)]">{r.current_owner_name}</div>
            <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.current_owner_code}</div>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">
            {r.previous_owner_name ? `Prev: ${r.previous_owner_name}` : 'Unassigned'}
          </span>
        ),
    },
    {
      key: 'last_standard_feedback',
      header: 'NO / NC Feedback Reason',
      render: (r) => (
        <div className="max-w-[240px]">
          <div className="text-[12px] font-medium text-[var(--status-danger-fg)] truncate">
            {r.last_availability ? `Avail: ${r.last_availability} · ` : ''}
            {r.last_standard_feedback ?? 'Non Contactable'}
            {r.last_non_contactable_reason ? ` (${r.last_non_contactable_reason})` : ''}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] truncate">
            R1: {r.last_ref1_standard_feedback ?? '—'} · R2: {r.last_ref2_standard_feedback ?? '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'principal_outstanding',
      header: 'POS',
      align: 'right',
      hideable: false,
      render: (r) => <span className="font-semibold tabular-nums">{formatINR(r.principal_outstanding)}</span>,
      footerRender: () => <span className="tabular-nums text-[var(--brand-primary)]">{formatINR(hubTotalPos)}</span>,
    },
    {
      key: 'case_status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.case_status} />,
    },
    {
      key: 'actions',
      header: 'Admin Action',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button variant="secondary" size="sm" onClick={() => setInspectCaseId(r.case_id)}>
            Inspect 360°
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setZeroCreditTitle(r.agreement_id);
              setZeroCreditTargetIds([r.case_id]);
            }}
            iconLeft={<ShieldCheck className="w-3.5 h-3.5" />}
          >
            Mark Paid (0 Credit)
          </Button>
        </div>
      ),
    },
  ];

  const displayedBatches = useMemo(() => {
    if (!shuffleOnly) return shuffleBatches;
    return shuffleBatches.filter(
      (b) =>
        b.method_code === 'RANDOM_SHUFFLE' ||
        b.config_json?.pool_mode === true ||
        b.source_mode === 'ENGINE'
    );
  }, [shuffleBatches, shuffleOnly]);

  const summary = hubData?.summary;

  return (
    <div className="flex flex-col gap-5 pb-16 md:pb-0">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            {isManagement ? 'Releases & Company Pool' : 'My Release Requests'}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {isManagement
              ? 'Release = Executive returning a case because they can no longer work it. Review requests, manage Ready Pool, and audit Company Release Ledger.'
              : 'Request release only when a case should return to the Company Pool. For peer executive handover, use Transfers.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManagement && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setReasonsDrawerOpen(true)}
              iconLeft={<Settings2 className="w-3.5 h-3.5" />}
            >
              Configure Reasons
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={refreshActiveTab}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Clear Release vs Transfer Guidance Strip */}
      <div className="px-3.5 py-2.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <div>
          <strong className="text-[var(--text-primary)]">Workflow Guide:</strong>{' '}
          <span>
            <strong>Release</strong> = केस Company Pool में वापस आता है (Executive अब इस पर काम नहीं कर रहा) ·{' '}
            <strong>Ready Pool</strong> = Re-allocation के लिए तैयार केसेस ·{' '}
            <button
              type="button"
              onClick={() => navigate('/transfers')}
              className="underline font-medium text-[var(--brand-primary)] cursor-pointer"
            >
              Peer Handover? Go to Transfers →
            </button>
          </span>
        </div>
        {isManagement && (activeTab === 'paid' || activeTab === 'hold' || activeTab === 'shuffle') && (
          <div className="flex items-center gap-2">
            <span className="text-[var(--status-warn-fg)] font-medium">
              {activeTab === 'paid'
                ? 'Paid triage moved to Payments ·'
                : activeTab === 'hold'
                  ? 'Hold cases moved to Telecalling ·'
                  : 'Shuffle history moved to Allocation & Ledger ·'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                navigate(
                  activeTab === 'paid'
                    ? '/payments'
                    : activeTab === 'hold'
                      ? '/telecalling?feedback_filter=HOLD'
                      : '/allocation?view=history'
                )
              }
            >
              Open Dedicated Page
            </Button>
          </div>
        )}
      </div>

      {/* Management Clean 4-Tab Release & Zero-Credit Audit Pipeline */}
      {isManagement && (
        <div
          role="tablist"
          aria-label="Releases and Company Pool tabs"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5"
        >
          {[
            {
              key: 'release' as const,
              label: 'Release Approval Queue',
              icon: <RotateCcw className="w-4 h-4 shrink-0" />,
              count: summary?.release_count ?? 0,
              pos: summary?.release_pos ?? '0.00',
              subtitle: 'Pending & clarification requests from executives',
            },
            {
              key: 'ready' as const,
              label: 'Ready-to-Assign Pool',
              icon: <Layers className="w-4 h-4 shrink-0" />,
              count: summary?.ready_count ?? 0,
              pos: summary?.ready_pos ?? '0.00',
              subtitle: 'Approved returned cases ready for Distribution',
            },
            {
              key: 'no_work' as const,
              label: 'NO / NC Paid Audit (0 Credit)',
              icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
              count: summary?.no_work_count ?? 0,
              pos: summary?.no_work_pos ?? '0.00',
              subtitle: 'Close NO / Non-Contactable as Paid with 0 exec credit',
            },
            {
              key: 'ledger' as const,
              label: 'Company Release Ledger',
              icon: <ShieldAlert className="w-4 h-4 shrink-0" />,
              count: requests.length,
              pos: null,
              subtitle: 'Complete audit history (Approved / Rejected / Withdrawn)',
            },
          ].map((t) => {
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setHubPage(1);
                  setPoolPage(1);
                  if (t.key === 'release') setReqFilterStatus('OPEN');
                  if (t.key === 'ledger') setReqFilterStatus('');
                  setTab(t.key as HubPageTab);
                }}
                className={`focus-ring p-3 rounded-[8px] border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--brand-tint)] border-[var(--brand-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-default)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[13px] font-semibold ${
                      active ? 'text-[var(--brand-primary)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {t.icon}
                    {t.label}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-[4px] text-[11px] font-semibold tabular-nums ${
                      active
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    }`}
                  >
                    {formatCount(t.count)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--text-muted)] truncate">{t.subtitle}</span>
                  {t.pos !== null && (
                    <span className="font-semibold tabular-nums text-[var(--text-secondary)] shrink-0">
                      {formatINRCompact(t.pos)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Shared Multi-Select Filter Bar (for Management Paid/Hold/Release/Ready + Employee Release) */}
      {activeTab !== 'shuffle' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col gap-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="lg:col-span-2 relative">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                aria-label="Search hub cases and requests"
                value={filterSearch}
                onChange={(e) => {
                  setFilterSearch(e.target.value);
                  setHubPage(1);
                  setPoolPage(1);
                }}
                placeholder="Search Agreement ID, customer, executive…"
                className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>

            {isManagement && (
              <>
                <MultiSelectDropdown
                  ariaLabel="Filter by clients"
                  allLabel="All Clients"
                  placeholder="clients"
                  options={clients.map((c) => ({ value: String(c.id), label: c.name, sublabel: c.code }))}
                  selected={filterClients}
                  onChange={(next) => {
                    setFilterClients(next);
                    setHubPage(1);
                    setPoolPage(1);
                  }}
                />

                <MultiSelectDropdown
                  ariaLabel="Filter by buckets"
                  allLabel="All Buckets"
                  placeholder="buckets"
                  options={facets.buckets.map((b) => ({ value: b, label: b }))}
                  selected={filterBuckets}
                  onChange={(next) => {
                    setFilterBuckets(next);
                    setHubPage(1);
                    setPoolPage(1);
                  }}
                />

                <MultiSelectDropdown
                  ariaLabel="Filter by states"
                  allLabel="All States"
                  placeholder="states"
                  options={facets.states.map((st) => ({ value: st, label: st }))}
                  selected={filterStates}
                  onChange={(next) => {
                    setFilterStates(next);
                    setHubPage(1);
                    setPoolPage(1);
                  }}
                />

                <MultiSelectDropdown
                  ariaLabel="Filter by cities"
                  allLabel="All Cities"
                  placeholder="cities"
                  options={facets.cities.map((c) => ({ value: c, label: c }))}
                  selected={filterCities}
                  onChange={(next) => {
                    setFilterCities(next);
                    setHubPage(1);
                    setPoolPage(1);
                  }}
                />
              </>
            )}

            {!isManagement && (
              <MultiSelectDropdown
                ariaLabel="Filter by release reasons"
                allLabel="All Reasons"
                placeholder="reasons"
                options={reasonOptions}
                selected={filterReasons}
                onChange={setFilterReasons}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {isManagement && (
                <>
                  {activeTab !== 'ready' && (
                    <MultiSelectDropdown
                      ariaLabel="Filter by case statuses"
                      allLabel="All Case Statuses"
                      placeholder="statuses"
                      compact
                      className="min-w-[155px]"
                      options={CASE_STATUS_FILTER_OPTIONS.map((st) => ({ value: st, label: st }))}
                      selected={filterCaseStatuses}
                      onChange={(next) => {
                        setFilterCaseStatuses(next);
                        setHubPage(1);
                      }}
                    />
                  )}

                  <MultiSelectDropdown
                    ariaLabel="Filter by executives"
                    allLabel={activeTab === 'ready' ? 'Any Previous Exec' : 'All Executives'}
                    placeholder="executives"
                    compact
                    className="min-w-[170px]"
                    options={executiveOptions}
                    selected={filterExecutives}
                    onChange={(next) => {
                      setFilterExecutives(next);
                      setHubPage(1);
                      setPoolPage(1);
                    }}
                  />

                  <MultiSelectDropdown
                    ariaLabel="Filter by release reasons"
                    allLabel="All Reasons"
                    placeholder="reasons"
                    compact
                    className="min-w-[165px]"
                    options={reasonOptions}
                    selected={filterReasons}
                    onChange={(next) => {
                      setFilterReasons(next);
                      setHubPage(1);
                      setPoolPage(1);
                    }}
                  />
                </>
              )}

              {(activeTab === 'release' || activeTab === 'ledger') && (
                <select
                  aria-label="Filter by release request status"
                  value={reqFilterStatus}
                  onChange={(e) => {
                    setReqFilterStatus(e.target.value);
                    setHubPage(1);
                  }}
                  className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="OPEN">Open (Pending &amp; Clarification)</option>
                  <option value="">All Request Statuses</option>
                  <option value="PENDING">Pending Approval</option>
                  <option value="NEEDS_CLARIFICATION">Needs Clarification</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="WITHDRAWN">Withdrawn</option>
                </select>
              )}

              {isManagement && (
                <>
                  <input
                    type="number"
                    min="0"
                    aria-label="Minimum POS"
                    value={filterPosMin}
                    onChange={(e) => {
                      setFilterPosMin(e.target.value);
                      setHubPage(1);
                      setPoolPage(1);
                    }}
                    placeholder="Min POS (₹)"
                    className="focus-ring w-[112px] min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                  <input
                    type="number"
                    min="0"
                    aria-label="Maximum POS"
                    value={filterPosMax}
                    onChange={(e) => {
                      setFilterPosMax(e.target.value);
                      setHubPage(1);
                      setPoolPage(1);
                    }}
                    placeholder="Max POS (₹)"
                    className="focus-ring w-[112px] min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                </>
              )}

              {isManagement && activeTab === 'ready' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Released from date"
                    value={poolDateFrom}
                    onChange={(e) => {
                      setPoolDateFrom(e.target.value);
                      setPoolPage(1);
                    }}
                    className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                  <span className="text-[11px] text-[var(--text-muted)]">to</span>
                  <input
                    type="date"
                    aria-label="Released to date"
                    value={poolDateTo}
                    onChange={(e) => {
                      setPoolDateTo(e.target.value);
                      setPoolPage(1);
                    }}
                    className="focus-ring min-h-[34px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                </div>
              )}
            </div>

            {hasSharedFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={resetAllFilters}
                iconLeft={<Filter className="w-3.5 h-3.5" />}
              >
                Reset filters
              </Button>
            )}
          </div>
        </div>
      )}

      {isManagement &&
        (activeTab === 'paid' || activeTab === 'hold' || activeTab === 'no_work' || activeTab === 'ready') &&
        hubFilterSummary && (
          <FilterSummaryNote
            summary={hubFilterSummary}
            activeFilterLabels={[
              ...(filterBuckets.length > 0 ? [`Buckets: ${filterBuckets.join(', ')}`] : []),
              ...(filterCities.length > 0 ? [`Cities: ${filterCities.join(', ')}`] : []),
              ...(filterExecutives.length > 0 ? [`Execs: ${filterExecutives.length}`] : []),
            ]}
            onSelectBucket={(b) => {
              setFilterBuckets((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [b]));
              setHubPage(1);
              setPoolPage(1);
            }}
            onSelectCity={(c) => {
              setFilterCities((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [c]));
              setHubPage(1);
              setPoolPage(1);
            }}
          />
        )}

      {/* TAB: PAID CASES (Management) */}
      {isManagement && activeTab === 'paid' && (
        <DataTable
          columns={paidColumns}
          rows={hubData?.items ?? []}
          rowKey={(r) => r.case_id}
          loading={hubLoading}
          error={hubError}
          onRetry={() => loadHub('PAID')}
          hasActiveFilters={hasSharedFilters}
          onResetFilters={resetAllFilters}
          emptyTitle="No Paid disposition cases match these filters"
          emptyDescription="Cases marked Type=Paid during Telecalling, pending settlement confirmations, or Paid/Settled release requests appear here."
          onRowClick={(r) => setInspectCaseId(r.case_id)}
          page={hubPage}
          perPage={hubPerPage}
          total={hubTotal}
          onPageChange={setHubPage}
          onPerPageChange={(pp) => {
            setHubPerPage(pp);
            setHubPage(1);
          }}
          showFooterTotals
        />
      )}

      {/* TAB: HOLD / RESTRICTED CASES (Management) */}
      {isManagement && activeTab === 'hold' && (
        <DataTable
          columns={holdColumns}
          rows={hubData?.items ?? []}
          rowKey={(r) => r.case_id}
          loading={hubLoading}
          error={hubError}
          onRetry={() => loadHub('HOLD')}
          hasActiveFilters={hasSharedFilters}
          onResetFilters={resetAllFilters}
          emptyTitle="No Hold or Restricted cases match these filters"
          emptyDescription="Cases flagged Type=Hold during Telecalling, Restricted Hold accounts, or release requests needing clarification appear here."
          onRowClick={(r) => setInspectCaseId(r.case_id)}
          page={hubPage}
          perPage={hubPerPage}
          total={hubTotal}
          onPageChange={setHubPage}
          onPerPageChange={(pp) => {
            setHubPerPage(pp);
            setHubPage(1);
          }}
          selectable
          selectedIds={holdSelectedIds}
          onSelectionChange={setHoldSelectedIds}
          bulkActionsRender={(count) => (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const ids = holdSelectedIds.map((id) => Number(id)).filter((n) => n > 0);
                setBulkReleaseTitle(`${formatCount(count)} Hold Case(s)`);
                setBulkReleaseCaseIds(ids);
              }}
              iconLeft={<RotateCcw className="w-3.5 h-3.5" />}
            >
              Move Eligible to Ready Pool ({count})
            </Button>
          )}
          showFooterTotals
        />
      )}

      {/* TAB: NO / NON-CONTACTABLE PAID AUDIT (0 EXECUTIVE CREDIT) */}
      {isManagement && activeTab === 'no_work' && (
        <div className="flex flex-col gap-3">
          <div
            style={{ backgroundColor: 'var(--status-ok-bg)', color: 'var(--status-ok-fg)' }}
            className="px-4 py-3 rounded-[8px] border border-[var(--border-default)] text-[12.5px] flex items-start gap-2.5"
          >
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>Admin NO / Non-Contactable Audit (0 Executive Credit):</strong> Cases where Main calling showed{' '}
              <strong>Availability = NO</strong> or <strong>Non Contactable / RNR</strong> (with no verified executive collection transaction) can be closed here as <strong>ALREADY_PAID</strong> &amp; locked. Strictly{' '}
              <strong>₹0.00 paid / collection / EMI credit</strong> is attributed to any executive.
            </div>
          </div>

          <DataTable
            columns={noWorkColumns}
            rows={hubData?.items ?? []}
            rowKey={(r) => r.case_id}
            loading={hubLoading}
            error={hubError}
            onRetry={() => loadHub('NO_WORK_PAID')}
            hasActiveFilters={hasSharedFilters}
            onResetFilters={resetAllFilters}
            emptyTitle="No NO / Non-Contactable cases pending zero-credit review"
            emptyDescription="Unlocked cases with Main Availability = No or Non Contactable (without verified paid transactions) appear here for Admin closure."
            onRowClick={(r) => setInspectCaseId(r.case_id)}
            page={hubPage}
            perPage={hubPerPage}
            total={hubTotal}
            onPageChange={setHubPage}
            onPerPageChange={(pp) => {
              setHubPerPage(pp);
              setHubPage(1);
            }}
            selectable
            selectedIds={noWorkSelectedIds}
            onSelectionChange={setNoWorkSelectedIds}
            bulkActionsRender={(count) => (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  const ids = noWorkSelectedIds.map((id) => Number(id)).filter((n) => n > 0);
                  setZeroCreditTitle(`${formatCount(count)} NO/NC Case(s)`);
                  setZeroCreditTargetIds(ids);
                }}
                iconLeft={<ShieldCheck className="w-3.5 h-3.5" />}
              >
                Mark Selected Paid · 0 Credit ({count})
              </Button>
            )}
            showFooterTotals
          />
        </div>
      )}

      {/* TAB: RELEASE / COMPANY RELEASE LEDGER (Management + Employee) */}
      {(activeTab === 'release' || activeTab === 'ledger') && (
        <div className="flex flex-col gap-4">
          {/* Bulk Approve Bar (Management) */}
          {isManagement && selectedBulkIds.length > 0 && (
            <div className="bg-[var(--brand-tint)] border border-[var(--brand-primary)] rounded-[8px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-[var(--brand-primary)] tabular-nums">
                {formatCount(selectedBulkIds.length)} open release request(s) selected
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setApproveDecisionNote('');
                    setApproveTargetIds(selectedBulkIds);
                  }}
                  iconLeft={<CheckCircle2 className="w-3.5 h-3.5" />}
                >
                  Approve Selected ({selectedBulkIds.length})
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelectedBulkIds([])}>
                  Clear
                </Button>
              </div>
            </div>
          )}

          {/* Master-Detail Layout */}
          {reqError ? (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-8 text-center">
              <p className="text-[13px] text-[var(--status-danger-fg)] mb-3">{reqError}</p>
              <Button variant="secondary" size="sm" onClick={loadRequests}>
                Retry
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Master Queue */}
              <div className="xl:col-span-5 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                    Requests ({formatCount(requests.length)})
                  </span>
                  {isManagement && openRequestsForBulk.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedBulkIds.length === openRequestsForBulk.length) {
                          setSelectedBulkIds([]);
                        } else {
                          setSelectedBulkIds(openRequestsForBulk.map((r) => r.id));
                        }
                      }}
                      className="text-[12px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                    >
                      {selectedBulkIds.length === openRequestsForBulk.length
                        ? 'Deselect open'
                        : `Select all open (${openRequestsForBulk.length})`}
                    </button>
                  )}
                </div>

                {reqLoading ? (
                  <div className="p-4 flex flex-col gap-3">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="h-16 rounded-[6px] bg-[var(--bg-subtle)]" />
                    ))}
                  </div>
                ) : requests.length === 0 ? (
                  <div className="p-8 text-center text-[13px] text-[var(--text-muted)]">
                    No release requests match your active filters.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-default)] max-h-[640px] overflow-y-auto">
                    {requests.map((rr) => {
                      const isSelected = rr.id === selectedReqId;
                      const isChecked = selectedBulkIds.includes(rr.id);
                      const isOpenItem =
                        (rr.status === 'PENDING' || rr.status === 'NEEDS_CLARIFICATION') &&
                        rr.requested_by !== user?.id;
                      return (
                        <div
                          key={rr.id}
                          onClick={() => setSelectedReqId(rr.id)}
                          className={`p-3.5 flex items-start gap-3 cursor-pointer transition-colors ${
                            isSelected ? 'bg-[var(--brand-tint)]/60' : 'hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          {isManagement && (
                            <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                disabled={!isOpenItem}
                                checked={isChecked}
                                aria-label={`Select release request ${rr.agreement_id}`}
                                onChange={() =>
                                  setSelectedBulkIds((prev) =>
                                    isChecked ? prev.filter((id) => id !== rr.id) : [...prev, rr.id]
                                  )
                                }
                              />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[13px] text-[var(--brand-primary)]">
                                {rr.agreement_id}
                              </span>
                              <StatusBadge status={rr.status} />
                            </div>
                            <div className="text-[13px] font-medium text-[var(--text-primary)] truncate mt-0.5">
                              {rr.customer_name} · <span className="text-[var(--text-muted)]">{rr.client_code}</span>
                            </div>
                            <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                              Reason: {rr.reason_text}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-[11px] text-[var(--text-muted)]">
                              <span>
                                {rr.requested_by_name} ·{' '}
                                <span className="tabular-nums">{formatINR(rr.principal_outstanding ?? '0')}</span>
                              </span>
                              <span className="tabular-nums">{formatRelativeTime(rr.submitted_at)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isManagement && (
                  <div className="px-4 py-2 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] text-[11px] text-[var(--text-muted)] flex flex-wrap gap-3">
                    <span>
                      Shortcuts: <kbd className="font-mono font-semibold">J</kbd>/<kbd className="font-mono font-semibold">K</kbd> next/prev
                    </span>
                    <span><kbd className="font-mono font-semibold">A</kbd> Approve</span>
                    <span><kbd className="font-mono font-semibold">R</kbd> Reject</span>
                    <span><kbd className="font-mono font-semibold">C</kbd> Clarify</span>
                  </div>
                )}
              </div>

              {/* Right Detail Panel */}
              <div className="xl:col-span-7 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
                {detailLoading ? (
                  <div className="flex flex-col gap-4">
                    <div className="h-10 w-56 bg-[var(--bg-subtle)] rounded" />
                    <div className="h-28 bg-[var(--bg-subtle)] rounded" />
                    <div className="h-40 bg-[var(--bg-subtle)] rounded" />
                  </div>
                ) : !reqDetail ? (
                  <div className="py-16 text-center text-[13px] text-[var(--text-muted)]">
                    Select a release request from the queue to inspect ownership duration, customer details, feedback history, and decision controls.
                  </div>
                ) : (
                  <div className="flex flex-col gap-5">
                    {/* Header + Actions */}
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-default)]">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[18px] font-semibold text-[var(--text-primary)] font-mono m-0">
                            {reqDetail.request.agreement_id}
                          </h2>
                          <StatusBadge status={reqDetail.request.status} />
                          <span className="text-[12px] text-[var(--text-muted)]">Request #{reqDetail.request.id}</span>
                        </div>
                        <div className="text-[13px] text-[var(--text-secondary)] mt-1">
                          {reqDetail.request.customer_name} · {reqDetail.request.client_name} ·{' '}
                          {reqDetail.request.city} · Bucket{' '}
                          <span className="font-mono">{reqDetail.request.bucket}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setInspectCaseId(reqDetail.request.case_id)}
                        >
                          Open 360° Case
                        </Button>

                        {isManagement &&
                          (reqDetail.request.status === 'PENDING' ||
                            reqDetail.request.status === 'NEEDS_CLARIFICATION') &&
                          reqDetail.request.requested_by !== user?.id && (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setClarifyMsg('');
                                  setClarifyTargetId(reqDetail.request.id);
                                }}
                                iconLeft={<HelpCircle className="w-3.5 h-3.5" />}
                              >
                                Clarify (C)
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  setRejectReason('');
                                  setRejectTargetId(reqDetail.request.id);
                                }}
                                iconLeft={<XCircle className="w-3.5 h-3.5" />}
                              >
                                Reject (R)
                              </Button>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => {
                                  setApproveDecisionNote('');
                                  setApproveTargetIds([reqDetail.request.id]);
                                }}
                                iconLeft={<Check className="w-3.5 h-3.5" />}
                              >
                                Approve (A)
                              </Button>
                            </>
                          )}

                        {!isManagement && reqDetail.request.requested_by === user?.id && (
                          <>
                            {reqDetail.request.status === 'NEEDS_CLARIFICATION' && (
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => {
                                  setReplyText('');
                                  setReplyTargetId(reqDetail.request.id);
                                }}
                                iconLeft={<MessageSquareReply className="w-3.5 h-3.5" />}
                              >
                                Reply to Clarification
                              </Button>
                            )}
                            {(reqDetail.request.status === 'PENDING' ||
                              reqDetail.request.status === 'NEEDS_CLARIFICATION') && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setWithdrawTargetId(reqDetail.request.id)}
                                iconLeft={<Undo2 className="w-3.5 h-3.5" />}
                              >
                                Withdraw Request
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {isManagement && reqDetail.request.requested_by === user?.id && (
                      <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px]">
                        Self-approval guard active: you cannot approve or reject a release request submitted by your own account.
                      </div>
                    )}

                    {/* Clarification Banner if present */}
                    {reqDetail.request.status === 'NEEDS_CLARIFICATION' && reqDetail.request.clarification_message && (
                      <div className="p-3.5 rounded-[8px] border border-[var(--status-warn-fg)]/30 bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[13px]">
                        <div className="font-semibold mb-1">Management Clarification Requested</div>
                        <div>{reqDetail.request.clarification_message}</div>
                      </div>
                    )}

                    {/* Section 10 Summary Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                        <div className="text-[11px] text-[var(--text-muted)]">Current Executive &amp; Duration</div>
                        <div className="text-[13px] font-semibold text-[var(--text-primary)] mt-0.5">
                          {reqDetail.request.current_owner_name ?? reqDetail.request.requested_by_name}
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)] tabular-nums mt-0.5">
                          Held:{' '}
                          {(() => {
                            const activeOh =
                              reqDetail.ownership_history.find((o) => o.released_at === null) ??
                              reqDetail.ownership_history[0];
                            return activeOh
                              ? `${formatDurationDays(activeOh.assigned_at, activeOh.released_at)} (since ${formatISTDateTime(activeOh.assigned_at)})`
                              : '—';
                          })()}
                        </div>
                      </div>

                      <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                        <div className="text-[11px] text-[var(--text-muted)]">Loan POS &amp; EMI</div>
                        <div className="text-[14px] font-semibold text-[var(--brand-primary)] tabular-nums mt-0.5">
                          {formatINR(reqDetail.request.principal_outstanding ?? '0')}
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)] tabular-nums mt-0.5">
                          EMI: {formatINR(reqDetail.request.emi_amount ?? '0')}
                        </div>
                      </div>

                      <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                        <div className="text-[11px] text-[var(--text-muted)]">Customer Contact &amp; Last Contact</div>
                        <div className="text-[13px] font-mono text-[var(--text-primary)] mt-0.5">
                          +91 {reqDetail.request.mobile_number}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setInspectCaseId(reqDetail.request.case_id)}
                          >
                            Open 360° &amp; Reveal
                          </Button>
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {reqDetail.request.last_feedback_at ? formatRelativeTime(reqDetail.request.last_feedback_at) : 'No contact'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Submitted Release Justification */}
                    <div className="p-4 rounded-[8px] border border-[var(--border-default)] flex flex-col gap-2.5 text-[13px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                          Submitted Release Justification
                        </span>
                        <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                          Submitted {formatISTDateTime(reqDetail.request.submitted_at)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Reason:</span>{' '}
                        <strong className="text-[var(--text-primary)]">{reqDetail.request.reason_text}</strong>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Executive Remarks:</span>{' '}
                        <span className="text-[var(--text-primary)]">{reqDetail.request.remarks}</span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">Last Action / Feedback Stated:</span>{' '}
                        <span className="text-[var(--text-primary)]">{reqDetail.request.last_action_feedback}</span>
                      </div>
                      {reqDetail.request.clarification_reply && (
                        <div className="pt-2 border-t border-[var(--border-default)]">
                          <span className="text-[var(--text-muted)]">Executive Clarification Reply:</span>{' '}
                          <span className="text-[var(--text-primary)]">{reqDetail.request.clarification_reply}</span>
                        </div>
                      )}
                      {reqDetail.request.decision_reason && (
                        <div className="pt-2 border-t border-[var(--border-default)]">
                          <span className="text-[var(--text-muted)]">
                            Decision ({reqDetail.request.decision_by_name ?? 'Management'}):
                          </span>{' '}
                          <span className="text-[var(--text-primary)]">{reqDetail.request.decision_reason}</span>
                        </div>
                      )}
                    </div>

                    {/* Payment Summary + Previous Feedback */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded-[8px] border border-[var(--border-default)]">
                        <div className="text-[12px] font-semibold text-[var(--text-muted)] mb-2">
                          Payment Summary ({reqDetail.payment_summary.payments.length})
                        </div>
                        <p className="text-[13px] text-[var(--text-secondary)] m-0">
                          {reqDetail.payment_summary.note}
                        </p>
                        {reqDetail.payment_summary.payments.length > 0 && (
                          <div className="mt-2.5 flex flex-col gap-1.5 max-h-36 overflow-y-auto">
                            {reqDetail.payment_summary.payments.map((p) => (
                              <div
                                key={p.id}
                                className="px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex items-center justify-between gap-2 text-[12px]"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <StatusBadge status={p.payment_type} />
                                  <StatusBadge status={p.decision_status} />
                                  <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                                    {p.source_reference}
                                  </span>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-semibold tabular-nums text-[var(--text-primary)]">
                                    {formatINR(p.amount)}
                                  </div>
                                  <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                    {p.payment_ts ? formatISTDateTime(p.payment_ts) : p.raw_timestamp_string}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="p-3.5 rounded-[8px] border border-[var(--border-default)]">
                        <div className="text-[12px] font-semibold text-[var(--text-muted)] mb-2">
                          Recent Field Feedback ({reqDetail.feedback_history.length})
                        </div>
                        {reqDetail.feedback_history.length === 0 ? (
                          <p className="text-[12px] text-[var(--text-muted)] m-0">
                            No field feedback logs recorded for this case.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-2 max-h-36 overflow-y-auto">
                            {reqDetail.feedback_history.slice(0, 4).map((fb) => (
                              <div
                                key={fb.id}
                                className="text-[12px] pb-1.5 border-b last:border-b-0 border-[var(--border-default)]"
                              >
                                <div className="flex justify-between gap-2 font-medium">
                                  <span>{fb.contact_status}</span>
                                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                    {formatISTDateTime(fb.created_at)}
                                  </span>
                                </div>
                                <div className="text-[var(--text-secondary)]">{fb.remarks}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Clarification & Decision Timeline */}
                    <div className="flex flex-col gap-2">
                      <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                        Release Workflow Timeline
                      </div>
                      <div className="flex flex-col gap-2">
                        {reqDetail.events.map((ev) => (
                          <div
                            key={ev.id}
                            className="px-3 py-2 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-[var(--text-primary)]">{ev.event_type}</span>{' '}
                              <span className="text-[var(--text-muted)]">by {ev.actor_name}</span>
                              {ev.message && <div className="text-[var(--text-secondary)] mt-0.5">{ev.message}</div>}
                            </div>
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {formatISTDateTime(ev.created_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: READY TO ASSIGN POOL (Management) */}
      {isManagement && activeTab === 'ready' && (
        <div className="flex flex-col gap-4">
          {/* Live Pool Entry Feed Banner */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Released Today (IST)
                  </div>
                  <div className="text-[16px] font-semibold text-[var(--brand-primary)] tabular-nums">
                    {formatCount(summary?.ready_today_count ?? 0)} cases ·{' '}
                    {formatINRCompact(summary?.ready_today_pos ?? '0.00')}
                  </div>
                </div>
                <div className="h-8 w-px bg-[var(--border-default)] hidden sm:block" />
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Last 7 Days Pool Intake
                  </div>
                  <div className="text-[16px] font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatCount(summary?.ready_recent_7d_count ?? 0)} cases ·{' '}
                    {formatINRCompact(summary?.ready_recent_7d_pos ?? '0.00')}
                  </div>
                </div>
              </div>

              {poolRows.length > 0 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    navigate(`/allocation?ids=${poolRows.map((r) => r.id).join(',')}&step=2&pool=1`)
                  }
                  iconRight={<ArrowRight className="w-3.5 h-3.5" />}
                >
                  Send Filtered Pool ({poolRows.length}) to Allocation Engine
                </Button>
              )}
            </div>

            {summary && summary.ready_recent_sources.length > 0 && (
              <div className="pt-2.5 border-t border-[var(--border-default)] flex flex-wrap items-center gap-2 text-[12px]">
                <span className="text-[var(--text-muted)] font-medium">Recent sources:</span>
                {summary.ready_recent_sources.map((src, idx) => (
                  <span
                    key={`${src.executive_name}-${src.reason}-${idx}`}
                    className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-subtle)] text-[var(--text-secondary)] tabular-nums"
                  >
                    <strong className="text-[var(--text-primary)]">{src.executive_name}</strong> · {src.reason} ({src.count} ·{' '}
                    {formatINRCompact(src.pos)})
                  </span>
                ))}
              </div>
            )}
          </div>

          <DataTable
            columns={readyPoolColumns}
            rows={poolRows}
            rowKey={(r) => r.id}
            loading={poolLoading}
            error={poolError}
            onRetry={loadReadyPool}
            hasActiveFilters={hasSharedFilters}
            onResetFilters={resetAllFilters}
            emptyTitle="Ready-to-Assign Pool is empty"
            emptyDescription="Approved release requests and cases released via safe deactivation appear here for redistribution."
            onRowClick={(r) => setInspectCaseId(r.id)}
            page={poolPage}
            perPage={poolPerPage}
            total={poolTotal}
            onPageChange={setPoolPage}
            onPerPageChange={(pp) => {
              setPoolPerPage(pp);
              setPoolPage(1);
            }}
            selectable
            selectedIds={poolSelectedIds}
            onSelectionChange={setPoolSelectedIds}
            bulkActionsRender={(count) => (
              <Button
                variant="primary"
                size="sm"
                onClick={() => navigate(`/allocation?ids=${poolSelectedIds.join(',')}&step=2&pool=1`)}
                iconLeft={<Shuffle className="w-3.5 h-3.5" />}
              >
                Distribute Selected ({count})
              </Button>
            )}
            showFooterTotals
            toolbarExtra={
              poolRows.length > 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    navigate(`/allocation?ids=${poolRows.map((r) => r.id).join(',')}&step=2&pool=1`)
                  }
                  iconLeft={<Shuffle className="w-3.5 h-3.5" />}
                >
                  Shuffle Visible ({poolRows.length})
                </Button>
              ) : null
            }
          />
        </div>
      )}

      {/* TAB: SHUFFLE HISTORY (Management) */}
      {isManagement && activeTab === 'shuffle' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
          <div className="px-4 py-3 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)] m-0">
                Pool Shuffle &amp; Distribution Batches
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                Every committed redistribution batch records its cryptographic shuffle seed and downloadable Assignment Sheet CSV.
              </p>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleOnly}
                onChange={(e) => setShuffleOnly(e.target.checked)}
              />
              <span>Show only Random Shuffle / Redistribution batches</span>
            </label>
          </div>

          {shuffleLoading ? (
            <div className="p-6 flex flex-col gap-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 bg-[var(--bg-subtle)] rounded" />
              ))}
            </div>
          ) : displayedBatches.length === 0 ? (
            <div className="p-10 text-center text-[13px] text-[var(--text-muted)]">
              No shuffle batches recorded yet. Select cases in Ready to Assign to launch a Shuffle distribution.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-default)]">
              {displayedBatches
                .filter((b) => !shuffleOnly || b.method_code === 'RANDOM_SHUFFLE' || b.status === 'COMMITTED')
                .map((b) => (
                  <div
                    key={b.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 text-[13px]"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          Batch #{b.id}
                        </span>
                        <StatusBadge status={b.status === 'COMMITTED' ? 'ACTIVE' : 'INACTIVE'} />
                        <span className="font-mono text-[12px] px-2 py-0.5 rounded bg-[var(--bg-subtle)]">
                          {b.method_code}
                        </span>
                        {b.seed_hex && (
                          <span className="text-[11px] font-mono text-[var(--text-muted)]">
                            Seed: {b.seed_hex}
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)] mt-1 tabular-nums">
                        {formatCount(b.allocated_cases_count)} cases · {formatINRCompact(b.allocated_pos)} · By{' '}
                        {b.created_by_name ?? 'Management'} · {formatISTDateTime(b.committed_at ?? b.created_at)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          try {
                            await downloadAuthenticatedFile(
                              `/allocations/${b.id}/sheet`,
                              `allocation_sheet_batch_${b.id}.csv`
                            );
                          } catch (err) {
                            if (err instanceof ApiRequestError) {
                              pushToast({ kind: 'error', title: 'Download failed', message: err.message });
                            }
                          }
                        }}
                        iconLeft={<Download className="w-3.5 h-3.5" />}
                      >
                        Assignment Sheet CSV
                      </Button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Hold / Paid Disposition Action Modal */}
      {holdModalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => !actionBusy && setHoldModalTarget(null)}
          />
          <form
            onSubmit={handleHoldActionSubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[480px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0 flex items-center gap-2">
                {holdModalTarget.action === 'RESTRICT' && <Ban className="w-4 h-4 text-[var(--status-danger-fg)]" />}
                {holdModalTarget.action === 'RETURN_ACTIVE' && <CheckCircle2 className="w-4 h-4 text-[var(--brand-primary)]" />}
                {holdModalTarget.action === 'RELEASE_TO_POOL' && <RotateCcw className="w-4 h-4 text-[var(--status-warn-fg)]" />}
                {holdModalTarget.action === 'RESTRICT'
                  ? 'Restrict & Lock Hold Case'
                  : holdModalTarget.action === 'RETURN_ACTIVE'
                    ? 'Return Case to Active Queue'
                    : 'Move Case to Ready-to-Assign Pool'}
              </h3>
              <button
                type="button"
                onClick={() => setHoldModalTarget(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[var(--text-muted)]">Agreement:</span>{' '}
                  <strong className="font-mono text-[var(--text-primary)]">{holdModalTarget.item.agreement_id}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">POS:</span>{' '}
                  <strong className="tabular-nums text-[var(--text-primary)]">
                    {formatINR(holdModalTarget.item.principal_outstanding)}
                  </strong>
                </div>
                <div className="col-span-2">
                  <span className="text-[var(--text-muted)]">Customer:</span>{' '}
                  <span className="text-[var(--text-primary)]">{holdModalTarget.item.customer_name}</span>
                </div>
              </div>

              {holdModalTarget.action === 'RELEASE_TO_POOL' && (
                <div className="p-2.5 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Closes any active ownership interval, clears lock, and places the case in Ready Pool.</span>
                </div>
              )}

              <label htmlFor="hold-action-reason" className="text-[13px] font-medium text-[var(--text-secondary)]">
                Mandatory Audit Reason *
              </label>
              <textarea
                id="hold-action-reason"
                required
                rows={3}
                value={holdModalReason}
                onChange={(e) => setHoldModalReason(e.target.value)}
                placeholder="Enter clear verification or hold decision note for audit log…"
                className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setHoldModalTarget(null)}
                disabled={actionBusy}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={holdModalTarget.action === 'RESTRICT' ? 'danger' : 'primary'}
                loading={actionBusy}
              >
                Confirm Decision
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Release Modal (from Paid / Hold tabs) */}
      <BulkReleaseConfirmModal
        open={Boolean(bulkReleaseCaseIds)}
        onClose={() => setBulkReleaseCaseIds(null)}
        titleLabel={bulkReleaseTitle}
        caseIds={bulkReleaseCaseIds ?? []}
        onSuccess={() => {
          setHoldSelectedIds([]);
          notifyQueuesUpdated();
          refreshActiveTab();
        }}
      />

      {/* Zero-Credit Admin Paid Audit Modal (from NO / NC Audit tab) */}
      <BulkZeroCreditPaidModal
        open={Boolean(zeroCreditTargetIds)}
        onClose={() => setZeroCreditTargetIds(null)}
        titleLabel={zeroCreditTitle}
        caseIds={zeroCreditTargetIds ?? []}
        onSuccess={() => {
          setNoWorkSelectedIds([]);
          notifyQueuesUpdated();
          refreshActiveTab();
        }}
      />

      {/* Approve ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(approveTargetIds)}
        onClose={() => setApproveTargetIds(null)}
        onConfirm={handleConfirmApprove}
        title={
          approveTargetIds && approveTargetIds.length > 1
            ? `Bulk Approve ${approveTargetIds.length} Release Requests`
            : 'Approve Release Request'
        }
        description="Approving closes the active ownership interval immediately and moves each case into the Ready-to-Assign pool with no owner."
        impactSummary={approveImpact}
        confirmLabel={
          approveTargetIds && approveTargetIds.length > 1
            ? `Approve ${approveTargetIds.length} Requests`
            : 'Approve Release'
        }
        requireConfirmWord={approveTargetIds && approveTargetIds.length >= 10 ? 'CONFIRM' : undefined}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="approve-note" className="text-[12px] font-medium text-[var(--text-secondary)]">
            Decision Note (Optional)
          </label>
          <input
            id="approve-note"
            value={approveDecisionNote}
            onChange={(e) => setApproveDecisionNote(e.target.value)}
            placeholder="Optional note for audit trail…"
            className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>
      </ConfirmDialog>

      {/* Withdraw ConfirmDialog (Employee) */}
      <ConfirmDialog
        open={Boolean(withdrawTargetId)}
        onClose={() => setWithdrawTargetId(null)}
        onConfirm={handleConfirmWithdraw}
        title="Withdraw Release Request"
        description="Withdrawing cancels this release request and restores the case status back to ACTIVE under your ownership."
        confirmLabel="Withdraw Request"
      />

      {/* Reject Reason Modal */}
      {rejectTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !actionBusy && setRejectTargetId(null)} />
          <form
            onSubmit={handleRejectSubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[460px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">Reject Release Request</h3>
              <button
                type="button"
                onClick={() => setRejectTargetId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <p className="text-[13px] text-[var(--text-secondary)] m-0">
                The case will revert to <strong>ACTIVE</strong> with the current executive retaining ownership.
              </p>
              <label htmlFor="reject-reason-input" className="text-[13px] font-medium text-[var(--text-secondary)]">
                Rejection Reason *
              </label>
              <textarea
                id="reject-reason-input"
                required
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain why the executive should continue working this case…"
                className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRejectTargetId(null)} disabled={actionBusy}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={actionBusy}>
                Confirm Rejection
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Clarify Modal (Management) */}
      {clarifyTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !actionBusy && setClarifyTargetId(null)} />
          <form
            onSubmit={handleClarifySubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[460px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">Return for Clarification</h3>
              <button
                type="button"
                onClick={() => setClarifyTargetId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <label htmlFor="clarify-msg-input" className="text-[13px] font-medium text-[var(--text-secondary)]">
                Clarification Question for Executive *
              </label>
              <textarea
                id="clarify-msg-input"
                required
                rows={3}
                value={clarifyMsg}
                onChange={(e) => setClarifyMsg(e.target.value)}
                placeholder="Ask for alternate contact checks, field visit proof, or payment follow-up…"
                className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setClarifyTargetId(null)} disabled={actionBusy}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={actionBusy}>
                Send Clarification Request
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Employee Clarification Reply Modal */}
      {replyTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !actionBusy && setReplyTargetId(null)} />
          <form
            onSubmit={handleReplySubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[460px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">Reply to Management Clarification</h3>
              <button
                type="button"
                onClick={() => setReplyTargetId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <label htmlFor="reply-msg-input" className="text-[13px] font-medium text-[var(--text-secondary)]">
                Your Clarification Response *
              </label>
              <textarea
                id="reply-msg-input"
                required
                rows={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Provide updated visit findings, verification details, or call logs…"
                className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReplyTargetId(null)} disabled={actionBusy}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={actionBusy}>
                Submit Reply
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Configure Release Reasons Drawer (Management) */}
      <Drawer
        open={reasonsDrawerOpen}
        onClose={() => setReasonsDrawerOpen(false)}
        title="Configure Release Reasons"
        subtitle="Manage default and organization-specific release reasons"
      >
        <div className="flex flex-col gap-5">
          <form onSubmit={handleAddReason} className="flex gap-2">
            <input
              aria-label="New release reason"
              value={newReasonLabel}
              onChange={(e) => setNewReasonLabel(e.target.value)}
              placeholder="Add custom release reason…"
              className="focus-ring flex-1 min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
            <Button type="submit" variant="primary" size="sm" loading={savingReason} iconLeft={<Plus className="w-3.5 h-3.5" />}>
              Add Reason
            </Button>
          </form>

          <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
            {allReasons.map((r) => (
              <div key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">{r.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                    {r.is_system_default ? (
                      <>
                        <Clock className="w-3 h-3" /> Default reason
                      </>
                    ) : (
                      'Custom reason'
                    )}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleToggleReasonActive(r)}
                >
                  {r.is_active ? 'Disable' : 'Enable'}
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Drawer>

      <CaseDrawer
        caseId={inspectCaseId}
        onClose={() => setInspectCaseId(null)}
        onUpdated={() => {
          notifyQueuesUpdated();
          refreshActiveTab();
        }}
      />
    </div>
  );
}
