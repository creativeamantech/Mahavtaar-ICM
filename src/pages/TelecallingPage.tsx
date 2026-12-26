import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRightLeft,
  BellRing,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Filter,
  Flag,
  PhoneCall,
  RefreshCw,
  Search,
  Settings2,
  Users,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { CustomFeedbackOptionsModal } from '../components/cases/CustomFeedbackOptionsModal';
import { FilterSummaryNote } from '../components/cases/FilterSummaryNote';
import {
  StructuredFeedbackForm,
  type FeedbackSubmitResult,
} from '../components/cases/StructuredFeedbackForm';
import { QuickTransferModal } from '../components/transfers/QuickTransferModal';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { useSummaryDock } from '../context/SummaryDockContext';
import { useFeedbackOptions } from '../hooks/useFeedbackOptions';
import { apiRequest } from '../lib/api';
import { getFollowUpScheduleMeta } from '../lib/contactActions';
import {
  formatCount,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  formatRelativeTime,
} from '../lib/format';
import type {
  CaseDetailResponse,
  CaseRecord,
  FilterSummaryMeta,
  ManagementPingCategory,
  ManagementPingRecord,
  MovementTimelineItem,
  WorkActivityMonitorResponse,
  WorkActivityMonitorRow,
} from '../types/domain';

type QueueFilterKey =
  | 'ALL'
  | 'NEVER_CALLED'
  | 'FOLLOW_UP_DUE'
  | 'PTP'
  | 'RNR'
  | 'NON_CONTACTABLE'
  | 'ALL_3_UNREACHABLE'
  | 'MAIN_NC_REF_REACHABLE'
  | 'MAIN_NC_REF_PENDING'
  | 'MAIN_REACHABLE'
  | 'HOLD'
  | 'RELEASE';

interface TelecallingQueueRow extends CaseRecord {
  feedback_attempts_count: number;
  next_follow_up_at: string | null;
}

interface TelecallingQueueResponse {
  summary: {
    total_scoped: number;
    never_called: number;
    follow_up_due: number;
    ptp_count: number;
    rnr_or_non_contactable: number;
    hold_count: number;
    release_tagged: number;
    all_3_unreachable?: number;
    main_nc_ref_reachable?: number;
  };
  rows: TelecallingQueueRow[];
}

interface CaseFacets {
  buckets: string[];
  cities: string[];
  owners: Array<{ id: number; full_name: string; employee_code: string }>;
}

const PING_CATEGORY_LABELS: Array<{ value: ManagementPingCategory; label: string }> = [
  { value: 'NEED_GUIDANCE', label: 'Need Management Guidance' },
  { value: 'CUSTOMER_ESCALATION', label: 'Customer Escalation' },
  { value: 'DISPUTE_OR_SETTLEMENT', label: 'Dispute / Settlement Check' },
  { value: 'NUMBER_ISSUE', label: 'Contact Number / Trace Issue' },
  { value: 'OTHER', label: 'Other Attention Required' },
];

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

