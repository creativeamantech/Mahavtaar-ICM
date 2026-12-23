import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { SelectInput } from '../components/ui/FormFields';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import {
  ApiRequestError,
  apiRequest,
  downloadAuthenticatedFile,
  generateIdempotencyKey,
} from '../lib/api';
import { parseDelimitedText } from '../lib/csv';
import { formatCount, formatISTDateTime } from '../lib/format';
import type { ClientRecord, ImportBatchRecord, ImportPreviewResponse } from '../types/domain';

const TARGET_FIELDS: Array<{
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}> = [
  { key: 'agreement_id', label: 'Agreement ID', required: true, aliases: ['agreement_id', 'agreement id', 'loan_id', 'loan id', 'account_no'] },
  { key: 'customer_name', label: 'Customer Name', required: true, aliases: ['customer_name', 'customer name', 'name', 'borrower_name'] },
  { key: 'mobile_number', label: 'Mobile Number (10 digits)', required: true, aliases: ['mobile_number', 'mobile', 'phone', 'contact', 'mobile number'] },
  { key: 'city', label: 'City', required: true, aliases: ['city', 'location', 'branch_city'] },
  { key: 'state', label: 'State (Optional — auto-inferred from City if blank)', required: false, aliases: ['state', 'region', 'province', 'state_name'] },
  { key: 'bucket', label: 'Bucket (DPD)', required: true, aliases: ['bucket', 'dpd_bucket', 'dpd'] },
  { key: 'emi_amount', label: 'EMI Amount', required: true, aliases: ['emi_amount', 'emi', 'emi amount'] },
  { key: 'principal_outstanding', label: 'Principal Outstanding (POS)', required: true, aliases: ['principal_outstanding', 'pos', 'principal outstanding'] },
  { key: 'bcc_pending', label: 'BCC Pending (Bouncing Charges)', required: false, aliases: ['bcc_pending', 'bcc', 'bouncing charges', 'bounce charges', 'bcc pending'] },
  { key: 'penal_pending', label: 'Penal Pending (Penalty Charges)', required: false, aliases: ['penal_pending', 'penal', 'penalty', 'penal charges', 'penalty charges', 'penal pending'] },
  { key: 'approximate_foreclosure_amount', label: 'Approx. Foreclosure (Auto POS+BCC+Penal if blank)', required: false, aliases: ['approximate_foreclosure_amount', 'foreclosure', 'approx foreclosure', 'foreclosure_amount'] },
  { key: 'ref1_name', label: 'REF 1 Name (Optional)', required: false, aliases: ['ref1_name', 'ref 1 name', 'reference 1 name', 'ref1 contact name', 'reference_1_name'] },
  { key: 'ref1_mobile', label: 'REF 1 Mobile (10 digits, Optional)', required: false, aliases: ['ref1_mobile', 'ref 1 mobile', 'ref 1 number', 'ref1 number', 'reference 1 mobile', 'ref1_phone'] },
  { key: 'ref2_name', label: 'REF 2 Name (Optional)', required: false, aliases: ['ref2_name', 'ref 2 name', 'reference 2 name', 'ref2 contact name', 'reference_2_name'] },
  { key: 'ref2_mobile', label: 'REF 2 Mobile (10 digits, Optional)', required: false, aliases: ['ref2_mobile', 'ref 2 mobile', 'ref 2 number', 'ref2 number', 'reference 2 mobile', 'ref2_phone'] },
];

function guessColumnMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const field of TARGET_FIELDS) {
    const exact = headers.find((h) => h.toLowerCase() === field.key);
    if (exact) {
      mapping[field.key] = exact;
      continue;
    }
    const aliasMatch = headers.find((h) =>
      field.aliases.some((a) => h.toLowerCase().trim() === a || h.toLowerCase().includes(a))
    );
    if (aliasMatch) {
      mapping[field.key] = aliasMatch;
    }
  }
  return mapping;
}

