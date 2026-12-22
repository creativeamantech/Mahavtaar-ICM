import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { SelectInput, TextInput } from '../components/ui/FormFields';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast, type ToastKind } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import {
  ApiRequestError,
  apiRequest,
  downloadAuthenticatedFile,
  generateIdempotencyKey,
} from '../lib/api';
import { parseDelimitedText } from '../lib/csv';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  ClientRecord,
  CollectionsSummaryResponse,
  PaymentDetailResponse,
  PaymentImportPreviewResponse,
  PaymentTransactionRecord,
  PaymentType,
  PaymentUploadBatchRecord,
  SettlementCandidateRecord,
  UserRecord,
} from '../types/domain';

type ManagementTab =
  | 'PENDING_REVIEW'
  | 'EXCEPTIONS'
  | 'ALREADY_PAID_NO_OWNER'
  | 'ROLLBACK'
  | 'PAID'
  | 'UNPAID'
  | 'REVERSED'
  | 'SETTLEMENT'
  | 'UPLOAD';

const PAYMENT_CSV_FIELDS: Array<{
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}> = [
  {
    key: 'agreement_id',
    label: 'Agreement ID',
    required: true,
    aliases: ['agreement_id', 'agreement id', 'loan_id', 'loan id', 'account_no'],
  },
  {
    key: 'source_reference',
    label: 'Source Reference (UTR / Receipt)',
    required: true,
    aliases: ['source_reference', 'utr', 'reference', 'receipt_no', 'ref_no', 'tx_ref'],
  },
  {
    key: 'amount',
    label: 'Amount (INR)',
    required: true,
    aliases: ['amount', 'paid_amount', 'collection_amount', 'amt'],
  },
  {
    key: 'payment_type',
    label: 'Payment Type (DAC / ECS / SPECIAL)',
    required: true,
    aliases: ['payment_type', 'type', 'mode', 'channel'],
  },
  {
    key: 'payment_date',
    label: 'Payment Date (IST)',
    required: true,
    aliases: ['payment_date', 'date', 'tx_date', 'collection_date'],
  },
  {
    key: 'payment_time',
    label: 'Payment Time (IST)',
    required: false,
    aliases: ['payment_time', 'time', 'tx_time', 'collection_time'],
  },
  {
    key: 'decision',
    label: 'Decision (PAID / UNPAID, Optional)',
    required: false,
    aliases: ['decision', 'decision_status', 'paid_status', 'status'],
  },
];

function guessPaymentMapping(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const field of PAYMENT_CSV_FIELDS) {
    const exact = headers.find((h) => h.toLowerCase().trim() === field.key);
    if (exact) {
      map[field.key] = exact;
      continue;
    }
    const alias = headers.find((h) =>
      field.aliases.some((a) => h.toLowerCase().trim() === a || h.toLowerCase().includes(a))
    );
    if (alias) map[field.key] = alias;
  }
  return map;
}

function sumByType(rows: PaymentTransactionRecord[]): {
  dacTotal: string;
  dacCount: number;
  ecsTotal: string;
  ecsCount: number;
  specialTotal: string;
  specialCount: number;
} {
  let dacPaise = 0n;
  let ecsPaise = 0n;
  let specialPaise = 0n;
  let dacCount = 0;
  let ecsCount = 0;
  let specialCount = 0;

  const toP = (val: string): bigint => {
    const clean = (val || '0').trim();
    const [w, f = ''] = clean.split('.');
    return BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  };
  const fmt = (p: bigint): string => {
    const w = p / 100n;
    const f = (p % 100n).toString().padStart(2, '0');
    return `${w.toString()}.${f}`;
  };

  for (const r of rows) {
    const p = toP(r.amount);
    if (r.payment_type === 'DAC') {
      dacPaise += p;
      dacCount++;
    } else if (r.payment_type === 'ECS') {
      ecsPaise += p;
      ecsCount++;
    } else {
      specialPaise += p;
      specialCount++;
    }
  }

  return {
    dacTotal: fmt(dacPaise),
    dacCount,
    ecsTotal: fmt(ecsPaise),
    ecsCount,
    specialTotal: fmt(specialPaise),
    specialCount,
  };
}

