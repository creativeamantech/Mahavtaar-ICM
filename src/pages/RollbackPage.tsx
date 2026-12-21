import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardList,
  IndianRupee,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  RollbackCaseRecord,
  RollbackClosureOutcome,
  RollbackDetailResponse,
  RollbackEligibleCaseRecord,
  RollbackStatus,
  UserRecord,
} from '../types/domain';

type RollbackTab = 'ACTIVE' | 'ELIGIBLE' | 'CLOSED' | 'ALL';

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

function sumPaiseStr(values: string[]): string {
  let total = 0n;
  for (const v of values) {
    const clean = (v || '0').trim();
    const neg = clean.startsWith('-');
    const abs = neg ? clean.slice(1) : clean;
    const [w, f = ''] = abs.split('.');
    const p = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
    total += neg ? -p : p;
  }
  const neg = total < 0n;
  const absTotal = neg ? -total : total;
  const w = absTotal / 100n;
  const f = (absTotal % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${w.toString()}.${f}`;
}

export function RollbackPage() {
  const { user, selectedClientId } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const isManagement = user?.role === 'MANAGEMENT';

  const initialQ = searchParams.get('q') ?? '';
  const initialTab = (searchParams.get('tab')?.toUpperCase() as RollbackTab) || 'ACTIVE';

  const [tab, setTab] = useState<RollbackTab>(
    initialTab === 'ELIGIBLE' && !isManagement ? 'ACTIVE' : initialTab
  );
  const [search, setSearch] = useState(initialQ);
  const [execFilter, setExecFilter] = useState('');
  const [page, setPage] = useState(1);
  const [perPage] = useState(25);

  const [rows, setRows] = useState<RollbackCaseRecord[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [eligibleCases, setEligibleCases] = useState<RollbackEligibleCaseRecord[]>([]);
  const [allForCounts, setAllForCounts] = useState<RollbackCaseRecord[]>([]);
  const [employees, setEmployees] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected eligible cases for assignment
  const [selectedEligibleIds, setSelectedEligibleIds] = useState<Array<string | number>>([]);

  // Assign modal state
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignCaseIds, setAssignCaseIds] = useState<number[]>([]);
  const [assignExecId, setAssignExecId] = useState('');
  const [assignRemarks, setAssignRemarks] = useState('');
  const [assignConfirmOpen, setAssignConfirmOpen] = useState(false);

  // Detail inspector drawer
  const [selectedRollbackId, setSelectedRollbackId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RollbackDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerTab, setDrawerTab] = useState('overview');

  // Drawer action forms
  const [progressStatus, setProgressStatus] = useState<RollbackStatus>('IN_PROGRESS');
  const [progressRemarks, setProgressRemarks] = useState('');
  const [savingProgress, setSavingProgress] = useState(false);

  const [reassignExecId, setReassignExecId] = useState('');
  const [reassignRemarks, setReassignRemarks] = useState('');
  const [reassignConfirmOpen, setReassignConfirmOpen] = useState(false);

  const [closeOutcome, setCloseOutcome] = useState<RollbackClosureOutcome>('RECOVERED');
  const [closeNotes, setCloseNotes] = useState('');
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  const [reverseTxId, setReverseTxId] = useState('');
  const [reverseRef, setReverseRef] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  const [reverseConfirmOpen, setReverseConfirmOpen] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const clientParam = selectedClientId !== 'ALL' ? `&client_id=${selectedClientId}` : '';
      const qParam = search.trim() ? `&q=${encodeURIComponent(search.trim())}` : '';
      const execParam = isManagement && execFilter ? `&executive_id=${execFilter}` : '';

      if (tab === 'ELIGIBLE' && isManagement) {
        const [eligRes, allRes] = await Promise.all([
          apiRequest<RollbackEligibleCaseRecord[]>(
            `/rollback/eligible-cases?${clientParam.slice(1)}${qParam}`
          ),
          apiRequest<RollbackCaseRecord[]>(`/rollback?status=ALL&per_page=100${clientParam}`),
        ]);
        setEligibleCases(eligRes.data);
        setAllForCounts(allRes.data);
      } else {
        const statusParam = tab === 'ALL' || tab === 'ELIGIBLE' ? 'ALL' : tab === 'CLOSED' ? 'ROLLBACK_CLOSED' : 'ACTIVE';
        const requests: [
          Promise<{ data: RollbackCaseRecord[]; meta?: { total?: number } }>,
          Promise<{ data: RollbackCaseRecord[] }>,
          Promise<{ data: RollbackEligibleCaseRecord[] }> | null,
        ] = [
          apiRequest<RollbackCaseRecord[]>(
            `/rollback?status=${statusParam}&page=${page}&per_page=${perPage}${clientParam}${execParam}${qParam}`
          ),
          apiRequest<RollbackCaseRecord[]>(`/rollback?status=ALL&per_page=100${clientParam}`),
          isManagement
            ? apiRequest<RollbackEligibleCaseRecord[]>(`/rollback/eligible-cases?${clientParam.slice(1)}`)
            : null,
        ];
        const [listRes, allRes, eligRes] = await Promise.all([
          requests[0],
          requests[1],
          requests[2] ?? Promise.resolve(null),
        ]);
        setRows(listRes.data);
        setTotalRows(listRes.meta?.total ?? listRes.data.length);
        setAllForCounts(allRes.data);
        if (eligRes) setEligibleCases(eligRes.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load rollback records.');
    } finally {
      setLoading(false);
    }
  }, [tab, page, perPage, selectedClientId, execFilter, search, isManagement]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (!isManagement) return;
    apiRequest<UserRecord[]>('/users?role=EMPLOYEE&status=ACTIVE&per_page=200')
      .then((res) => setEmployees(res.data))
      .catch(() => {});
  }, [isManagement]);

  const loadDetail = useCallback(async (rbId: number) => {
    setDetailLoading(true);
    try {
      const res = await apiRequest<RollbackDetailResponse>(`/rollback/${rbId}`);
      setDetail(res.data);
      const rb = res.data.rollback_case;
      setProgressStatus(
        rb.rollback_status === 'ROLLBACK_CLOSED' ? 'ROLLBACK_ASSIGNED' : rb.rollback_status
      );
      setProgressRemarks('');
      setReassignExecId('');
      setReassignRemarks('');
      const paidTxs = res.data.original_credit.payments.filter((p) => p.decision_status === 'PAID');
      setReverseTxId(paidTxs[0] ? String(paidTxs[0].id) : '');
      setReverseRef('');
      setReverseReason('');
      setCloseOutcome('RECOVERED');
      setCloseNotes('');
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not open rollback details', message: err.message, requestId: err.requestId });
      }
      setSelectedRollbackId(null);
    } finally {
      setDetailLoading(false);
    }
  }, [pushToast]);

  // Deep-link ?caseId= or ?rollbackId=
  useEffect(() => {
    const rbParam = Number(searchParams.get('rollbackId') ?? 0);
    if (rbParam > 0 && selectedRollbackId !== rbParam) {
      setSelectedRollbackId(rbParam);
      setDrawerTab('overview');
      loadDetail(rbParam);
      return;
    }
    const caseParam = Number(searchParams.get('caseId') ?? 0);
    if (caseParam > 0 && allForCounts.length > 0) {
      const match = allForCounts.find((r) => r.case_id === caseParam);
      if (match) {
        setSelectedRollbackId(match.id);
        setDrawerTab('overview');
        loadDetail(match.id);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('caseId');
        setSearchParams(nextParams, { replace: true });
      } else if (isManagement && eligibleCases.some((e) => e.case_id === caseParam)) {
        setTab('ELIGIBLE');
        setAssignCaseIds([caseParam]);
        setAssignModalOpen(true);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('caseId');
        setSearchParams(nextParams, { replace: true });
      }
    }
  }, [searchParams, allForCounts, eligibleCases, isManagement, selectedRollbackId, loadDetail, setSearchParams]);

  const openInspector = (rb: RollbackCaseRecord) => {
    setSelectedRollbackId(rb.id);
    setDrawerTab('overview');
    loadDetail(rb.id);
  };

  // KPI metrics
  const metrics = useMemo(() => {
    const active = allForCounts.filter((r) => r.rollback_status !== 'ROLLBACK_CLOSED');
    const escalatedOrInProgress = allForCounts.filter(
      (r) => r.rollback_status === 'IN_PROGRESS' || r.rollback_status === 'ESCALATED'
    );
    const closed = allForCounts.filter((r) => r.rollback_status === 'ROLLBACK_CLOSED');
    return {
      activeCount: active.length,
      activeAmount: sumPaiseStr(active.map((r) => r.original_payment_amount)),
      eligibleCount: eligibleCases.length,
      eligibleAmount: sumPaiseStr(eligibleCases.map((e) => e.confirmed_paid_total)),
      inProgressCount: escalatedOrInProgress.length,
      escalatedCount: allForCounts.filter((r) => r.rollback_status === 'ESCALATED').length,
      closedCount: closed.length,
    };
  }, [allForCounts, eligibleCases]);

  // Eligible executives matching ALL selected assign cases' client scopes
  const eligibleAssignExecutives = useMemo(() => {
    if (assignCaseIds.length === 0) return employees;
    const reqClientIds = Array.from(
      new Set(
        eligibleCases
          .filter((c) => assignCaseIds.includes(c.case_id))
          .map((c) => c.client_id)
      )
    );
    return employees.filter((emp) =>
      reqClientIds.every((cid) => emp.authorized_clients.some((ac) => ac.id === cid))
    );
  }, [employees, eligibleCases, assignCaseIds]);

  const selectedAssignCases = useMemo(
    () => eligibleCases.filter((e) => assignCaseIds.includes(e.case_id)),
    [eligibleCases, assignCaseIds]
  );

  const openAssignModal = (caseIdsToAssign: number[]) => {
    setAssignCaseIds(caseIdsToAssign);
    setAssignExecId('');
    setAssignRemarks('');
    setAssignModalOpen(true);
  };

  const handleConfirmAssign = async () => {
    if (assignCaseIds.length === 0 || !assignExecId || !assignRemarks.trim()) return;
    try {
      const res = await apiRequest<{ assigned_count: number; rollback_ids: number[] }>('/rollback/assign', {
        method: 'POST',
        body: {
          case_ids: assignCaseIds,
          rollback_executive_id: Number(assignExecId),
          remarks: assignRemarks.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: `${res.data.assigned_count} case(s) assigned for Rollback`,
        message: 'Original DAC / ECS / SPECIAL credit and ownership intervals remain completely unchanged.',
        requestId: res.requestId,
      });
      setAssignConfirmOpen(false);
      setAssignModalOpen(false);
      setSelectedEligibleIds([]);
      notifyQueuesUpdated();
      setTab('ACTIVE');
      await loadList();
      if (res.data.rollback_ids[0]) {
        setSelectedRollbackId(res.data.rollback_ids[0]);
        setDrawerTab('overview');
        await loadDetail(res.data.rollback_ids[0]);
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Rollback assignment failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleProgressSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !progressRemarks.trim()) return;
    setSavingProgress(true);
    try {
      const res = await apiRequest(`/rollback/${detail.rollback_case.id}/update-status`, {
        method: 'POST',
        body: {
          rollback_status: progressStatus,
          remarks: progressRemarks.trim(),
        },
      });
      pushToast({
        kind: 'success',
        title: 'Rollback progress saved',
        message: `Status: ${progressStatus}. Original collection credit unchanged.`,
        requestId: res.requestId,
      });
      setProgressRemarks('');
      notifyQueuesUpdated();
      await Promise.all([loadDetail(detail.rollback_case.id), loadList()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Update failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSavingProgress(false);
    }
  };

  const handleConfirmReassign = async () => {
    if (!detail || !reassignExecId || !reassignRemarks.trim()) return;
    try {
      const res = await apiRequest(`/rollback/${detail.rollback_case.id}/reassign`, {
        method: 'POST',
        body: {
          rollback_executive_id: Number(reassignExecId),
          remarks: reassignRemarks.trim(),
        },
      });
      pushToast({
        kind: 'success',
        title: 'Rollback executive reassigned',
        message: 'Original collection credit remains with the historical executive.',
        requestId: res.requestId,
      });
      setReassignConfirmOpen(false);
      notifyQueuesUpdated();
      await Promise.all([loadDetail(detail.rollback_case.id), loadList()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Reassignment failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleConfirmClose = async () => {
    if (!detail || !closeNotes.trim()) return;
    try {
      const res = await apiRequest(`/rollback/${detail.rollback_case.id}/close`, {
        method: 'POST',
        body: {
          closure_outcome: closeOutcome,
          closure_notes: closeNotes.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: 'Rollback workflow closed',
        message: 'Case transitioned to ROLLBACK_CLOSED.',
        requestId: res.requestId,
      });
      setCloseConfirmOpen(false);
      notifyQueuesUpdated();
      await Promise.all([loadDetail(detail.rollback_case.id), loadList()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Closure failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleConfirmReversePayment = async () => {
    if (!detail || !reverseTxId || !reverseRef.trim() || !reverseReason.trim()) return;
    try {
      const res = await apiRequest(`/rollback/${detail.rollback_case.id}/reverse-payment`, {
        method: 'POST',
        body: {
          payment_transaction_id: Number(reverseTxId),
          reversal_reference: reverseRef.trim(),
          reason: reverseReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: 'Separate financial reversal recorded',
        message: 'Payment marked REVERSED with linked audit trail; ownership intervals remain immutable.',
        requestId: res.requestId,
      });
      setReverseConfirmOpen(false);
      notifyQueuesUpdated();
      await Promise.all([loadDetail(detail.rollback_case.id), loadList()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Reversal failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const rollbackColumns: DataTableColumn<RollbackCaseRecord>[] = [
    {
      key: 'rollback_code',
      header: 'Rollback / Agreement',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-mono text-[12px] font-semibold text-[var(--brand-primary)]">{r.rollback_code}</div>
          <div className="font-mono text-[12px] text-[var(--text-primary)]">{r.agreement_id}</div>
          <div className="text-[11px] text-[var(--text-muted)] truncate">{r.client_name}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer & Geography',
      render: (r) => (
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">{r.customer_name}</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {r.city} · {r.bucket}
          </div>
        </div>
      ),
    },
    {
      key: 'original_credit',
      header: 'Original Credit (Unchanged)',
      render: (r) => (
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
            {r.original_owner_name ?? 'Unattributed'}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <StatusBadge status={r.original_payment_type} />
            <span className="text-[12px] font-semibold tabular-nums text-[var(--text-secondary)]">
              {formatINR(r.original_payment_amount)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'rollback_exec',
      header: 'Rollback Executive',
      render: (r) => (
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
            {r.rollback_executive_name ?? 'Unassigned'}
          </div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">
            {r.rollback_executive_code ?? '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Rollback Status',
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={r.rollback_status} />
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {formatISTDateTime(r.rollback_assigned_at)}
          </span>
        </div>
      ),
    },
    {
      key: 'remarks',
      header: 'Remarks',
      hideable: true,
      render: (r) => (
        <div className="max-w-[240px] text-[12px] text-[var(--text-secondary)] line-clamp-2">
          {r.rollback_remarks}
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Inspect',
      align: 'right',
      render: (r) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            openInspector(r);
          }}
        >
          Open
        </Button>
      ),
    },
  ];

  const eligibleColumns: DataTableColumn<RollbackEligibleCaseRecord>[] = [
    {
      key: 'agreement',
      header: 'Agreement / Client',
      render: (e) => (
        <div>
          <div className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">{e.agreement_id}</div>
          <div className="text-[11px] text-[var(--text-muted)]">{e.client_name}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (e) => (
        <div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">{e.customer_name}</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {e.city} · {e.bucket}
          </div>
        </div>
      ),
    },
    {
      key: 'original_owner',
      header: 'Original Executive (Preserved)',
      render: (e) => (
        <div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            {e.original_owner_name ?? 'Historical Owner'}
          </div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{e.original_owner_code ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'collection_split',
      header: 'Settled Collection (DAC / ECS / SPECIAL)',
      render: (e) => (
        <div className="flex flex-wrap items-center gap-2 text-[12px] tabular-nums">
          <span>DAC: {formatINR(e.paid_dac)}</span>
          <span className="text-[var(--text-muted)]">·</span>
          <span>ECS: {formatINR(e.paid_ecs)}</span>
          <span className="text-[var(--text-muted)]">·</span>
          <span>SPL: {formatINR(e.paid_special)}</span>
        </div>
      ),
    },
    {
      key: 'settled_at',
      header: 'Confirmed Settled',
      render: (e) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status="ALREADY_PAID" />
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {e.settled_at ? formatISTDateTime(e.settled_at) : '—'}
          </span>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Assign Rollback',
      align: 'right',
      render: (e) => (
        <Button
          variant="primary"
          size="sm"
          iconLeft={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={(ev) => {
            ev.stopPropagation();
            openAssignModal([e.case_id]);
          }}
        >
          Assign Rollback
        </Button>
      ),
    },
  ];

  const rbDetail = detail?.rollback_case;
  const origCredit = detail?.original_credit;
  const paidTransactions = useMemo(
    () => origCredit?.payments.filter((p) => p.decision_status === 'PAID') ?? [],
    [origCredit]
  );

  const reassignEligibleExecs = useMemo(() => {
    if (!rbDetail) return [];
    return employees.filter(
      (emp) =>
        emp.id !== rbDetail.current_rollback_executive_id &&
        emp.authorized_clients.some((ac) => ac.id === rbDetail.client_id)
    );
  }, [employees, rbDetail]);

  const selectedAssignExec = employees.find((e) => e.id === Number(assignExecId));
  const selectedReassignExec = employees.find((e) => e.id === Number(reassignExecId));
  const selectedReverseTx = paidTransactions.find((t) => t.id === Number(reverseTxId));

  return (
    <div className="flex flex-col gap-5 pb-16 md:pb-0">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            {isManagement ? 'Rollback Management' : 'My Rollback Cases'}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {isManagement
              ? 'Assign and track post-settlement rollback cases without altering original executive credit, ownership history, or active workload.'
              : 'Post-settlement rollback tasks assigned separately from My Cases. Original collection credit remains unchanged.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={loadList}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Refresh
          </Button>
          {isManagement && (
            <Button
              variant="primary"
              size="sm"
              disabled={eligibleCases.length === 0}
              onClick={() => openAssignModal(eligibleCases[0] ? [eligibleCases[0].case_id] : [])}
              iconLeft={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Assign Settled Case ({eligibleCases.length})
            </Button>
          )}
        </div>
      </div>

      {/* Employee Workload Isolation Notice */}
      {!isManagement && (
        <div
          style={{
            backgroundColor: 'var(--status-rollback-bg)',
            color: 'var(--status-rollback-fg)',
            borderColor: 'var(--border-default)',
          }}
          className="px-4 py-2.5 rounded-[8px] border text-[13px] flex items-start gap-2.5"
        >
          <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Isolated Post-Settlement Queue:</strong> Rollback cases do not appear in{' '}
            <strong>My Cases</strong>, do not count toward your active POS or case cap, and never alter original{' '}
            <strong>DAC / ECS / SPECIAL</strong> attribution.
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <section className={`grid grid-cols-1 sm:grid-cols-2 ${isManagement ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3`}>
        <KpiCard
          label={isManagement ? 'Active Rollbacks' : 'My Active Rollbacks'}
          value={formatCount(metrics.activeCount)}
          secondaryValue={`Original settled value: ${formatINRCompact(metrics.activeAmount)}`}
          exactValueTooltip={formatINR(metrics.activeAmount)}
          definitionTooltip="Open rollback cases excluded from regular executive active workload."
          icon={<RotateCcw className="w-4 h-4" />}
          onClick={() => {
            setTab('ACTIVE');
            setPage(1);
          }}
        />
        {isManagement && (
          <KpiCard
            label="Eligible Settled Cases"
            value={formatCount(metrics.eligibleCount)}
            secondaryValue={`Confirmed settled: ${formatINRCompact(metrics.eligibleAmount)}`}
            exactValueTooltip={formatINR(metrics.eligibleAmount)}
            definitionTooltip="ALREADY_PAID + CONFIRMED_SETTLED cases eligible for rollback assignment."
            icon={<ShieldCheck className="w-4 h-4" />}
            onClick={() => {
              setTab('ELIGIBLE');
              setPage(1);
            }}
          />
        )}
        <KpiCard
          label="In Progress / Escalated"
          value={formatCount(metrics.inProgressCount)}
          secondaryValue={`${formatCount(metrics.escalatedCount)} escalated`}
          definitionTooltip="Rollback cases under investigation or escalated for management action."
          icon={<AlertTriangle className="w-4 h-4" />}
          onClick={() => {
            setTab('ACTIVE');
            setPage(1);
          }}
        />
        <KpiCard
          label="Closed Rollbacks"
          value={formatCount(metrics.closedCount)}
          secondaryValue="Historical audit preserved"
          definitionTooltip="Completed rollback cases transitioned to ROLLBACK_CLOSED."
          icon={<CheckCircle2 className="w-4 h-4" />}
          onClick={() => {
            setTab('CLOSED');
            setPage(1);
          }}
        />
      </section>

      {/* Tabs & Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Rollback views">
          {(
            [
              { key: 'ACTIVE', label: `Active (${metrics.activeCount})` },
              ...(isManagement ? [{ key: 'ELIGIBLE' as const, label: `Eligible Settled (${metrics.eligibleCount})` }] : []),
              { key: 'CLOSED', label: `Closed (${metrics.closedCount})` },
              { key: 'ALL', label: `All (${allForCounts.length})` },
            ] as Array<{ key: RollbackTab; label: string }>
          ).map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.key);
                  setPage(1);
                }}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[13px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[240px]">
          <div className="relative flex-1 max-w-[280px] min-w-[180px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search rollback code, agreement, customer…"
              className="focus-ring w-full min-h-[36px] pl-8 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
            />
          </div>

          {isManagement && tab !== 'ELIGIBLE' && (
            <select
              aria-label="Filter by rollback executive"
              value={execFilter}
              onChange={(e) => {
                setExecFilter(e.target.value);
                setPage(1);
              }}
              className="focus-ring min-h-[36px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
            >
              <option value="">All Rollback Executives</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.full_name} ({emp.employee_code})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Table */}
      {tab === 'ELIGIBLE' && isManagement ? (
        <DataTable
          columns={eligibleColumns}
          rows={eligibleCases}
          rowKey={(e) => e.case_id}
          loading={loading}
          error={error}
          onRetry={loadList}
          page={1}
          perPage={100}
          total={eligibleCases.length}
          onPageChange={() => {}}
          selectable
          selectedIds={selectedEligibleIds}
          onSelectionChange={setSelectedEligibleIds}
          bulkActionsRender={(count, clear) => (
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                iconLeft={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => openAssignModal(selectedEligibleIds.map(Number))}
              >
                Assign {count} Selected for Rollback
              </Button>
              <Button variant="ghost" size="sm" onClick={clear}>
                Clear
              </Button>
            </div>
          )}
          emptyTitle="No eligible settled cases"
          emptyDescription="Only cases explicitly confirmed as ALREADY_PAID / CONFIRMED_SETTLED without an active rollback appear here."
          renderMobileCard={(e) => (
            <div className="p-3.5 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">{e.agreement_id}</div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">{e.customer_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {e.client_name} · {e.city} · {e.bucket}
                  </div>
                </div>
                <StatusBadge status="ALREADY_PAID" />
              </div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                Original Owner: <strong>{e.original_owner_name ?? 'Historical'}</strong> · Settled{' '}
                <strong className="tabular-nums">{formatINR(e.confirmed_paid_total)}</strong>
              </div>
              <Button variant="primary" size="sm" onClick={() => openAssignModal([e.case_id])}>
                Assign for Rollback
              </Button>
            </div>
          )}
        />
      ) : (
        <DataTable
          columns={rollbackColumns}
          rows={rows}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={loadList}
          page={page}
          perPage={perPage}
          total={totalRows}
          onPageChange={setPage}
          hasActiveFilters={Boolean(search.trim() || execFilter || selectedClientId !== 'ALL')}
          onResetFilters={() => {
            setSearch('');
            setExecFilter('');
            setPage(1);
          }}
          onRowClick={openInspector}
          emptyTitle={isManagement ? 'No rollback cases in this view' : 'No rollback cases assigned to you'}
          emptyDescription={
            isManagement
              ? 'Assign an ALREADY_PAID settled case from the Eligible Settled tab when post-settlement follow-up is needed.'
              : 'You currently have no post-settlement rollback cases assigned.'
          }
          renderMobileCard={(r) => (
            <div
              onClick={() => openInspector(r)}
              className="p-3.5 flex flex-col gap-2 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[12px] font-semibold text-[var(--brand-primary)]">
                    {r.rollback_code} · {r.agreement_id}
                  </div>
                  <div className="text-[14px] font-semibold text-[var(--text-primary)]">{r.customer_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {r.client_name} · {r.city} · {r.bucket}
                  </div>
                </div>
                <StatusBadge status={r.rollback_status} />
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                <span>Original Credit: <strong>{r.original_owner_name ?? '—'}</strong></span>
                <span>·</span>
                <span className="tabular-nums font-medium">{formatINR(r.original_payment_amount)}</span>
              </div>
              <div className="text-[12px] text-[var(--text-muted)]">
                Rollback Executive: <strong className="text-[var(--text-primary)]">{r.rollback_executive_name ?? '—'}</strong>
              </div>
            </div>
          )}
        />
      )}

      {/* Rollback Inspector Drawer */}
      <Drawer
        open={selectedRollbackId !== null}
        onClose={() => {
          setSelectedRollbackId(null);
          setDetail(null);
        }}
        widthClass="w-full sm:w-[640px] lg:w-[740px]"
        title={rbDetail ? `${rbDetail.rollback_code} · ${rbDetail.agreement_id}` : 'Loading rollback…'}
        subtitle={
          rbDetail
            ? `${rbDetail.customer_name} · ${rbDetail.client_name} · Cycle #${rbDetail.cycle_no}`
            : undefined
        }
        tabs={
          detail
            ? [
                { key: 'overview', label: 'Overview & Original Credit' },
                { key: 'history', label: `History & Intervals (${detail.history.length})` },
                ...(isManagement ? [{ key: 'actions', label: 'Management Controls' }] : []),
              ]
            : undefined
        }
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
      >
        {detailLoading && (
          <div className="flex flex-col gap-3 animate-pulse">
            <div className="h-24 rounded-[8px] bg-[var(--bg-subtle)]" />
            <div className="h-40 rounded-[8px] bg-[var(--bg-subtle)]" />
          </div>
        )}

        {!detailLoading && rbDetail && origCredit && drawerTab === 'overview' && (
          <div className="flex flex-col gap-5">
            {/* Status Strip */}
            <div className="p-4 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={rbDetail.rollback_status} />
                {rbDetail.case_status && <StatusBadge status={rbDetail.case_status} />}
                <StatusBadge status="RESTRICTED" />
              </div>
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                Assigned {formatISTDateTime(rbDetail.rollback_assigned_at)}
              </div>
            </div>

            {/* Mandatory Original Collection Credit (Unchanged) Panel */}
            <section
              aria-label="Original collection credit (unchanged)"
              className="rounded-[8px] border border-[var(--brand-primary)]/40 bg-[var(--brand-tint)]/25 overflow-hidden"
            >
              <div className="px-4 py-2.5 border-b border-[var(--brand-primary)]/20 bg-[var(--brand-tint)]/45 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-[var(--brand-primary)] flex items-center gap-1.5">
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Original collection credit (unchanged)</span>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Immutable ownership &amp; payment attribution
                </span>
              </div>
              <div className="p-4 flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Original Executive</div>
                    <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                      {origCredit.original_owner_name ?? 'Unattributed'}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)]">
                      {origCredit.original_owner_code ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Original Payment Type</div>
                    <div className="mt-1">
                      <StatusBadge status={origCredit.original_payment_type} />
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Original Settled Total</div>
                    <div className="text-[16px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                      {formatINR(origCredit.original_payment_amount)}
                    </div>
                  </div>
                </div>

                {/* Separated DAC / ECS / SPECIAL Breakdown */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-default)]">
                  <div className="p-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-muted)]">Original DAC Paid</span>
                      <StatusBadge status="DAC" />
                    </div>
                    <div className="text-[14px] font-semibold tabular-nums mt-1">
                      {formatINR(origCredit.dac_paid_total)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-muted)]">Original ECS Paid</span>
                      <StatusBadge status="ECS" />
                    </div>
                    <div className="text-[14px] font-semibold tabular-nums mt-1">
                      {formatINR(origCredit.ecs_paid_total)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-muted)]">Original SPECIAL Paid</span>
                      <StatusBadge status="SPECIAL" />
                    </div>
                    <div className="text-[14px] font-semibold tabular-nums mt-1">
                      {formatINR(origCredit.special_paid_total)}
                    </div>
                  </div>
                </div>

                {detail.reversals.length > 0 && (
                  <div className="p-3 rounded-[6px] bg-[var(--status-rollback-bg)] text-[var(--status-rollback-fg)] text-[12px] flex flex-col gap-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Separate Linked Reversals ({detail.reversals.length}) · Reversed Total:{' '}
                      <span className="tabular-nums">{formatINR(origCredit.reversed_total)}</span>
                    </div>
                    {detail.reversals.map((rev) => (
                      <div key={rev.id} className="text-[12px]">
                        <span className="font-mono font-semibold">{rev.reversal_reference}</span> ·{' '}
                        <span className="tabular-nums">{formatINR(rev.reversal_amount)}</span> · {rev.reason} (
                        {formatISTDateTime(rev.reversed_at)})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Current Rollback Assignment Summary */}
            <section className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Rollback Assignment Details
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">Excluded from My Cases &amp; Active POS</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                <div>
                  <span className="text-[11px] text-[var(--text-muted)] block">Assigned Rollback Executive</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {rbDetail.rollback_executive_name ?? '—'}
                  </span>{' '}
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    ({rbDetail.rollback_executive_code ?? '—'})
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-[var(--text-muted)] block">Assigned By</span>
                  <span className="text-[var(--text-primary)]">{rbDetail.assigned_by_name ?? 'Management'}</span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-[11px] text-[var(--text-muted)] block">Latest Rollback Remarks</span>
                  <p className="m-0 mt-0.5 text-[var(--text-primary)]">{rbDetail.rollback_remarks}</p>
                </div>
              </div>
              {rbDetail.rollback_status === 'ROLLBACK_CLOSED' && (
                <div className="pt-2.5 border-t border-[var(--border-default)] text-[12px] flex flex-col gap-1">
                  <div>
                    <span className="text-[var(--text-muted)]">Closure Outcome:</span>{' '}
                    <strong>{rbDetail.closure_outcome}</strong> · Closed{' '}
                    <span className="tabular-nums">{formatISTDateTime(rbDetail.rollback_closed_at)}</span> by{' '}
                    <strong>{rbDetail.closed_by_name ?? 'Management'}</strong>
                  </div>
                  <div className="text-[var(--text-secondary)]">{rbDetail.closure_notes}</div>
                </div>
              )}
            </section>

            {/* Progress Update Form (Management or Assigned Rollback Executive when not closed) */}
            {rbDetail.rollback_status !== 'ROLLBACK_CLOSED' && (
              <form
                onSubmit={handleProgressSubmit}
                className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex flex-col gap-3"
              >
                <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ClipboardList className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                  Update Rollback Progress
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="rb-progress-status" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Status
                    </label>
                    <select
                      id="rb-progress-status"
                      value={progressStatus}
                      onChange={(e) => setProgressStatus(e.target.value as RollbackStatus)}
                      className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-strong)]"
                    >
                      <option value="ROLLBACK_ASSIGNED">Rollback Assigned</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="ESCALATED">Escalated</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label htmlFor="rb-progress-remarks" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Progress / Investigation Remarks *
                    </label>
                    <textarea
                      id="rb-progress-remarks"
                      required
                      rows={2}
                      value={progressRemarks}
                      onChange={(e) => setProgressRemarks(e.target.value)}
                      placeholder="Document customer follow-up, NDC status, or escalation details…"
                      className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-strong)]"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" size="sm" loading={savingProgress}>
                    Save Progress
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {!detailLoading && rbDetail && origCredit && drawerTab === 'history' && (
          <div className="flex flex-col gap-5">
            {/* Rollback Event Timeline */}
            <div className="flex flex-col gap-2.5">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">Rollback Audit Timeline</div>
              {detail.history.map((h) => (
                <div
                  key={h.id}
                  className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-semibold text-[var(--brand-primary)]">
                      {h.event_type}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {formatISTDateTime(h.created_at)}
                    </span>
                  </div>
                  <p className="my-1 text-[var(--text-primary)]">{h.remarks}</p>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    By {h.actor_name ?? 'System'} {h.actor_code ? `(${h.actor_code})` : ''} · {h.from_status ?? '—'} →{' '}
                    {h.to_status}
                  </div>
                </div>
              ))}
            </div>

            {/* Rollback Assignment Intervals */}
            <div className="flex flex-col gap-2.5">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                Rollback Assignment History ({detail.assignments.length})
              </div>
              {detail.assignments.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {a.rollback_executive_name} ({a.rollback_executive_code})
                    </span>
                    <StatusBadge status={a.is_active ? 'ACTIVE' : 'INACTIVE'} />
                  </div>
                  <div className="text-[var(--text-muted)] mt-1 tabular-nums">
                    {formatISTDateTime(a.assigned_at)} →{' '}
                    {a.released_at ? formatISTDateTime(a.released_at) : 'Current assignee'}
                  </div>
                  <div className="text-[var(--text-secondary)] mt-1">{a.remarks}</div>
                </div>
              ))}
            </div>

            {/* Preserved Original Ownership History */}
            <div className="flex flex-col gap-2.5">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                Immutable Original Collection Ownership Intervals (Unchanged)
              </div>
              {origCredit.ownership_history.map((oh) => (
                <div
                  key={oh.id}
                  className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)]/50 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {oh.owner_name} ({oh.owner_code})
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">{oh.assignment_type}</span>
                  </div>
                  <div className="text-[var(--text-muted)] mt-1 tabular-nums">
                    {formatISTDateTime(oh.assigned_at)} →{' '}
                    {oh.released_at ? formatISTDateTime(oh.released_at) : 'Open'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!detailLoading && rbDetail && origCredit && isManagement && drawerTab === 'actions' && (
          <div className="flex flex-col gap-5">
            {rbDetail.rollback_status === 'ROLLBACK_CLOSED' ? (
              <div className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-secondary)]">
                This rollback case was closed on{' '}
                <strong className="tabular-nums">{formatISTDateTime(rbDetail.rollback_closed_at)}</strong> with outcome{' '}
                <strong>{rbDetail.closure_outcome}</strong>. Reassignment and closure actions are locked.
              </div>
            ) : (
              <>
                {/* Reassign Rollback Executive */}
                <section className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3">
                  <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                    Reassign Rollback Executive
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)] m-0">
                    Moves active rollback handling to another authorized Employee. Original executive credit and ownership history remain untouched.
                  </p>
                  <select
                    aria-label="Target rollback executive"
                    value={reassignExecId}
                    onChange={(e) => setReassignExecId(e.target.value)}
                    className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select authorized active executive…</option>
                    {reassignEligibleExecs.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({emp.employee_code}) · {emp.city ?? 'Multi-city'}
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={2}
                    value={reassignRemarks}
                    onChange={(e) => setReassignRemarks(e.target.value)}
                    placeholder="Mandatory reassignment reason…"
                    className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!reassignExecId || !reassignRemarks.trim()}
                      onClick={() => setReassignConfirmOpen(true)}
                    >
                      Reassign Rollback
                    </Button>
                  </div>
                </section>

                {/* Separate Linked Financial Reversal */}
                <section className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3">
                  <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <IndianRupee className="w-4 h-4 text-[var(--status-rollback-fg)]" aria-hidden="true" />
                    Record Separate Financial Reversal (Optional)
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)] m-0">
                    Rollback assignment is never treated as a financial reversal. Use this only if an actual bank/instrument reversal must be posted as a separate linked transaction.
                  </p>
                  {paidTransactions.length === 0 ? (
                    <div className="text-[12px] text-[var(--text-muted)]">
                      No remaining confirmed PAID transactions on this case to reverse.
                    </div>
                  ) : (
                    <>
                      <select
                        aria-label="Select PAID transaction to reverse"
                        value={reverseTxId}
                        onChange={(e) => setReverseTxId(e.target.value)}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        {paidTransactions.map((tx) => (
                          <option key={tx.id} value={tx.id}>
                            {tx.transaction_code} · {tx.payment_type} · {formatINR(tx.amount)} ({tx.source_reference})
                          </option>
                        ))}
                      </select>
                      <input
                        value={reverseRef}
                        onChange={(e) => setReverseRef(e.target.value)}
                        placeholder="Reversal reference (e.g. REV-BNK-2026-01)"
                        className="focus-ring min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      />
                      <textarea
                        rows={2}
                        value={reverseReason}
                        onChange={(e) => setReverseReason(e.target.value)}
                        placeholder="Mandatory financial reversal reason…"
                        className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      />
                      <div className="flex justify-end">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={!reverseTxId || !reverseRef.trim() || !reverseReason.trim()}
                          onClick={() => setReverseConfirmOpen(true)}
                        >
                          Record Linked Reversal
                        </Button>
                      </div>
                    </>
                  )}
                </section>

                {/* Close Rollback Workflow */}
                <section className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3">
                  <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <XCircle className="w-4 h-4 text-[var(--status-ok-fg)]" aria-hidden="true" />
                    Close Rollback Case
                  </div>
                  <select
                    aria-label="Closure outcome"
                    value={closeOutcome}
                    onChange={(e) => setCloseOutcome(e.target.value as RollbackClosureOutcome)}
                    className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="RECOVERED">Recovered (Shortfall / Issue Resolved)</option>
                    <option value="VALIDATED_NO_RECOVERY">Validated — No Further Recovery Required</option>
                    <option value="REVERSAL_TRIGGERED">Reversal Triggered &amp; Reconciled</option>
                    <option value="CLOSED_OTHER">Closed — Other Management Disposition</option>
                  </select>
                  <textarea
                    rows={2}
                    value={closeNotes}
                    onChange={(e) => setCloseNotes(e.target.value)}
                    placeholder="Mandatory closure notes and final audit summary…"
                    className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!closeNotes.trim()}
                      onClick={() => setCloseConfirmOpen(true)}
                    >
                      Close Rollback Case
                    </Button>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </Drawer>

      {/* Assign Rollback Selection Drawer/Dialog */}
      <ConfirmDialog
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        onConfirm={() => {
          if (assignCaseIds.length === 0 || !assignExecId || !assignRemarks.trim()) {
            pushToast({ kind: 'error', title: 'Select settled case(s), executive, and mandatory remarks' });
            return;
          }
          setAssignConfirmOpen(true);
        }}
        title="Assign Settled Case(s) for Rollback"
        description="Select one or more ALREADY_PAID / CONFIRMED_SETTLED cases and an active authorized executive. Original collection credit and ordinary active workload are never altered."
        confirmLabel="Review Impact & Assign"
        impactSummary={[
          { label: 'Selected Settled Cases', value: formatCount(assignCaseIds.length) },
          {
            label: 'Total Settled Amount',
            value: formatINR(sumPaiseStr(selectedAssignCases.map((c) => c.confirmed_paid_total))),
          },
          { label: 'Original Credit & Ownership', value: 'Preserved Unchanged' },
          { label: 'Executive My Cases / POS', value: 'No Impact (Excluded)' },
        ]}
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-[12px] font-medium text-[var(--text-secondary)] block mb-1">
              Eligible Settled Cases ({eligibleCases.length})
            </label>
            <div className="max-h-[150px] overflow-y-auto border border-[var(--border-default)] rounded-[6px] divide-y divide-[var(--border-default)]">
              {eligibleCases.map((e) => {
                const checked = assignCaseIds.includes(e.case_id);
                return (
                  <label
                    key={e.case_id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-[12px] cursor-pointer hover:bg-[var(--bg-subtle)]"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(ev) => {
                          setAssignCaseIds((prev) =>
                            ev.target.checked
                              ? [...prev, e.case_id]
                              : prev.filter((id) => id !== e.case_id)
                          );
                        }}
                      />
                      <span className="font-mono font-semibold">{e.agreement_id}</span>
                      <span className="truncate text-[var(--text-secondary)]">{e.customer_name}</span>
                    </span>
                    <span className="tabular-nums font-medium shrink-0">
                      {formatINR(e.confirmed_paid_total)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="assign-rb-exec" className="text-[12px] font-medium text-[var(--text-secondary)] block mb-1">
              Rollback Executive *
            </label>
            <select
              id="assign-rb-exec"
              value={assignExecId}
              onChange={(e) => setAssignExecId(e.target.value)}
              className="focus-ring w-full min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-strong)]"
            >
              <option value="">Select authorized active Employee…</option>
              {eligibleAssignExecutives.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.full_name} ({emp.employee_code}) · {emp.city ?? 'Multi-city'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="assign-rb-remarks" className="text-[12px] font-medium text-[var(--text-secondary)] block mb-1">
              Rollback Assignment Remarks *
            </label>
            <textarea
              id="assign-rb-remarks"
              rows={2}
              value={assignRemarks}
              onChange={(e) => setAssignRemarks(e.target.value)}
              placeholder="Explain why post-settlement rollback verification is needed…"
              className="focus-ring w-full px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-strong)]"
            />
          </div>
        </div>
      </ConfirmDialog>

      {/* Final Confirmation: Assign Rollback */}
      <ConfirmDialog
        open={assignConfirmOpen}
        onClose={() => setAssignConfirmOpen(false)}
        onConfirm={handleConfirmAssign}
        title="Confirm Rollback Assignment"
        description="Assigning these settled cases into Rollback Management moves them to ROLLBACK_ASSIGNED while keeping original executive credit, DAC/ECS/SPECIAL totals, and ownership history 100% immutable."
        confirmLabel="Confirm Rollback Assignment"
        impactSummary={[
          { label: 'Cases Moving to ROLLBACK_ASSIGNED', value: formatCount(assignCaseIds.length) },
          {
            label: 'Target Rollback Executive',
            value: selectedAssignExec
              ? `${selectedAssignExec.full_name} (${selectedAssignExec.employee_code})`
              : '—',
          },
          { label: 'Original Credit & Ownership', value: 'Unchanged' },
          { label: 'Regular Active Workload', value: 'Excluded (current_owner_id = NULL)' },
        ]}
      />

      {/* Final Confirmation: Reassign Rollback */}
      <ConfirmDialog
        open={reassignConfirmOpen}
        onClose={() => setReassignConfirmOpen(false)}
        onConfirm={handleConfirmReassign}
        title="Confirm Rollback Executive Reassignment"
        description="This closes the current rollback assignment interval and opens a new interval for the target executive. Original collection credit is unaffected."
        confirmLabel="Confirm Reassignment"
        impactSummary={[
          { label: 'Rollback Code', value: rbDetail?.rollback_code ?? '—' },
          { label: 'Previous Rollback Executive', value: rbDetail?.rollback_executive_name ?? '—' },
          {
            label: 'New Rollback Executive',
            value: selectedReassignExec
              ? `${selectedReassignExec.full_name} (${selectedReassignExec.employee_code})`
              : '—',
          },
          { label: 'Original Collection Credit', value: `${origCredit?.original_owner_name ?? '—'} (Unchanged)` },
        ]}
      />

      {/* Final Confirmation: Separate Linked Financial Reversal */}
      <ConfirmDialog
        open={reverseConfirmOpen}
        onClose={() => setReverseConfirmOpen(false)}
        onConfirm={handleConfirmReversePayment}
        title="Confirm Separate Financial Reversal"
        description="This records a linked payment_reversals entry and transitions the selected payment transaction from PAID to REVERSED. Historical ownership intervals remain immutable."
        confirmLabel="Record Reversal"
        confirmVariant="danger"
        requireConfirmWord="REVERSE"
        impactSummary={[
          { label: 'Transaction', value: selectedReverseTx?.transaction_code ?? '—' },
          { label: 'Reversal Amount', value: selectedReverseTx ? formatINR(selectedReverseTx.amount) : '—' },
          { label: 'Payment Type', value: selectedReverseTx?.payment_type ?? '—' },
          { label: 'Reversal Reference', value: reverseRef || '—' },
        ]}
      />

      {/* Final Confirmation: Close Rollback */}
      <ConfirmDialog
        open={closeConfirmOpen}
        onClose={() => setCloseConfirmOpen(false)}
        onConfirm={handleConfirmClose}
        title="Confirm Rollback Closure"
        description="Closing this rollback workflow transitions the case to ROLLBACK_CLOSED and finalizes its rollback assignment history."
        confirmLabel="Close Rollback"
        requireConfirmWord="CLOSE"
        impactSummary={[
          { label: 'Rollback Code', value: rbDetail?.rollback_code ?? '—' },
          { label: 'Agreement ID', value: rbDetail?.agreement_id ?? '—' },
          { label: 'Closure Outcome', value: closeOutcome },
          { label: 'Original Credit & Ownership', value: 'Unchanged' },
        ]}
      />
    </div>
  );
}