export function ImportsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const isManagement = user?.role === 'MANAGEMENT';

  const [tab, setTab] = useState<'wizard' | 'history'>('wizard');
  const [clients, setClients] = useState<ClientRecord[]>([]);

  // Wizard State (1 = Upload, 2 = Mapping, 3 = Preview, 4 = Done)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [clientId, setClientId] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<Array<Record<string, string>>>([]);

  const [duplicatePrompt, setDuplicatePrompt] = useState(false);
  const [duplicateReason, setDuplicateReason] = useState('');
  const [uploading, setUploading] = useState(false);

  const [batchId, setBatchId] = useState<number | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validating, setValidating] = useState(false);

  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [commitResult, setCommitResult] = useState<{ inserted: number; updated: number; status: string } | null>(null);

  // History State
  const [historyRows, setHistoryRows] = useState<ImportBatchRecord[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPerPage, setHistoryPerPage] = useState(25);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [inspectBatch, setInspectBatch] = useState<ImportPreviewResponse | null>(null);

  const loadClients = useCallback(async () => {
    if (!isManagement) return;
    try {
      const res = await apiRequest<ClientRecord[]>('/clients?per_page=200&status=ACTIVE');
      setClients(res.data);
      if (res.data.length > 0 && !clientId) {
        setClientId(String(res.data[0].id));
      }
    } catch {
      // ignore
    }
  }, [isManagement, clientId]);

  const loadHistory = useCallback(async () => {
    if (!isManagement) return;
    setHistoryLoading(true);
    try {
      const res = await apiRequest<ImportBatchRecord[]>(
        `/imports?page=${historyPage}&per_page=${historyPerPage}`
      );
      setHistoryRows(res.data);
      setHistoryTotal(res.meta?.total ?? res.data.length);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Failed to load import history',
        message: err instanceof Error ? err.message : 'Server error',
      });
    } finally {
      setHistoryLoading(false);
    }
  }, [isManagement, historyPage, historyPerPage, pushToast]);

  useEffect(() => {
    loadClients();
  }, [loadClients]);

  useEffect(() => {
    if (tab === 'history') {
      loadHistory();
    }
  }, [tab, loadHistory]);

  const parseText = (name: string, text: string) => {
    setFileName(name);
    setRawText(text);
    setDuplicatePrompt(false);
    setDuplicateReason('');
    const { headers, rows } = parseDelimitedText(text);
    setParsedHeaders(headers);
    setParsedRows(rows);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      parseText(file.name, String(reader.result ?? ''));
    };
    reader.readAsText(file);
  };

  const handleDownloadTemplate = async () => {
    try {
      const reqId = await downloadAuthenticatedFile(
        '/imports/template',
        'master_allocation_template.csv'
      );
      pushToast({ kind: 'info', title: 'Template downloaded', requestId: reqId });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Template download failed',
        message: err instanceof Error ? err.message : 'Error',
      });
    }
  };

  const handleUpload = async (overrideDuplicate = false) => {
    if (!clientId || parsedRows.length === 0) return;
    setUploading(true);
    try {
      const res = await apiRequest<{ batch_id: number; detected_headers: string[]; total_rows: number }>(
        '/imports/master/upload',
        {
          method: 'POST',
          body: {
            client_id: Number(clientId),
            file_name: fileName || 'pasted_master_allocation.csv',
            rows: parsedRows,
            allow_duplicate_file: overrideDuplicate,
            duplicate_override_reason: overrideDuplicate ? duplicateReason.trim() : undefined,
          },
        }
      );
      setBatchId(res.data.batch_id);
      setMapping(guessColumnMapping(res.data.detected_headers));
      setDuplicatePrompt(false);
      setStep(2);
      pushToast({
        kind: 'success',
        title: `Uploaded ${formatCount(res.data.total_rows)} rows`,
        requestId: res.requestId,
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'DUPLICATE_FILE_DETECTED') {
        setDuplicatePrompt(true);
      } else {
        pushToast({
          kind: 'error',
          title: 'Upload failed',
          message: err instanceof Error ? err.message : 'Unable to upload rows.',
          requestId: err instanceof ApiRequestError ? err.requestId : undefined,
        });
      }
    } finally {
      setUploading(false);
    }
  };

  const missingRequiredMappings = useMemo(
    () => TARGET_FIELDS.filter((f) => f.required && !mapping[f.key]),
    [mapping]
  );

  const handleValidate = async () => {
    if (!batchId || missingRequiredMappings.length > 0) return;
    setValidating(true);
    try {
      const res = await apiRequest<ImportPreviewResponse>(`/imports/${batchId}/validate`, {
        method: 'POST',
        body: { mapping },
      });
      setPreview(res.data);
      setSkipInvalid(false);
      setStep(3);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Validation failed',
        message: err instanceof Error ? err.message : 'Unable to validate batch.',
        requestId: err instanceof ApiRequestError ? err.requestId : undefined,
      });
    } finally {
      setValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!batchId) return;
    const res = await apiRequest<{ batch_id: number; status: string; inserted: number; updated: number }>(
      `/imports/${batchId}/commit`,
      {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: { skip_invalid_rows: skipInvalid },
      }
    );
    setCommitDialogOpen(false);
    setCommitResult(res.data);
    setStep(4);
    pushToast({
      kind: 'success',
      title: 'Master allocation committed',
      message: `${res.data.inserted} inserted, ${res.data.updated} updated`,
      requestId: res.requestId,
    });
  };

  const handleDownloadErrors = async (targetBatchId: number) => {
    try {
      const reqId = await downloadAuthenticatedFile(
        `/imports/${targetBatchId}/errors`,
        `import_errors_batch_${targetBatchId}.csv`
      );
      pushToast({ kind: 'info', title: 'Error report downloaded', requestId: reqId });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Download failed',
        message: err instanceof Error ? err.message : 'Error',
      });
    }
  };

  const resetWizard = () => {
    setStep(1);
    setFileName('');
    setRawText('');
    setParsedHeaders([]);
    setParsedRows([]);
    setDuplicatePrompt(false);
    setDuplicateReason('');
    setBatchId(null);
    setMapping({});
    setPreview(null);
    setSkipInvalid(false);
    setCommitResult(null);
  };

  const inspectBatchDetail = async (id: number) => {
    try {
      const res = await apiRequest<ImportPreviewResponse>(`/imports/${id}`);
      setInspectBatch(res.data);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not load batch details',
        message: err instanceof Error ? err.message : 'Error',
      });
    }
  };

  const historyColumns: DataTableColumn<ImportBatchRecord>[] = [
    {
      key: 'id',
      header: 'Batch #',
      render: (r) => <span className="font-mono font-semibold">#{r.id}</span>,
    },
    {
      key: 'client_name',
      header: 'Client',
      render: (r) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{r.client_name}</div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.original_filename}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status === 'COMPLETED' ? 'ACTIVE' : r.status === 'COMPLETED_WITH_ERRORS' ? 'RELEASE_REQUESTED' : 'UNASSIGNED'} />,
    },
    {
      key: 'total_rows',
      header: 'Rows',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatCount(r.total_rows)}</span>,
    },
    {
      key: 'new_cases_count',
      header: 'Inserted',
      align: 'right',
      render: (r) => <span className="tabular-nums text-[var(--status-ok-fg)]">{formatCount(r.new_cases_count)}</span>,
    },
    {
      key: 'updated_cases_count',
      header: 'Updated',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatCount(r.updated_cases_count)}</span>,
    },
    {
      key: 'error_rows',
      header: 'Errors',
      align: 'right',
      render: (r) => (
        <span className={`tabular-nums ${r.error_rows + r.duplicate_rows > 0 ? 'text-[var(--status-danger-fg)] font-semibold' : 'text-[var(--text-muted)]'}`}>
          {formatCount(r.error_rows + r.duplicate_rows)}
        </span>
      ),
    },
    {
      key: 'created_at',
      header: 'Uploaded At',
      render: (r) => <span className="tabular-nums text-[12px] text-[var(--text-muted)]">{formatISTDateTime(r.created_at)}</span>,
    },
  ];

  if (!isManagement) {
    return <Navigate to="/my-cases" replace />;
  }

  const hasPreviewErrors = Boolean(preview && (preview.batch.error_rows > 0 || preview.batch.duplicate_rows > 0));
  const canCommit = Boolean(
    preview &&
      (preview.batch.new_cases_count > 0 || preview.batch.updated_cases_count > 0) &&
      (!hasPreviewErrors || skipInvalid)
  );

  return (
    <div className="flex flex-col gap-5 max-w-[1160px]">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Master Allocation Import
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Upload bank allocation spreadsheets, map columns, inspect attribute diffs, and safely update portfolios without altering ownership.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={tab === 'wizard' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('wizard')}
            iconLeft={<Upload className="w-3.5 h-3.5" />}
          >
            New Master Import
          </Button>
          <Button
            variant={tab === 'history' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('history')}
            iconLeft={<History className="w-3.5 h-3.5" />}
          >
            Import History
          </Button>
        </div>
      </div>

      {tab === 'wizard' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-5">
          {/* Stepper */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-4 border-b border-[var(--border-default)]">
            {[
              { n: 1, title: '1. Client & File' },
              { n: 2, title: '2. Column Mapping' },
              { n: 3, title: '3. Validation & Diff' },
              { n: 4, title: '4. Committed' },
            ].map((s) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <div
                  key={s.n}
                  className={`px-3 py-2 rounded-[6px] border text-[12px] font-medium flex items-center gap-2 ${
                    active
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                      : done
                        ? 'border-[var(--border-default)] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  {done && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{s.title}</span>
                </div>
              );
            })}
          </div>

          {/* Step 1: Upload */}
          {step === 1 && (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                <SelectInput
                  id="imp-client"
                  label="Financial Client"
                  required
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">Select active client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </SelectInput>

                <div className="flex items-center justify-start md:justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadTemplate}
                    iconLeft={<Download className="w-3.5 h-3.5" />}
                  >
                    Download CSV Template
                  </Button>
                </div>
              </div>

              <div className="border-2 border-dashed border-[var(--border-strong)] rounded-[8px] p-5 bg-[var(--bg-canvas)] flex flex-col items-center text-center gap-2">
                <FileSpreadsheet className="w-8 h-8 text-[var(--brand-primary)]" aria-hidden="true" />
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  Select a CSV or TSV file exported from Excel
                </div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  Required: Agreement ID, Customer Name, Mobile (10 digits), City, Bucket, EMI, POS · Optional: BCC Pending, Penal Pending, Approx. Foreclosure, REF 1 Name/Mobile, REF 2 Name/Mobile
                </div>
                <label className="mt-2">
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px] font-medium cursor-pointer hover:bg-[var(--bg-subtle)]">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" /> Choose CSV File
                  </span>
                </label>
                {fileName && (
                  <div className="text-[12px] text-[var(--brand-primary)] font-medium mt-1">
                    Loaded: {fileName} ({formatCount(parsedRows.length)} data rows, {parsedHeaders.length} columns)
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imp-paste" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Or paste CSV / tab-separated rows directly
                </label>
                <textarea
                  id="imp-paste"
                  rows={5}
                  value={rawText}
                  onChange={(e) => parseText(fileName || 'pasted_master.csv', e.target.value)}
                  placeholder="agreement_id,customer_name,mobile_number,city,bucket,emi_amount,principal_outstanding,bcc_pending,penal_pending,approximate_foreclosure_amount,ref1_name,ref1_mobile,ref2_name,ref2_mobile"
                  className="focus-ring w-full px-3 py-2 text-[12px] font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>

              {duplicatePrompt && (
                <div className="p-4 rounded-[8px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] flex flex-col gap-3">
                  <div className="flex items-start gap-2 text-[13px] font-medium">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      This exact file content was previously committed for the selected client. Enter an override reason to proceed.
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={duplicateReason}
                      onChange={(e) => setDuplicateReason(e.target.value)}
                      placeholder="Reason for re-importing identical file…"
                      className="focus-ring flex-1 min-w-[220px] px-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!duplicateReason.trim()}
                      loading={uploading}
                      onClick={() => handleUpload(true)}
                    >
                      Override &amp; Upload
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  variant="primary"
                  disabled={!clientId || parsedRows.length === 0}
                  loading={uploading}
                  onClick={() => handleUpload(false)}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Upload &amp; Map Columns
                </Button>
              </div>
            </div>
          )}

          {/* Step 2: Column Mapping */}
          {step === 2 && (
            <div className="flex flex-col gap-4">
              <div className="text-[13px] text-[var(--text-secondary)]">
                Match your spreadsheet columns ({parsedHeaders.length} detected) to Mahavtaar canonical loan fields.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {TARGET_FIELDS.map((field) => (
                  <SelectInput
                    key={field.key}
                    id={`map-${field.key}`}
                    label={field.label}
                    required={field.required}
                    value={mapping[field.key] ?? ''}
                    onChange={(e) => setMapping((m) => ({ ...m, [field.key]: e.target.value }))}
                  >
                    <option value="">-- Not mapped --</option>
                    {parsedHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </SelectInput>
                ))}
              </div>

              {missingRequiredMappings.length > 0 && (
                <div className="text-[12px] text-[var(--status-danger-fg)]">
                  Map all required fields: {missingRequiredMappings.map((f) => f.label).join(', ')}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button
                  variant="primary"
                  disabled={missingRequiredMappings.length > 0}
                  loading={validating}
                  onClick={handleValidate}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Validate &amp; Preview Diff
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Validation & Diff Preview */}
          {step === 3 && preview && (
            <div className="flex flex-col gap-5">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Total Rows</div>
                  <div className="text-[18px] font-semibold tabular-nums">{formatCount(preview.batch.total_rows)}</div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--status-ok-bg)]/40">
                  <div className="text-[11px] text-[var(--text-muted)]">New Inserts</div>
                  <div className="text-[18px] font-semibold tabular-nums text-[var(--status-ok-fg)]">
                    {formatCount(preview.batch.new_cases_count)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--brand-tint)]/40">
                  <div className="text-[11px] text-[var(--text-muted)]">Updates</div>
                  <div className="text-[18px] font-semibold tabular-nums text-[var(--brand-primary)]">
                    {formatCount(preview.batch.updated_cases_count)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Unchanged</div>
                  <div className="text-[18px] font-semibold tabular-nums">
                    {formatCount(preview.batch.skipped_unchanged_count)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--status-danger-bg)]/40">
                  <div className="text-[11px] text-[var(--text-muted)]">Errors / Duplicates</div>
                  <div className="text-[18px] font-semibold tabular-nums text-[var(--status-danger-fg)]">
                    {formatCount(preview.batch.error_rows + preview.batch.duplicate_rows)}
                  </div>
                </div>
              </div>

              <div className="px-3.5 py-2.5 rounded-[6px] bg-[var(--bg-subtle)] text-[12px] text-[var(--text-secondary)]">
                Existing cases updated by this import will keep their <strong>current owner</strong>,{' '}
                <strong>case status</strong>, and <strong>ownership history</strong> intact. Attribute changes are recorded in{' '}
                <code className="font-mono">case_attributes_history</code>.
              </div>

              {/* Sample Before/After Changes */}
              {preview.sample_changes.length > 0 && (
                <div className="border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                  <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[12px] font-semibold text-[var(--text-muted)]">
                    Preview Changes (showing up to {preview.sample_changes.length} rows)
                  </div>
                  <div className="overflow-x-auto max-h-[280px]">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Row</th>
                          <th className="px-3 py-2">Agreement ID</th>
                          <th className="px-3 py-2">Action</th>
                          <th className="px-3 py-2">Attribute Diff (Before → After)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-default)]">
                        {preview.sample_changes.map((ch) => (
                          <tr key={ch.row_number}>
                            <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">#{ch.row_number}</td>
                            <td className="px-3 py-2 font-mono font-medium">{ch.agreement_id}</td>
                            <td className="px-3 py-2">
                              <StatusBadge status={ch.action_type === 'INSERT' ? 'READY_TO_ASSIGN' : 'ACTIVE'} />
                            </td>
                            <td className="px-3 py-2">
                              {ch.action_type === 'INSERT' ? (
                                <span className="text-[var(--text-muted)]">New loan record (UNASSIGNED)</span>
                              ) : ch.diff_json ? (
                                <div className="flex flex-wrap gap-2">
                                  {Object.entries(ch.diff_json).map(([field, pair]) => (
                                    <span
                                      key={field}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-subtle)] font-mono"
                                    >
                                      <span className="text-[var(--text-muted)]">{field}:</span>
                                      <span className="line-through text-[var(--status-danger-fg)]">{pair.old}</span>
                                      <span>→</span>
                                      <span className="font-semibold text-[var(--status-ok-fg)]">{pair.new}</span>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Validation Errors */}
              {preview.errors.length > 0 && (
                <div className="border border-[var(--status-danger-fg)]/40 rounded-[8px] overflow-hidden">
                  <div className="px-4 py-2.5 bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold">
                    <span>Validation Errors &amp; Duplicates ({preview.errors.length})</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleDownloadErrors(preview.batch.id)}
                      iconLeft={<Download className="w-3.5 h-3.5" />}
                    >
                      Download Error CSV
                    </Button>
                  </div>
                  <div className="overflow-x-auto max-h-[220px]">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)]">
                        <tr>
                          <th className="px-3 py-2">Row</th>
                          <th className="px-3 py-2">Agreement ID</th>
                          <th className="px-3 py-2">Code</th>
                          <th className="px-3 py-2">Message</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-default)]">
                        {preview.errors.map((err) => (
                          <tr key={err.id}>
                            <td className="px-3 py-2 tabular-nums">#{err.row_number}</td>
                            <td className="px-3 py-2 font-mono">{err.agreement_id ?? '—'}</td>
                            <td className="px-3 py-2 font-mono text-[var(--status-danger-fg)]">{err.error_code}</td>
                            <td className="px-3 py-2">{err.error_message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {hasPreviewErrors && (
                <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipInvalid}
                    onChange={(e) => setSkipInvalid(e.target.checked)}
                  />
                  Skip invalid/duplicate rows and commit only valid rows ({formatCount(preview.batch.new_cases_count + preview.batch.updated_cases_count)} actionable)
                </label>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(2)}>
                  Back to Mapping
                </Button>
                <Button
                  variant="primary"
                  disabled={!canCommit}
                  onClick={() => setCommitDialogOpen(true)}
                >
                  Review &amp; Commit Import
                </Button>
              </div>
            </div>
          )}

          {/* Step 4: Completed */}
          {step === 4 && commitResult && (
            <div className="py-8 flex flex-col items-center text-center gap-3">
              <span className="w-12 h-12 rounded-full bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] inline-flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </span>
              <h2 className="text-[18px] font-semibold text-[var(--text-primary)] m-0">
                Master Allocation Committed
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] m-0">
                Inserted <strong>{formatCount(commitResult.inserted)}</strong> new cases and updated{' '}
                <strong>{formatCount(commitResult.updated)}</strong> existing cases. Status:{' '}
                <span className="font-mono">{commitResult.status}</span>.
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <Button variant="secondary" onClick={resetWizard}>
                  Import Another File
                </Button>
                <Button variant="primary" onClick={() => navigate(`/cases?client_id=${clientId}`)}>
                  Open Case Register
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <DataTable
          columns={historyColumns}
          rows={historyRows}
          rowKey={(r) => r.id}
          loading={historyLoading}
          onRetry={loadHistory}
          emptyTitle="No import batches yet"
          emptyDescription="Completed Master Allocation imports will appear here with full row counts and error logs."
          onRowClick={(r) => inspectBatchDetail(r.id)}
          page={historyPage}
          perPage={historyPerPage}
          total={historyTotal}
          onPageChange={setHistoryPage}
          onPerPageChange={(pp) => {
            setHistoryPerPage(pp);
            setHistoryPage(1);
          }}
          toolbarExtra={
            <Button
              variant="secondary"
              size="sm"
              onClick={loadHistory}
              iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh
            </Button>
          }
        />
      )}

      {/* Commit Confirmation */}
      {preview && (
        <ConfirmDialog
          open={commitDialogOpen}
          onClose={() => setCommitDialogOpen(false)}
          onConfirm={handleCommit}
          title="Commit Master Allocation Import"
          description="Confirm writing validated inserts and attribute updates to the canonical Case Register."
          impactSummary={[
            { label: 'Client', value: preview.batch.client_name },
            { label: 'File', value: preview.batch.original_filename },
            { label: 'New Cases to Insert', value: formatCount(preview.batch.new_cases_count) },
            { label: 'Existing Cases to Update', value: formatCount(preview.batch.updated_cases_count) },
            { label: 'Skipped (Unchanged)', value: formatCount(preview.batch.skipped_unchanged_count) },
            {
              label: 'Invalid/Duplicate Rows Skipped',
              value: formatCount(preview.batch.error_rows + preview.batch.duplicate_rows),
            },
          ]}
          confirmLabel="Commit Master Import"
          confirmVariant="primary"
        />
      )}

      {/* History Batch Inspection Drawer */}
      <Drawer
        open={Boolean(inspectBatch)}
        onClose={() => setInspectBatch(null)}
        title={inspectBatch ? `Import Batch #${inspectBatch.batch.id}` : ''}
        subtitle={inspectBatch ? `${inspectBatch.batch.client_name} · ${inspectBatch.batch.original_filename}` : undefined}
        headerActions={
          inspectBatch && (inspectBatch.batch.error_rows + inspectBatch.batch.duplicate_rows > 0) ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleDownloadErrors(inspectBatch.batch.id)}
              iconLeft={<Download className="w-3.5 h-3.5" />}
            >
              Error CSV
            </Button>
          ) : undefined
        }
      >
        {inspectBatch && (
          <div className="flex flex-col gap-4 text-[13px]">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-[8px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">Total</div>
                <div className="font-semibold tabular-nums">{formatCount(inspectBatch.batch.total_rows)}</div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">Inserted</div>
                <div className="font-semibold tabular-nums">{formatCount(inspectBatch.batch.new_cases_count)}</div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">Updated</div>
                <div className="font-semibold tabular-nums">{formatCount(inspectBatch.batch.updated_cases_count)}</div>
              </div>
              <div className="p-3 rounded-[8px] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">Errors</div>
                <div className="font-semibold tabular-nums">
                  {formatCount(inspectBatch.batch.error_rows + inspectBatch.batch.duplicate_rows)}
                </div>
              </div>
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Created: {formatISTDateTime(inspectBatch.batch.created_at)} · Completed:{' '}
              {formatISTDateTime(inspectBatch.batch.completed_at)}
            </div>
            {inspectBatch.sample_changes.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="font-semibold text-[var(--text-muted)] text-[12px]">Sample Changes</div>
                {inspectBatch.sample_changes.map((c) => (
                  <div key={c.row_number} className="p-2.5 rounded-[6px] border border-[var(--border-default)] flex justify-between gap-2">
                    <span className="font-mono">{c.agreement_id}</span>
                    <span className="text-[12px] text-[var(--text-muted)]">{c.action_type}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
