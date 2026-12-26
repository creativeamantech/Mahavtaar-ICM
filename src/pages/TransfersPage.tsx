import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Ban,
  Check,
  CheckCircle2,
  RefreshCw,
  Search,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Drawer } from '../components/ui/Drawer';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../lib/api';
import { formatCount, formatINR, formatISTDateTime, formatRelativeTime } from '../lib/format';
import type { CaseRecord, TransferRequestRecord, UserRecord } from '../types/domain';

type TransfersTab = 'incoming' | 'outgoing' | 'all';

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

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

function TransferWorkflowStepper({ tr }: { tr: TransferRequestRecord }) {
  const steps = tr.requires_management_approval
    ? [
        { key: 'REQ', label: 'Requested', done: true },
        {
          key: 'REC',
          label: 'Recipient Accepted',
          done: tr.status === 'PENDING_MANAGEMENT' || tr.status === 'APPROVED',
          active: tr.status === 'PENDING_RECIPIENT',
        },
        {
          key: 'MGMT',
          label: 'Management Approved',
          done: tr.status === 'APPROVED',
          active: tr.status === 'PENDING_MANAGEMENT',
        },
        {
          key: 'MOVED',
          label: 'Ownership Moved',
          done: tr.status === 'APPROVED',
        },
      ]
    : [
        { key: 'REQ', label: 'Requested', done: true },
        {
          key: 'REC',
          label: 'Recipient Accepted',
          done: tr.status === 'ACCEPTED',
          active: tr.status === 'PENDING_RECIPIENT',
        },
        {
          key: 'MOVED',
          label: 'Ownership Moved',
          done: tr.status === 'ACCEPTED',
        },
      ];

  const isTerminated = tr.status === 'REJECTED' || tr.status === 'CANCELLED';

  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      {steps.map((s, idx) => (
        <div key={s.key} className="flex items-center gap-1.5">
          <span
            style={{
              backgroundColor: s.done
                ? 'var(--status-ok-bg)'
                : s.active && !isTerminated
                  ? 'var(--brand-tint)'
                  : 'var(--bg-subtle)',
              color: s.done
                ? 'var(--status-ok-fg)'
                : s.active && !isTerminated
                  ? 'var(--brand-primary)'
                  : 'var(--text-muted)',
            }}
            className="px-2 py-0.5 rounded-[4px] font-medium inline-flex items-center gap-1"
          >
            {s.done && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
            <span>{s.label}</span>
          </span>
          {idx < steps.length - 1 && (
            <ArrowRight className="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
          )}
        </div>
      ))}
      {isTerminated && (
        <span
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            color: 'var(--status-danger-fg)',
          }}
          className="px-2 py-0.5 rounded-[4px] font-semibold"
        >
          {tr.status === 'REJECTED' ? 'Stopped: Rejected' : 'Stopped: Cancelled'}
        </span>
      )}
    </div>
  );
}

