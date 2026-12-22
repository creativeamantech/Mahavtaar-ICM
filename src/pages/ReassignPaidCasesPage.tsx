import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileClock,
  RefreshCw,
  Search,
  ShieldCheck,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import {
  ApiRequestError,
  apiRequest,
  downloadAuthenticatedFile,
  generateIdempotencyKey,
} from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  ApiMeta,
  PaidCaseReassignmentRecord,
  ReassignPaidEligibleCaseRecord,
  ReassignPaidPreviewResponse,
  UserRecord,
} from '../types/domain';

type ReassignTab = 'eligible' | 'history';

interface HistoryApiMeta extends ApiMeta {
  post_reassignment_dac_total?: string;
}

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

export function ReassignPaidCasesPage() {
  const { user, authorizedClients, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  const tabParam = (searchParams.get('tab') as ReassignTab | null) ?? 'eligible';
  const activeTab: ReassignTab = tabParam === 'history' ? 'history' : 'eligible';
  const preselectCaseIdParam = searchParams.get('caseId')
    ? Number(searchParams.get('caseId'))
    : null;

  // Shared filters & reference data
  const [execs, setExecs] = useState<UserRecord[]>([]);
  const [cities, setCities] = useState<string[]>([]);
  const [buckets, setBuckets] = useState<string[]>([]);
  const [clientFilter, setClientFilter] = useState<string>(() =>
    selectedClientId !== 'ALL' ? String(selectedClientId) : ''
  );
  const [cityFilter, setCityFilter] = useState('');
  const [bucketFilter, setBucketFilter] = useState('');
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');

  // Eligible cases state
  const [eligibleRows, setEligibleRows] = useState<ReassignPaidEligibleCaseRecord[]>([]);
  const [eligibleTotal, setEligibleTotal] = useState(0);
  const [eligiblePosTotal, setEligiblePosTotal] = useState('0.00');
  const [eligiblePage, setEligiblePage] = useState(1);
  const [eligibleLoading, setEligibleLoading] = useState(true);
  const [eligibleError, setEligibleError] = useState<string | null>(null);
  const [selectedCaseIds, setSelectedCaseIds] = useState<Array<string | number>>([]);

  // Reassignment workflow form & preview
  const [targetExecId, setTargetExecId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ReassignPaidPreviewResponse | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // History state
  const [historyRows, setHistoryRows] = useState<PaidCaseReassignmentRecord[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPostDacTotal, setHistoryPostDacTotal] = useState('0.00');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [prevExecFilter, setPrevExecFilter] = useState('');
  const [newExecFilter, setNewExecFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exportingCsv, setExportingCsv] = useState(false);

  // Explicit Settled Case Reopening dialog
  const [reopenCase, setReopenCase] = useState<ReassignPaidEligibleCaseRecord | null>(null);
  const [reopenReason, setReopenReason] = useState('');

  // Case inspection drawer
  const [inspectCaseId, setInspectCaseId] = useState<number | null>(null);

  useEffect(() => {
    if (selectedClientId !== 'ALL') {
      setClientFilter(String(selectedClientId));
    }
  }, [selectedClientId]);

  useEffect(() => {
    if (preselectCaseIdParam && !Number.isNaN(preselectCaseIdParam)) {
      setSelectedCaseIds((prev) =>
        prev.includes(preselectCaseIdParam) ? prev : [...prev, preselectCaseIdParam]
      );
    }
  }, [preselectCaseIdParam]);

  // Load executives and facets
  useEffect(() => {
    if (!isManagement) return;
    apiRequest<UserRecord[]>('/users?role=EMPLOYEE&status=ACTIVE&per_page=200')
      .then((res) => setExecs(res.data))
      .catch(() => {});
    apiRequest<{ buckets: string[]; cities: string[] }>('/cases/facets')
      .then((res) => {
        setBuckets(res.data.buckets ?? []);
        setCities(res.data.cities ?? []);
      })
      .catch(() => {});
  }, [isManagement]);

  const loadEligible = useCallback(async () => {
    if (!isManagement) return;
    setEligibleLoading(true);
    setEligibleError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(eligiblePage));
      qs.set('per_page', '25');
      if (clientFilter) qs.set('client_id', clientFilter);
      if (cityFilter) qs.set('city', cityFilter);
      if (bucketFilter) qs.set('bucket', bucketFilter);
      if (searchInput.trim()) qs.set('q', searchInput.trim());

      const res = await apiRequest<ReassignPaidEligibleCaseRecord[]>(
        `/reassign-paid-cases/eligible?${qs.toString()}`
      );
      setEligibleRows(res.data);
      setEligibleTotal(res.meta?.total ?? res.data.length);
      setEligiblePosTotal(res.meta?.total_pos ?? '0.00');
    } catch (err) {
      setEligibleError(
        err instanceof ApiRequestError ? err.message : 'Unable to load eligible Paid cases.'
      );
    } finally {
      setEligibleLoading(false);
    }
  }, [isManagement, eligiblePage, clientFilter, cityFilter, bucketFilter, searchInput]);

  const loadHistory = useCallback(async () => {
    if (!isManagement) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(historyPage));
      qs.set('per_page', '25');
      if (clientFilter) qs.set('client_id', clientFilter);
      if (prevExecFilter) qs.set('previous_executive_id', prevExecFilter);
      if (newExecFilter) qs.set('new_executive_id', newExecFilter);
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (searchInput.trim()) qs.set('q', searchInput.trim());

      const res = await apiRequest<PaidCaseReassignmentRecord[]>(
        `/reassign-paid-cases/history?${qs.toString()}`
      );
      const meta = res.meta as HistoryApiMeta | undefined;
      setHistoryRows(res.data);
      setHistoryTotal(meta?.total ?? res.data.length);
      setHistoryPostDacTotal(meta?.post_reassignment_dac_total ?? '0.00');
    } catch (err) {
      setHistoryError(
        err instanceof ApiRequestError ? err.message : 'Unable to load reassignment history.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [
    isManagement,
    historyPage,
    clientFilter,
    prevExecFilter,
    newExecFilter,
    dateFrom,
    dateTo,
    searchInput,
  ]);

  useEffect(() => {
    loadEligible();
  }, [loadEligible]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const refreshAll = useCallback(() => {
    loadEligible();
    loadHistory();
  }, [loadEligible, loadHistory]);

  const selectedCasesList = useMemo(
    () => eligibleRows.filter((r) => selectedCaseIds.includes(r.case_id)),
    [eligibleRows, selectedCaseIds]
  );

  // Filter executive dropdown by authorized client scope of selected cases if known
  const eligibleTargetExecs = useMemo(() => {
    if (selectedCasesList.length === 0) return execs;
    const requiredClientIds = Array.from(new Set(selectedCasesList.map((c) => c.client_id)));
    return execs.filter((u) => {
      const clientIds = (u.authorized_clients ?? []).map((cl) => cl.id);
      if (clientIds.length === 0) return true;
      return requiredClientIds.every((cid) => clientIds.includes(cid));
    });
  }, [execs, selectedCasesList]);

  if (!isManagement) {
    return <Navigate to="/employee" replace />;
  }

  const handleSetTab = (tab: ReassignTab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  const handlePreviewReassignment = async () => {
    if (selectedCaseIds.length === 0) {
      pushToast({ kind: 'error', title: 'Select at least one eligible Paid case first.' });
      return;
    }
    if (!targetExecId) {
      pushToast({ kind: 'error', title: 'Select a target executive.' });
      return;
    }
    if (reassignReason.trim().length < 5) {
      pushToast({
        kind: 'error',
        title: 'Enter a reassignment reason (minimum 5 characters).',
      });
      return;
    }

    setPreviewLoading(true);
    try {
      const res = await apiRequest<ReassignPaidPreviewResponse>('/reassign-paid-cases/preview', {
        method: 'POST',
        body: {
          case_ids: selectedCaseIds.map(Number),
          target_executive_id: Number(targetExecId),
          reason: reassignReason.trim(),
        },
      });
      setPreviewData(res.data);
      setPreviewOpen(true);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Preview failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleCommitReassignment = async () => {
    if (!previewData) return;
    const res = await apiRequest<{
      reassigned_count: number;
      target_executive_name: string;
    }>('/reassign-paid-cases/commit', {
      method: 'POST',
      body: {
        case_ids: previewData.items.map((i) => i.case_id),
        target_executive_id: previewData.target_executive.id,
        reason: previewData.reason,
      },
      idempotencyKey: generateIdempotencyKey(),
    });
    pushToast({
      kind: 'success',
      title: `${formatCount(res.data.reassigned_count)} Paid case(s) reassigned to ${res.data.target_executive_name}`,
      message: 'Historical payments and settlement status remain unchanged.',
      requestId: res.requestId,
    });
    setPreviewOpen(false);
    setPreviewData(null);
    setSelectedCaseIds([]);
    setReassignReason('');
    setTargetExecId('');
    notifyQueuesUpdated();
    refreshAll();
  };

  const handleConfirmReopenSettled = async () => {
    if (!reopenCase) return;
    if (reopenReason.trim().length < 5) {
      pushToast({
        kind: 'error',
        title: 'Reopening reason must be at least 5 characters.',
      });
      return;
    }
    const res = await apiRequest(`/cases/${reopenCase.case_id}/reopen-settled`, {
      method: 'POST',
      body: { reason: reopenReason.trim() },
      idempotencyKey: generateIdempotencyKey(),
    });
    pushToast({
      kind: 'success',
      title: `Case ${reopenCase.agreement_id} explicitly reopened`,
      message: 'Settlement record deactivated and case unlocked for regular collection.',
      requestId: res.requestId,
    });
    setReopenCase(null);
    setReopenReason('');
    setSelectedCaseIds((prev) => prev.filter((id) => id !== reopenCase.case_id));
    notifyQueuesUpdated();
    refreshAll();
  };

  const handleExportHistory = async () => {
    setExportingCsv(true);
    try {
      const qs = new URLSearchParams();
      if (clientFilter) qs.set('client_id', clientFilter);
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (searchInput.trim()) qs.set('q', searchInput.trim());
      await downloadAuthenticatedFile(
        `/reassign-paid-cases/history/export?${qs.toString()}`,
        'paid_case_reassignment_history.csv'
      );
      pushToast({ kind: 'success', title: 'Reassignment History CSV exported' });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Export failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setExportingCsv(false);
    }
  };

  const eligibleColumns: DataTableColumn<ReassignPaidEligibleCaseRecord>[] = [
    {
      key: 'agreement',
      header: 'Agreement / Customer',
      hideable: false,
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[12px] font-semibold text-[var(--brand-primary)]">
              {r.agreement_id}
            </span>
            {r.reassignment_count > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--brand-tint)] text-[var(--brand-primary)] tabular-nums">
                {r.reassignment_count}x Reassigned
              </span>
            )}
          </div>
          <div className="text-[12px] font-medium text-[var(--text-primary)] truncate max-w-[200px]">
            {r.customer_name}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {r.client_code} · {r.city} · {r.bucket}
          </div>
        </div>
      ),
    },
    {
      key: 'pos',
      header: 'Unique POS',
      align: 'right',
      render: (r) => (
        <div className="tabular-nums">
          <div className="font-semibold text-[var(--text-primary)]">
            {formatINR(r.principal_outstanding)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            FC: {formatINRCompact(r.approximate_foreclosure_amount)}
          </div>
        </div>
      ),
    },
    {
      key: 'settlement',
      header: 'Settlement Status',
      render: (r) => (
        <div className="flex flex-col gap-1 items-start">
          <StatusBadge status={r.settlement_status} />
          {r.settled_at && (
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatISTDateTime(r.settled_at)}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'owners',
      header: 'Previous / Current Executive',
      render: (r) => (
        <div className="text-[12px]">
          <div className="text-[var(--text-primary)] font-medium">
            {r.current_owner_name
              ? `${r.current_owner_name} (${r.current_owner_code})`
              : 'No active owner'}
          </div>
          {r.previous_executive_name &&
            r.previous_executive_id !== r.current_owner_id && (
              <div className="text-[11px] text-[var(--text-muted)]">
                Prev: {r.previous_executive_name} ({r.previous_executive_code})
              </div>
            )}
        </div>
      ),
    },
    {
      key: 'channels',
      header: 'Historical Channels (Immutable)',
      render: (r) => (
        <div className="flex flex-col gap-0.5 text-[11px] tabular-nums">
          <span style={{ color: 'var(--pay-dac)' }} className="font-medium">
            DAC: {formatINRCompact(r.paid_dac)}
          </span>
          <span style={{ color: 'var(--pay-ecs)' }}>
            ECS: {formatINRCompact(r.paid_ecs)}
          </span>
          <span style={{ color: 'var(--pay-special)' }}>
            SPL: {formatINRCompact(r.paid_special)}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div
          className="flex items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setInspectCaseId(r.case_id)}
          >
            Inspect
          </Button>
          {r.settlement_status === 'CONFIRMED_SETTLED' && (
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<Unlock className="w-3.5 h-3.5" />}
              onClick={() => {
                setReopenCase(r);
                setReopenReason('');
              }}
            >
              Reopen
            </Button>
          )}
        </div>
      ),
    },
  ];

  const historyColumns: DataTableColumn<PaidCaseReassignmentRecord>[] = [
    {
      key: 'reassignment_code',
      header: 'Reassignment ID',
      hideable: false,
      render: (r) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--brand-primary)] whitespace-nowrap">
          {r.reassignment_code}
        </span>
      ),
    },
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => (
        <div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setInspectCaseId(r.case_id);
            }}
            className="focus-ring font-mono text-[12px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer bg-transparent border-0 p-0"
          >
            {r.agreement_id}
          </button>
          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[160px]">
            {r.customer_name} · {r.client_code}
          </div>
        </div>
      ),
    },
    {
      key: 'previous_executive',
      header: 'Previous Executive',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)]">
          {r.previous_executive_name
            ? `${r.previous_executive_name} (${r.previous_executive_code})`
            : 'None (Unassigned)'}
        </span>
      ),
    },
    {
      key: 'new_executive',
      header: 'New Executive',
      render: (r) => (
        <span className="text-[12px] font-medium text-[var(--text-primary)]">
          {r.new_executive_name} ({r.new_executive_code})
        </span>
      ),
    },
    {
      key: 'reassigned_by',
      header: 'Reassigned By',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)]">
          {r.reassigned_by_name} ({r.reassigned_by_code})
        </span>
      ),
    },
    {
      key: 'reassigned_date_ist',
      header: 'Date (IST)',
      render: (r) => (
        <span className="text-[12px] tabular-nums whitespace-nowrap">
          {r.reassigned_date_ist}
        </span>
      ),
    },
    {
      key: 'reassigned_time_ist',
      header: 'Time (IST)',
      render: (r) => (
        <span className="text-[12px] font-mono tabular-nums whitespace-nowrap">
          {r.reassigned_time_ist}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)] block max-w-[200px] truncate" title={r.reason}>
          {r.reason}
        </span>
      ),
    },
    {
      key: 'prev_oh',
      header: 'Prev Ownership Ref',
      render: (r) => (
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          {r.previous_ownership_history_id ? `OH-${r.previous_ownership_history_id}` : '—'}
        </span>
      ),
    },
    {
      key: 'new_oh',
      header: 'New Ownership Ref',
      render: (r) => (
        <span className="font-mono text-[11px] font-semibold text-[var(--brand-primary)]">
          OH-{r.new_ownership_history_id}
        </span>
      ),
    },
    {
      key: 'post_dac',
      header: 'New DAC (Post)',
      align: 'right',
      render: (r) => (
        <div className="tabular-nums text-[12px]">
          <span style={{ color: 'var(--pay-dac)' }} className="font-semibold">
            {formatINR(r.post_reassignment_dac ?? '0.00')}
          </span>
          {(r.post_reassignment_tx_count ?? 0) > 0 && (
            <div className="text-[10px] text-[var(--text-muted)]">
              {r.post_reassignment_tx_count} Paid tx
            </div>
          )}
        </div>
      ),
    },
  ];

  const resetFilters = () => {
    setClientFilter(selectedClientId !== 'ALL' ? String(selectedClientId) : '');
    setCityFilter('');
    setBucketFilter('');
    setSearchInput('');
    setPrevExecFilter('');
    setNewExecFilter('');
    setDateFrom('');
    setDateTo('');
    setEligiblePage(1);
    setHistoryPage(1);
  };

  return (
    <div className="flex flex-col gap-5 max-w-[1440px]">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Reassign Paid Cases
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Reassign previously Paid cases to the same or another executive for follow-up collection.
            Historical DAC attribution, old transactions, and settlement status remain unchanged.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportHistory}
            loading={exportingCsv}
            iconLeft={<Download className="w-3.5 h-3.5" />}
          >
            Export History CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={refreshAll}
            loading={eligibleLoading || historyLoading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Eligible Paid Cases"
          value={formatCount(eligibleTotal)}
          secondaryValue={`${formatINRCompact(eligiblePosTotal)} unique POS`}
          exactValueTooltip={formatINR(eligiblePosTotal)}
          definitionTooltip="Previously Paid cases (ALREADY_PAID or CONFIRMED_SETTLED) eligible for Management reassignment."
          icon={<UserCheck className="w-4 h-4" />}
          loading={eligibleLoading}
          onClick={() => handleSetTab('eligible')}
        />
        <KpiCard
          label="Selected for Reassignment"
          value={formatCount(selectedCaseIds.length)}
          secondaryValue="Choose target executive & preview below"
          icon={<ArrowRight className="w-4 h-4" />}
        />
        <KpiCard
          label="Total Reassignments"
          value={formatCount(historyTotal)}
          secondaryValue="Immutable ownership audit ledger"
          icon={<FileClock className="w-4 h-4" />}
          loading={historyLoading}
          onClick={() => handleSetTab('history')}
        />
        <KpiCard
          label="New DAC After Reassignment"
          value={formatINRCompact(historyPostDacTotal)}
          exactValueTooltip={formatINR(historyPostDacTotal)}
          secondaryValue="Attributed strictly by payment timestamp"
          definitionTooltip="Verified Paid DAC receipts collected after reassignment. ECS and SPECIAL remain tracked separately."
          accentColorVar="var(--pay-dac)"
          icon={<ShieldCheck className="w-4 h-4" />}
          loading={historyLoading}
          onClick={() => handleSetTab('history')}
        />
      </section>

      {/* Financial Guardrail Notice */}
      <div className="px-4 py-2.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[var(--status-ok-fg)] shrink-0" aria-hidden="true" />
          <span>
            <strong>Immutable Credit Guarantee:</strong> Reassignment closes any open interval,
            creates a new <code className="font-mono">REASSIGN_PAID_CASE</code> interval, never
            transfers historical DAC, and never auto-reopens confirmed settled cases.
          </span>
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSetTab('eligible')}
            className={`focus-ring px-3.5 py-2 rounded-[6px] text-[13px] font-medium cursor-pointer transition-colors ${
              activeTab === 'eligible'
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Eligible Paid Cases ({formatCount(eligibleTotal)})
          </button>
          <button
            type="button"
            onClick={() => handleSetTab('history')}
            className={`focus-ring px-3.5 py-2 rounded-[6px] text-[13px] font-medium cursor-pointer transition-colors ${
              activeTab === 'history'
                ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            Reassignment History ({formatCount(historyTotal)})
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="lg:col-span-2 relative">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            aria-label="Search Agreement ID, customer, or executive"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setEligiblePage(1);
              setHistoryPage(1);
            }}
            placeholder={
              activeTab === 'eligible'
                ? 'Search Agreement ID, customer, mobile…'
                : 'Search Reassignment ID, Agreement ID, executive, reason…'
            }
            className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>

        <select
          aria-label="Filter by client"
          value={clientFilter}
          onChange={(e) => {
            setClientFilter(e.target.value);
            setEligiblePage(1);
            setHistoryPage(1);
          }}
          className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
        >
          <option value="">All Authorized Clients</option>
          {authorizedClients.map((cl) => (
            <option key={cl.id} value={cl.id}>
              {cl.name}
            </option>
          ))}
        </select>

        {activeTab === 'eligible' ? (
          <>
            <select
              aria-label="Filter by city"
              value={cityFilter}
              onChange={(e) => {
                setCityFilter(e.target.value);
                setEligiblePage(1);
              }}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">All Cities</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by bucket"
              value={bucketFilter}
              onChange={(e) => {
                setBucketFilter(e.target.value);
                setEligiblePage(1);
              }}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">All Buckets</option>
              {buckets.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <select
              aria-label="Filter by new executive"
              value={newExecFilter}
              onChange={(e) => {
                setNewExecFilter(e.target.value);
                setHistoryPage(1);
              }}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">All New Executives</option>
              {execs.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.employee_code})
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="From date (IST)"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setHistoryPage(1);
              }}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </>
        )}

        <div className="flex items-center gap-2">
          {activeTab === 'history' && (
            <input
              type="date"
              aria-label="To date (IST)"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setHistoryPage(1);
              }}
              className="focus-ring flex-1 min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          )}
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            Reset
          </Button>
        </div>
      </div>

      {/* Tab 1: Eligible Paid Cases + Reassignment Control Panel */}
      {activeTab === 'eligible' && (
        <>
          <section
            aria-label="Reassignment action controls"
            className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                Step 1–4: Select Cases, Target Executive &amp; Preview Impact
              </div>
              <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {formatCount(selectedCaseIds.length)} case(s) selected
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4 flex flex-col gap-1">
                <label
                  htmlFor="reas-target-exec"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Target Executive (Same or Another Executive) *
                </label>
                <select
                  id="reas-target-exec"
                  value={targetExecId}
                  onChange={(e) => setTargetExecId(e.target.value)}
                  className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">Select active executive…</option>
                  {eligibleTargetExecs.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.employee_code}){u.city ? ` · ${u.city}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-5 flex flex-col gap-1">
                <label
                  htmlFor="reas-reason"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Mandatory Reassignment Reason *
                </label>
                <input
                  id="reas-reason"
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="e.g. Follow-up collection for residual charges / additional dues…"
                  className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>

              <div className="md:col-span-3 flex items-center gap-2">
                <Button
                  variant="primary"
                  size="md"
                  loading={previewLoading}
                  disabled={selectedCaseIds.length === 0}
                  onClick={handlePreviewReassignment}
                  className="w-full"
                >
                  Preview Reassignment ({formatCount(selectedCaseIds.length)})
                </Button>
              </div>
            </div>
          </section>

          <DataTable
            columns={eligibleColumns}
            rows={eligibleRows}
            rowKey={(r) => r.case_id}
            loading={eligibleLoading}
            error={eligibleError}
            onRetry={loadEligible}
            page={eligiblePage}
            perPage={25}
            total={eligibleTotal}
            onPageChange={setEligiblePage}
            selectable
            selectedIds={selectedCaseIds}
            onSelectionChange={setSelectedCaseIds}
            emptyTitle="No eligible Paid cases match your filters"
            emptyDescription="Previously Paid cases (ALREADY_PAID or CONFIRMED_SETTLED) appear here for Management reassignment."
            onRowClick={(r) => setInspectCaseId(r.case_id)}
            bulkActionsRender={(count) => (
              <Button
                variant="primary"
                size="sm"
                loading={previewLoading}
                onClick={handlePreviewReassignment}
              >
                Preview Reassignment ({formatCount(count)})
              </Button>
            )}
          />
        </>
      )}

      {/* Tab 2: Immutable Reassignment History */}
      {activeTab === 'history' && (
        <DataTable
          columns={historyColumns}
          rows={historyRows}
          rowKey={(r) => r.id}
          loading={historyLoading}
          error={historyError}
          onRetry={loadHistory}
          page={historyPage}
          perPage={25}
          total={historyTotal}
          onPageChange={setHistoryPage}
          emptyTitle="No reassignment history found"
          emptyDescription="Committed Paid case reassignments will appear in this immutable audit ledger."
          onRowClick={(r) => setInspectCaseId(r.case_id)}
        />
      )}

      {/* Reassignment Preview & Explicit Confirmation Modal */}
      <ConfirmDialog
        open={previewOpen && Boolean(previewData)}
        onClose={() => setPreviewOpen(false)}
        onConfirm={handleCommitReassignment}
        title="Confirm Paid Case Reassignment"
        description={
          previewData
            ? `Reassigning ${formatCount(previewData.summary.case_count)} previously Paid case(s) to ${previewData.target_executive.full_name} (${previewData.target_executive.employee_code}).`
            : ''
        }
        confirmLabel="Confirm Reassignment"
        impactSummary={
          previewData
            ? [
                {
                  label: 'Selected Cases / Unique POS',
                  value: `${formatCount(previewData.summary.case_count)} · ${formatINR(previewData.summary.total_pos)}`,
                },
                {
                  label: 'Target Executive',
                  value: `${previewData.target_executive.full_name} (${previewData.target_executive.employee_code})`,
                },
                {
                  label: 'Open Intervals Closed -> Opened',
                  value: `${formatCount(previewData.summary.already_assigned_count)} closed · ${formatCount(previewData.summary.case_count)} new`,
                },
                {
                  label: 'Confirmed Settled Cases (Unchanged)',
                  value: formatCount(previewData.summary.confirmed_settled_count),
                },
                {
                  label: 'Historical DAC (Preserved)',
                  value: formatINR(previewData.summary.historical_dac_total),
                },
                {
                  label: 'Historical ECS / SPECIAL (Separate)',
                  value: `${formatINRCompact(previewData.summary.historical_ecs_total)} / ${formatINRCompact(previewData.summary.historical_special_total)}`,
                },
              ]
            : undefined
        }
      >
        {previewData && (
          <div className="flex flex-col gap-3 max-h-[260px] overflow-y-auto">
            <div className="text-[12px] text-[var(--text-secondary)] bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[6px] p-2.5">
              <strong>Reason:</strong> {previewData.reason}
            </div>
            <div className="border border-[var(--border-default)] rounded-[6px] divide-y divide-[var(--border-default)] text-[12px]">
              {previewData.items.map((item) => (
                <div key={item.case_id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-[var(--text-primary)]">
                      {item.agreement_id} · {item.customer_name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {item.previous_executive_name
                        ? `${item.previous_executive_name} (${item.previous_executive_code})`
                        : 'Unassigned'}{' '}
                      → {previewData.target_executive.full_name}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <div className="font-semibold">{formatINRCompact(item.principal_outstanding)}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Old DAC: {formatINRCompact(item.historical_dac)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <ul className="m-0 pl-4 text-[11px] text-[var(--text-muted)] space-y-1">
              {previewData.guarantees.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </div>
        )}
      </ConfirmDialog>

      {/* Explicit Management-Controlled Settled Case Reopening Dialog */}
      <ConfirmDialog
        open={Boolean(reopenCase)}
        onClose={() => {
          setReopenCase(null);
          setReopenReason('');
        }}
        onConfirm={handleConfirmReopenSettled}
        title="Explicitly Reopen Confirmed Settled Case"
        description="Reassigning a Paid case never automatically reopens a confirmed settled case. Confirming this action explicitly deactivates the active settlement record, unlocks the case, transitions it out of ALREADY_PAID, and writes an immutable audit log."
        confirmLabel="Reopen Settled Case"
        confirmVariant="danger"
        impactSummary={
          reopenCase
            ? [
                { label: 'Agreement ID', value: reopenCase.agreement_id },
                { label: 'Customer', value: reopenCase.customer_name },
                { label: 'Unique POS', value: formatINR(reopenCase.principal_outstanding) },
                {
                  label: 'Target Transition',
                  value: reopenCase.current_owner_id ? 'ALREADY_PAID -> ACTIVE' : 'ALREADY_PAID -> READY_TO_ASSIGN',
                },
              ]
            : undefined
        }
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="reopen-settled-reason"
            className="text-[12px] font-medium text-[var(--text-secondary)]"
          >
            Mandatory Audit Reason (Minimum 5 Characters) *
          </label>
          <textarea
            id="reopen-settled-reason"
            rows={2}
            value={reopenReason}
            onChange={(e) => setReopenReason(e.target.value)}
            placeholder="Explain why additional collection requires reopening this confirmed settled case…"
            className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>
      </ConfirmDialog>

      {/* Case 360 Drawer */}
      <CaseDrawer
        caseId={inspectCaseId}
        onClose={() => setInspectCaseId(null)}
        onUpdated={refreshAll}
      />
    </div>
  );
}
