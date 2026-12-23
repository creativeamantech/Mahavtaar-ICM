import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRightLeft,
  Filter,
  MessageSquarePlus,
  Phone,
  RefreshCw,
  Search,
  Send,
  UploadCloud,
  X,
} from 'lucide-react';
import { CaseDrawer } from '../components/cases/CaseDrawer';
import { Button } from '../components/ui/Button';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatRelativeTime } from '../lib/format';
import type { CaseRecord, ReleaseReasonRecord, TransferRecipientRecord } from '../types/domain';

interface MyCaseFacets {
  buckets: string[];
  cities: string[];
}

function notifyQueuesUpdated() {
  window.dispatchEvent(new CustomEvent('mahavtaar:queues-updated'));
}

export function MyCasesPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const qParam = searchParams.get('q') ?? '';
  const bucketParam = searchParams.get('bucket') ?? '';
  const cityParam = searchParams.get('city') ?? '';
  const statusParam = searchParams.get('case_status') ?? '';
  const sortKey = searchParams.get('sort') ?? 'principal_outstanding';
  const sortOrder = (searchParams.get('order') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(25, Number(searchParams.get('per_page') ?? 25) || 25));
  const activeCaseId = searchParams.get('caseId') ? Number(searchParams.get('caseId')) : null;

  const [searchInput, setSearchInput] = useState(qParam);
  const [rows, setRows] = useState<CaseRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPos, setTotalPos] = useState('0.00');
  const [facets, setFacets] = useState<MyCaseFacets>({ buckets: [], cities: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);

  // Batch Release Modal
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [reasons, setReasons] = useState<ReleaseReasonRecord[]>([]);
  const [relReasonId, setRelReasonId] = useState('');
  const [relFeedback, setRelFeedback] = useState('');
  const [relRemarks, setRelRemarks] = useState('');
  const [submittingRelease, setSubmittingRelease] = useState(false);

  // Batch Transfer Modal
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [recipients, setRecipients] = useState<TransferRecipientRecord[]>([]);
  const [trRecipientId, setTrRecipientId] = useState('');
  const [trReason, setTrReason] = useState('');
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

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

  useEffect(() => {
    if (searchInput === qParam) return;
    const t = setTimeout(() => {
      updateParams({ q: searchInput.trim() || null });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, qParam, updateParams]);

  const loadFacets = useCallback(async () => {
    try {
      const res = await apiRequest<MyCaseFacets>('/cases/facets');
      setFacets({ buckets: res.data.buckets, cities: res.data.cities });
    } catch {
      // Non-fatal
    }
  }, []);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (qParam) qs.set('q', qParam);
      if (bucketParam) qs.set('bucket', bucketParam);
      if (cityParam) qs.set('city', cityParam);
      if (statusParam) qs.set('case_status', statusParam);
      qs.set('sort', sortKey);
      qs.set('order', sortOrder);
      qs.set('page', String(page));
      qs.set('per_page', String(perPage));

      const res = await apiRequest<CaseRecord[]>(`/cases?${qs.toString()}`);
      setRows(res.data);
      setTotal(res.meta?.total ?? res.data.length);
      setTotalPos(res.meta?.total_pos ?? '0.00');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your cases.');
    } finally {
      setLoading(false);
    }
  }, [qParam, bucketParam, cityParam, statusParam, sortKey, sortOrder, page, perPage]);

  useEffect(() => {
    loadFacets();
  }, [loadFacets]);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const selectedCases = useMemo(
    () => rows.filter((r) => selectedIds.includes(r.id)),
    [rows, selectedIds]
  );

  const selectedActiveCases = useMemo(
    () =>
      selectedCases.filter(
        (c) => c.case_status === 'ACTIVE' && !c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED'
      ),
    [selectedCases]
  );

  const eligibleRecipients = useMemo(() => {
    if (selectedActiveCases.length === 0) return [];
    const clientIds = Array.from(new Set(selectedActiveCases.map((c) => c.client_id)));
    return recipients.filter((r) => clientIds.every((cid) => r.authorized_client_ids.includes(cid)));
  }, [recipients, selectedActiveCases]);

  const openReleaseModal = async () => {
    if (selectedActiveCases.length === 0) {
      pushToast({
        kind: 'info',
        title: 'Select ACTIVE cases',
        message: 'Only unlocked ACTIVE cases can be submitted for release.',
      });
      return;
    }
    setRelRemarks('');
    setRelFeedback(
      selectedActiveCases.length === 1 && selectedActiveCases[0].last_feedback_text
        ? selectedActiveCases[0].last_feedback_text
        : ''
    );
    setReleaseModalOpen(true);
    try {
      const res = await apiRequest<ReleaseReasonRecord[]>('/release-reasons');
      setReasons(res.data);
      if (res.data[0]) setRelReasonId(String(res.data[0].id));
    } catch {
      // Ignore
    }
  };

  const openTransferModal = async () => {
    if (selectedActiveCases.length === 0) {
      pushToast({
        kind: 'info',
        title: 'Select ACTIVE cases',
        message: 'Only unlocked ACTIVE cases can be transferred to a colleague.',
      });
      return;
    }
    setTrReason('');
    setTrRecipientId('');
    setTransferModalOpen(true);
    try {
      const res = await apiRequest<TransferRecipientRecord[]>('/transfers/recipients');
      setRecipients(res.data);
    } catch {
      // Ignore
    }
  };

  const handleBatchReleaseSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!relReasonId || !relFeedback.trim() || !relRemarks.trim() || selectedActiveCases.length === 0) return;
    setSubmittingRelease(true);
    try {
      const res = await apiRequest<{ count: number }>('/releases', {
        method: 'POST',
        body: {
          case_ids: selectedActiveCases.map((c) => c.id),
          release_reason_id: Number(relReasonId),
          remarks: relRemarks.trim(),
          last_action_feedback: relFeedback.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: `Submitted ${res.data.count} release request(s)`,
        message: 'Awaiting Management decision. Ownership remains with you until approved.',
        requestId: res.requestId,
      });
      setReleaseModalOpen(false);
      setSelectedIds([]);
      notifyQueuesUpdated();
      await loadCases();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Release request failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingRelease(false);
    }
  };

  const handleBatchTransferSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!trRecipientId || !trReason.trim() || selectedActiveCases.length === 0) return;
    setSubmittingTransfer(true);
    try {
      const res = await apiRequest<{ cases_count: number; requires_management_approval: boolean }>('/transfers', {
        method: 'POST',
        body: {
          case_ids: selectedActiveCases.map((c) => c.id),
          receiving_user_id: Number(trRecipientId),
          reason: trReason.trim(),
        },
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        kind: 'success',
        title: `Transfer request sent (${res.data.cases_count} case(s))`,
        message: res.data.requires_management_approval
          ? 'Recipient acceptance + Management approval required for at least one selected client.'
          : 'Waiting for receiving colleague acceptance.',
        requestId: res.requestId,
      });
      setTransferModalOpen(false);
      setSelectedIds([]);
      notifyQueuesUpdated();
      await loadCases();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Transfer request failed', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSubmittingTransfer(false);
    }
  };

  if (user?.role === 'MANAGEMENT') {
    return <Navigate to="/cases" replace />;
  }

  const hasFilters = Boolean(qParam || bucketParam || cityParam || statusParam);
  const resetFilters = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams({ page: '1', per_page: String(perPage) }), { replace: true });
  };

  const columns: DataTableColumn<CaseRecord>[] = [
    {
      key: 'agreement_id',
      header: 'Agreement ID',
      sortable: true,
      hideable: false,
      render: (r) => <span className="font-mono font-semibold text-[var(--brand-primary)]">{r.agreement_id}</span>,
      footerRender: () => <span className="text-[12px] text-[var(--text-muted)]">My Total ({formatCount(total)})</span>,
    },
    {
      key: 'customer_name',
      header: 'Customer',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.customer_name}</div>
          <div className="text-[12px] text-[var(--text-muted)] tabular-nums">+91 {r.mobile_number}</div>
        </div>
      ),
    },
    {
      key: 'client_name',
      header: 'Client & Bucket',
      render: (r) => (
        <div>
          <div className="text-[var(--text-primary)]">{r.client_name}</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {r.city} · <span className="font-mono">{r.bucket}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'case_status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.case_status} />,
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
      header: '3-Contact Feedback',
      render: (r) =>
        r.last_standard_feedback || r.last_feedback_text ? (
          <div className="max-w-[230px]">
            <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
              {r.last_standard_feedback ?? 'Legacy'}
              {r.last_non_contactable_reason ? ` (${r.last_non_contactable_reason})` : ''}
              {r.last_feedback_type ? ` · ${r.last_feedback_type}` : ''}
            </div>
            {(r.last_ref1_standard_feedback || r.last_ref2_standard_feedback) && (
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {r.last_ref1_standard_feedback ? `R1: ${r.last_ref1_standard_feedback}` : ''}
                {r.last_ref1_standard_feedback && r.last_ref2_standard_feedback ? ' · ' : ''}
                {r.last_ref2_standard_feedback ? `R2: ${r.last_ref2_standard_feedback}` : ''}
              </div>
            )}
            <div className="truncate text-[11px] text-[var(--text-muted)]">
              {r.last_feedback_text} · {formatRelativeTime(r.last_feedback_at)}
            </div>
          </div>
        ) : (
          <span className="text-[12px] text-[var(--text-muted)]">Pending visit/call</span>
        ),
    },
    {
      key: 'actions',
      header: 'Quick Action',
      hideable: false,
      render: (r) => (
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <a
            href={`tel:+91${r.mobile_number}`}
            aria-label={`Call ${r.customer_name}`}
            className="focus-ring p-1.5 rounded-[6px] border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Phone className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
          <a
            href={`https://wa.me/91${r.mobile_number}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`WhatsApp ${r.customer_name}`}
            className="focus-ring p-1.5 rounded-[6px] border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => updateParams({ caseId: String(r.id) }, false)}
            iconLeft={<MessageSquarePlus className="w-3.5 h-3.5" />}
          >
            Feedback
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5 pb-20 md:pb-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">My Cases</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Assigned portfolio · <strong className="text-[var(--text-primary)] tabular-nums">{formatCount(total)}</strong>{' '}
            cases · POS{' '}
            <strong className="text-[var(--text-primary)] tabular-nums" title={formatINR(totalPos)}>
              {formatINRCompact(totalPos)}
            </strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/telecalling')}
            iconLeft={<Phone className="w-3.5 h-3.5" />}
          >
            Telecalling Queue
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/releases')}
            iconLeft={<UploadCloud className="w-3.5 h-3.5" />}
          >
            My Release Queue
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/transfers?tab=incoming')}
            iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
          >
            Transfers
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadCases}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="lg:col-span-2 relative">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            aria-label="Search my cases"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search Agreement ID, customer, mobile…"
            className="focus-ring w-full min-h-[38px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          />
        </div>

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

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by status"
            value={statusParam}
            onChange={(e) => updateParams({ case_status: e.target.value || null })}
            className="focus-ring flex-1 min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="RELEASE_REQUESTED">Release Requested</option>
            <option value="ALREADY_PAID">Already Paid (Reassigned)</option>
          </select>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters} aria-label="Reset filters" iconLeft={<Filter className="w-3.5 h-3.5" />} />
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadCases}
        hasActiveFilters={hasFilters}
        onResetFilters={resetFilters}
        emptyTitle="No cases assigned yet"
        emptyDescription="Cases distributed to you by Management will appear here."
        onRowClick={(r) => updateParams({ caseId: String(r.id) }, false)}
        page={page}
        perPage={perPage}
        total={total}
        onPageChange={(p) => updateParams({ page: String(p) }, false)}
        onPerPageChange={(pp) => updateParams({ per_page: String(pp), page: '1' }, false)}
        sortKey={sortKey}
        sortOrder={sortOrder}
        onSortChange={(key) =>
          updateParams({ sort: key, order: sortKey === key && sortOrder === 'desc' ? 'asc' : 'desc' }, false)
        }
        selectable
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        bulkActionsRender={(count) => (
          <>
            <Button
              variant="primary"
              size="sm"
              onClick={openReleaseModal}
              iconLeft={<UploadCloud className="w-3.5 h-3.5" />}
            >
              Request Release ({selectedActiveCases.length || count})
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={openTransferModal}
              iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
            >
              Request Transfer ({selectedActiveCases.length || count})
            </Button>
          </>
        )}
        showFooterTotals
        renderMobileCard={(r) => {
          const isChecked = selectedIds.includes(r.id);
          return (
            <div className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    aria-label={`Select ${r.agreement_id}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() =>
                      setSelectedIds((prev) =>
                        isChecked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                      )
                    }
                    className="mt-1"
                  />
                  <div>
                    <div className="font-mono font-semibold text-[13px] text-[var(--brand-primary)]">
                      {r.agreement_id}
                    </div>
                    <div className="font-semibold text-[15px] text-[var(--text-primary)]">{r.customer_name}</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {r.client_code} · {r.city} · {r.bucket}
                    </div>
                  </div>
                </div>
                <StatusBadge status={r.case_status} />
              </div>

              <div className="grid grid-cols-2 gap-2 p-2.5 rounded-[6px] bg-[var(--bg-canvas)] text-[12px]">
                <div>
                  <span className="text-[var(--text-muted)] block">POS</span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatINR(r.principal_outstanding)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block">EMI</span>
                  <span className="font-medium tabular-nums text-[var(--text-primary)]">
                    {formatINR(r.emi_amount)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <a
                  href={`tel:+91${r.mobile_number}`}
                  className="focus-ring flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-primary)] no-underline hover:bg-[var(--bg-subtle)]"
                >
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
                </a>
                <a
                  href={`https://wa.me/91${r.mobile_number}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-primary)] no-underline hover:bg-[var(--bg-subtle)]"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp
                </a>
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  onClick={() => updateParams({ caseId: String(r.id) }, false)}
                >
                  Details
                </Button>
              </div>
            </div>
          );
        }}
      />

      {/* Batch Request Release Modal */}
      {releaseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !submittingRelease && setReleaseModalOpen(false)} />
          <form
            onSubmit={handleBatchReleaseSubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[500px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">
                Request Release ({selectedActiveCases.length} ACTIVE case{selectedActiveCases.length === 1 ? '' : 's'})
              </h3>
              <button
                type="button"
                onClick={() => setReleaseModalOpen(false)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3.5">
              <div className="text-[12px] text-[var(--text-muted)]">
                Cases remain under your ownership until Management approves the release.
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="batch-rel-reason" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Release Reason *
                </label>
                <select
                  id="batch-rel-reason"
                  required
                  value={relReasonId}
                  onChange={(e) => setRelReasonId(e.target.value)}
                  className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                >
                  <option value="">Select reason…</option>
                  {reasons.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="batch-rel-fb" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Last Action / Field Feedback *
                </label>
                <input
                  id="batch-rel-fb"
                  required
                  value={relFeedback}
                  onChange={(e) => setRelFeedback(e.target.value)}
                  placeholder="Summary of last call or field visit…"
                  className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="batch-rel-remarks" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Remarks *
                </label>
                <textarea
                  id="batch-rel-remarks"
                  required
                  rows={3}
                  value={relRemarks}
                  onChange={(e) => setRelRemarks(e.target.value)}
                  placeholder="Provide detailed justification for Management review…"
                  className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReleaseModalOpen(false)} disabled={submittingRelease}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={submittingRelease}>
                Submit Release Request
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Request Transfer Modal */}
      {transferModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => !submittingTransfer && setTransferModalOpen(false)} />
          <form
            onSubmit={handleBatchTransferSubmit}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="relative z-10 w-full max-w-[500px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold m-0">
                Request Transfer ({selectedActiveCases.length} ACTIVE case{selectedActiveCases.length === 1 ? '' : 's'})
              </h3>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3.5">
              <div className="text-[12px] text-[var(--text-muted)]">
                Only active colleagues authorized for all selected cases&apos; clients can receive this batch.
              </div>
              {eligibleRecipients.length === 0 ? (
                <div className="p-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px]">
                  No active colleague holds client authorization for all selected cases together. Try selecting cases from a single client.
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="batch-tr-exec" className="text-[13px] font-medium text-[var(--text-secondary)]">
                      Receiving Colleague *
                    </label>
                    <select
                      id="batch-tr-exec"
                      required
                      value={trRecipientId}
                      onChange={(e) => setTrRecipientId(e.target.value)}
                      className="focus-ring min-h-[40px] px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                    >
                      <option value="">Select colleague…</option>
                      {eligibleRecipients.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({u.employee_code}) · {u.city ?? 'Any city'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="batch-tr-reason" className="text-[13px] font-medium text-[var(--text-secondary)]">
                      Transfer Reason *
                    </label>
                    <textarea
                      id="batch-tr-reason"
                      required
                      rows={3}
                      value={trReason}
                      onChange={(e) => setTrReason(e.target.value)}
                      placeholder="Explain territory handover or workload reason…"
                      className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                    />
                  </div>
                </>
              )}
            </div>
            <div className="px-5 py-3.5 bg-[var(--bg-canvas)] border-t border-[var(--border-default)] flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setTransferModalOpen(false)} disabled={submittingTransfer}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={eligibleRecipients.length === 0} loading={submittingTransfer}>
                Send Transfer Request
              </Button>
            </div>
          </form>
        </div>
      )}

      <CaseDrawer
        caseId={activeCaseId}
        onClose={() => updateParams({ caseId: null }, false)}
        onUpdated={loadCases}
      />
    </div>
  );
}
