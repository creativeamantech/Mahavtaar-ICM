import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  Phone,
  PhoneCall,
  RefreshCw,
  Search,
  Send,
  Users,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import {
  StructuredFeedbackForm,
  type FeedbackSubmitResult,
} from '../components/cases/StructuredFeedbackForm';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import {
  buildTelHref,
  buildWhatsAppHref,
  canSendWhatsAppReminder,
  getFollowUpScheduleMeta,
} from '../lib/contactActions';
import {
  formatCount,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  formatRelativeTime,
} from '../lib/format';
import type { CaseDetailResponse, CaseRecord, WorkActivityMonitorRow } from '../types/domain';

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

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

export function TelecallingPage() {
  const { user, authorizedClients, selectedClientId } = useAuth();
  const isManagement = user?.role === 'MANAGEMENT';
  const [searchParams, setSearchParams] = useSearchParams();

  const feedbackFilter = (searchParams.get('feedback_filter')?.toUpperCase() || 'ALL') as QueueFilterKey;
  const clientParam =
    searchParams.get('client_id') ?? (selectedClientId !== 'ALL' ? String(selectedClientId) : '');
  const bucketParam = searchParams.get('bucket') ?? '';
  const cityParam = searchParams.get('city') ?? '';
  const ownerParam = searchParams.get('owner_id') ?? '';
  const qParam = searchParams.get('q') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = 25;
  const drawerCaseId = searchParams.get('drawerCaseId')
    ? Number(searchParams.get('drawerCaseId'))
    : null;

  const [searchInput, setSearchInput] = useState(qParam);
  const [facets, setFacets] = useState<CaseFacets>({ buckets: [], cities: [], owners: [] });
  const [queueData, setQueueData] = useState<TelecallingQueueResponse | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPos, setTotalPos] = useState('0.00');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeCaseId, setActiveCaseId] = useState<number | null>(null);
  const [activeDetail, setActiveDetail] = useState<CaseDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Management Live Team Activity & Call/Feedback Gap Monitor + Reveal-to-Dial helper
  const [viewMode, setViewMode] = useState<'queue' | 'monitor'>('queue');
  const [monitorRows, setMonitorRows] = useState<WorkActivityMonitorRow[]>([]);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [revealedHeaderPhone, setRevealedHeaderPhone] = useState<string | null>(null);
  const [revealingHeader, setRevealingHeader] = useState(false);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  useEffect(() => {
    setRevealedHeaderPhone(null);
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
      const res = await apiRequest<{ executives: WorkActivityMonitorRow[] }>('/work-mode/monitor');
      setMonitorRows(res.data.executives ?? []);
    } catch {
      // Non-fatal
    } finally {
      setMonitorLoading(false);
    }
  }, [isManagement]);

  useEffect(() => {
    if (isManagement && viewMode === 'monitor') {
      void loadMonitor();
      const t = window.setInterval(() => void loadMonitor(), 20000);
      return () => window.clearInterval(t);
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
      if (qParam) qs.set('q', qParam);
      qs.set('page', String(page));
      qs.set('per_page', String(perPage));

      const res = await apiRequest<TelecallingQueueResponse>(`/telecalling/queue?${qs.toString()}`);
      setQueueData(res.data);
      setTotal(res.meta?.total ?? res.data.rows.length);
      setTotalPos(res.meta?.total_pos ?? '0.00');

      const rows = res.data.rows;
      if (rows.length === 0) {
        setActiveCaseId(null);
        setActiveDetail(null);
      } else if (!activeCaseId || !rows.some((r) => r.id === activeCaseId)) {
        setActiveCaseId(rows[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load telecalling queue.');
    } finally {
      setLoading(false);
    }
  }, [feedbackFilter, clientParam, bucketParam, cityParam, isManagement, ownerParam, qParam, page, activeCaseId]);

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
  const hasFilters = Boolean(bucketParam || cityParam || ownerParam || qParam || feedbackFilter !== 'ALL');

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
            Telecalling Queue &amp; Activity Monitor
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Reveal-to-Dial call timing, 3-contact calling workspace &amp; live working/break/idle gap tracking ·{' '}
            <strong className="text-[var(--text-primary)] tabular-nums">{formatCount(total)}</strong> matching accounts · POS{' '}
            <strong className="text-[var(--text-primary)] tabular-nums" title={formatINR(totalPos)}>
              {formatINRCompact(totalPos)}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManagement && (
            <div className="inline-flex rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('queue')}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer flex items-center gap-1.5 ${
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
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'monitor'
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Users className="w-3.5 h-3.5" /> Live Team Activity &amp; Call Gaps
              </button>
            </div>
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

      {/* MANAGEMENT LIVE EXECUTIVE WORK & CALL GAP MONITOR */}
      {isManagement && viewMode === 'monitor' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                Live Executive Calling, Break &amp; Idle Monitor (Today IST)
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                Tracks Reveal-to-Dial calls, active working duration, scheduled breaks, auto-idle inactivity, and work-adjusted inter-feedback call gaps.
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-3.5 py-2.5">Executive</th>
                  <th className="px-3 py-2.5">Current State</th>
                  <th className="px-3 py-2.5">State Since</th>
                  <th className="px-3 py-2.5 text-right">Working</th>
                  <th className="px-3 py-2.5 text-right">Break</th>
                  <th className="px-3 py-2.5 text-right">Idle</th>
                  <th className="px-3 py-2.5 text-right">Revealed / FB</th>
                  <th className="px-3 py-2.5 text-right">Avg Call / Work Gap</th>
                  <th className="px-3.5 py-2.5">Last Feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {monitorRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-[var(--text-muted)]">
                      {monitorLoading ? 'Loading executive telemetry…' : 'No active employees found.'}
                    </td>
                  </tr>
                ) : (
                  monitorRows.map((m) => (
                    <tr key={m.user_id} className="hover:bg-[var(--bg-subtle)]">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-[var(--text-primary)]">{m.full_name}</div>
                        <div className="text-[11px] font-mono text-[var(--text-muted)]">{m.employee_code}</div>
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
                      </td>
                      <td className="px-3 py-2.5 text-[11.5px] text-[var(--text-secondary)] tabular-nums">
                        {m.state_since ? formatRelativeTime(m.state_since) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--status-ok-fg)] font-medium">
                        {formatDurationCompact(m.working_seconds_today)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--status-warn-fg)]">
                        {formatDurationCompact(m.break_seconds_today)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-muted)]">
                        {formatDurationCompact(m.idle_seconds_today)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                        {formatCount(m.calls_revealed_today)} / {formatCount(m.feedback_count_today)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatDurationCompact(m.avg_call_duration_seconds)} /{' '}
                        <strong>{formatDurationCompact(m.avg_feedback_gap_seconds)}</strong>
                      </td>
                      <td className="px-3.5 py-2.5 text-[11.5px] text-[var(--text-muted)] tabular-nums">
                        {m.last_feedback_at ? formatRelativeTime(m.last_feedback_at) : 'No calls yet'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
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

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="lg:col-span-2 relative">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            aria-label="Search telecalling queue"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search Agreement ID, customer, Main/REF mobile…"
            className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>

        <select
          aria-label="Client filter"
          value={clientParam}
          onChange={(e) => updateParams({ client_id: e.target.value || null })}
          className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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
          aria-label="City filter"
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

        <div className="flex items-center gap-2">
          {isManagement && (
            <select
              aria-label="Executive filter"
              value={ownerParam}
              onChange={(e) => updateParams({ owner_id: e.target.value || null })}
              className="focus-ring flex-1 min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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

      {error && (
        <div className="p-4 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[13px]">
          {error}
        </div>
      )}

      {/* Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Queue List */}
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between text-[12px]">
            <span className="font-semibold text-[var(--text-primary)]">
              Call Queue ({formatCount(total)})
            </span>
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
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setActiveCaseId(r.id)}
                    className={`w-full text-left px-4 py-3 flex flex-col gap-1 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--brand-tint)]/55'
                        : 'hover:bg-[var(--bg-subtle)]/70'
                    }`}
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
                    {r.last_standard_feedback || r.last_feedback_at ? (
                      <div className="flex flex-col gap-1 mt-0.5">
                        <div className="flex items-center justify-between gap-1.5 text-[10px]">
                          {r.reachability_combo === 'ALL_3_UNREACHABLE' ? (
                            <span
                              style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)' }}
                              className="px-1.5 py-0.5 rounded-[4px] font-semibold"
                            >
                              ALL 3 NC/NO
                            </span>
                          ) : r.reachability_combo === 'MAIN_NC_REF_REACHABLE' ? (
                            <span
                              style={{ backgroundColor: 'var(--status-warn-bg)', color: 'var(--status-warn-fg)' }}
                              className="px-1.5 py-0.5 rounded-[4px] font-semibold"
                            >
                              MAIN NC · REF OK
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)] font-medium">
                              {r.reachability_combo === 'MAIN_NC_REF_PENDING' ? 'MAIN NC · REF ?' : 'MAIN OK'}
                            </span>
                          )}
                          <span className="text-[var(--text-muted)] truncate">
                            {r.last_feedback_type ?? ''}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[10px]">
                          <div className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-default)] truncate">
                            <span className="text-[var(--text-muted)] font-semibold">M: </span>
                            <span className="text-[var(--text-primary)]">{r.last_standard_feedback ?? 'Called'}</span>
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
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--status-warn-fg)]">
                        Never called · Main / REF 1 / REF 2 pending ({r.feedback_attempts_count} attempts)
                      </div>
                    )}
                    {r.next_follow_up_at && (() => {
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
              Select an account from the call queue to log 3-contact feedback.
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
                  </div>
                  <div className="text-[16px] font-semibold text-[var(--text-primary)] mt-1">
                    {activeDetail.case.customer_name}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)]">
                    {activeDetail.case.client_name} · {activeDetail.case.city} · {activeDetail.case.bucket} · Owner:{' '}
                    {activeDetail.case.owner_name ?? 'Unassigned'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const activeMobile = revealedHeaderPhone ?? activeDetail.case.mobile_number;
                    const isMasked = Boolean(activeMobile && (activeMobile.includes('X') || activeMobile.includes('*')));
                    const tel = isMasked ? null : buildTelHref(activeMobile);
                    const waCase = { ...activeDetail.case, mobile_number: activeMobile };
                    const wa = isMasked ? null : buildWhatsAppHref(waCase);
                    const waCheck = canSendWhatsAppReminder(waCase);
                    return (
                      <>
                        {isMasked ? (
                          <button
                            type="button"
                            disabled={revealingHeader}
                            onClick={async () => {
                              setRevealingHeader(true);
                              try {
                                const res = await apiRequest<{ phone_number: string }>(
                                  `/cases/${activeDetail.case.id}/reveal-phone`,
                                  { method: 'POST', body: { slot: 'MAIN' } }
                                );
                                setRevealedHeaderPhone(res.data.phone_number);
                                window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
                              } finally {
                                setRevealingHeader(false);
                              }
                            }}
                            className="focus-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-medium cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            {revealingHeader ? 'Revealing…' : 'Reveal & Dial'}
                          </button>
                        ) : (
                          <>
                            {tel && (
                              <a
                                href={tel}
                                className="focus-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                              >
                                <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
                              </a>
                            )}
                            {wa ? (
                              <a
                                href={wa}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open pre-filled WhatsApp payment reminder"
                                className="focus-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                              >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp
                              </a>
                            ) : (
                              <span
                                title={waCheck.reason ?? 'WhatsApp unavailable'}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[12px] text-[var(--text-muted)] opacity-60 cursor-not-allowed"
                              >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" /> WA Off
                              </span>
                            )}
                          </>
                        )}
                      </>
                    );
                  })()}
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

              {/* Side-by-Side 3-Number Reachability Snapshot */}
              <div className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    3-Number Current Status (Main | REF 1 | REF 2)
                  </span>
                  {activeDetail.case.reachability_combo && (
                    <span
                      style={
                        activeDetail.case.reachability_combo === 'ALL_3_UNREACHABLE'
                          ? { backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)' }
                          : activeDetail.case.reachability_combo === 'MAIN_NC_REF_REACHABLE'
                            ? { backgroundColor: 'var(--status-warn-bg)', color: 'var(--status-warn-fg)' }
                            : activeDetail.case.reachability_combo === 'MAIN_REACHABLE'
                              ? { backgroundColor: 'var(--status-ok-bg)', color: 'var(--status-ok-fg)' }
                              : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }
                      }
                      className="px-2 py-0.5 rounded-[4px] text-[10px] font-semibold"
                    >
                      {activeDetail.case.reachability_combo === 'ALL_3_UNREACHABLE'
                        ? 'ALL 3 UNREACHABLE (NC/NO)'
                        : activeDetail.case.reachability_combo === 'MAIN_NC_REF_REACHABLE'
                          ? 'MAIN NC · REF REACHABLE'
                          : activeDetail.case.reachability_combo === 'MAIN_NC_REF_PENDING'
                            ? 'MAIN NC · REF PENDING'
                            : activeDetail.case.reachability_combo === 'MAIN_REACHABLE'
                              ? 'MAIN CONTACTABLE'
                              : 'NEVER CALLED'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="p-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--text-muted)]">MAIN</span>
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        {activeDetail.case.mobile_number}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--text-primary)] mt-1">
                      {activeDetail.case.last_standard_feedback
                        ? `${activeDetail.case.last_availability ?? '—'} · ${activeDetail.case.last_standard_feedback}`
                        : 'Never Called'}
                    </div>
                    {activeDetail.case.last_non_contactable_reason && (
                      <div className="text-[10px] text-[var(--status-danger-fg)] mt-0.5">
                        {activeDetail.case.last_non_contactable_reason}
                      </div>
                    )}
                  </div>

                  <div className="p-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--text-muted)]">REF 1</span>
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        {activeDetail.case.ref1_mobile ?? 'No mobile'}
                      </span>
                    </div>
                    <div
                      className={`font-semibold mt-1 ${
                        activeDetail.case.last_ref1_standard_feedback
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {activeDetail.case.last_ref1_standard_feedback
                        ? `${activeDetail.case.last_ref1_availability ?? '—'} · ${activeDetail.case.last_ref1_standard_feedback}`
                        : 'Not Logged'}
                    </div>
                    {activeDetail.case.last_ref1_non_contactable_reason && (
                      <div className="text-[10px] text-[var(--status-danger-fg)] mt-0.5">
                        {activeDetail.case.last_ref1_non_contactable_reason}
                      </div>
                    )}
                  </div>

                  <div className="p-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--text-muted)]">REF 2</span>
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        {activeDetail.case.ref2_mobile ?? 'No mobile'}
                      </span>
                    </div>
                    <div
                      className={`font-semibold mt-1 ${
                        activeDetail.case.last_ref2_standard_feedback
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {activeDetail.case.last_ref2_standard_feedback
                        ? `${activeDetail.case.last_ref2_availability ?? '—'} · ${activeDetail.case.last_ref2_standard_feedback}`
                        : 'Not Logged'}
                    </div>
                    {activeDetail.case.last_ref2_non_contactable_reason && (
                      <div className="text-[10px] text-[var(--status-danger-fg)] mt-0.5">
                        {activeDetail.case.last_ref2_non_contactable_reason}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Reusable 3-Contact Directory & Disposition Form */}
              <StructuredFeedbackForm
                caseRecord={activeDetail.case}
                allowSaveAndNext={rows.length > 1}
                onContactsUpdated={(updated) => {
                  setActiveDetail((prev) => (prev ? { ...prev, case: updated } : prev));
                  void loadQueue();
                }}
                onSaved={handleFeedbackSaved}
              />

              {/* Recent 3-Contact Feedback History */}
              <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-2">
                <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                  Recent Feedback History ({activeDetail.feedback.length})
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
                          <span className="font-semibold text-[var(--text-primary)]">
                            {f.standard_feedback ?? f.contact_status}
                            {f.non_contactable_reason ? ` · ${f.non_contactable_reason}` : ''}
                            {f.availability ? ` · Avail: ${f.availability}` : ''}
                            {f.feedback_type ? ` · Type: ${f.feedback_type}` : ''}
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
                        {(f.ref1_standard_feedback || f.ref2_standard_feedback) && (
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
    </div>
  );
}