export function TelecallingPage() {
  const { user, authorizedClients, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const { setSummaryDock, clearSummaryDock } = useSummaryDock();
  const { options: fbOptions, reload: reloadFbOptions } = useFeedbackOptions();
  const isManagement = user?.role === 'MANAGEMENT';
  const [searchParams, setSearchParams] = useSearchParams();

  const feedbackFilter = (searchParams.get('feedback_filter')?.toUpperCase() || 'ALL') as QueueFilterKey;
  const clientParam =
    searchParams.get('client_id') ?? (selectedClientId !== 'ALL' ? String(selectedClientId) : '');
  const bucketParam = searchParams.get('bucket') ?? '';
  const cityParam = searchParams.get('city') ?? '';
  const ownerParam = searchParams.get('owner_id') ?? '';
  const stdFbParam = searchParams.get('standard_feedback') ?? '';
  const paymentStateParam = searchParams.get('payment_state') ?? '';
  const fbTodayParam = searchParams.get('feedback_today') ?? '';
  const sortKey = searchParams.get('sort') ?? 'priority';
  const sortOrder = (searchParams.get('order') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc';
  const qParam = searchParams.get('q') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = 25;
  const drawerCaseId = searchParams.get('drawerCaseId')
    ? Number(searchParams.get('drawerCaseId'))
    : null;
  const deepLinkedCaseId = searchParams.get('case_id') ? Number(searchParams.get('case_id')) : null;

  const [searchInput, setSearchInput] = useState(qParam);
  const [facets, setFacets] = useState<CaseFacets>({ buckets: [], cities: [], owners: [] });
  const [queueData, setQueueData] = useState<TelecallingQueueResponse | null>(null);
  const [filterSummary, setFilterSummary] = useState<FilterSummaryMeta | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPos, setTotalPos] = useState('0.00');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeCaseId, setActiveCaseId] = useState<number | null>(deepLinkedCaseId);
  const [activeDetail, setActiveDetail] = useState<CaseDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Queue multi-select + Transfer + Format modals
  const [selectedQueueIds, setSelectedQueueIds] = useState<number[]>([]);
  const [transferModalCases, setTransferModalCases] = useState<CaseRecord[] | null>(null);
  const [transferContextLabel, setTransferContextLabel] = useState<string | undefined>(undefined);
  const [formatModalOpen, setFormatModalOpen] = useState(false);

  // Employee Ping Management box
  const [pingOpen, setPingOpen] = useState(false);
  const [pingCategory, setPingCategory] = useState<ManagementPingCategory>('NEED_GUIDANCE');
  const [pingNote, setPingNote] = useState('');
  const [submittingPing, setSubmittingPing] = useState(false);

  // Management Live Monitor & Pings
  const [viewMode, setViewMode] = useState<'queue' | 'monitor'>('queue');
  const [monitorRows, setMonitorRows] = useState<WorkActivityMonitorRow[]>([]);
  const [openPings, setOpenPings] = useState<ManagementPingRecord[]>([]);
  const [movementTimeline, setMovementTimeline] = useState<MovementTimelineItem[]>([]);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [monitorTickMs, setMonitorTickMs] = useState(() => Date.now());
  const [resolvingPingId, setResolvingPingId] = useState<number | null>(null);
  const [pingResolutionNotes, setPingResolutionNotes] = useState<Record<number, string>>({});

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  useEffect(() => {
    if (deepLinkedCaseId) {
      setActiveCaseId(deepLinkedCaseId);
    }
  }, [deepLinkedCaseId]);

  useEffect(() => {
    setPingOpen(false);
    setPingNote('');
  }, [activeCaseId]);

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

  useEffect(() => {
    apiRequest<CaseFacets>('/cases/facets')
      .then((res) => setFacets(res.data))
      .catch(() => {});
  }, [selectedClientId]);

  const loadMonitor = useCallback(async () => {
    if (!isManagement) return;
    setMonitorLoading(true);
    try {
      const res = await apiRequest<WorkActivityMonitorResponse>('/work-mode/monitor');
      setMonitorRows(res.data.executives ?? []);
      setOpenPings(res.data.open_pings ?? []);
      setMovementTimeline(res.data.movement_timeline ?? []);
    } catch {
      // Non-fatal
    } finally {
      setMonitorLoading(false);
    }
  }, [isManagement]);

  useEffect(() => {
    if (!isManagement) return;
    if (viewMode === 'monitor') {
      void loadMonitor();
      const poll = window.setInterval(() => void loadMonitor(), 15000);
      const tick = window.setInterval(() => setMonitorTickMs(Date.now()), 1000);
      return () => {
        window.clearInterval(poll);
        window.clearInterval(tick);
      };
    } else {
      // Keep ping badge fresh
      void loadMonitor();
    }
  }, [isManagement, viewMode, loadMonitor]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('feedback_filter', feedbackFilter);
      if (clientParam) qs.set('client_id', clientParam);
      if (bucketParam) qs.set('bucket', bucketParam);
      if (cityParam) qs.set('city', cityParam);
      if (isManagement && ownerParam) qs.set('owner_id', ownerParam);
      if (stdFbParam) qs.set('standard_feedback', stdFbParam);
      if (paymentStateParam) qs.set('payment_state', paymentStateParam);
      if (fbTodayParam === '1') qs.set('feedback_today', '1');
      if (sortKey && sortKey !== 'priority') {
        qs.set('sort', sortKey);
        qs.set('order', sortOrder);
      }
      if (qParam) qs.set('q', qParam);
      qs.set('page', String(page));
      qs.set('per_page', String(perPage));

      const res = await apiRequest<TelecallingQueueResponse>(`/telecalling/queue?${qs.toString()}`);
      setQueueData(res.data);
      setTotal(res.meta?.total ?? res.data.rows.length);
      setTotalPos(res.meta?.total_pos ?? '0.00');
      setFilterSummary(res.meta?.filter_summary ?? null);

      const rows = res.data.rows;
      if (rows.length === 0 && !deepLinkedCaseId) {
        setActiveCaseId(null);
        setActiveDetail(null);
      } else if (!activeCaseId || (!deepLinkedCaseId && !rows.some((r) => r.id === activeCaseId))) {
        if (rows[0]) setActiveCaseId(rows[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load telecalling queue.');
    } finally {
      setLoading(false);
    }
  }, [
    feedbackFilter,
    clientParam,
    bucketParam,
    cityParam,
    isManagement,
    ownerParam,
    stdFbParam,
    paymentStateParam,
    fbTodayParam,
    sortKey,
    sortOrder,
    qParam,
    page,
    activeCaseId,
    deepLinkedCaseId,
  ]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const loadActiveDetail = useCallback(async (id: number | null) => {
    if (!id) {
      setActiveDetail(null);
      return;
    }
    setDetailLoading(true);
    try {
      const res = await apiRequest<CaseDetailResponse>(`/cases/${id}`);
      setActiveDetail(res.data);
    } catch {
      setActiveDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActiveDetail(activeCaseId);
  }, [activeCaseId, loadActiveDetail]);

  const rows = useMemo(() => queueData?.rows ?? [], [queueData]);
  const summary = queueData?.summary;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const hasFilters = Boolean(
    bucketParam ||
      cityParam ||
      ownerParam ||
      qParam ||
      stdFbParam ||
      paymentStateParam ||
      fbTodayParam ||
      feedbackFilter !== 'ALL'
  );

  const selectedQueueActiveCases = useMemo(
    () =>
      rows.filter(
        (r) =>
          selectedQueueIds.includes(r.id) &&
          r.case_status === 'ACTIVE' &&
          !r.is_locked &&
          r.settlement_status !== 'CONFIRMED_SETTLED'
      ),
    [rows, selectedQueueIds]
  );

  const pageActiveCases = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.case_status === 'ACTIVE' && !r.is_locked && r.settlement_status !== 'CONFIRMED_SETTLED'
      ),
    [rows]
  );

  const activeFilterLabels = useMemo(() => {
    const labels: string[] = [];
    if (feedbackFilter !== 'ALL') labels.push(`Queue: ${feedbackFilter.replace(/_/g, ' ')}`);
    if (bucketParam) labels.push(`Bucket: ${bucketParam}`);
    if (cityParam) labels.push(`City: ${cityParam}`);
    if (stdFbParam) labels.push(`Feedback: ${stdFbParam === 'NEVER_CALLED' ? 'Never Called' : stdFbParam}`);
    if (paymentStateParam) labels.push(`Pay: ${paymentStateParam}`);
    if (fbTodayParam === '1') labels.push('Worked Today');
    if (qParam) labels.push(`Search: ${qParam}`);
    return labels;
  }, [feedbackFilter, bucketParam, cityParam, stdFbParam, paymentStateParam, fbTodayParam, qParam]);

  useEffect(() => {
    if (viewMode !== 'queue' || !filterSummary) {
      clearSummaryDock();
      return;
    }
    const targetCases = selectedQueueActiveCases.length > 0 ? selectedQueueActiveCases : pageActiveCases;
    setSummaryDock({
      title: 'Calling Queue Summary',
      subtitle: `${formatCount(total)} matching accounts`,
      summary: filterSummary,
      activeFilterLabels,
      quickActions: !isManagement
        ? [
            {
              id: 'tc-transfer-btn',
              label:
                selectedQueueActiveCases.length > 0
                  ? `Transfer Selected (${selectedQueueActiveCases.length})`
                  : `Transfer Active (${pageActiveCases.length})`,
              variant: 'primary',
              disabled: targetCases.length === 0,
              onClick: () => {
                setTransferContextLabel(
                  selectedQueueActiveCases.length > 0
                    ? `${selectedQueueActiveCases.length} selected queue account(s)`
                    : `${pageActiveCases.length} active filtered account(s) on this page`
                );
                setTransferModalCases(targetCases);
              },
            },
          ]
        : undefined,
    });
  }, [
    viewMode,
    filterSummary,
    total,
    activeFilterLabels,
    isManagement,
    selectedQueueActiveCases,
    pageActiveCases,
    setSummaryDock,
    clearSummaryDock,
  ]);

  useEffect(() => () => clearSummaryDock(), [clearSummaryDock]);

  const followUpStrip = useMemo(() => {
    let overdue = 0;
    let today = 0;
    let upcoming = 0;
    for (const r of rows) {
      const m = getFollowUpScheduleMeta(r.next_follow_up_at);
      if (m.bucket === 'OVERDUE') overdue++;
      else if (m.bucket === 'TODAY') today++;
      else if (m.bucket === 'UPCOMING') upcoming++;
    }
    return { overdue, today, upcoming };
  }, [rows]);

  const handleFeedbackSaved = async (result: FeedbackSubmitResult) => {
    window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
    if (result.feedback.auto_release_status === 'OPENED') {
      notifyQueuesUpdated();
    }
    const currentIndex = rows.findIndex((r) => r.id === activeCaseId);
    const nextRow =
      result.saveAndNext && currentIndex >= 0 && currentIndex + 1 < rows.length
        ? rows[currentIndex + 1]
        : null;

    await loadQueue();
    if (nextRow) {
      setActiveCaseId(nextRow.id);
    } else if (activeCaseId) {
      await loadActiveDetail(activeCaseId);
    }
  };

  const handleSendPing = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDetail || !pingNote.trim()) return;
    setSubmittingPing(true);
    try {
      const res = await apiRequest<ManagementPingRecord>(
        `/cases/${activeDetail.case.id}/ping-management`,
        {
          method: 'POST',
          body: {
            category: pingCategory,
            note: pingNote.trim(),
          },
        }
      );
      pushToast({
        kind: 'success',
        title: 'Management alerted (Ping sent)',
        message: 'Ownership remains intact while Management reviews your ping.',
        requestId: res.requestId,
      });
      setPingNote('');
      setPingOpen(false);
      await loadActiveDetail(activeDetail.case.id);
      if (isManagement) void loadMonitor();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not send ping',
        message: err instanceof Error ? err.message : 'Unable to send Management ping.',
      });
    } finally {
      setSubmittingPing(false);
    }
  };

  const handleResolvePing = async (pingId: number, status: 'ACKNOWLEDGED' | 'RESOLVED') => {
    setResolvingPingId(pingId);
    try {
      const res = await apiRequest(`/management-pings/${pingId}/resolve`, {
        method: 'POST',
        body: {
          status,
          resolution_note: (pingResolutionNotes[pingId] ?? '').trim() || undefined,
        },
      });
      pushToast({
        kind: 'success',
        title: status === 'RESOLVED' ? 'Ping resolved' : 'Ping acknowledged',
        requestId: res.requestId,
      });
      setPingResolutionNotes((prev) => {
        const next = { ...prev };
        delete next[pingId];
        return next;
      });
      await loadMonitor();
      if (activeCaseId) void loadActiveDetail(activeCaseId);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Ping update failed',
        message: err instanceof Error ? err.message : 'Could not update ping status.',
      });
    } finally {
      setResolvingPingId(null);
    }
  };

  const resetFilters = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams({ page: '1' }), { replace: true });
  };

  const filterChips: Array<{ key: QueueFilterKey; label: string; count?: number }> = [
    { key: 'ALL', label: 'All Scoped', count: summary?.total_scoped },
    { key: 'NEVER_CALLED', label: 'Never Called', count: summary?.never_called },
    { key: 'FOLLOW_UP_DUE', label: 'Follow-Up Due', count: summary?.follow_up_due },
    { key: 'PTP', label: 'PTP Pipeline', count: summary?.ptp_count },
    { key: 'RNR', label: 'RNR' },
    { key: 'NON_CONTACTABLE', label: 'Non Contactable' },
    { key: 'ALL_3_UNREACHABLE', label: 'All 3 NC/No', count: summary?.all_3_unreachable },
    { key: 'MAIN_NC_REF_REACHABLE', label: 'REF Reachable Only', count: summary?.main_nc_ref_reachable },
    { key: 'HOLD', label: 'Hold', count: summary?.hold_count },
    { key: 'RELEASE', label: 'Release Tagged', count: summary?.release_tagged },
  ];

  const formatDurationCompact = (sec: number | null | undefined) => {
    if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
    const s = Math.max(0, Math.round(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${r}s`;
    return `${r}s`;
  };

  return (
    <div className="flex flex-col gap-5 pb-20 md:pb-0">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
            <PhoneCall className="w-5 h-5 text-[var(--brand-primary)]" aria-hidden="true" />
            Telecalling Queue &amp; Live Monitor
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Per-number Reveal &amp; Dial with inline slot feedback ·{' '}
            <strong className="text-[var(--text-primary)] tabular-nums">{formatCount(total)}</strong> matching accounts · POS{' '}
            <strong className="text-[var(--text-primary)] tabular-nums" title={formatINR(totalPos)}>
              {formatINRCompact(totalPos)}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManagement && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFormatModalOpen(true)}
                iconLeft={<Settings2 className="w-3.5 h-3.5" />}
              >
                Manage Format
              </Button>
              <div className="inline-flex rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('queue')}
                  className={`px-2.5 py-1.5 rounded-[5px] text-[12px] font-medium cursor-pointer flex items-center gap-1.5 ${
                    viewMode === 'queue'
                      ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <PhoneCall className="w-3.5 h-3.5" /> Call Queue
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('monitor')}
                  className={`px-2.5 py-1.5 rounded-[5px] text-[12px] font-medium cursor-pointer flex items-center gap-1.5 ${
                    viewMode === 'monitor'
                      ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" /> Live Monitor &amp; Pings
                  {openPings.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-[var(--status-danger-fg)] text-white text-[10px] font-semibold tabular-nums">
                      {openPings.length}
                    </span>
                  )}
                </button>
              </div>
            </>
          )}
          {!isManagement && pageActiveCases.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const target = selectedQueueActiveCases.length > 0 ? selectedQueueActiveCases : pageActiveCases;
                setTransferContextLabel(
                  selectedQueueActiveCases.length > 0
                    ? `${selectedQueueActiveCases.length} selected queue account(s)`
                    : `${pageActiveCases.length} active filtered account(s)`
                );
                setTransferModalCases(target);
              }}
              iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
            >
              {selectedQueueActiveCases.length > 0
                ? `Transfer Selected (${selectedQueueActiveCases.length})`
                : `Transfer Active (${pageActiveCases.length})`}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={viewMode === 'monitor' ? loadMonitor : loadQueue}
            loading={viewMode === 'monitor' ? monitorLoading : loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* MANAGEMENT LIVE MONITOR + PINGS + MOVEMENT AUDIT */}
      {isManagement && viewMode === 'monitor' && (
        <div className="flex flex-col gap-5">
          {/* Executive Live Activity Table */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Live Executive Presence, Active Case &amp; Call Timer (Today IST)
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  Shows exact currently open case, live dialed slot with ticking timer, work/break/idle breakdown, and work-adjusted call gaps.
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3.5 py-2.5">Executive</th>
                    <th className="px-3 py-2.5">State</th>
                    <th className="px-3 py-2.5">Active Open Case</th>
                    <th className="px-3 py-2.5">Live Dialed Call</th>
                    <th className="px-3 py-2.5 text-right">Work / Brk / Idle</th>
                    <th className="px-3 py-2.5 text-right">Revealed / FB</th>
                    <th className="px-3 py-2.5 text-right">Avg Call / Gap</th>
                    <th className="px-3.5 py-2.5">Last FB / Pings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {monitorRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-[var(--text-muted)]">
                        {monitorLoading ? 'Loading executive telemetry…' : 'No active employees found.'}
                      </td>
                    </tr>
                  ) : (
                    monitorRows.map((m) => {
                      const liveElapsed = m.active_call
                        ? Math.max(0, Math.floor((monitorTickMs - Date.parse(m.active_call.started_at)) / 1000))
                        : 0;
                      return (
                        <tr key={m.user_id} className="hover:bg-[var(--bg-subtle)]">
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-[var(--text-primary)]">{m.full_name}</div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                              {m.employee_code}
                              {m.city ? ` · ${m.city}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold ${
                                m.current_state === 'WORKING'
                                  ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)]'
                                  : m.current_state === 'ON_BREAK'
                                    ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                                    : 'bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-muted)]'
                              }`}
                            >
                              {m.current_state}
                            </span>
                            {m.current_reason && m.current_state !== 'WORKING' && (
                              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{m.current_reason}</div>
                            )}
                            {m.state_since && (
                              <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                                Since {formatRelativeTime(m.state_since)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            {m.active_case ? (
                              <button
                                type="button"
                                onClick={() => updateParams({ drawerCaseId: String(m.active_case!.case_id) }, false)}
                                className="text-left hover:underline cursor-pointer bg-transparent border-0 p-0"
                              >
                                <div className="font-mono text-[11.5px] font-semibold text-[var(--brand-primary)]">
                                  {m.active_case.agreement_id}
                                </div>
                                <div className="text-[12px] text-[var(--text-primary)] truncate max-w-[180px]">
                                  {m.active_case.customer_name}
                                </div>
                                <div className="text-[10.5px] text-[var(--text-muted)]">
                                  {m.active_case.city} · {m.active_case.bucket}
                                </div>
                              </button>
                            ) : (
                              <span className="text-[var(--text-muted)] text-[11.5px]">No case opened</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            {m.active_call ? (
                              <div className="inline-flex flex-col gap-0.5 px-2 py-1 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]">
                                <span className="text-[11px] font-semibold flex items-center gap-1">
                                  <Clock className="w-3 h-3 animate-pulse" aria-hidden="true" />
                                  Dialing {m.active_call.slot} ·{' '}
                                  <span className="font-mono tabular-nums">{formatDurationCompact(liveElapsed)}</span>
                                </span>
                                <span className="text-[10.5px] font-mono">{m.active_call.agreement_id}</span>
                              </div>
                            ) : (
                              <span className="text-[var(--text-muted)] text-[11.5px]">Idle / Between calls</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-[11.5px]">
                            <span className="text-[var(--status-ok-fg)] font-semibold">
                              {formatDurationCompact(m.working_seconds_today)}
                            </span>
                            {' / '}
                            <span className="text-[var(--status-warn-fg)]">
                              {formatDurationCompact(m.break_seconds_today)}
                            </span>
                            {' / '}
                            <span className="text-[var(--text-muted)]">
                              {formatDurationCompact(m.idle_seconds_today)}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                            {formatCount(m.calls_revealed_today)} / {formatCount(m.feedback_count_today)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatDurationCompact(m.avg_call_duration_seconds)} /{' '}
                            <strong>{formatDurationCompact(m.avg_feedback_gap_seconds)}</strong>
                          </td>
                          <td className="px-3.5 py-2.5 text-[11.5px] text-[var(--text-muted)] tabular-nums">
                            <div>{m.last_feedback_at ? formatRelativeTime(m.last_feedback_at) : 'No calls yet'}</div>
                            {(m.open_pings_count ?? 0) > 0 && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[10px] font-semibold">
                                {m.open_pings_count} open ping(s)
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Open Management Pings + Unified Movement Audit */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Open Management Pings Inbox */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Employee Attention Pings ({openPings.length})
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Alerts from executives without altering ownership
                </span>
              </div>
              <div className="p-3 flex flex-col gap-2.5 max-h-[420px] overflow-y-auto">
                {openPings.length === 0 ? (
                  <div className="p-6 text-center text-[12.5px] text-[var(--text-muted)]">
                    No open Management pings at the moment.
                  </div>
                ) : (
                  openPings.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-2 text-[12px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateParams({ drawerCaseId: String(p.case_id) }, false)}
                            className="font-mono font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer bg-transparent border-0 p-0"
                          >
                            {p.agreement_id}
                          </button>
                          <span className="px-1.5 py-0.5 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[10.5px] font-semibold">
                            {p.category.replace(/_/g, ' ')}
                          </span>
                          <StatusBadge status={p.status} />
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {formatRelativeTime(p.created_at)}
                        </span>
                      </div>
                      <div className="text-[var(--text-primary)]">{p.note}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        From <strong>{p.from_user_name}</strong> ({p.from_employee_code}) · {p.customer_name} ·{' '}
                        {p.city} · {p.bucket}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-default)]">
                        <input
                          value={pingResolutionNotes[p.id] ?? ''}
                          onChange={(e) =>
                            setPingResolutionNotes((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          placeholder="Optional guidance / resolution note…"
                          className="focus-ring flex-1 min-w-[160px] min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                        />
                        {p.status === 'OPEN' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={resolvingPingId === p.id}
                            onClick={() => void handleResolvePing(p.id, 'ACKNOWLEDGED')}
                          >
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="primary"
                          loading={resolvingPingId === p.id}
                          onClick={() => void handleResolvePing(p.id, 'RESOLVED')}
                          iconLeft={<CheckCircle2 className="w-3.5 h-3.5" />}
                        >
                          Resolve
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Unified Movement & Incident Timeline */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Zero-Loophole Case Movement &amp; Call Audit Log
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Chronological IST stream
                </span>
              </div>
              <div className="divide-y divide-[var(--border-default)] max-h-[420px] overflow-y-auto">
                {movementTimeline.length === 0 ? (
                  <div className="p-6 text-center text-[12.5px] text-[var(--text-muted)]">
                    No movement events recorded yet.
                  </div>
                ) : (
                  movementTimeline.map((ev) => (
                    <div key={ev.id} className="px-3.5 py-2.5 text-[12px] flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-default)] font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                            {ev.event_type}
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">{ev.actor_name}</span>
                          {ev.case_id && ev.agreement_id && (
                            <button
                              type="button"
                              onClick={() => updateParams({ drawerCaseId: String(ev.case_id) }, false)}
                              className="font-mono text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer bg-transparent border-0 p-0"
                            >
                              {ev.agreement_id}
                            </button>
                          )}
                        </div>
                        <div className="text-[var(--text-secondary)] mt-0.5">{ev.summary}</div>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatRelativeTime(ev.created_at)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {viewMode === 'queue' && (
        <>
          {/* Queue Bucket Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {filterChips.map((chip) => {
                const active = feedbackFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => updateParams({ feedback_filter: chip.key === 'ALL' ? null : chip.key })}
                    className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {chip.label}
                    {typeof chip.count === 'number' && (
                      <span className="ml-1.5 opacity-85 tabular-nums">({formatCount(chip.count)})</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] px-2 py-1 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
              <CalendarClock className="w-3.5 h-3.5 text-[var(--brand-primary)]" aria-hidden="true" />
              <span className="font-semibold text-[var(--status-danger-fg)] tabular-nums">
                {followUpStrip.overdue} Overdue
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="font-semibold text-[var(--status-warn-fg)] tabular-nums">
                {followUpStrip.today} Due Today
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-secondary)] tabular-nums">
                {followUpStrip.upcoming} Upcoming
              </span>
            </div>
          </div>

          {/* Filter & Sort Bar */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-col gap-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="lg:col-span-2 relative">
                <Search
                  className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  aria-label="Search telecalling queue"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search Agreement ID, customer, masked phone…"
                  className="focus-ring w-full min-h-[40px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>

              <select
                aria-label="Client filter"
                value={clientParam}
                onChange={(e) => updateParams({ client_id: e.target.value || null })}
                className="focus-ring min-h-[40px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Clients</option>
                {authorizedClients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Bucket filter"
                value={bucketParam}
                onChange={(e) => updateParams({ bucket: e.target.value || null })}
                className="focus-ring min-h-[40px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Buckets</option>
                {facets.buckets.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                aria-label="City filter"
                value={cityParam}
                onChange={(e) => updateParams({ city: e.target.value || null })}
                className="focus-ring min-h-[40px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Cities</option>
                {facets.cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                {isManagement && (
                  <select
                    aria-label="Executive filter"
                    value={ownerParam}
                    onChange={(e) => updateParams({ owner_id: e.target.value || null })}
                    className="focus-ring flex-1 min-h-[40px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">All Executives</option>
                    {facets.owners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.full_name}
                      </option>
                    ))}
                  </select>
                )}
                {hasFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    aria-label="Reset filters"
                    iconLeft={<Filter className="w-3.5 h-3.5" />}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <select
                aria-label="Filter by standard feedback"
                value={stdFbParam}
                onChange={(e) => updateParams({ standard_feedback: e.target.value || null })}
                className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Main Feedback</option>
                <option value="NEVER_CALLED">Never Called</option>
                {fbOptions.standard_feedback_options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by paid or unpaid"
                value={paymentStateParam}
                onChange={(e) => updateParams({ payment_state: e.target.value || null })}
                className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">Paid &amp; Unpaid (All)</option>
                <option value="UNPAID">Unpaid Cases Only</option>
                <option value="PAID">Paid / Settled Only</option>
              </select>

              <button
                type="button"
                onClick={() => updateParams({ feedback_today: fbTodayParam === '1' ? null : '1' })}
                className={`focus-ring min-h-[38px] px-3 py-1.5 rounded-[6px] border text-[12.5px] font-medium cursor-pointer transition-colors ${
                  fbTodayParam === '1'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)] font-semibold'
                    : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {fbTodayParam === '1' ? '✓ Worked Today (IST)' : 'Worked Today (IST)'}
              </button>

              <select
                aria-label="Sort call queue"
                value={sortKey === 'priority' ? 'priority:desc' : `${sortKey}:${sortOrder}`}
                onChange={(e) => {
                  const [k, o] = e.target.value.split(':');
                  updateParams({ sort: k === 'priority' ? null : k, order: k === 'priority' ? null : o }, false);
                }}
                className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="priority:desc">Sort: Calling Priority</option>
                <option value="last_standard_feedback:asc">Sort: Feedback Category (A–Z)</option>
                <option value="last_feedback_at:desc">Sort: Latest Feedback</option>
                <option value="paid_status:asc">Sort: Unpaid First</option>
                <option value="paid_status:desc">Sort: Paid First</option>
                <option value="principal_outstanding:desc">Sort: Highest POS</option>
              </select>
            </div>
          </div>

          <FilterSummaryNote
            summary={filterSummary}
            activeFilterLabels={activeFilterLabels}
            onSelectBucket={(b) => updateParams({ bucket: b === bucketParam ? null : b })}
            onSelectCity={(c) => updateParams({ city: c === cityParam ? null : c })}
          />

          {error && (
            <div className="p-4 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[13px]">
              {error}
            </div>
          )}

          {/* Split Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left Queue List */}
            <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col">
              <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-[12px]">
                <div className="flex items-center gap-2">
                  {!isManagement && pageActiveCases.length > 0 && (
                    <input
                      type="checkbox"
                      aria-label="Select all active accounts on page for transfer"
                      checked={
                        pageActiveCases.length > 0 &&
                        pageActiveCases.every((r) => selectedQueueIds.includes(r.id))
                      }
                      onChange={(e) =>
                        setSelectedQueueIds(
                          e.target.checked ? pageActiveCases.map((r) => r.id) : []
                        )
                      }
                    />
                  )}
                  <span className="font-semibold text-[var(--text-primary)]">
                    Call Queue ({formatCount(total)})
                  </span>
                </div>
                <span className="text-[var(--text-muted)] tabular-nums">
                  Page {page} of {totalPages}
                </span>
              </div>

              {loading ? (
                <div className="p-4 flex flex-col gap-2.5 animate-pulse">
                  <div className="h-16 rounded-[6px] bg-[var(--bg-subtle)]" />
                  <div className="h-16 rounded-[6px] bg-[var(--bg-subtle)]" />
                  <div className="h-16 rounded-[6px] bg-[var(--bg-subtle)]" />
                </div>
              ) : rows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--text-muted)]">
                  No accounts match this telecalling filter.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-default)] max-h-[680px] overflow-y-auto">
                  {rows.map((r) => {
                    const selected = r.id === activeCaseId;
                    const canTransferRow =
                      !isManagement &&
                      r.case_status === 'ACTIVE' &&
                      !r.is_locked &&
                      r.settlement_status !== 'CONFIRMED_SETTLED';
                    const isChecked = selectedQueueIds.includes(r.id);
                    return (
                      <div
                        key={r.id}
                        className={`flex items-start gap-2.5 px-3.5 py-3 transition-colors ${
                          selected ? 'bg-[var(--brand-tint)]/55' : 'hover:bg-[var(--bg-subtle)]/70'
                        }`}
                      >
                        {!isManagement && (
                          <input
                            type="checkbox"
                            disabled={!canTransferRow}
                            checked={isChecked}
                            aria-label={`Select ${r.agreement_id}`}
                            onChange={() =>
                              setSelectedQueueIds((prev) =>
                                isChecked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                              )
                            }
                            className="mt-1 cursor-pointer"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveCaseId(r.id)}
                          className="flex-1 min-w-0 text-left flex flex-col gap-1 cursor-pointer bg-transparent border-0 p-0"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[12px] font-semibold text-[var(--brand-primary)]">
                              {r.agreement_id}
                            </span>
                            <span className="font-semibold text-[12px] tabular-nums text-[var(--text-primary)]">
                              {formatINR(r.principal_outstanding)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[13px] text-[var(--text-primary)] truncate">
                              {r.customer_name}
                            </span>
                            <StatusBadge status={r.case_status} />
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {r.client_code} · {r.city} · {r.bucket} · {r.owner_name ?? 'Unassigned'}
                          </div>
                          {r.last_standard_feedback || r.last_ref1_standard_feedback || r.last_ref2_standard_feedback ? (
                            <div className="grid grid-cols-3 gap-1 text-[10px] mt-0.5">
                              <div className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate">
                                <span className="text-[var(--text-muted)] font-semibold">M: </span>
                                <span className={r.last_standard_feedback ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                                  {r.last_standard_feedback ?? '—'}
                                </span>
                              </div>
                              <div className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate">
                                <span className="text-[var(--text-muted)] font-semibold">R1: </span>
                                <span className={r.last_ref1_standard_feedback ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                                  {r.last_ref1_standard_feedback ?? '—'}
                                </span>
                              </div>
                              <div className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate">
                                <span className="text-[var(--text-muted)] font-semibold">R2: </span>
                                <span className={r.last_ref2_standard_feedback ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                                  {r.last_ref2_standard_feedback ?? '—'}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--status-warn-fg)]">
                              Never called · Main / REF 1 / REF 2 pending ({r.feedback_attempts_count} attempts)
                            </div>
                          )}
                          {r.next_follow_up_at &&
                            (() => {
                              const fu = getFollowUpScheduleMeta(r.next_follow_up_at);
                              const toneClass =
                                fu.bucket === 'OVERDUE'
                                  ? 'text-[var(--status-danger-fg)] font-semibold'
                                  : fu.bucket === 'TODAY'
                                    ? 'text-[var(--status-warn-fg)] font-semibold'
                                    : 'text-[var(--text-muted)]';
                              return (
                                <div className={`text-[11px] tabular-nums flex items-center justify-between gap-2 ${toneClass}`}>
                                  <span>{fu.label}</span>
                                  <span>{formatISTDateTime(r.next_follow_up_at)}</span>
                                </div>
                              );
                            })()}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="px-3 py-2.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => updateParams({ page: String(page - 1) }, false)}
                  iconLeft={<ChevronLeft className="w-3.5 h-3.5" />}
                >
                  Prev
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => updateParams({ page: String(page + 1) }, false)}
                  iconRight={<ChevronRight className="w-3.5 h-3.5" />}
                >
                  Next
                </Button>
              </div>
            </div>

            {/* Right Active Case Workspace */}
            <div className="lg:col-span-7 flex flex-col gap-4">
              {!activeCaseId ? (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-10 text-center text-[13px] text-[var(--text-muted)]">
                  Select an account from the call queue to dial and log feedback.
                </div>
              ) : detailLoading && !activeDetail ? (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-6 animate-pulse flex flex-col gap-3">
                  <div className="h-16 rounded bg-[var(--bg-subtle)]" />
                  <div className="h-44 rounded bg-[var(--bg-subtle)]" />
                </div>
              ) : activeDetail ? (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-4">
                  {/* Case Header Snapshot */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-default)]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[14px] font-semibold text-[var(--brand-primary)]">
                          {activeDetail.case.agreement_id}
                        </span>
                        <StatusBadge status={activeDetail.case.case_status} />
                        <StatusBadge status={activeDetail.case.settlement_status} />
                        {activeDetail.case.zero_credit_excluded && (
                          <span className="px-2 py-0.5 rounded bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[10.5px] font-semibold">
                            0-Credit Paid Audit
                          </span>
                        )}
                      </div>
                      <div className="text-[16px] font-semibold text-[var(--text-primary)] mt-1">
                        {activeDetail.case.customer_name}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)]">
                        {activeDetail.case.client_name} · {activeDetail.case.city} · {activeDetail.case.bucket} · Owner:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {activeDetail.case.owner_name ?? 'Unassigned'}
                        </strong>
                        {activeDetail.case.first_call_owner_name && (
                          <span> · First Caller: {activeDetail.case.first_call_owner_name}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isManagement &&
                        activeDetail.case.case_status === 'ACTIVE' &&
                        !activeDetail.case.is_locked &&
                        activeDetail.case.settlement_status !== 'CONFIRMED_SETTLED' && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setTransferContextLabel(
                                `${activeDetail.case.agreement_id} · ${activeDetail.case.customer_name}`
                              );
                              setTransferModalCases([activeDetail.case]);
                            }}
                            iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
                          >
                            Transfer
                          </Button>
                        )}
                      {!isManagement && (
                        <Button
                          type="button"
                          variant={pingOpen ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => setPingOpen((prev) => !prev)}
                          iconLeft={<Flag className="w-3.5 h-3.5" />}
                        >
                          Ping Management
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => updateParams({ drawerCaseId: String(activeDetail.case.id) }, false)}
                        iconRight={<ExternalLink className="w-3.5 h-3.5" />}
                      >
                        Open 360° Drawer
                      </Button>
                    </div>
                  </div>

                  {/* Employee Ping Management Inline Panel */}
                  {pingOpen && !isManagement && (
                    <form
                      onSubmit={handleSendPing}
                      className="p-3.5 rounded-[8px] border border-[var(--brand-primary)] bg-[var(--brand-tint)]/30 flex flex-col gap-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                          <BellRing className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                          Alert Management (Keeps Case Ownership with You)
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Does NOT transfer ownership
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          aria-label="Ping category"
                          value={pingCategory}
                          onChange={(e) => setPingCategory(e.target.value as ManagementPingCategory)}
                          className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                        >
                          {PING_CATEGORY_LABELS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <input
                          required
                          value={pingNote}
                          onChange={(e) => setPingNote(e.target.value)}
                          placeholder="Describe why Management needs to check this case…"
                          className="focus-ring sm:col-span-2 min-h-[38px] px-3 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" size="sm" onClick={() => setPingOpen(false)}>
                          Cancel
                        </Button>
                        <Button type="submit" variant="primary" size="sm" loading={submittingPing}>
                          Send Ping to Management
                        </Button>
                      </div>
                    </form>
                  )}

                  {/* Active Management Pings Banner on this Case */}
                  {(activeDetail.management_pings ?? []).length > 0 && (
                    <div className="p-2.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-1.5 text-[12px]">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Management Attention Pings ({activeDetail.management_pings?.length})
                      </div>
                      {(activeDetail.management_pings ?? []).slice(0, 3).map((p) => (
                        <div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[var(--text-primary)]">
                            <strong>{p.category.replace(/_/g, ' ')}:</strong> {p.note}
                            {p.resolution_note ? ` · Reply: ${p.resolution_note}` : ''}
                          </span>
                          <StatusBadge status={p.status} />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Loan Quick Numbers */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12px] p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
                    <div>
                      <span className="text-[var(--text-muted)] block">Principal Outstanding</span>
                      <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatINR(activeDetail.case.principal_outstanding)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">EMI Amount</span>
                      <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatINR(activeDetail.case.emi_amount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Approx. Foreclosure</span>
                      <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatINR(activeDetail.case.approximate_foreclosure_amount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Total Paid / EMI</span>
                      <span className="font-semibold tabular-nums text-[var(--brand-primary)]">
                        {activeDetail.emi_analytics
                          ? `${formatINR(activeDetail.emi_analytics.total_paid_amount)} · ${activeDetail.emi_analytics.total_emis} EMI`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Independent 3-Number Dialer + Inline Slot Feedback */}
                  <StructuredFeedbackForm
                    caseRecord={activeDetail.case}
                    allowSaveAndNext={rows.length > 1}
                    onContactsUpdated={(updated) => {
                      setActiveDetail((prev) => (prev ? { ...prev, case: updated } : prev));
                      void loadQueue();
                    }}
                    onSaved={handleFeedbackSaved}
                  />

                  {/* Recent Per-Slot Feedback History */}
                  <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-2">
                    <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                      Recent Call Feedback History ({activeDetail.feedback.length})
                    </div>
                    {activeDetail.feedback.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)] m-0">No telecalling dispositions logged yet.</p>
                    ) : (
                      <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
                        {activeDetail.feedback.map((f) => (
                          <div
                            key={f.id}
                            className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] flex flex-col gap-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)] flex flex-wrap items-center gap-1.5">
                                {f.dialed_slot && (
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--brand-tint)] text-[var(--brand-primary)] text-[10.5px] font-mono">
                                    {f.dialed_slot}
                                  </span>
                                )}
                                <span>
                                  {f.standard_feedback ?? f.contact_status}
                                  {f.non_contactable_reason ? ` · ${f.non_contactable_reason}` : ''}
                                  {f.availability ? ` · Avail: ${f.availability}` : ''}
                                  {f.feedback_type ? ` · Type: ${f.feedback_type}` : ''}
                                </span>
                              </span>
                              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                {formatISTDateTime(f.created_at)} ({formatRelativeTime(f.created_at)})
                              </span>
                            </div>
                            <div className="text-[var(--text-secondary)]">{f.detailed_feedback ?? f.remarks}</div>
                            {(f.call_duration_seconds !== null && f.call_duration_seconds !== undefined) ||
                            (f.feedback_gap_seconds !== null && f.feedback_gap_seconds !== undefined) ? (
                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                {f.call_duration_seconds !== null && f.call_duration_seconds !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium tabular-nums">
                                    Call: {formatDurationCompact(f.call_duration_seconds)}
                                  </span>
                                )}
                                {f.feedback_gap_seconds !== null && f.feedback_gap_seconds !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] font-medium tabular-nums">
                                    Work Gap: {formatDurationCompact(f.feedback_gap_seconds)}
                                  </span>
                                )}
                              </div>
                            ) : null}
                            {!f.dialed_slot && (f.ref1_standard_feedback || f.ref2_standard_feedback) && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-default)]">
                                <div>
                                  <strong className="text-[var(--text-secondary)]">REF 1:</strong>{' '}
                                  {f.ref1_standard_feedback
                                    ? `${f.ref1_availability ?? ''} · ${f.ref1_standard_feedback}${f.ref1_non_contactable_reason ? ` (${f.ref1_non_contactable_reason})` : ''} — ${f.ref1_detailed_feedback ?? ''}`
                                    : '—'}
                                </div>
                                <div>
                                  <strong className="text-[var(--text-secondary)]">REF 2:</strong>{' '}
                                  {f.ref2_standard_feedback
                                    ? `${f.ref2_availability ?? ''} · ${f.ref2_standard_feedback}${f.ref2_non_contactable_reason ? ` (${f.ref2_non_contactable_reason})` : ''} — ${f.ref2_detailed_feedback ?? ''}`
                                    : '—'}
                                </div>
                              </div>
                            )}
                            <div className="text-[11px] text-[var(--text-muted)]">
                              By {f.user_name} ({f.employee_code})
                              {f.next_follow_up_at ? ` · Follow-up: ${formatISTDateTime(f.next_follow_up_at)}` : ''}
                              {f.auto_release_request_id ? ` · Auto Release #${f.auto_release_request_id}` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}

      <CaseDrawer
        caseId={drawerCaseId}
        onClose={() => updateParams({ drawerCaseId: null }, false)}
        onUpdated={() => {
          void loadQueue();
          if (activeCaseId) void loadActiveDetail(activeCaseId);
        }}
      />

      <QuickTransferModal
        open={Boolean(transferModalCases)}
        onClose={() => {
          setTransferModalCases(null);
          setTransferContextLabel(undefined);
        }}
        cases={transferModalCases ?? []}
        contextLabel={transferContextLabel}
        onTransferred={async () => {
          setSelectedQueueIds([]);
          await loadQueue();
          if (activeCaseId) await loadActiveDetail(activeCaseId);
        }}
      />

      {isManagement && (
        <CustomFeedbackOptionsModal
          open={formatModalOpen}
          onClose={() => setFormatModalOpen(false)}
          onUpdated={() => {
            void reloadFbOptions();
          }}
        />
      )}
    </div>
  );
}