export function PaymentsPage() {
  const { user } = useAuth();
  const { pushToast: rawPushToast } = useToast();
  const [searchParams] = useSearchParams();
  const pushToast = useCallback(
    (kind: ToastKind, title: string) => rawPushToast({ kind, title }),
    [rawPushToast]
  );
  const isManagement = user?.role === 'MANAGEMENT';

  const tabParam = searchParams.get('tab') as ManagementTab | null;
  const typeParam = searchParams.get('type') as PaymentType | null;

  const VALID_TABS: ManagementTab[] = [
    'PENDING_REVIEW',
    'EXCEPTIONS',
    'ALREADY_PAID_NO_OWNER',
    'ROLLBACK',
    'PAID',
    'UNPAID',
    'REVERSED',
    'SETTLEMENT',
    'UPLOAD',
  ];

  // Filters
  const [activeTab, setActiveTab] = useState<ManagementTab>(
    tabParam && VALID_TABS.includes(tabParam)
      ? tabParam
      : typeParam
        ? 'PAID'
        : 'PENDING_REVIEW'
  );
  const [searchQ, setSearchQ] = useState('');
  const [filterType, setFilterType] = useState<'' | PaymentType>(
    typeParam && ['DAC', 'ECS', 'SPECIAL'].includes(typeParam) ? typeParam : ''
  );

  const [filterClientId, setFilterClientId] = useState('');
  const [filterExecId, setFilterExecId] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (tabParam && VALID_TABS.includes(tabParam)) {
      setActiveTab(tabParam);
    } else if (typeParam && ['DAC', 'ECS', 'SPECIAL'].includes(typeParam)) {
      setActiveTab('PAID');
    }
    if (typeParam && ['DAC', 'ECS', 'SPECIAL'].includes(typeParam)) {
      setFilterType(typeParam);
    } else if (!typeParam) {
      setFilterType('');
    }
    setPage(1);
  }, [tabParam, typeParam]);

  // Reference options
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [executives, setExecutives] = useState<UserRecord[]>([]);

  // Summary & Transactions
  const [summary, setSummary] = useState<CollectionsSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txLoading, setTxLoading] = useState(false);

  // Selection & Workbench Inspector
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeTxId, setActiveTxId] = useState<number | null>(null);
  const [txDetail, setTxDetail] = useState<PaymentDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [empDrawerOpen, setEmpDrawerOpen] = useState(false);

  // Decision Modal
  const [decisionDialog, setDecisionDialog] = useState<{
    open: boolean;
    mode: 'SINGLE' | 'BULK';
    decision: 'PAID' | 'UNPAID';
    targetTxIds: number[];
    requiresReason: boolean;
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');

  // Resolve Attribution Modal
  const [resolveDialogOpen, setResolveDialogOpen] = useState(false);
  const [resolveOwnerId, setResolveOwnerId] = useState('');
  const [resolveOhId, setResolveOhId] = useState('');
  const [resolveReason, setResolveReason] = useState('');

  // Reversal Modal
  const [reverseDialogOpen, setReverseDialogOpen] = useState(false);
  const [reversalRef, setReversalRef] = useState('');
  const [reversalReason, setReversalReason] = useState('');

  // Settlement Candidates & Modal
  const [settlementCandidates, setSettlementCandidates] = useState<SettlementCandidateRecord[]>([]);
  const [settlementLoading, setSettlementLoading] = useState(false);
  const [settleCandidate, setSettleCandidate] = useState<SettlementCandidateRecord | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleNotes, setSettleNotes] = useState('');

  // Payment CSV Upload Wizard & Batches
  const [uploadStep, setUploadStep] = useState<1 | 2 | 3 | 4>(1);
  const [uploadClientId, setUploadClientId] = useState('');
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadHeaders, setUploadHeaders] = useState<string[]>([]);
  const [uploadRows, setUploadRows] = useState<Array<Record<string, string>>>([]);
  const [duplicatePrompt, setDuplicatePrompt] = useState(false);
  const [duplicateOverrideReason, setDuplicateOverrideReason] = useState('');
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [uploadBatchId, setUploadBatchId] = useState<number | null>(null);
  const [uploadMapping, setUploadMapping] = useState<Record<string, string>>({});
  const [validatingCsv, setValidatingCsv] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<PaymentImportPreviewResponse | null>(null);
  const [skipInvalidRows, setSkipInvalidRows] = useState(false);
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [commitResult, setCommitResult] = useState<{ inserted: number; status: string } | null>(null);
  const [batches, setBatches] = useState<PaymentUploadBatchRecord[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);

  const loadReferenceData = useCallback(async () => {
    if (!isManagement) return;
    try {
      const [cRes, uRes] = await Promise.all([
        apiRequest<ClientRecord[]>('/clients?per_page=200&status=ACTIVE'),
        apiRequest<UserRecord[]>('/users?per_page=200&role=EMPLOYEE'),
      ]);
      setClients(cRes.data);
      setExecutives(uRes.data);
      if (cRes.data.length > 0 && !uploadClientId) {
        setUploadClientId(String(cRes.data[0].id));
      }
    } catch {
      // ignore non-fatal
    }
  }, [isManagement, uploadClientId]);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const params = new URLSearchParams();
      if (isManagement && filterClientId) params.set('client_id', filterClientId);
      if (isManagement && filterExecId) params.set('executive_id', filterExecId);
      if (filterMonth) params.set('month', filterMonth);
      const res = await apiRequest<CollectionsSummaryResponse>(
        `/collections/summary${params.toString() ? `?${params.toString()}` : ''}`
      );
      setSummary(res.data);
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to load collection summary.');
    } finally {
      setSummaryLoading(false);
    }
  }, [isManagement, filterClientId, filterExecId, filterMonth, pushToast]);

  const loadTransactions = useCallback(async () => {
    if (isManagement && (activeTab === 'SETTLEMENT' || activeTab === 'UPLOAD')) return;
    setTxLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: '25',
      });
      if (isManagement) {
        params.set('queue', activeTab);
        if (filterClientId) params.set('client_id', filterClientId);
        if (filterExecId) params.set('executive_id', filterExecId);
      }
      if (filterType) params.set('payment_type', filterType);
      if (filterMonth) params.set('month', filterMonth);
      if (searchQ.trim()) params.set('q', searchQ.trim());

      const res = await apiRequest<PaymentTransactionRecord[]>(`/payments?${params.toString()}`);
      setTransactions(res.data);
      setTxTotal(res.meta?.total ?? res.data.length);
      setSelectedIds([]);
      if (isManagement) {
        setActiveTxId((prev) => {
          if (prev && res.data.some((r) => r.id === prev)) return prev;
          return res.data[0]?.id ?? null;
        });
      }
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to load payments.');
    } finally {
      setTxLoading(false);
    }
  }, [isManagement, activeTab, page, filterClientId, filterExecId, filterType, filterMonth, searchQ, pushToast]);

  const loadTxDetail = useCallback(
    async (txId: number | null) => {
      if (!txId) {
        setTxDetail(null);
        return;
      }
      setDetailLoading(true);
      try {
        const res = await apiRequest<PaymentDetailResponse>(`/payments/${txId}`);
        setTxDetail(res.data);
      } catch (err) {
        pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to inspect payment.');
      } finally {
        setDetailLoading(false);
      }
    },
    [pushToast]
  );

  const loadSettlements = useCallback(async () => {
    if (!isManagement) return;
    setSettlementLoading(true);
    try {
      const res = await apiRequest<SettlementCandidateRecord[]>('/settlements/candidates');
      setSettlementCandidates(res.data);
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to load settlement candidates.');
    } finally {
      setSettlementLoading(false);
    }
  }, [isManagement, pushToast]);

  const loadBatches = useCallback(async () => {
    if (!isManagement) return;
    setBatchesLoading(true);
    try {
      const res = await apiRequest<PaymentUploadBatchRecord[]>('/payments/batches?per_page=25');
      setBatches(res.data);
    } catch {
      // ignore
    } finally {
      setBatchesLoading(false);
    }
  }, [isManagement]);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  useEffect(() => {
    if (isManagement && activeTab !== 'SETTLEMENT' && activeTab !== 'UPLOAD') {
      loadTxDetail(activeTxId);
    }
  }, [isManagement, activeTab, activeTxId, loadTxDetail]);

  useEffect(() => {
    if (isManagement && activeTab === 'SETTLEMENT') {
      loadSettlements();
    } else if (isManagement && activeTab === 'UPLOAD') {
      loadBatches();
    }
  }, [isManagement, activeTab, loadSettlements, loadBatches]);

  const refreshAll = useCallback(async () => {
    window.dispatchEvent(new Event('mahavtaar:queues-updated'));
    await Promise.all([
      loadSummary(),
      loadTransactions(),
      activeTxId ? loadTxDetail(activeTxId) : Promise.resolve(),
      activeTab === 'SETTLEMENT' ? loadSettlements() : Promise.resolve(),
      activeTab === 'UPLOAD' ? loadBatches() : Promise.resolve(),
    ]);
  }, [loadSummary, loadTransactions, activeTxId, loadTxDetail, activeTab, loadSettlements, loadBatches]);

  // Decision Handlers
  const selectedRows = useMemo(
    () => transactions.filter((t) => selectedIds.includes(t.id)),
    [transactions, selectedIds]
  );

  const openSingleDecision = (tx: PaymentTransactionRecord, decision: 'PAID' | 'UNPAID') => {
    setDecisionReason('');
    setDecisionDialog({
      open: true,
      mode: 'SINGLE',
      decision,
      targetTxIds: [tx.id],
      requiresReason: tx.decision_status !== 'PENDING_REVIEW',
    });
  };

  const openBulkDecision = (decision: 'PAID' | 'UNPAID') => {
    const eligible = selectedRows.filter((t) => t.decision_status !== 'REVERSED');
    if (eligible.length === 0) {
      pushToast('info', 'Select at least one non-reversed transaction.');
      return;
    }
    const needsReason = eligible.some((t) => t.decision_status !== 'PENDING_REVIEW');
    setDecisionReason('');
    setDecisionDialog({
      open: true,
      mode: 'BULK',
      decision,
      targetTxIds: eligible.map((t) => t.id),
      requiresReason: needsReason,
    });
  };

  const handleConfirmDecision = async () => {
    if (!decisionDialog) return;
    if (decisionDialog.requiresReason && !decisionReason.trim()) {
      pushToast('error', 'An explicit reason is mandatory when revising an existing decision.');
      return;
    }
    try {
      if (decisionDialog.mode === 'SINGLE') {
        const txId = decisionDialog.targetTxIds[0];
        await apiRequest(`/payments/${txId}/decide`, {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: {
            decision: decisionDialog.decision,
            reason: decisionReason.trim(),
          },
        });
        pushToast('success', `Transaction marked ${decisionDialog.decision}.`);
      } else {
        const res = await apiRequest<{ decided_count: number; decision: string }>('/payments/bulk-decide', {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: {
            transaction_ids: decisionDialog.targetTxIds,
            decision: decisionDialog.decision,
            reason: decisionReason.trim(),
          },
        });
        pushToast('success', `${res.data.decided_count} transaction(s) marked ${res.data.decision}.`);
      }
      setDecisionDialog(null);
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to save payment decision.');
    }
  };

  const decisionImpactSummary = useMemo(() => {
    if (!decisionDialog) return [];
    const targets = transactions.filter((t) => decisionDialog.targetTxIds.includes(t.id));
    const breakdown = sumByType(targets);
    return [
      { label: 'Target Decision', value: decisionDialog.decision },
      { label: 'Transactions Selected', value: formatCount(targets.length) },
      {
        label: 'DAC Total (Separate)',
        value: `${formatINR(breakdown.dacTotal)} (${breakdown.dacCount})`,
      },
      {
        label: 'ECS Total (Separate)',
        value: `${formatINR(breakdown.ecsTotal)} (${breakdown.ecsCount})`,
      },
      {
        label: 'SPECIAL Total (Separate)',
        value: `${formatINR(breakdown.specialTotal)} (${breakdown.specialCount})`,
      },
    ];
  }, [decisionDialog, transactions]);

  // Resolve Exception Attribution Handler
  const openResolveDialog = () => {
    if (!txDetail) return;
    const firstInterval = txDetail.ownership_history[0];
    setResolveOwnerId(firstInterval ? String(firstInterval.owner_id) : executives[0] ? String(executives[0].id) : '');
    setResolveOhId(firstInterval ? String(firstInterval.id) : '');
    setResolveReason('');
    setResolveDialogOpen(true);
  };

  const handleConfirmResolve = async () => {
    if (!txDetail) return;
    if (!resolveOwnerId || !resolveReason.trim()) {
      pushToast('error', 'Select an executive owner and enter a resolution reason.');
      return;
    }
    try {
      await apiRequest(`/payments/${txDetail.transaction.id}/resolve-attribution`, {
        method: 'POST',
        body: {
          attributed_owner_id: Number(resolveOwnerId),
          ownership_history_id: resolveOhId ? Number(resolveOhId) : null,
          reason: resolveReason.trim(),
        },
      });
      pushToast('success', 'Attribution exception resolved and recorded.');
      setResolveDialogOpen(false);
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to resolve attribution.');
    }
  };

  // Reversal Handler
  const handleConfirmReversal = async () => {
    if (!txDetail) return;
    if (!reversalRef.trim() || !reversalReason.trim()) {
      pushToast('error', 'Reversal reference and reason are mandatory.');
      return;
    }
    try {
      await apiRequest(`/payments/${txDetail.transaction.id}/reverse`, {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: {
          reversal_reference: reversalRef.trim(),
          reason: reversalReason.trim(),
        },
      });
      pushToast('success', `Payment reversed under reference ${reversalRef.trim()}.`);
      setReverseDialogOpen(false);
      setReversalRef('');
      setReversalReason('');
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to reverse payment.');
    }
  };

  // Explicit Case Settlement Handler
  const openSettleDialog = (cand: SettlementCandidateRecord) => {
    setSettleCandidate(cand);
    setSettleAmount(cand.total_paid_all_types);
    setSettleNotes('');
  };

  const handleConfirmSettlement = async () => {
    if (!settleCandidate) return;
    if (!settleNotes.trim()) {
      pushToast('error', 'Settlement confirmation notes are mandatory.');
      return;
    }
    try {
      await apiRequest(`/cases/${settleCandidate.case_id}/settle`, {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: {
          settlement_amount: settleAmount.trim() || settleCandidate.total_paid_all_types,
          settlement_notes: settleNotes.trim(),
        },
      });
      pushToast(
        'success',
        `Agreement ${settleCandidate.agreement_id} confirmed as ALREADY_PAID / CONFIRMED_SETTLED.`
      );
      setSettleCandidate(null);
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Failed to confirm settlement.');
    }
  };

  // CSV Upload Wizard Handlers
  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);
    const content = await file.text();
    const { headers, rows } = parseDelimitedText(content);
    setUploadHeaders(headers);
    setUploadRows(rows);
    setUploadMapping(guessPaymentMapping(headers));
    setDuplicatePrompt(false);
    setDuplicateOverrideReason('');
    if (rows.length === 0) {
      pushToast('error', 'Selected CSV/TSV file contains no data rows.');
    }
  };

  const handleUploadBatch = async (allowDuplicate = false) => {
    if (!uploadClientId || uploadRows.length === 0) {
      pushToast('error', 'Select a client and a non-empty payment CSV file.');
      return;
    }
    setUploadingCsv(true);
    try {
      const res = await apiRequest<{ batch_id: number; detected_headers: string[]; total_rows: number }>(
        '/payments/import/upload',
        {
          method: 'POST',
          body: {
            client_id: Number(uploadClientId),
            file_name: uploadFileName || 'payments.csv',
            rows: uploadRows,
            allow_duplicate_file: allowDuplicate,
            duplicate_override_reason: duplicateOverrideReason.trim(),
          },
        }
      );
      setUploadBatchId(res.data.batch_id);
      setUploadStep(2);
      setDuplicatePrompt(false);
      pushToast('success', `Uploaded ${res.data.total_rows} payment rows for mapping.`);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'DUPLICATE_FILE_DETECTED') {
        setDuplicatePrompt(true);
      } else {
        pushToast('error', err instanceof ApiRequestError ? err.message : 'Payment upload failed.');
      }
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleValidateBatch = async () => {
    if (!uploadBatchId) return;
    const missingRequired = PAYMENT_CSV_FIELDS.filter((f) => f.required && !uploadMapping[f.key]);
    if (missingRequired.length > 0) {
      pushToast('error', `Map required field(s): ${missingRequired.map((m) => m.label).join(', ')}`);
      return;
    }
    setValidatingCsv(true);
    try {
      const res = await apiRequest<PaymentImportPreviewResponse>(
        `/payments/import/${uploadBatchId}/validate`,
        {
          method: 'POST',
          body: { mapping: uploadMapping },
        }
      );
      setUploadPreview(res.data);
      setSkipInvalidRows(false);
      setUploadStep(3);
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Validation failed.');
    } finally {
      setValidatingCsv(false);
    }
  };

  const handleCommitBatch = async () => {
    if (!uploadBatchId) return;
    try {
      const res = await apiRequest<{ batch_id: number; status: string; inserted_transactions: number }>(
        `/payments/import/${uploadBatchId}/commit`,
        {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: { skip_invalid_rows: skipInvalidRows },
        }
      );
      setCommitDialogOpen(false);
      setCommitResult({
        inserted: res.data.inserted_transactions,
        status: res.data.status,
      });
      setUploadStep(4);
      pushToast('success', `${res.data.inserted_transactions} payment transaction(s) imported.`);
      await refreshAll();
    } catch (err) {
      pushToast('error', err instanceof ApiRequestError ? err.message : 'Commit failed.');
    }
  };

  const resetWizard = () => {
    setUploadStep(1);
    setUploadFileName('');
    setUploadHeaders([]);
    setUploadRows([]);
    setUploadBatchId(null);
    setUploadMapping({});
    setUploadPreview(null);
    setCommitResult(null);
    setDuplicatePrompt(false);
    setDuplicateOverrideReason('');
  };

  // Employee View Columns
  const employeeColumns: DataTableColumn<PaymentTransactionRecord>[] = useMemo(
    () => [
      {
        key: 'tx',
        header: 'Transaction / Ref',
        render: (r) => (
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                {r.transaction_code}
              </span>
              {r.is_rollback_payment && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--status-rollback-bg)] text-[var(--status-rollback-fg)]">
                  Rollback
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">{r.source_reference}</div>
          </div>
        ),
      },
      {
        key: 'case',
        header: 'Agreement & Customer',
        render: (r) => (
          <div>
            <div className="font-medium text-[var(--text-primary)] tabular-nums">{r.agreement_id}</div>
            <div className="text-[12px] text-[var(--text-muted)] truncate max-w-[180px]">
              {r.customer_name} · {r.client_code}
            </div>
          </div>
        ),
      },
      {
        key: 'type',
        header: 'Type',
        render: (r) => <StatusBadge status={r.payment_type} />,
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        render: (r) => (
          <span
            className={`font-semibold tabular-nums ${
              r.decision_status === 'REVERSED' || r.decision_status === 'UNPAID'
                ? 'line-through text-[var(--text-muted)]'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {formatINR(r.amount)}
          </span>
        ),
      },
      {
        key: 'ts',
        header: 'Payment Timestamp (IST)',
        render: (r) => (
          <div className="text-[12px] text-[var(--text-secondary)]">
            {r.payment_ts ? formatISTDateTime(r.payment_ts) : r.raw_timestamp_string}
          </div>
        ),
      },
      {
        key: 'decision',
        header: 'Decision',
        render: (r) => <StatusBadge status={r.decision_status} />,
      },
      {
        key: 'attr',
        header: 'Attribution',
        render: (r) => <StatusBadge status={r.attribution_status} />,
      },
    ],
    []
  );

  // Settlement Table Columns
  const settlementColumns: DataTableColumn<SettlementCandidateRecord>[] = useMemo(
    () => [
      {
        key: 'agreement',
        header: 'Agreement & Borrower',
        render: (r) => (
          <div>
            <div className="font-semibold text-[var(--text-primary)] tabular-nums">{r.agreement_id}</div>
            <div className="text-[12px] text-[var(--text-muted)]">
              {r.customer_name} · {r.client_code}
            </div>
          </div>
        ),
      },
      {
        key: 'owner',
        header: 'Owner',
        render: (r) => (
          <span className="text-[13px] text-[var(--text-secondary)]">
            {r.owner_name ?? 'Unassigned / Closed'}
          </span>
        ),
      },
      {
        key: 'dac',
        header: 'Paid DAC',
        align: 'right',
        render: (r) => (
          <span className="tabular-nums font-medium" style={{ color: 'var(--pay-dac)' }}>
            {formatINR(r.paid_dac)}
          </span>
        ),
      },
      {
        key: 'ecs',
        header: 'Paid ECS',
        align: 'right',
        render: (r) => (
          <span className="tabular-nums font-medium" style={{ color: 'var(--pay-ecs)' }}>
            {formatINR(r.paid_ecs)}
          </span>
        ),
      },
      {
        key: 'special',
        header: 'Paid SPECIAL',
        align: 'right',
        render: (r) => (
          <span className="tabular-nums font-medium" style={{ color: 'var(--pay-special)' }}>
            {formatINR(r.paid_special)}
          </span>
        ),
      },
      {
        key: 'fc',
        header: 'Approx. Foreclosure',
        align: 'right',
        render: (r) => (
          <span className="tabular-nums font-semibold text-[var(--text-primary)]">
            {formatINR(r.approximate_foreclosure_amount)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Settlement Status',
        render: (r) => <StatusBadge status={r.settlement_status} />,
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (r) =>
          r.settlement_status === 'CONFIRMED_SETTLED' ? (
            <span className="inline-flex items-center gap-1 text-[12px] text-[var(--status-teal-fg)] font-medium">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Settled
            </span>
          ) : (
            <Button
              size="sm"
              variant={r.settlement_status === 'PENDING_CONFIRMATION' ? 'primary' : 'secondary'}
              onClick={() => openSettleDialog(r)}
            >
              Confirm Settlement
            </Button>
          ),
      },
    ],
    []
  );

  const batchColumns: DataTableColumn<PaymentUploadBatchRecord>[] = useMemo(
    () => [
      {
        key: 'file',
        header: 'Batch / File',
        render: (b) => (
          <div>
            <div className="font-medium text-[var(--text-primary)]">
              #{b.id} · {b.original_filename}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              {b.client_name} · {b.uploaded_by_name}
            </div>
          </div>
        ),
      },
      {
        key: 'rows',
        header: 'Rows',
        render: (b) => (
          <div className="text-[12px] tabular-nums">
            <span className="font-medium text-[var(--text-primary)]">{b.valid_rows} valid</span>
            <span className="text-[var(--text-muted)]">
              {' '}
              / {b.total_rows} · {b.error_rows} err · {b.duplicate_rows} dup
            </span>
          </div>
        ),
      },
      {
        key: 'attr',
        header: 'Timestamp Attribution',
        render: (b) => (
          <div className="text-[12px] tabular-nums">
            <span className="text-[var(--status-ok-fg)] font-medium">{b.attributed_rows} attributed</span>
            {' · '}
            <span className={b.exception_rows > 0 ? 'text-[var(--status-danger-fg)] font-medium' : 'text-[var(--text-muted)]'}>
              {b.exception_rows} exceptions
            </span>
          </div>
        ),
      },
      {
        key: 'amt',
        header: 'Valid Amount',
        align: 'right',
        render: (b) => <span className="font-semibold tabular-nums">{formatINR(b.total_amount)}</span>,
      },
      {
        key: 'created',
        header: 'Created (IST)',
        render: (b) => <span className="text-[12px] text-[var(--text-muted)]">{formatISTDateTime(b.created_at)}</span>,
      },
    ],
    []
  );

  const toggleSelectAll = () => {
    const selectable = transactions.filter((t) => t.decision_status !== 'REVERSED').map((t) => t.id);
    if (selectable.length === 0) return;
    if (selectedIds.length === selectable.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectable);
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // =========================================================================
  // EMPLOYEE VIEW: My Collections (Read-Only, Strictly Separated DAC/ECS/SPECIAL)
  // =========================================================================
  if (!isManagement) {
    return (
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">My Collections</h1>
            <p className="text-[13px] text-[var(--text-muted)] m-0 mt-1">
              Payments attributed to your ownership intervals at exact payment timestamp. DAC, ECS, and SPECIAL are always tracked separately.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
            onClick={refreshAll}
          >
            Refresh
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="My DAC Collection (Realized)"
            value={summary ? formatINRCompact(summary.dac.paid_total) : '₹0'}
            exactValueTooltip={summary ? formatINR(summary.dac.paid_total) : undefined}
            secondaryValue={
              summary
                ? `${summary.dac.paid_count} Paid · of which rollback: ${formatINRCompact(summary.dac.rollback_paid_total)} (${summary.dac.rollback_paid_count})`
                : undefined
            }
            definitionTooltip="Confirmed Paid DAC receipts attributed to your ownership or rollback interval at payment timestamp. Excludes ECS, SPECIAL, Unpaid, and Reversed."
            accentColorVar="var(--pay-dac)"
            loading={summaryLoading}
          />
          <KpiCard
            label="My ECS (Separate)"
            value={summary ? formatINRCompact(summary.ecs.paid_total) : '₹0'}
            exactValueTooltip={summary ? formatINR(summary.ecs.paid_total) : undefined}
            secondaryValue={
              summary
                ? `${summary.ecs.paid_count} Paid · of which rollback: ${formatINRCompact(summary.ecs.rollback_paid_total)} (${summary.ecs.rollback_paid_count})`
                : undefined
            }
            definitionTooltip="Electronic Clearing Service transactions tracked separately from field DAC."
            accentColorVar="var(--pay-ecs)"
            loading={summaryLoading}
          />
          <KpiCard
            label="My Special (Separate)"
            value={summary ? formatINRCompact(summary.special.paid_total) : '₹0'}
            exactValueTooltip={summary ? formatINR(summary.special.paid_total) : undefined}
            secondaryValue={
              summary
                ? `${summary.special.paid_count} Paid · of which rollback: ${formatINRCompact(summary.special.rollback_paid_total)} (${summary.special.rollback_paid_count})`
                : undefined
            }
            definitionTooltip="Special settlement or OTS adjustments tracked separately from field DAC."
            accentColorVar="var(--pay-special)"
            loading={summaryLoading}
          />
          <KpiCard
            label="Pending Verification"
            value={summary ? formatCount(summary.pending_review_count) : '0'}
            secondaryValue={
              summary
                ? `Reversed: ${formatINR(summary.dac.reversed_total)}`
                : undefined
            }
            definitionTooltip="Payments awaiting Management Paid/Unpaid confirmation."
            loading={summaryLoading}
          />
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <TextInput
              id="emp-pay-search"
              label="Search Agreement / Reference"
              placeholder="Agreement ID, UTR, or customer…"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-[160px]">
            <SelectInput
              id="emp-pay-type"
              label="Payment Type"
              value={filterType}
              onChange={(e) => {
                setFilterType(e.target.value as '' | PaymentType);
                setPage(1);
              }}
            >
              <option value="">All Types</option>
              <option value="DAC">DAC Only</option>
              <option value="ECS">ECS Only</option>
              <option value="SPECIAL">SPECIAL Only</option>
            </SelectInput>
          </div>
          <div className="w-[170px]">
            <TextInput
              id="emp-pay-month"
              label="Month (IST)"
              type="month"
              value={filterMonth}
              onChange={(e) => {
                setFilterMonth(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <DataTable<PaymentTransactionRecord>
          columns={employeeColumns}
          rows={transactions}
          rowKey={(r) => r.id}
          loading={txLoading}
          page={page}
          perPage={25}
          total={txTotal}
          onPageChange={setPage}
          emptyTitle="No attributed payments found"
          emptyDescription="Payments attributed to your ownership intervals will appear here."
          onRowClick={(r) => {
            setActiveTxId(r.id);
            setEmpDrawerOpen(true);
            loadTxDetail(r.id);
          }}
        />

        <Drawer
          open={empDrawerOpen}
          onClose={() => setEmpDrawerOpen(false)}
          title={txDetail ? `Payment ${txDetail.transaction.transaction_code}` : 'Payment Details'}
          widthClass="max-w-[560px]"
        >
          {detailLoading || !txDetail ? (
            <div className="text-[13px] text-[var(--text-muted)] py-8 text-center">Loading payment audit…</div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] text-[var(--text-muted)]">Amount & Type</div>
                  <div className="text-[20px] font-semibold text-[var(--text-primary)] tabular-nums">
                    {formatINR(txDetail.transaction.amount)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={txDetail.transaction.payment_type} />
                  <StatusBadge status={txDetail.transaction.decision_status} />
                </div>
              </div>

              <div className="border border-[var(--border-default)] rounded-[8px] divide-y divide-[var(--border-default)] text-[13px]">
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-[var(--text-muted)]">Agreement</span>
                  <span className="font-semibold tabular-nums">{txDetail.transaction.agreement_id}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-[var(--text-muted)]">Customer</span>
                  <span>{txDetail.transaction.customer_name}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-[var(--text-muted)]">Source Reference</span>
                  <span className="font-mono text-[12px]">{txDetail.transaction.source_reference}</span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-[var(--text-muted)]">Actual Payment Timestamp</span>
                  <span>
                    {txDetail.transaction.payment_ts
                      ? formatISTDateTime(txDetail.transaction.payment_ts)
                      : txDetail.transaction.raw_timestamp_string}
                  </span>
                </div>
                <div className="px-3.5 py-2 flex justify-between">
                  <span className="text-[var(--text-muted)]">Attribution</span>
                  <StatusBadge status={txDetail.transaction.attribution_status} />
                </div>
              </div>

              {txDetail.reversal && (
                <div className="border border-[var(--status-danger-bg)] bg-[var(--status-danger-bg)]/30 rounded-[8px] p-3 text-[13px]">
                  <div className="font-semibold text-[var(--status-danger-fg)]">
                    Reversed ({txDetail.reversal.reversal_reference})
                  </div>
                  <div className="text-[var(--text-secondary)] mt-1">{txDetail.reversal.reason}</div>
                </div>
              )}
            </div>
          )}
        </Drawer>
      </div>
    );
  }

  // =========================================================================
  // MANAGEMENT VIEW: Separated Strips + Decision Workbench + Upload + Settle
  // =========================================================================
  const mgmtTabs: Array<{ key: ManagementTab; label: string; count?: number }> = [
    { key: 'PENDING_REVIEW', label: 'Pending Review', count: summary?.pending_review_count },
    { key: 'EXCEPTIONS', label: 'Attribution Exceptions', count: summary?.exceptions_count },
    {
      key: 'ALREADY_PAID_NO_OWNER',
      label: 'Already Paid - No Owner',
      count: summary?.already_paid_no_owner_count,
    },
    { key: 'ROLLBACK', label: 'Rollback Payments', count: summary?.rollback_count },
    { key: 'PAID', label: 'Paid' },
    { key: 'UNPAID', label: 'Unpaid' },
    { key: 'REVERSED', label: 'Reversed' },
    { key: 'SETTLEMENT', label: 'Settlement Confirmation' },
    { key: 'UPLOAD', label: 'Upload & Batches' },
  ];

  const totalPages = Math.max(1, Math.ceil(txTotal / 25));

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Payments & Collections Reconciliation
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] m-0 mt-1">
            Timestamp-based attribution across ownership history, explicit Paid/Unpaid decisions, reversals, and settlement confirmation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Download className="w-4 h-4" aria-hidden="true" />}
            onClick={() =>
              downloadAuthenticatedFile('/payments/template', 'payment_import_template.csv').catch(() =>
                pushToast('error', 'Failed to download template.')
              )
            }
          >
            Template CSV
          </Button>
          <Button
            variant="primary"
            size="sm"
            iconLeft={<Upload className="w-4 h-4" aria-hidden="true" />}
            onClick={() => setActiveTab('UPLOAD')}
          >
            Upload Payment CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
            onClick={refreshAll}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Separated Collection KPI Strip (DAC, ECS, SPECIAL never combined) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="DAC Realized (Direct)"
          value={summary ? formatINRCompact(summary.dac.paid_total) : '₹0'}
          exactValueTooltip={summary ? formatINR(summary.dac.paid_total) : undefined}
          secondaryValue={
            summary
              ? `${summary.dac.paid_count} Paid · of which rollback: ${formatINRCompact(summary.dac.rollback_paid_total)} (${summary.dac.rollback_paid_count})`
              : undefined
          }
          definitionTooltip="Confirmed Paid direct collections. Strictly separated from ECS & SPECIAL."
          accentColorVar="var(--pay-dac)"
          loading={summaryLoading}
        />
        <KpiCard
          label="ECS Tracked (Separate)"
          value={summary ? formatINRCompact(summary.ecs.paid_total) : '₹0'}
          exactValueTooltip={summary ? formatINR(summary.ecs.paid_total) : undefined}
          secondaryValue={
            summary
              ? `${summary.ecs.paid_count} Paid · of which rollback: ${formatINRCompact(summary.ecs.rollback_paid_total)} (${summary.ecs.rollback_paid_count})`
              : undefined
          }
          definitionTooltip="Electronic Clearing Service collections. Never added to executive DAC performance."
          accentColorVar="var(--pay-ecs)"
          loading={summaryLoading}
        />
        <KpiCard
          label="SPECIAL Tracked (Separate)"
          value={summary ? formatINRCompact(summary.special.paid_total) : '₹0'}
          exactValueTooltip={summary ? formatINR(summary.special.paid_total) : undefined}
          secondaryValue={
            summary
              ? `${summary.special.paid_count} Paid · of which rollback: ${formatINRCompact(summary.special.rollback_paid_total)} (${summary.special.rollback_paid_count})`
              : undefined
          }
          definitionTooltip="Special OTS/settlement collections. Never added to executive DAC performance."
          accentColorVar="var(--pay-special)"
          loading={summaryLoading}
        />
        <KpiCard
          label="Action Queues"
          value={
            summary
              ? `${formatCount(summary.pending_review_count)} Pending`
              : '0 Pending'
          }
          secondaryValue={
            summary
              ? `${formatCount(summary.exceptions_count)} Attribution Exceptions`
              : undefined
          }
          definitionTooltip="Transactions awaiting explicit Paid/Unpaid decision or exception attribution resolution."
          loading={summaryLoading}
          onClick={() => setActiveTab('PENDING_REVIEW')}
        />
      </div>

      {/* Tabs */}
      <div className="border-b border-[var(--border-default)] flex items-center gap-1 overflow-x-auto">
        {mgmtTabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setActiveTab(t.key);
                setPage(1);
              }}
              className={`focus-ring px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
                active
                  ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{t.label}</span>
              {typeof t.count === 'number' && t.count > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] rounded bg-[var(--brand-tint)] text-[var(--brand-primary)] tabular-nums">
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Filter Bar for Transaction Workbench */}
      {activeTab !== 'SETTLEMENT' && activeTab !== 'UPLOAD' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div className="lg:col-span-2">
            <TextInput
              id="mgmt-pay-search"
              label="Search Agreement / UTR / Customer"
              placeholder="Agreement ID, source ref, customer, or TX code…"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <SelectInput
            id="mgmt-pay-type"
            label="Payment Type"
            value={filterType}
            onChange={(e) => {
              setFilterType(e.target.value as '' | PaymentType);
              setPage(1);
            }}
          >
            <option value="">All Types (Separated)</option>
            <option value="DAC">DAC</option>
            <option value="ECS">ECS</option>
            <option value="SPECIAL">SPECIAL</option>
          </SelectInput>
          <SelectInput
            id="mgmt-pay-client"
            label="Client"
            value={filterClientId}
            onChange={(e) => {
              setFilterClientId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            id="mgmt-pay-exec"
            label="Attributed Owner"
            value={filterExecId}
            onChange={(e) => {
              setFilterExecId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Executives</option>
            {executives.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.full_name} ({u.employee_code})
              </option>
            ))}
          </SelectInput>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1-5: Split-Pane Decision & Attribution Workbench                */}
      {/* =================================================================== */}
      {activeTab !== 'SETTLEMENT' && activeTab !== 'UPLOAD' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left Queue Pane */}
          <div className="xl:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden flex flex-col">
            {/* Bulk Action Toolbar */}
            <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label="Select all transactions on page"
                  checked={
                    transactions.some((t) => t.decision_status !== 'REVERSED') &&
                    selectedIds.length ===
                      transactions.filter((t) => t.decision_status !== 'REVERSED').length
                  }
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-[var(--border-strong)] cursor-pointer"
                />
                <span className="text-[12px] font-medium text-[var(--text-secondary)] tabular-nums">
                  {selectedIds.length > 0
                    ? `${selectedIds.length} selected`
                    : `${formatCount(txTotal)} record(s)`}
                </span>
              </div>
              {selectedIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    iconLeft={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => openBulkDecision('PAID')}
                  >
                    Mark Selected Paid
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    iconLeft={<XCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => openBulkDecision('UNPAID')}
                  >
                    Mark Selected Unpaid
                  </Button>
                </div>
              )}
            </div>

            {txLoading ? (
              <div className="p-8 text-center text-[13px] text-[var(--text-muted)]">
                Loading payment transactions…
              </div>
            ) : transactions.length === 0 ? (
              <div className="p-10 text-center">
                <Search className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" aria-hidden="true" />
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  No transactions in this queue
                </div>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-1">
                  Adjust filters or upload a new payment reconciliation CSV.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-default)]">
                {transactions.map((tx) => {
                  const isActive = tx.id === activeTxId;
                  const isChecked = selectedIds.includes(tx.id);
                  const canSelect = tx.decision_status !== 'REVERSED';
                  return (
                    <div
                      key={tx.id}
                      onClick={() => setActiveTxId(tx.id)}
                      className={`px-4 py-3 flex items-start gap-3 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[var(--brand-tint)]/60 border-l-2 border-l-[var(--brand-primary)]'
                          : 'hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!canSelect}
                        checked={isChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelectOne(tx.id)}
                        aria-label={`Select ${tx.transaction_code}`}
                        className="mt-1 w-4 h-4 rounded border-[var(--border-strong)] cursor-pointer disabled:opacity-30"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                              {tx.transaction_code}
                            </span>
                            <StatusBadge status={tx.payment_type} />
                            <StatusBadge status={tx.decision_status} />
                            {tx.is_rollback_payment && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--status-rollback-bg)] text-[var(--status-rollback-fg)]">
                                Rollback
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[14px] font-semibold tabular-nums ${
                              tx.decision_status === 'REVERSED' || tx.decision_status === 'UNPAID'
                                ? 'line-through text-[var(--text-muted)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {formatINR(tx.amount)}
                          </span>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="text-[var(--text-secondary)] truncate">
                            <span className="font-medium tabular-nums">{tx.agreement_id}</span> ·{' '}
                            {tx.customer_name} · <span className="text-[var(--text-muted)]">{tx.source_reference}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {tx.attributed_owner_name ? (
                              <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                                <UserCheck className="w-3.5 h-3.5 text-[var(--status-ok-fg)]" aria-hidden="true" />
                                {tx.attributed_owner_name}
                              </span>
                            ) : (
                              <StatusBadge status={tx.attribution_status} />
                            )}
                          </div>
                        </div>

                        <div className="mt-1 text-[11px] text-[var(--text-muted)] flex items-center justify-between">
                          <span>
                            Paid at:{' '}
                            {tx.payment_ts ? formatISTDateTime(tx.payment_ts) : tx.raw_timestamp_string}
                          </span>
                          <span>{tx.client_code}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination */}
            {txTotal > 25 && (
              <div className="px-4 py-2.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between text-[12px]">
                <span className="text-[var(--text-muted)] tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Right Inspector Pane */}
          <div className="xl:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-4">
            {!activeTxId ? (
              <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
                Select a payment transaction on the left to inspect its timestamp attribution and ownership timeline.
              </div>
            ) : detailLoading || !txDetail ? (
              <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
                Loading transaction details…
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--border-default)]">
                  <div>
                    <div className="font-mono text-[12px] text-[var(--text-muted)]">
                      {txDetail.transaction.transaction_code}
                    </div>
                    <div className="text-[22px] font-semibold text-[var(--text-primary)] tabular-nums">
                      {formatINR(txDetail.transaction.amount)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={txDetail.transaction.payment_type} />
                    <StatusBadge status={txDetail.transaction.decision_status} />
                    <StatusBadge status={txDetail.transaction.attribution_status} />
                    {txDetail.transaction.is_rollback_payment && (
                      <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--status-rollback-bg)] text-[var(--status-rollback-fg)]">
                        Rollback Payment
                      </span>
                    )}
                  </div>
                </div>

                {/* Metadata Grid */}
                <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] divide-y divide-[var(--border-default)] text-[12px]">
                  <div className="px-3 py-2 flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Actual Payment Timestamp</span>
                    <span className="font-medium text-[var(--text-primary)] text-right">
                      {txDetail.transaction.payment_ts
                        ? formatISTDateTime(txDetail.transaction.payment_ts)
                        : 'Missing / Unparseable'}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Raw File Timestamp</span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {txDetail.transaction.raw_timestamp_string}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Source Reference</span>
                    <span className="font-mono font-medium text-[var(--text-primary)]">
                      {txDetail.transaction.source_reference}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Matched Case & POS</span>
                    <span className="font-medium tabular-nums text-[var(--text-primary)]">
                      {txDetail.transaction.agreement_id} · {txDetail.transaction.customer_name} (
                      {formatINR(txDetail.transaction.principal_outstanding)})
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Attributed Executive</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {txDetail.transaction.attributed_owner_name
                        ? `${txDetail.transaction.attributed_owner_name} (${txDetail.transaction.attributed_owner_code})`
                        : 'Unattributed (Exception)'}
                    </span>
                  </div>
                </div>

                {/* Reversal Alert if Reversed */}
                {txDetail.reversal && (
                  <div className="border border-[var(--status-danger-bg)] bg-[var(--status-danger-bg)]/30 rounded-[8px] p-3 text-[12px]">
                    <div className="font-semibold text-[var(--status-danger-fg)] flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Linked Reversal Event: {txDetail.reversal.reversal_reference}
                    </div>
                    <p className="m-0 mt-1 text-[var(--text-secondary)]">{txDetail.reversal.reason}</p>
                    <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                      Reversed by {txDetail.reversal.reversed_by_name} on{' '}
                      {formatISTDateTime(txDetail.reversal.reversed_at)}
                    </div>
                  </div>
                )}

                {/* Action Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  {txDetail.transaction.decision_status !== 'REVERSED' && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        iconLeft={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                        onClick={() => openSingleDecision(txDetail.transaction, 'PAID')}
                      >
                        {txDetail.transaction.decision_status === 'PAID' ? 'Confirm Paid' : 'Mark Paid'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        iconLeft={<XCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                        onClick={() => openSingleDecision(txDetail.transaction, 'UNPAID')}
                      >
                        Mark Unpaid
                      </Button>
                    </>
                  )}

                  {txDetail.transaction.attribution_status.startsWith('EXCEPTION_') && (
                    <Button
                      size="sm"
                      variant="secondary"
                      iconLeft={<UserCheck className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={openResolveDialog}
                    >
                      Resolve Attribution
                    </Button>
                  )}

                  {txDetail.transaction.decision_status === 'PAID' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      iconLeft={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => {
                        setReversalRef('');
                        setReversalReason('');
                        setReverseDialogOpen(true);
                      }}
                    >
                      Reverse Payment
                    </Button>
                  )}
                </div>

                {/* Ownership Interval Timeline Proof */}
                <div>
                  <div className="text-[12px] font-semibold text-[var(--text-secondary)] mb-2 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" aria-hidden="true" />
                    Case Ownership History [assigned_at, released_at)
                  </div>
                  {txDetail.ownership_history.length === 0 ? (
                    <div className="text-[12px] text-[var(--text-muted)] bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[6px] p-2.5">
                      Case has never been assigned to an executive.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {txDetail.ownership_history.map((oh) => {
                        const matched = oh.id === txDetail.transaction.ownership_history_id;
                        return (
                          <div
                            key={oh.id}
                            className={`px-3 py-2 rounded-[6px] border text-[12px] ${
                              matched
                                ? 'border-[var(--status-ok-fg)] bg-[var(--status-ok-bg)]/40'
                                : 'border-[var(--border-default)] bg-[var(--bg-canvas)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">
                                {oh.owner_name} ({oh.owner_code})
                              </span>
                              {matched && (
                                <span className="text-[11px] font-semibold text-[var(--status-ok-fg)]">
                                  Matched Interval
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              {formatISTDateTime(oh.assigned_at)} →{' '}
                              {oh.released_at ? formatISTDateTime(oh.released_at) : 'Current Open Owner'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Decision & Attribution Audit */}
                {txDetail.decisions.length > 0 && (
                  <div>
                    <div className="text-[12px] font-semibold text-[var(--text-secondary)] mb-1.5">
                      Decision Audit Trail
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {txDetail.decisions.map((d) => (
                        <div
                          key={d.id}
                          className="px-3 py-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[var(--text-primary)]">
                              {d.previous_decision ?? 'NEW'} → {d.new_decision}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {formatISTDateTime(d.decided_at)}
                            </span>
                          </div>
                          {d.reason && (
                            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                              {d.reason} · by {d.decided_by_name}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 6: Explicit Settlement Confirmation                             */}
      {/* =================================================================== */}
      {activeTab === 'SETTLEMENT' && (
        <div className="flex flex-col gap-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[var(--brand-primary)] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                  Explicit Settlement Confirmation Gate
                </div>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                  Partial payments move cases to PARTIAL_PAID without closing them. Only Management confirmation moves a case to ALREADY_PAID (CONFIRMED_SETTLED), locks it, and closes active executive workload while preserving full history.
                </p>
              </div>
            </div>
          </div>

          <DataTable<SettlementCandidateRecord>
            columns={settlementColumns}
            rows={settlementCandidates}
            rowKey={(r) => r.case_id}
            loading={settlementLoading}
            page={1}
            perPage={Math.max(25, settlementCandidates.length)}
            total={settlementCandidates.length}
            onPageChange={() => {}}
            emptyTitle="No settlement candidates"
            emptyDescription="Cases with confirmed PAID transactions appear here for settlement review."
          />
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 7: Payment CSV Upload Wizard & Batches                          */}
      {/* =================================================================== */}
      {activeTab === 'UPLOAD' && (
        <div className="flex flex-col gap-5">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] pb-3">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)] m-0">
                  Upload Client Payment File (Step {uploadStep} of 4)
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                  All payment timestamps are parsed in Asia/Kolkata (IST) and matched to historical ownership intervals [assigned_at, released_at).
                </p>
              </div>
              {uploadStep > 1 && (
                <Button size="sm" variant="secondary" onClick={resetWizard}>
                  Start New Upload
                </Button>
              )}
            </div>

            {uploadStep === 1 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SelectInput
                  id="pay-upload-client"
                  label="Client Organization"
                  required
                  value={uploadClientId}
                  onChange={(e) => setUploadClientId(e.target.value)}
                >
                  <option value="">Select client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </SelectInput>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="pay-csv-file" className="text-[13px] font-medium text-[var(--text-secondary)]">
                    Payment CSV / TSV File <span className="text-[var(--status-danger-fg)]">*</span>
                  </label>
                  <input
                    id="pay-csv-file"
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleFileChange}
                    className="focus-ring w-full min-h-[40px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  />
                  {uploadRows.length > 0 && (
                    <span className="text-[12px] text-[var(--status-ok-fg)]">
                      Parsed {uploadRows.length} rows ({uploadHeaders.join(', ')})
                    </span>
                  )}
                </div>

                {duplicatePrompt && (
                  <div className="md:col-span-2 bg-[var(--status-warn-bg)] border border-[var(--status-warn-fg)]/40 rounded-[8px] p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--status-warn-fg)]">
                      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Duplicate Payment File Detected for Client
                    </div>
                    <TextInput
                      id="pay-dup-override"
                      label="Override Reason (Mandatory to re-upload identical file)"
                      required
                      value={duplicateOverrideReason}
                      onChange={(e) => setDuplicateOverrideReason(e.target.value)}
                      placeholder="e.g., Re-validating corrected timestamp column"
                    />
                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        loading={uploadingCsv}
                        disabled={!duplicateOverrideReason.trim()}
                        onClick={() => handleUploadBatch(true)}
                      >
                        Upload with Override Reason
                      </Button>
                    </div>
                  </div>
                )}

                <div className="md:col-span-2 flex justify-end">
                  <Button
                    variant="primary"
                    loading={uploadingCsv}
                    disabled={!uploadClientId || uploadRows.length === 0}
                    iconLeft={<Upload className="w-4 h-4" aria-hidden="true" />}
                    onClick={() => handleUploadBatch(false)}
                  >
                    Upload & Map Columns
                  </Button>
                </div>
              </div>
            )}

            {uploadStep === 2 && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {PAYMENT_CSV_FIELDS.map((f) => (
                    <SelectInput
                      key={f.key}
                      id={`map-${f.key}`}
                      label={f.label}
                      required={f.required}
                      value={uploadMapping[f.key] ?? ''}
                      onChange={(e) => setUploadMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                    >
                      <option value="">-- Not Mapped --</option>
                      {uploadHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </SelectInput>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={resetWizard}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    loading={validatingCsv}
                    onClick={handleValidateBatch}
                  >
                    Validate & Preview Timestamp Attribution
                  </Button>
                </div>
              </div>
            )}

            {uploadStep === 3 && uploadPreview && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <KpiCard label="Valid Rows" value={formatCount(uploadPreview.batch.valid_rows)} />
                  <KpiCard
                    label="Timestamp Attributed"
                    value={formatCount(uploadPreview.batch.attributed_rows)}
                    secondaryValue={`${uploadPreview.batch.exception_rows} exception(s)`}
                  />
                  <KpiCard
                    label="Errors / Duplicates"
                    value={`${uploadPreview.batch.error_rows} / ${uploadPreview.batch.duplicate_rows}`}
                  />
                  <KpiCard
                    label="Valid Amount"
                    value={formatINRCompact(uploadPreview.batch.total_amount)}
                    exactValueTooltip={formatINR(uploadPreview.batch.total_amount)}
                  />
                </div>

                {uploadPreview.errors.length > 0 && (
                  <div className="border border-[var(--status-danger-bg)] rounded-[8px] overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-[var(--status-danger-bg)]/40 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--status-danger-fg)]">
                        {uploadPreview.errors.length} Row Error(s) / Duplicate(s) Detected
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        iconLeft={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
                        onClick={() =>
                          downloadAuthenticatedFile(
                            `/payments/import/${uploadPreview.batch.id}/errors`,
                            `payment_import_errors_batch_${uploadPreview.batch.id}.csv`
                          )
                        }
                      >
                        Download Error CSV
                      </Button>
                    </div>
                    <div className="max-h-[180px] overflow-y-auto divide-y divide-[var(--border-default)] text-[12px]">
                      {uploadPreview.errors.map((e) => (
                        <div key={e.id} className="px-3.5 py-2 flex items-center justify-between gap-3">
                          <span>
                            Row {e.row_number} ({e.agreement_id ?? '—'}):{' '}
                            <span className="font-medium">{e.error_message}</span>
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {e.error_code}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {uploadPreview.sample_rows.length > 0 && (
                  <div className="border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
                    <table className="w-full text-[12px] border-collapse">
                      <thead className="bg-[var(--bg-canvas)] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium">Row</th>
                          <th className="text-left px-3 py-2 font-medium">Agreement</th>
                          <th className="text-left px-3 py-2 font-medium">Reference</th>
                          <th className="text-left px-3 py-2 font-medium">Type</th>
                          <th className="text-right px-3 py-2 font-medium">Amount</th>
                          <th className="text-left px-3 py-2 font-medium">Decision</th>
                          <th className="text-left px-3 py-2 font-medium">IST Timestamp</th>
                          <th className="text-left px-3 py-2 font-medium">Attribution</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-default)]">
                        {uploadPreview.sample_rows.map((sr) => (
                          <tr key={sr.id}>
                            <td className="px-3 py-2 tabular-nums">{sr.row_number}</td>
                            <td className="px-3 py-2 tabular-nums font-medium">{sr.agreement_id}</td>
                            <td className="px-3 py-2 font-mono">{sr.source_reference}</td>
                            <td className="px-3 py-2">{sr.payment_type && <StatusBadge status={sr.payment_type} />}</td>
                            <td className="px-3 py-2 text-right tabular-nums font-medium">
                              {sr.amount ? formatINR(sr.amount) : '—'}
                            </td>
                            <td className="px-3 py-2">
                              <StatusBadge
                                status={
                                  sr.raw_decision === 'PAID'
                                    ? 'PAID'
                                    : sr.raw_decision === 'UNPAID'
                                      ? 'UNPAID'
                                      : 'PENDING_REVIEW'
                                }
                              />
                            </td>
                            <td className="px-3 py-2">
                              {sr.payment_ts ? formatISTDateTime(sr.payment_ts) : sr.raw_timestamp_string}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {sr.attribution_status && <StatusBadge status={sr.attribution_status} />}
                                {sr.is_rollback_payment && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--status-rollback-bg)] text-[var(--status-rollback-fg)]">
                                    Rollback
                                  </span>
                                )}
                                {sr.attributed_owner_name && (
                                  <span className="text-[var(--text-secondary)]">
                                    {sr.attributed_owner_name}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {(uploadPreview.batch.error_rows > 0 || uploadPreview.batch.duplicate_rows > 0) && (
                  <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipInvalidRows}
                      onChange={(e) => setSkipInvalidRows(e.target.checked)}
                      className="w-4 h-4 rounded border-[var(--border-strong)]"
                    />
                    <span>Skip invalid & duplicate rows and commit the {uploadPreview.batch.valid_rows} valid row(s)</span>
                  </label>
                )}

                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setUploadStep(2)}>
                    Back to Mapping
                  </Button>
                  <Button
                    variant="primary"
                    disabled={
                      uploadPreview.batch.valid_rows === 0 ||
                      ((uploadPreview.batch.error_rows > 0 || uploadPreview.batch.duplicate_rows > 0) &&
                        !skipInvalidRows)
                    }
                    onClick={() => setCommitDialogOpen(true)}
                  >
                    Commit Payment Batch
                  </Button>
                </div>
              </div>
            )}

            {uploadStep === 4 && commitResult && (
              <div className="py-6 text-center flex flex-col items-center gap-3">
                <CheckCircle2 className="w-10 h-10 text-[var(--status-ok-fg)]" aria-hidden="true" />
                <div className="text-[16px] font-semibold text-[var(--text-primary)]">
                  Payment Batch Committed ({commitResult.status})
                </div>
                <p className="text-[13px] text-[var(--text-muted)] m-0 max-w-lg">
                  {commitResult.inserted} transaction(s) imported. Rows with an explicit CSV decision (PAID/UNPAID) were applied immediately and audited; blank rows remain in Pending Review.
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <Button variant="secondary" onClick={resetWizard}>
                    Upload Another File
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      resetWizard();
                      setActiveTab('PENDING_REVIEW');
                    }}
                  >
                    Open Pending Review Queue
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-3">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
              Payment Upload Batches
            </div>
            <DataTable<PaymentUploadBatchRecord>
              columns={batchColumns}
              rows={batches}
              rowKey={(r) => r.id}
              loading={batchesLoading}
              page={1}
              perPage={Math.max(25, batches.length)}
              total={batches.length}
              onPageChange={() => {}}
              emptyTitle="No payment upload batches yet"
              emptyDescription="Uploaded payment CSV batches will appear here with attribution summaries."
            />
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* DIALOGS                                                             */}
      {/* =================================================================== */}
      {/* Single / Bulk Paid/Unpaid Decision ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(decisionDialog?.open)}
        onClose={() => setDecisionDialog(null)}
        onConfirm={handleConfirmDecision}
        title={
          decisionDialog?.mode === 'BULK'
            ? `Bulk Mark ${decisionDialog.targetTxIds.length} Payment(s) as ${decisionDialog.decision}`
            : `Mark Payment as ${decisionDialog?.decision ?? ''}`
        }
        description="Only Management can confirm Paid or Unpaid decisions. DAC, ECS, and SPECIAL amounts remain strictly separated."
        impactSummary={decisionImpactSummary}
        confirmLabel={`Confirm ${decisionDialog?.decision ?? ''}`}
        confirmVariant={decisionDialog?.decision === 'UNPAID' ? 'danger' : 'primary'}
      >
        <TextInput
          id="pay-decision-reason"
          label={
            decisionDialog?.requiresReason
              ? 'Revision Reason (Mandatory when changing an existing decision)'
              : 'Decision Notes (Optional)'
          }
          required={Boolean(decisionDialog?.requiresReason)}
          value={decisionReason}
          onChange={(e) => setDecisionReason(e.target.value)}
          placeholder="e.g., Matched against client nodal settlement report"
        />
      </ConfirmDialog>

      {/* Resolve Exception Attribution ConfirmDialog */}
      <ConfirmDialog
        open={resolveDialogOpen}
        onClose={() => setResolveDialogOpen(false)}
        onConfirm={handleConfirmResolve}
        title="Resolve Timestamp Attribution Exception"
        description="Assign this exception transaction to the verified executive owner with a mandatory audit reason."
        impactSummary={
          txDetail
            ? [
                { label: 'Transaction', value: txDetail.transaction.transaction_code },
                { label: 'Agreement', value: txDetail.transaction.agreement_id },
                { label: 'Amount', value: formatINR(txDetail.transaction.amount) },
                { label: 'Current Exception', value: txDetail.transaction.attribution_status },
              ]
            : undefined
        }
        confirmLabel="Resolve Attribution"
      >
        <div className="flex flex-col gap-3">
          {txDetail && txDetail.ownership_history.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                Quick-Pick from Case Ownership History
              </span>
              <div className="flex flex-wrap gap-1.5">
                {txDetail.ownership_history.map((oh) => (
                  <button
                    key={oh.id}
                    type="button"
                    onClick={() => {
                      setResolveOwnerId(String(oh.owner_id));
                      setResolveOhId(String(oh.id));
                    }}
                    className={`px-2.5 py-1 text-[12px] rounded border cursor-pointer ${
                      resolveOhId === String(oh.id)
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                        : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {oh.owner_name} ({oh.owner_code})
                  </button>
                ))}
              </div>
            </div>
          )}

          <SelectInput
            id="resolve-owner-select"
            label="Attributed Executive"
            required
            value={resolveOwnerId}
            onChange={(e) => {
              setResolveOwnerId(e.target.value);
              setResolveOhId('');
            }}
          >
            <option value="">Select executive…</option>
            {executives.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.full_name} ({u.employee_code})
              </option>
            ))}
          </SelectInput>

          <TextInput
            id="resolve-reason-input"
            label="Resolution Reason"
            required
            value={resolveReason}
            onChange={(e) => setResolveReason(e.target.value)}
            placeholder="e.g., Confirmed cash receipt date from client MIS"
          />
        </div>
      </ConfirmDialog>

      {/* Reversal ConfirmDialog */}
      <ConfirmDialog
        open={reverseDialogOpen}
        onClose={() => setReverseDialogOpen(false)}
        onConfirm={handleConfirmReversal}
        title="Reverse Confirmed Payment"
        description="Reversing a PAID transaction creates a separate linked reversal record and excludes it from realized collections without deleting financial rows."
        impactSummary={
          txDetail
            ? [
                { label: 'Transaction', value: txDetail.transaction.transaction_code },
                { label: 'Payment Type', value: txDetail.transaction.payment_type },
                { label: 'Reversal Amount', value: formatINR(txDetail.transaction.amount) },
                { label: 'Attributed Owner', value: txDetail.transaction.attributed_owner_name ?? '—' },
              ]
            : undefined
        }
        confirmLabel="Confirm Reversal"
        confirmVariant="danger"
      >
        <div className="flex flex-col gap-3">
          <TextInput
            id="rev-ref-input"
            label="Reversal Reference Number"
            required
            value={reversalRef}
            onChange={(e) => setReversalRef(e.target.value)}
            placeholder="e.g., REV-CHQ-8821"
          />
          <TextInput
            id="rev-reason-input"
            label="Reversal Reason"
            required
            value={reversalReason}
            onChange={(e) => setReversalReason(e.target.value)}
            placeholder="e.g., Cheque bounced / chargeback reported by bank"
          />
        </div>
      </ConfirmDialog>

      {/* Explicit Settlement ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(settleCandidate)}
        onClose={() => setSettleCandidate(null)}
        onConfirm={handleConfirmSettlement}
        title="Confirm Full Case Settlement"
        description="This explicitly marks the case ALREADY_PAID (CONFIRMED_SETTLED), locks it, and closes active executive ownership while keeping all historical intervals and payment attributions intact."
        impactSummary={
          settleCandidate
            ? [
                { label: 'Agreement ID', value: settleCandidate.agreement_id },
                { label: 'Customer', value: settleCandidate.customer_name },
                { label: 'Approx. Foreclosure', value: formatINR(settleCandidate.approximate_foreclosure_amount) },
                { label: 'Paid DAC', value: formatINR(settleCandidate.paid_dac) },
                { label: 'Paid ECS', value: formatINR(settleCandidate.paid_ecs) },
                { label: 'Paid SPECIAL', value: formatINR(settleCandidate.paid_special) },
              ]
            : undefined
        }
        confirmLabel="Confirm Settlement & Lock Case"
        requireConfirmWord="SETTLE"
      >
        <div className="flex flex-col gap-3">
          <TextInput
            id="settle-amt-input"
            label="Confirmed Settlement Amount (INR)"
            value={settleAmount}
            onChange={(e) => setSettleAmount(e.target.value)}
          />
          <TextInput
            id="settle-notes-input"
            label="Settlement Confirmation Notes"
            required
            value={settleNotes}
            onChange={(e) => setSettleNotes(e.target.value)}
            placeholder="e.g., Full OTS closure approved by client NOC team"
          />
        </div>
      </ConfirmDialog>

      {/* Commit Payment CSV Batch ConfirmDialog */}
      <ConfirmDialog
        open={commitDialogOpen}
        onClose={() => setCommitDialogOpen(false)}
        onConfirm={handleCommitBatch}
        title="Commit Payment Import Batch"
        description="Committed rows will enter PENDING_REVIEW with timestamp-matched attribution. No transaction becomes PAID until Management explicitly decides."
        impactSummary={
          uploadPreview
            ? [
                { label: 'Batch ID', value: `#${uploadPreview.batch.id}` },
                { label: 'Client', value: uploadPreview.batch.client_name ?? '—' },
                { label: 'Valid Transactions', value: formatCount(uploadPreview.batch.valid_rows) },
                { label: 'Timestamp Attributed', value: formatCount(uploadPreview.batch.attributed_rows) },
                { label: 'Attribution Exceptions', value: formatCount(uploadPreview.batch.exception_rows) },
                { label: 'Total Batch Amount', value: formatINR(uploadPreview.batch.total_amount) },
              ]
            : undefined
        }
        confirmLabel="Commit Batch"
      />
    </div>
  );
}