export function TransfersPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';
  const rawTab = (searchParams.get('tab') as TransfersTab) || (isManagement ? 'all' : 'incoming');
  const activeTab: TransfersTab = isManagement
    ? rawTab === 'incoming' || rawTab === 'outgoing'
      ? rawTab
      : 'all'
    : rawTab === 'outgoing'
      ? 'outgoing'
      : 'incoming';

  const setTab = (tab: TransfersTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'PEER' | 'DIRECT'>('ALL');
  const [execFilter, setExecFilter] = useState<string>('');
  const [transfers, setTransfers] = useState<TransferRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ineligibleBanner, setIneligibleBanner] = useState<{
    transferId: number;
    message: string;
    agreements: string;
  } | null>(null);

  // Confirmations & Modals
  const [acceptTarget, setAcceptTarget] = useState<TransferRequestRecord | null>(null);
  const [approveTarget, setApproveTarget] = useState<TransferRequestRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TransferRequestRecord | null>(null);
  const [rejectTarget, setRejectTarget] = useState<TransferRequestRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);

  // Employee New Peer Transfer Drawer
  const [peerDrawerOpen, setPeerDrawerOpen] = useState(false);
  const [peerCaseSearch, setPeerCaseSearch] = useState('');
  const [peerCases, setPeerCases] = useState<CaseRecord[]>([]);
  const [peerCasesLoading, setPeerCasesLoading] = useState(false);
  const [peerSelectedCaseIds, setPeerSelectedCaseIds] = useState<number[]>([]);
  const [peerRecipients, setPeerRecipients] = useState<Array<{ id: number; full_name: string; employee_code: string; city: string | null; authorized_client_ids?: number[] }>>([]);
  const [peerTargetUserId, setPeerTargetUserId] = useState<string>('');
  const [peerReason, setPeerReason] = useState('');
  const [peerSubmitting, setPeerSubmitting] = useState(false);

  // Direct Reassignment Drawer (Management)
  const [directDrawerOpen, setDirectDrawerOpen] = useState(false);
  const [directCaseSearch, setDirectCaseSearch] = useState('');
  const [directCityFilter, setDirectCityFilter] = useState('');
  const [directBucketFilter, setDirectBucketFilter] = useState('');
  const [directFeedbackFilter, setDirectFeedbackFilter] = useState('');
  const [directCities, setDirectCities] = useState<string[]>([]);
  const [directBuckets, setDirectBuckets] = useState<string[]>([]);
  const [directCases, setDirectCases] = useState<CaseRecord[]>([]);
  const [directCasesLoading, setDirectCasesLoading] = useState(false);
  const [directSelectedCaseIds, setDirectSelectedCaseIds] = useState<number[]>([]);
  const [directExecs, setDirectExecs] = useState<UserRecord[]>([]);
  const [directTargetUserId, setDirectTargetUserId] = useState<string>('');
  const [directReason, setDirectReason] = useState('');
  const [directConfirmOpen, setDirectConfirmOpen] = useState(false);

  const [inspectCaseId, setInspectCaseId] = useState<number | null>(null);

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ scope: activeTab, per_page: '100' });
      if (statusFilter) qs.set('status', statusFilter);
      const res = await apiRequest<TransferRequestRecord[]>(`/transfers?${qs.toString()}`);
      setTransfers(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transfer requests.');
    } finally {
      setLoading(false);
    }
  }, [activeTab, statusFilter]);

  useEffect(() => {
    loadTransfers();
  }, [loadTransfers]);

  const loadPeerTransferResources = useCallback(async () => {
    if (!peerDrawerOpen) return;
    setPeerCasesLoading(true);
    try {
      const qs = new URLSearchParams({ case_status: 'ACTIVE', per_page: '60' });
      if (peerCaseSearch.trim()) qs.set('q', peerCaseSearch.trim());
      const [cRes, rRes] = await Promise.all([
        apiRequest<CaseRecord[]>(`/cases?${qs.toString()}`),
        apiRequest<Array<{ id: number; full_name: string; employee_code: string; city: string | null; authorized_client_ids?: number[] }>>('/transfers/recipients'),
      ]);
      setPeerCases(
        cRes.data.filter(
          (c) => !c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED' && c.case_status === 'ACTIVE'
        )
      );
      setPeerRecipients(rRes.data);
    } catch {
      // Non-fatal
    } finally {
      setPeerCasesLoading(false);
    }
  }, [peerDrawerOpen, peerCaseSearch]);

  useEffect(() => {
    loadPeerTransferResources();
  }, [loadPeerTransferResources]);

  const loadDirectResources = useCallback(async () => {
    if (!isManagement || !directDrawerOpen) return;
    setDirectCasesLoading(true);
    try {
      const qs = new URLSearchParams({ per_page: '80' });
      if (directCaseSearch.trim()) qs.set('q', directCaseSearch.trim());
      if (directCityFilter) qs.set('city', directCityFilter);
      if (directBucketFilter) qs.set('bucket', directBucketFilter);
      if (directFeedbackFilter) qs.set('standard_feedback', directFeedbackFilter);
      const [cRes, uRes, fRes] = await Promise.all([
        apiRequest<CaseRecord[]>(`/cases?${qs.toString()}`),
        apiRequest<UserRecord[]>('/users?status=ACTIVE&per_page=200'),
        apiRequest<{ cities: string[]; buckets: string[] }>('/cases/facets'),
      ]);
      setDirectCases(
        cRes.data.filter(
          (c) =>
            !c.is_locked &&
            c.settlement_status !== 'CONFIRMED_SETTLED' &&
            c.case_status !== 'RELEASE_REQUESTED' &&
            c.case_status !== 'ALREADY_PAID'
        )
      );
      setDirectExecs(uRes.data.filter((u) => u.role === 'EMPLOYEE' || u.role === 'MANAGEMENT'));
      setDirectCities(fRes.data.cities ?? []);
      setDirectBuckets(fRes.data.buckets ?? []);
    } catch {
      // Non-fatal
    } finally {
      setDirectCasesLoading(false);
    }
  }, [isManagement, directDrawerOpen, directCaseSearch, directCityFilter, directBucketFilter, directFeedbackFilter]);

  useEffect(() => {
    loadDirectResources();
  }, [loadDirectResources]);

  const handleSubmitPeerTransfer = async () => {
    if (!peerTargetUserId || peerSelectedCaseIds.length === 0 || !peerReason.trim()) {
      pushToast({ kind: 'error', title: 'Select cases, receiving executive, and handover reason' });
      return;
    }
    setPeerSubmitting(true);
    try {
      const res = await apiRequest<{ id: number; status: string; requires_management_approval: boolean; cases_count: number }>('/transfers', {
        method: 'POST',
        body: {
          receiving_user_id: Number(peerTargetUserId),
          case_ids: peerSelectedCaseIds,
          reason: peerReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: `Transfer #${res.data.id} sent (${res.data.cases_count} cases)`,
        message: 'Receiving executive has been notified via Bell alert.',
        requestId: res.requestId,
      });
      setPeerDrawerOpen(false);
      setPeerSelectedCaseIds([]);
      setPeerReason('');
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Peer transfer failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setPeerSubmitting(false);
    }
  };

  const handleConfirmAccept = async () => {
    if (!acceptTarget) return;
    try {
      const res = await apiRequest<{ status: string }>(`/transfers/${acceptTarget.id}/accept`, {
        method: 'POST',
        body: { reason: 'Accepted by receiving executive.' },
      });
      setIneligibleBanner(null);
      pushToast({
        kind: 'success',
        title:
          res.data.status === 'PENDING_MANAGEMENT'
            ? 'Accepted — awaiting Management approval'
            : 'Transfer accepted & ownership moved',
        requestId: res.requestId,
      });
      setAcceptTarget(null);
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.code === 'TRANSFER_ITEMS_INELIGIBLE') {
          setIneligibleBanner({
            transferId: acceptTarget.id,
            message: err.message,
            agreements: err.fields?.ineligible_agreements ?? '',
          });
          setAcceptTarget(null);
        }
        pushToast({ kind: 'error', title: 'Transfer accept blocked', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleConfirmApprove = async () => {
    if (!approveTarget) return;
    try {
      const res = await apiRequest(`/transfers/${approveTarget.id}/approve`, {
        method: 'POST',
        body: { reason: 'Approved by management.' },
      });
      setIneligibleBanner(null);
      pushToast({
        kind: 'success',
        title: 'Transfer approved & ownership moved atomically',
        requestId: res.requestId,
      });
      setApproveTarget(null);
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.code === 'TRANSFER_ITEMS_INELIGIBLE') {
          setIneligibleBanner({
            transferId: approveTarget.id,
            message: err.message,
            agreements: err.fields?.ineligible_agreements ?? '',
          });
          setApproveTarget(null);
        }
        pushToast({ kind: 'error', title: 'Approval blocked', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    try {
      const res = await apiRequest(`/transfers/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: {},
      });
      pushToast({ kind: 'info', title: 'Transfer request cancelled', requestId: res.requestId });
      setCancelTarget(null);
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Cancel failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const handleRejectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !rejectReason.trim()) return;
    setRejectBusy(true);
    try {
      const res = await apiRequest(`/transfers/${rejectTarget.id}/reject`, {
        method: 'POST',
        body: { reason: rejectReason.trim() },
      });
      pushToast({
        kind: 'info',
        title: 'Transfer request rejected',
        message: 'Original executive retains case ownership.',
        requestId: res.requestId,
      });
      setRejectTarget(null);
      setRejectReason('');
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Reject failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setRejectBusy(false);
    }
  };

  const handleConfirmDirectReassign = async () => {
    if (!directTargetUserId || directSelectedCaseIds.length === 0 || !directReason.trim()) return;
    try {
      const res = await apiRequest<{ reassigned_count: number }>('/transfers/direct-reassign', {
        method: 'POST',
        body: {
          target_user_id: Number(directTargetUserId),
          case_ids: directSelectedCaseIds,
          reason: directReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: `Reassigned ${res.data.reassigned_count} case(s)`,
        message: 'Ownership intervals updated directly by Management.',
        requestId: res.requestId,
      });
      setDirectConfirmOpen(false);
      setDirectDrawerOpen(false);
      setDirectSelectedCaseIds([]);
      setDirectReason('');
      notifyQueuesUpdated();
      await loadTransfers();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Direct reassignment failed', message: err.message, requestId: err.requestId });
      }
    }
  };

  const directSelectedSummary = useMemo(() => {
    const chosen = directCases.filter((c) => directSelectedCaseIds.includes(c.id));
    const exec = directExecs.find((u) => String(u.id) === directTargetUserId);
    const totalPos = sumDecimalStrings(chosen.map((c) => c.principal_outstanding));
    return [
      { label: 'Cases to Reassign', value: formatCount(directSelectedCaseIds.length) },
      { label: 'Total POS', value: formatINR(totalPos) },
      { label: 'Target Executive', value: exec ? `${exec.full_name} (${exec.employee_code})` : '—' },
    ];
  }, [directCases, directSelectedCaseIds, directExecs, directTargetUserId]);

  const transferKpis = useMemo(() => {
    const pendingRec = transfers.filter((t) => t.status === 'PENDING_RECIPIENT').length;
    const pendingMgmt = transfers.filter((t) => t.status === 'PENDING_MANAGEMENT').length;
    const completedPeer = transfers.filter(
      (t) =>
        (t.status === 'ACCEPTED' || t.status === 'APPROVED') &&
        t.request_kind !== 'MANAGEMENT_DIRECT_REASSIGN'
    ).length;
    const directReassign = transfers.filter(
      (t) => t.request_kind === 'MANAGEMENT_DIRECT_REASSIGN'
    ).length;
    return { pendingRec, pendingMgmt, completedPeer, directReassign };
  }, [transfers]);

  const executiveOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const tr of transfers) {
      if (tr.requesting_user_name) map.set(String(tr.requesting_user_id), tr.requesting_user_name);
      if (tr.receiving_user_name) map.set(String(tr.receiving_user_id), tr.receiving_user_name);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [transfers]);

  const filteredTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transfers.filter((tr) => {
      if (kindFilter === 'PEER' && tr.request_kind === 'MANAGEMENT_DIRECT_REASSIGN') return false;
      if (kindFilter === 'DIRECT' && tr.request_kind !== 'MANAGEMENT_DIRECT_REASSIGN') return false;
      if (
        execFilter &&
        String(tr.requesting_user_id) !== execFilter &&
        String(tr.receiving_user_id) !== execFilter
      ) {
        return false;
      }
      if (q) {
        const matchHeader =
          String(tr.id).includes(q) ||
          (tr.requesting_user_name ?? '').toLowerCase().includes(q) ||
          (tr.receiving_user_name ?? '').toLowerCase().includes(q) ||
          tr.reason.toLowerCase().includes(q);
        const matchItem = (tr.items ?? []).some(
          (it) =>
            it.agreement_id.toLowerCase().includes(q) ||
            (it.customer_name ?? '').toLowerCase().includes(q) ||
            (it.city ?? '').toLowerCase().includes(q)
        );
        if (!matchHeader && !matchItem) return false;
      }
      return true;
    });
  }, [transfers, kindFilter, execFilter, searchQuery]);

  const getAgeingBadge = (tr: TransferRequestRecord) => {
    if (tr.status !== 'PENDING_RECIPIENT' && tr.status !== 'PENDING_MANAGEMENT') return null;
    const ms = Math.max(0, Date.now() - Date.parse(tr.created_at));
    const hrs = Math.floor(ms / 3600000);
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    const label = days > 0 ? `Waiting ${days}d ${remHrs}h` : `Waiting ${Math.max(1, hrs)}h`;
    const isSlow = hrs >= 12;
    return (
      <span
        style={{
          backgroundColor: isSlow ? 'var(--status-warn-bg)' : 'var(--bg-subtle)',
          color: isSlow ? 'var(--status-warn-fg)' : 'var(--text-secondary)',
        }}
        className="text-[11px] px-2 py-0.5 rounded font-semibold tabular-nums"
      >
        {isSlow ? `Slow · ${label}` : label}
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-5 pb-16 md:pb-0">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Case Transfers &amp; Handover Desk
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {isManagement
              ? 'Monitor executive-to-executive peer transfers, approve pending handovers, or execute Direct Reassignment.'
              : 'Transfer cases directly to another authorized executive, or accept incoming colleague handovers.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isManagement && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setPeerDrawerOpen(true)}
              iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
            >
              + New Peer Transfer
            </Button>
          )}
          {isManagement && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setDirectDrawerOpen(true)}
              iconLeft={<UserCheck className="w-3.5 h-3.5" />}
            >
              Direct Reassignment
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={loadTransfers}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Clear Transfer vs Release Guide */}
      <div className="px-3.5 py-2.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[12px] text-[var(--text-secondary)]">
        <strong className="text-[var(--text-primary)]">Transfer Guide:</strong>{' '}
        <strong>Transfer</strong> = Executive apne level par kisi doosre authorized Executive ko case handover kar raha hai (recipient Accept karte hi bell notification &amp; ownership update hoti hai). Agar case Company Pool me wapas bhejna ho, toh <strong>Releases</strong> page use karein.
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wide">With Recipient (Peer)</div>
          <div className="text-[20px] font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
            {formatCount(transferKpis.pendingRec)}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wide">Pending Mgmt Approval</div>
          <div className="text-[20px] font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
            {formatCount(transferKpis.pendingMgmt)}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wide">Completed Peer Transfers</div>
          <div className="text-[20px] font-bold text-[var(--status-ok-fg)] tabular-nums mt-0.5">
            {formatCount(transferKpis.completedPeer)}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3">
          <div className="text-[11px] text-[var(--text-muted)] uppercase tracking-wide">Mgmt Direct Reassign</div>
          <div className="text-[20px] font-bold text-[var(--brand-primary)] tabular-nums mt-0.5">
            {formatCount(transferKpis.directReassign)}
          </div>
        </div>
      </div>

      {/* Tabs & Unified Search / Filter Bar */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-default)] pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Transfer scope tabs" className="flex items-center gap-1 overflow-x-auto">
            {(isManagement
              ? [
                  { key: 'all' as const, label: 'All Organization Transfers' },
                  { key: 'incoming' as const, label: 'Incoming to Me' },
                  { key: 'outgoing' as const, label: 'Outgoing from Me' },
                ]
              : [
                  { key: 'incoming' as const, label: 'Incoming Transfers' },
                  { key: 'outgoing' as const, label: 'Outgoing Requests' },
                ]
            ).map((t) => {
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.key)}
                  className={`focus-ring px-3.5 py-2 text-[13px] font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              aria-label="Search transfers"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Agreement ID, exec, reason…"
              className="focus-ring w-full min-h-[36px] pl-9 pr-3 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>
          <select
            aria-label="Filter by transfer type"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as 'ALL' | 'PEER' | 'DIRECT')}
            className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="ALL">All Types (Peer + Direct)</option>
            <option value="PEER">Executive Peer Transfers</option>
            <option value="DIRECT">Mgmt Direct Reassignments</option>
          </select>
          <select
            aria-label="Filter by executive"
            value={execFilter}
            onChange={(e) => setExecFilter(e.target.value)}
            className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Executives</option>
            {executiveOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter transfers by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="focus-ring min-h-[36px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Statuses</option>
            <option value="PENDING_RECIPIENT">Pending Recipient</option>
            <option value="PENDING_MANAGEMENT">Pending Management</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
      </div>

      {/* Atomic Batch Failure Banner */}
      {ineligibleBanner && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            color: 'var(--status-danger-fg)',
          }}
          className="p-4 rounded-[8px] border border-[var(--status-danger-fg)]/30 flex items-start justify-between gap-3 text-[13px]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                Atomic Batch Transfer #{ineligibleBanner.transferId} Blocked
              </div>
              <div className="mt-0.5">{ineligibleBanner.message}</div>
              {ineligibleBanner.agreements && (
                <div className="mt-1 font-mono text-[12px]">
                  Ineligible agreements: {ineligibleBanner.agreements}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIneligibleBanner(null)}
            aria-label="Dismiss error banner"
            className="p-1 rounded hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Transfers List */}
      {loading ? (
        <div className="flex flex-col gap-3 animate-pulse">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-36 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-default)]" />
          ))}
        </div>
      ) : error ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-8 text-center">
          <p className="text-[13px] text-[var(--status-danger-fg)] mb-3">{error}</p>
          <Button variant="secondary" size="sm" onClick={loadTransfers}>
            Retry
          </Button>
        </div>
      ) : filteredTransfers.length === 0 ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-12 text-center flex flex-col items-center gap-2">
          <ArrowRightLeft className="w-8 h-8 text-[var(--text-muted)]" aria-hidden="true" />
          <div className="text-[15px] font-semibold text-[var(--text-primary)]">
            No transfer requests match your filters
          </div>
          <p className="text-[13px] text-[var(--text-muted)] m-0 max-w-md">
            {isManagement
              ? 'Batch peer transfers, slow pending handovers, or Direct Reassignments will appear here.'
              : 'Click "+ New Peer Transfer" above to send active cases directly to an authorized colleague.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filteredTransfers.map((tr) => {
            const items = tr.items ?? [];
            const totalPos = sumDecimalStrings(items.map((it) => it.principal_outstanding ?? '0.00'));
            const canRecipientAct = tr.receiving_user_id === user?.id && tr.status === 'PENDING_RECIPIENT';
            const canMgmtApprove = isManagement && tr.status === 'PENDING_MANAGEMENT';
            const canMgmtReject =
              isManagement && (tr.status === 'PENDING_MANAGEMENT' || tr.status === 'PENDING_RECIPIENT');
            const canCancel =
              tr.requesting_user_id === user?.id &&
              (tr.status === 'PENDING_RECIPIENT' || tr.status === 'PENDING_MANAGEMENT');

            return (
              <div
                key={tr.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden"
              >
                {/* Card Header */}
                <div className="px-4 py-3.5 border-b border-[var(--border-default)] flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[13px] text-[var(--text-primary)]">
                        Transfer #{tr.id}
                      </span>
                      <StatusBadge status={tr.status} />
                      {tr.request_kind === 'MANAGEMENT_DIRECT_REASSIGN' ? (
                        <span className="text-[11px] px-2 py-0.5 rounded font-semibold bg-[var(--brand-tint)] text-[var(--brand-primary)]">
                          Mgmt Direct Reassignment
                        </span>
                      ) : (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                          {tr.requires_management_approval
                            ? 'Client Rule: Mgmt Sign-Off Required'
                            : 'Fast Peer Transfer (Auto-Move on Accept)'}
                        </span>
                      )}
                      {getAgeingBadge(tr)}
                    </div>

                    <div className="text-[13px] text-[var(--text-primary)] flex flex-wrap items-center gap-1.5">
                      <strong>{tr.requesting_user_name}</strong>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        ({tr.requesting_user_code})
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                      <strong>{tr.receiving_user_name}</strong>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        ({tr.receiving_user_code})
                      </span>
                      <span className="text-[var(--text-muted)]">·</span>
                      <span className="tabular-nums font-medium">
                        {formatCount(items.length)} case(s) · {formatINR(totalPos)}
                      </span>
                    </div>

                    <div className="text-[12px] text-[var(--text-secondary)]">
                      Reason: <span className="text-[var(--text-primary)]">{tr.reason}</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-2">
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      Requested {formatRelativeTime(tr.created_at)} ({formatISTDateTime(tr.created_at)})
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {canRecipientAct && (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => {
                              setRejectReason('');
                              setRejectTarget(tr);
                            }}
                            iconLeft={<XCircle className="w-3.5 h-3.5" />}
                          >
                            Reject
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => setAcceptTarget(tr)}
                            iconLeft={<Check className="w-3.5 h-3.5" />}
                          >
                            Accept Transfer
                          </Button>
                        </>
                      )}

                      {canMgmtApprove && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => setApproveTarget(tr)}
                          iconLeft={<CheckCircle2 className="w-3.5 h-3.5" />}
                        >
                          Approve Transfer
                        </Button>
                      )}

                      {canMgmtReject && !canRecipientAct && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setRejectReason('');
                            setRejectTarget(tr);
                          }}
                          iconLeft={<XCircle className="w-3.5 h-3.5" />}
                        >
                          Reject
                        </Button>
                      )}

                      {canCancel && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setCancelTarget(tr)}
                          iconLeft={<Ban className="w-3.5 h-3.5" />}
                        >
                          Cancel Request
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Stepper + Decision notes */}
                <div className="px-4 py-2.5 bg-[var(--bg-canvas)] border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2">
                  <TransferWorkflowStepper tr={tr} />
                  {(tr.recipient_decision_reason || tr.management_decision_reason) && (
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {tr.management_decision_reason
                        ? `Management note: ${tr.management_decision_reason}`
                        : `Recipient note: ${tr.recipient_decision_reason}`}
                    </div>
                  )}
                </div>

                {/* Cases Table */}
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead className="bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                      <tr>
                        <th className="py-2 px-4 font-medium">Agreement ID</th>
                        <th className="py-2 px-4 font-medium">Customer</th>
                        <th className="py-2 px-4 font-medium">Client</th>
                        <th className="py-2 px-4 font-medium">City / Bucket</th>
                        <th className="py-2 px-4 font-medium text-right">POS</th>
                        <th className="py-2 px-4 font-medium">Item Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {items.map((it) => (
                        <tr
                          key={it.id}
                          onClick={() => {
                            if (isManagement || tr.receiving_user_id === user?.id || tr.requesting_user_id === user?.id) {
                              setInspectCaseId(it.case_id);
                            }
                          }}
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-2 px-4 font-mono font-semibold text-[var(--brand-primary)]">
                            {it.agreement_id}
                          </td>
                          <td className="py-2 px-4 text-[var(--text-primary)]">{it.customer_name || '—'}</td>
                          <td className="py-2 px-4 text-[var(--text-secondary)]">{it.client_name || '—'}</td>
                          <td className="py-2 px-4 text-[var(--text-secondary)]">
                            {it.city} · <span className="font-mono">{it.bucket}</span>
                          </td>
                          <td className="py-2 px-4 text-right font-semibold tabular-nums">
                            {formatINR(it.principal_outstanding ?? '0.00')}
                          </td>
                          <td className="py-2 px-4 font-mono text-[11px] text-[var(--text-muted)]">
                            {it.item_status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Accept ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(acceptTarget)}
        onClose={() => setAcceptTarget(null)}
        onConfirm={handleConfirmAccept}
        title="Accept Batch Transfer"
        description={
          acceptTarget?.requires_management_approval
            ? 'Accepting advances this transfer to Management Approval. Case ownership remains with the sender until Management approves.'
            : 'Accepting atomically moves ownership of all listed cases to you right now. If any case became locked, settled, or reassigned, the entire batch fails cleanly.'
        }
        impactSummary={
          acceptTarget
            ? [
                { label: 'Cases in Batch', value: formatCount(acceptTarget.items?.length ?? 0) },
                {
                  label: 'Total POS',
                  value: formatINR(
                    sumDecimalStrings((acceptTarget.items ?? []).map((i) => i.principal_outstanding ?? '0'))
                  ),
                },
                {
                  label: 'Next Stage',
                  value: acceptTarget.requires_management_approval ? 'Pending Management' : 'Immediate Ownership Move',
                },
              ]
            : undefined
        }
        confirmLabel="Confirm Acceptance"
      />

      {/* Management Approve ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        onConfirm={handleConfirmApprove}
        title="Approve Transfer & Move Ownership"
        description="Approving closes the requesting executive's ownership intervals and assigns all listed cases to the receiving executive in one atomic transaction."
        impactSummary={
          approveTarget
            ? [
                {
                  label: 'Transfer Path',
                  value: `${approveTarget.requesting_user_name} → ${approveTarget.receiving_user_name}`,
                },
                { label: 'Cases in Batch', value: formatCount(approveTarget.items?.length ?? 0) },
                {
                  label: 'Total POS',
                  value: formatINR(
                    sumDecimalStrings((approveTarget.items ?? []).map((i) => i.principal_outstanding ?? '0'))
                  ),
                },
              ]
            : undefined
        }
        confirmLabel="Approve Transfer"
      />

      {/* Cancel ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleConfirmCancel}
        title="Cancel Transfer Request"
        description="Cancelling closes this pending transfer request with no change to case ownership."
        confirmLabel="Cancel Transfer"
      />

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !rejectBusy && setRejectTarget(null)} />
          <form
            onSubmit={handleRejectSubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[460px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">Reject Transfer #{rejectTarget.id}</h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <p className="text-[13px] text-[var(--text-secondary)] m-0">
                Ownership of all {rejectTarget.items?.length ?? 0} case(s) will remain unchanged with{' '}
                <strong>{rejectTarget.requesting_user_name}</strong>.
              </p>
              <label htmlFor="transfer-reject-reason" className="text-[13px] font-medium text-[var(--text-secondary)]">
                Rejection Reason *
              </label>
              <textarea
                id="transfer-reject-reason"
                required
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="State why you cannot accept or approve this transfer…"
                className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRejectTarget(null)} disabled={rejectBusy}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={rejectBusy}>
                Confirm Rejection
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Management Direct Reassignment Drawer */}
      <Drawer
        open={directDrawerOpen}
        onClose={() => setDirectDrawerOpen(false)}
        title="Direct Management Reassignment"
        subtitle="Bypass employee acceptance and move ownership immediately (audited as MANAGEMENT_REASSIGN)"
        widthClass="w-full sm:w-[600px]"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDirectDrawerOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!directTargetUserId || directSelectedCaseIds.length === 0 || !directReason.trim()}
              onClick={() => setDirectConfirmOpen(true)}
            >
              Review Reassignment ({directSelectedCaseIds.length})
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="direct-exec-select" className="text-[13px] font-medium text-[var(--text-secondary)]">
              Target Active Owner (Executive or Management) *
            </label>
            <select
              id="direct-exec-select"
              value={directTargetUserId}
              onChange={(e) => setDirectTargetUserId(e.target.value)}
              className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">Select receiving owner…</option>
              {directExecs.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.employee_code}){u.role === 'MANAGEMENT' ? ' [Mgmt]' : ''} · {u.city ?? 'Any city'} · {u.active_cases_count} cases
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="direct-reason-input" className="text-[13px] font-medium text-[var(--text-secondary)]">
              Mandatory Audit Reason *
            </label>
            <textarea
              id="direct-reason-input"
              rows={2}
              value={directReason}
              onChange={(e) => setDirectReason(e.target.value)}
              placeholder="e.g., City × Feedback bulk coverage or urgent review call"
              className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                Select Eligible Cases ({directSelectedCaseIds.length} selected)
              </span>
              <div className="flex items-center gap-3">
                {directCases.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDirectSelectedCaseIds(directCases.map((c) => c.id))}
                    className="text-[12px] text-[var(--brand-primary)] hover:underline cursor-pointer"
                  >
                    Select visible ({directCases.length})
                  </button>
                )}
                {directSelectedCaseIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDirectSelectedCaseIds([])}
                    className="text-[12px] text-[var(--text-muted)] hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                aria-label="Filter direct reassign by city"
                value={directCityFilter}
                onChange={(e) => setDirectCityFilter(e.target.value)}
                className="focus-ring min-h-[34px] px-2 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Cities</option>
                {directCities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter direct reassign by bucket"
                value={directBucketFilter}
                onChange={(e) => setDirectBucketFilter(e.target.value)}
                className="focus-ring min-h-[34px] px-2 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Buckets</option>
                {directBuckets.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter direct reassign by main feedback"
                value={directFeedbackFilter}
                onChange={(e) => setDirectFeedbackFilter(e.target.value)}
                className="focus-ring min-h-[34px] px-2 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              >
                <option value="">All Main Feedback</option>
                <option value="NEVER_CALLED">Never Called</option>
                <option value="RNR">RNR</option>
                <option value="Non Contactable">Non Contactable</option>
                <option value="PTP">PTP</option>
                <option value="Multiple PTP">Multiple PTP</option>
                <option value="Refuse to Pay">Refuse to Pay</option>
                <option value="Paid">Paid</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>Need multi-feedback City × Bucket bulk reassign across 100+ cases?</span>
              <button
                type="button"
                onClick={() => {
                  setDirectDrawerOpen(false);
                  navigate('/cases');
                }}
                className="text-[var(--brand-primary)] font-medium hover:underline cursor-pointer"
              >
                Open Case Register Bulk Reassign →
              </button>
            </div>

            <div className="relative">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                aria-label="Search cases for direct reassignment"
                value={directCaseSearch}
                onChange={(e) => setDirectCaseSearch(e.target.value)}
                placeholder="Search Agreement ID, customer, mobile…"
                className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
              />
            </div>

            <div className="border border-[var(--border-default)] rounded-[8px] max-h-[300px] overflow-y-auto divide-y divide-[var(--border-default)]">
              {directCasesLoading ? (
                <div className="p-4 text-[12px] text-[var(--text-muted)]">Loading eligible cases…</div>
              ) : directCases.length === 0 ? (
                <div className="p-4 text-[12px] text-[var(--text-muted)]">No eligible cases found.</div>
              ) : (
                directCases.map((c) => {
                  const checked = directSelectedCaseIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className="px-3 py-2.5 flex items-center gap-3 text-[12px] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDirectSelectedCaseIds((prev) =>
                            checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[var(--brand-primary)]">
                            {c.agreement_id}
                          </span>
                          <span className="font-semibold tabular-nums">{formatINR(c.principal_outstanding)}</span>
                        </div>
                        <div className="text-[var(--text-secondary)] truncate">
                          {c.customer_name} · {c.client_code} · Owner: {c.owner_name ?? 'Unassigned'}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </Drawer>

      <ConfirmDialog
        open={directConfirmOpen}
        onClose={() => setDirectConfirmOpen(false)}
        onConfirm={handleConfirmDirectReassign}
        title="Confirm Direct Management Reassignment"
        description="This closes any open ownership intervals immediately and transfers the selected cases directly to the target executive."
        impactSummary={directSelectedSummary}
        confirmLabel="Execute Reassignment"
        requireConfirmWord={directSelectedCaseIds.length >= 10 ? 'CONFIRM' : undefined}
      />

      <Drawer
        open={peerDrawerOpen}
        onClose={() => setPeerDrawerOpen(false)}
        title="Initiate Peer Transfer (Executive Handover)"
        subtitle="Select active cases from your portfolio and transfer them directly to an authorized colleague."
        widthClass="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPeerDrawerOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={peerSubmitting}
              disabled={!peerTargetUserId || peerSelectedCaseIds.length === 0 || !peerReason.trim()}
              onClick={handleSubmitPeerTransfer}
            >
              Send Transfer ({peerSelectedCaseIds.length})
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Receiving Executive (Authorized Colleague) *
            </label>
            <select
              value={peerTargetUserId}
              onChange={(e) => setPeerTargetUserId(e.target.value)}
              className="focus-ring w-full min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              <option value="">Select receiving executive…</option>
              {peerRecipients.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.full_name} ({u.employee_code}){u.city ? ` · ${u.city}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Handover Reason *
            </label>
            <input
              value={peerReason}
              onChange={(e) => setPeerReason(e.target.value)}
              placeholder="e.g. Customer shifted to colleague area / field visit coordination"
              className="focus-ring w-full min-h-[38px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Select Your Active Cases ({peerSelectedCaseIds.length} selected)
              </label>
              <input
                value={peerCaseSearch}
                onChange={(e) => setPeerCaseSearch(e.target.value)}
                placeholder="Search Agreement ID or Customer…"
                className="focus-ring min-h-[32px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] w-60"
              />
            </div>

            <div className="border border-[var(--border-default)] rounded-[6px] max-h-72 overflow-y-auto divide-y divide-[var(--border-default)]">
              {peerCasesLoading ? (
                <div className="p-4 text-[12px] text-[var(--text-muted)]">Loading your eligible cases…</div>
              ) : peerCases.length === 0 ? (
                <div className="p-4 text-[12px] text-[var(--text-muted)]">No eligible active cases found in your portfolio.</div>
              ) : (
                peerCases.map((c) => {
                  const checked = peerSelectedCaseIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className="px-3 py-2.5 flex items-center gap-3 text-[12px] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setPeerSelectedCaseIds((prev) =>
                            checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[var(--brand-primary)]">
                            {c.agreement_id}
                          </span>
                          <span className="font-semibold tabular-nums">{formatINR(c.principal_outstanding)}</span>
                        </div>
                        <div className="text-[var(--text-secondary)] truncate">
                          {c.customer_name} · {c.client_code} · {c.city} ({c.bucket})
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </Drawer>

      <CaseDrawer
        caseId={inspectCaseId}
        onClose={() => setInspectCaseId(null)}
        onUpdated={loadTransfers}
      />
    </div>
  );
}
