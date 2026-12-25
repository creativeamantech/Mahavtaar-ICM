import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  RefreshCw,
  Sparkles,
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
import { parseSpreadsheetFile } from '../lib/spreadsheet';
import type { ClientRecord, ImportBatchRecord, ImportPreviewResponse } from '../types/domain';

interface TargetFieldDef {
  key: string;
  label: string;
  required: boolean;
  group: 'core' | 'contacts' | 'address' | 'loan';
  aliases: string[];
}

const TARGET_FIELDS: TargetFieldDef[] = [
  { key: 'agreement_id', label: 'Agreement ID', required: true, group: 'core', aliases: ['agreement_id', 'agreement id', 'loan_id', 'loan id', 'account_no', 'lan'] },
  { key: 'customer_name', label: 'Customer Name', required: true, group: 'core', aliases: ['customer_name', 'customer name', 'name', 'borrower_name', 'applicant_name'] },
  { key: 'mobile_number', label: 'Mobile Number (10 digits)', required: true, group: 'core', aliases: ['mobile_number', 'mobile', 'phone', 'contact', 'mobile number', 'primary_mobile'] },
  { key: 'city', label: 'City', required: true, group: 'core', aliases: ['city', 'location', 'branch_city', 'town'] },
  { key: 'state', label: 'State (auto-inferred if blank)', required: false, group: 'core', aliases: ['state', 'region', 'province', 'state_name'] },
  { key: 'bucket', label: 'Bucket (DPD)', required: true, group: 'core', aliases: ['bucket', 'dpd_bucket', 'dpd'] },
  { key: 'emi_amount', label: 'EMI Amount', required: true, group: 'core', aliases: ['emi_amount', 'emi', 'emi amount', 'installment'] },
  { key: 'principal_outstanding', label: 'Principal Outstanding (POS)', required: true, group: 'core', aliases: ['principal_outstanding', 'pos', 'principal outstanding', 'outstanding_pos'] },
  { key: 'bcc_pending', label: 'BCC Pending (Bouncing Charges)', required: false, group: 'core', aliases: ['bcc_pending', 'bcc', 'bouncing charges', 'bounce charges', 'bcc pending'] },
  { key: 'penal_pending', label: 'Penal Pending (Penalty Charges)', required: false, group: 'core', aliases: ['penal_pending', 'penal', 'penalty', 'penal charges', 'penalty charges', 'penal pending'] },
  { key: 'approximate_foreclosure_amount', label: 'Approx. Foreclosure Amount', required: false, group: 'core', aliases: ['approximate_foreclosure_amount', 'foreclosure', 'approx foreclosure', 'foreclosure_amount'] },

  // Contacts & Co-Borrowers
  { key: 'father_or_spouse_name', label: 'Father / Spouse Name', required: false, group: 'contacts', aliases: ['father_or_spouse_name', 'father_name', 'spouse_name', 'father name'] },
  { key: 'alternate_mobile', label: 'Alternate Mobile (10 digits)', required: false, group: 'contacts', aliases: ['alternate_mobile', 'alt_mobile', 'alt phone', 'secondary_mobile'] },
  { key: 'email', label: 'Customer Email', required: false, group: 'contacts', aliases: ['email', 'email_id', 'customer_email'] },
  { key: 'ref1_name', label: 'REF 1 Name', required: false, group: 'contacts', aliases: ['ref1_name', 'ref 1 name', 'reference 1 name', 'ref1 contact name', 'reference_1_name'] },
  { key: 'ref1_mobile', label: 'REF 1 Mobile (10 digits)', required: false, group: 'contacts', aliases: ['ref1_mobile', 'ref 1 mobile', 'ref 1 number', 'ref1 number', 'reference 1 mobile', 'ref1_phone'] },
  { key: 'ref2_name', label: 'REF 2 Name', required: false, group: 'contacts', aliases: ['ref2_name', 'ref 2 name', 'reference 2 name', 'ref2 contact name', 'reference_2_name'] },
  { key: 'ref2_mobile', label: 'REF 2 Mobile (10 digits)', required: false, group: 'contacts', aliases: ['ref2_mobile', 'ref 2 mobile', 'ref 2 number', 'ref2 number', 'reference 2 mobile', 'ref2_phone'] },
  { key: 'co_borrower_name', label: 'Co-Borrower Name', required: false, group: 'contacts', aliases: ['co_borrower_name', 'co borrower name', 'coborrower'] },
  { key: 'co_borrower_mobile', label: 'Co-Borrower Mobile', required: false, group: 'contacts', aliases: ['co_borrower_mobile', 'co borrower mobile', 'coborrower_mobile'] },
  { key: 'guarantor_name', label: 'Guarantor Name', required: false, group: 'contacts', aliases: ['guarantor_name', 'guarantor'] },
  { key: 'guarantor_mobile', label: 'Guarantor Mobile', required: false, group: 'contacts', aliases: ['guarantor_mobile', 'guarantor mobile'] },

  // Addresses & Employer
  { key: 'current_address', label: 'Current / Residence Address', required: false, group: 'address', aliases: ['current_address', 'address', 'residence_address', 'present_address'] },
  { key: 'permanent_address', label: 'Permanent Address', required: false, group: 'address', aliases: ['permanent_address', 'perm_address'] },
  { key: 'office_address', label: 'Office Address', required: false, group: 'address', aliases: ['office_address', 'work_address'] },
  { key: 'pincode', label: 'Pincode', required: false, group: 'address', aliases: ['pincode', 'pin', 'zip', 'postal_code'] },
  { key: 'landmark', label: 'Landmark', required: false, group: 'address', aliases: ['landmark', 'area_landmark'] },
  { key: 'employer_name', label: 'Employer / Business Name', required: false, group: 'address', aliases: ['employer_name', 'company_name', 'employer'] },

  // Extended Loan & Vehicle/Asset Details
  { key: 'product_type', label: 'Product Type (Two Wheeler / PL / Auto)', required: false, group: 'loan', aliases: ['product_type', 'product', 'loan_type', 'scheme'] },
  { key: 'branch_name', label: 'Branch Name', required: false, group: 'loan', aliases: ['branch_name', 'branch'] },
  { key: 'sanctioned_loan_amount', label: 'Sanctioned Loan Amount', required: false, group: 'loan', aliases: ['sanctioned_loan_amount', 'loan_amount', 'sanctioned_amount'] },
  { key: 'tenure_months', label: 'Tenure (Months)', required: false, group: 'loan', aliases: ['tenure_months', 'tenure'] },
  { key: 'emi_paid_count', label: 'EMI Paid Count', required: false, group: 'loan', aliases: ['emi_paid_count', 'paid_emis'] },
  { key: 'emi_pending_count', label: 'EMI Pending Count', required: false, group: 'loan', aliases: ['emi_pending_count', 'pending_emis'] },
  { key: 'dpd_days', label: 'DPD Days', required: false, group: 'loan', aliases: ['dpd_days', 'dpd_count'] },
  { key: 'emi_due_day', label: 'EMI Due Day (1-31)', required: false, group: 'loan', aliases: ['emi_due_day', 'due_day'] },
  { key: 'overdue_amount', label: 'Overdue Amount', required: false, group: 'loan', aliases: ['overdue_amount', 'total_overdue', 'overdue'] },
  { key: 'disbursal_date', label: 'Disbursal Date', required: false, group: 'loan', aliases: ['disbursal_date', 'disbursement_date'] },
  { key: 'first_emi_date', label: 'First EMI Date', required: false, group: 'loan', aliases: ['first_emi_date'] },
  { key: 'maturity_date', label: 'Maturity Date', required: false, group: 'loan', aliases: ['maturity_date', 'end_date'] },
  { key: 'nach_status', label: 'NACH / Mandate Status', required: false, group: 'loan', aliases: ['nach_status', 'ecs_status', 'mandate_status'] },
  { key: 'last_bank_payment_date', label: 'Last Bank Payment Date', required: false, group: 'loan', aliases: ['last_bank_payment_date', 'last_paid_date'] },
  { key: 'last_bank_payment_amount', label: 'Last Bank Payment Amount', required: false, group: 'loan', aliases: ['last_bank_payment_amount', 'last_paid_amount'] },
  { key: 'allocation_month', label: 'Allocation Month', required: false, group: 'loan', aliases: ['allocation_month', 'alloc_month'] },
  { key: 'asset_description', label: 'Asset / Vehicle Model', required: false, group: 'loan', aliases: ['asset_description', 'asset', 'vehicle_model', 'model'] },
  { key: 'registration_number', label: 'Vehicle Reg. No.', required: false, group: 'loan', aliases: ['registration_number', 'reg_no', 'vehicle_no'] },
  { key: 'engine_number', label: 'Engine Number', required: false, group: 'loan', aliases: ['engine_number', 'engine_no'] },
  { key: 'chassis_number', label: 'Chassis Number', required: false, group: 'loan', aliases: ['chassis_number', 'chassis_no'] },
];

const VLOOKUP_STANDARD_FIELDS = TARGET_FIELDS.filter((f) => f.key !== 'agreement_id');

interface ClientSchemaResponse {
  client_id: number;
  client_name: string;
  expected_headers: string[];
  baseline_batch_id: number | null;
  baseline_filename: string | null;
  total_client_cases: number;
  missing_field_counts: Array<{ field: string; missing_cases: number }>;
}

interface VlookupResponse {
  mode: 'PREVIEW' | 'COMMIT';
  client_id: number;
  total_rows: number;
  matched_cases: number;
  unmatched_rows: number;
  enriched_field_updates: number;
  detected_headers: string[];
  missing_from_baseline: string[];
  unmatched_samples: Array<{ row_number: number; agreement_id: string; reason: string }>;
  preview_rows: Array<{
    row_number: number;
    agreement_id: string;
    case_id: number | null;
    customer_name: string | null;
    status: 'MATCHED' | 'UNMATCHED';
    changes: Record<string, { old: string | null; new: string; target: 'standard' | 'extra' }>;
    missing_in_row: string[];
  }>;
}

function guessColumnMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const field of TARGET_FIELDS) {
    const exact = headers.find((h) => h.trim().toLowerCase() === field.key);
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

function guessVlookupColumnTargets(headers: string[], keyCol: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    if (h === keyCol) continue;
    const hl = h.trim().toLowerCase();
    const matched = VLOOKUP_STANDARD_FIELDS.find(
      (f) => f.key === hl || f.aliases.some((a) => hl === a)
    );
    out[h] = matched ? matched.key : h; // default to custom extra attribute under original header name
  }
  return out;
}

export function ImportsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const isManagement = user?.role === 'MANAGEMENT';

  const [tab, setTab] = useState<'wizard' | 'vlookup' | 'history'>('wizard');
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [clientSchema, setClientSchema] = useState<ClientSchemaResponse | null>(null);

  // Master Import Wizard State (1 = Upload, 2 = Mapping, 3 = Preview, 4 = Done)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [clientId, setClientId] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [sheetInfo, setSheetInfo] = useState<string | null>(null);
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
  const [commitResult, setCommitResult] = useState<{
    inserted: number;
    updated: number;
    status: string;
    missing_expected_columns?: string[];
  } | null>(null);

  // VLOOKUP Enrichment State
  const [vStep, setVStep] = useState<1 | 2 | 3>(1);
  const [vFileName, setVFileName] = useState('');
  const [vSheetInfo, setVSheetInfo] = useState<string | null>(null);
  const [vRawText, setVRawText] = useState('');
  const [vHeaders, setVHeaders] = useState<string[]>([]);
  const [vRows, setVRows] = useState<Array<Record<string, string>>>([]);
  const [vKeyCol, setVKeyCol] = useState<string>('');
  const [vColTargets, setVColTargets] = useState<Record<string, string>>({});
  const [vLoading, setVLoading] = useState(false);
  const [vPreview, setVPreview] = useState<VlookupResponse | null>(null);
  const [vCommitDone, setVCommitDone] = useState<VlookupResponse | null>(null);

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

  const loadClientSchema = useCallback(async (targetClientId: string) => {
    if (!isManagement || !targetClientId) {
      setClientSchema(null);
      return;
    }
    try {
      const res = await apiRequest<ClientSchemaResponse>(`/imports/client-schema/${targetClientId}`);
      setClientSchema(res.data);
    } catch {
      setClientSchema(null);
    }
  }, [isManagement]);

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
    loadClientSchema(clientId);
  }, [clientId, loadClientSchema]);

  useEffect(() => {
    if (tab === 'history') {
      loadHistory();
    }
  }, [tab, loadHistory]);

  const parseText = (name: string, text: string) => {
    setFileName(name);
    setSheetInfo(null);
    setRawText(text);
    setDuplicatePrompt(false);
    setDuplicateReason('');
    const { headers, rows } = parseDelimitedText(text);
    setParsedHeaders(headers);
    setParsedRows(rows);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      setFileName(file.name);
      setSheetInfo(
        parsed.sheetName
          ? `Sheet: ${parsed.sheetName}${parsed.sheetNames && parsed.sheetNames.length > 1 ? ` (of ${parsed.sheetNames.length})` : ''}`
          : null
      );
      setRawText('');
      setDuplicatePrompt(false);
      setDuplicateReason('');
      setParsedHeaders(parsed.headers);
      setParsedRows(parsed.rows);
      if (parsed.rows.length === 0) {
        pushToast({ kind: 'error', title: 'Empty spreadsheet', message: 'No data rows detected in uploaded file.' });
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not read spreadsheet',
        message: err instanceof Error ? err.message : 'Unsupported file.',
      });
    }
  };

  // Compare uploaded headers against 1st Master File baseline headers
  const schemaDiff = useMemo(() => {
    if (!clientSchema || clientSchema.expected_headers.length === 0 || parsedHeaders.length === 0) {
      return { present: [] as string[], missingFromFile: [] as string[], newExtra: [] as string[] };
    }
    const lowerUploaded = new Set(parsedHeaders.map((h) => h.trim().toLowerCase()));
    const lowerExpected = new Set(clientSchema.expected_headers.map((h) => h.trim().toLowerCase()));
    const present = clientSchema.expected_headers.filter((h) => lowerUploaded.has(h.trim().toLowerCase()));
    const missingFromFile = clientSchema.expected_headers.filter((h) => !lowerUploaded.has(h.trim().toLowerCase()));
    const newExtra = parsedHeaders.filter((h) => !lowerExpected.has(h.trim().toLowerCase()));
    return { present, missingFromFile, newExtra };
  }, [clientSchema, parsedHeaders]);

  const unmappedSpreadSheetHeaders = useMemo(() => {
    const mapped = new Set(Object.values(mapping).filter(Boolean));
    return parsedHeaders.filter((h) => !mapped.has(h));
  }, [parsedHeaders, mapping]);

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

  const isRepeatPortfolio = Boolean(clientSchema && clientSchema.total_client_cases > 0);
  const missingRequiredMappings = useMemo(() => {
    if (isRepeatPortfolio) {
      return TARGET_FIELDS.filter((f) => f.key === 'agreement_id' && !mapping[f.key]);
    }
    return TARGET_FIELDS.filter((f) => f.required && !mapping[f.key]);
  }, [mapping, isRepeatPortfolio]);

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
    const res = await apiRequest<{
      batch_id: number;
      status: string;
      inserted: number;
      updated: number;
      missing_expected_columns?: string[];
    }>(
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
    loadClientSchema(clientId);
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
    setSheetInfo(null);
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

  // VLOOKUP Handlers
  const applyVlookupParsed = (name: string, headers: string[], rows: Array<Record<string, string>>, sheetNote: string | null) => {
    setVFileName(name);
    setVSheetInfo(sheetNote);
    setVHeaders(headers);
    setVRows(rows);
    const guessedKey =
      headers.find((h) => ['agreement_id', 'agreement id', 'loan_id', 'lan', 'account_no'].includes(h.trim().toLowerCase())) ??
      headers[0] ??
      '';
    setVKeyCol(guessedKey);
    setVColTargets(guessVlookupColumnTargets(headers, guessedKey));
    setVPreview(null);
    setVCommitDone(null);
    if (headers.length > 0 && rows.length > 0) {
      setVStep(2);
    }
  };

  const handleVlookupFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      setVRawText('');
      applyVlookupParsed(
        file.name,
        parsed.headers,
        parsed.rows,
        parsed.sheetName ? `Sheet: ${parsed.sheetName}` : null
      );
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not read Excel/CSV file',
        message: err instanceof Error ? err.message : 'Parse error',
      });
    }
  };

  const runVlookup = async (mode: 'PREVIEW' | 'COMMIT') => {
    if (!clientId || !vKeyCol || vRows.length === 0) return;
    setVLoading(true);
    try {
      const res = await apiRequest<VlookupResponse>('/imports/vlookup-enrich', {
        method: 'POST',
        body: {
          mode,
          client_id: Number(clientId),
          file_name: vFileName || 'vlookup_enrichment.xlsx',
          key_column: vKeyCol,
          rows: vRows,
          column_mapping: vColTargets,
        },
      });
      if (mode === 'PREVIEW') {
        setVPreview(res.data);
        setVStep(3);
      } else {
        setVCommitDone(res.data);
        loadClientSchema(clientId);
        pushToast({
          kind: 'success',
          title: 'VLOOKUP Enrichment Applied',
          message: `Matched ${formatCount(res.data.matched_cases)} cases and updated ${formatCount(res.data.enriched_field_updates)} fields.`,
          requestId: res.requestId,
        });
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: mode === 'PREVIEW' ? 'VLOOKUP Preview Failed' : 'VLOOKUP Commit Failed',
        message: err instanceof Error ? err.message : 'Request failed.',
        requestId: err instanceof ApiRequestError ? err.requestId : undefined,
      });
    } finally {
      setVLoading(false);
    }
  };

  const resetVlookup = () => {
    setVStep(1);
    setVFileName('');
    setVSheetInfo(null);
    setVRawText('');
    setVHeaders([]);
    setVRows([]);
    setVKeyCol('');
    setVColTargets({});
    setVPreview(null);
    setVCommitDone(null);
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
      header: 'Client & File',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-[var(--text-primary)]">{r.client_name}</span>
            {r.import_mode === 'VLOOKUP_ENRICH' && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[var(--brand-tint)] text-[var(--brand-primary)]">
                VLOOKUP ENRICH
              </span>
            )}
          </div>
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
      header: 'Updated / Enriched',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatCount(r.updated_cases_count)}</span>,
    },
    {
      key: 'missing_cols',
      header: 'Missing Columns',
      render: (r) =>
        r.missing_expected_columns && r.missing_expected_columns.length > 0 ? (
          <span className="text-[11px] text-[var(--status-warn-fg)] font-medium">
            {r.missing_expected_columns.length} missing in file
          </span>
        ) : (
          <span className="text-[11px] text-[var(--text-muted)]">Complete</span>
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
            Master Imports &amp; VLOOKUP Enrichment
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Upload Excel (.xlsx/.xls) or CSV master files, automatically match against the 1st uploaded schema, or enrich existing accounts via Excel-style VLOOKUP by Agreement ID.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={tab === 'wizard' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('wizard')}
            iconLeft={<Upload className="w-3.5 h-3.5" />}
          >
            Master Allocation Upload
          </Button>
          <Button
            variant={tab === 'vlookup' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('vlookup')}
            iconLeft={<Sparkles className="w-3.5 h-3.5" />}
          >
            VLOOKUP Extra Columns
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

      {/* Mode Explanation Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className={`p-3.5 rounded-[8px] border text-[12px] ${tab === 'wizard' ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)]/35' : 'border-[var(--border-default)] bg-[var(--bg-surface)]'}`}>
          <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            1. Master Allocation Upload (First &amp; Repeat Master Files)
          </div>
          <p className="text-[var(--text-secondary)] mt-1 mb-0">
            Insert brand-new loans or refresh POS/DPD/Bucket from follow-up bank sheets. Missing columns in repeat files are clearly marked &ldquo;Missing information in the file&rdquo; without erasing earlier data.
          </p>
        </div>
        <div className={`p-3.5 rounded-[8px] border text-[12px] ${tab === 'vlookup' ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)]/35' : 'border-[var(--border-default)] bg-[var(--bg-surface)]'}`}>
          <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            2. VLOOKUP Extra Columns (Separate File Enrichment)
          </div>
          <p className="text-[var(--text-secondary)] mt-1 mb-0">
            Received a separate Excel sheet with alternate numbers, vehicle engine/chassis, addresses, or custom columns? Upload it here—CRM automatically VLOOKUP-matches Agreement ID across the DB and shows it in Customer 360&deg;.
          </p>
        </div>
      </div>

      {/* MASTER ALLOCATION WIZARD */}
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

              {/* Client Baseline Schema Awareness Banner */}
              {clientSchema && (
                <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[12px] flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {clientSchema.total_client_cases > 0
                        ? `Repeat Upload Mode (${formatCount(clientSchema.total_client_cases)} existing cases in ${clientSchema.client_name})`
                        : `Initial Master Schema (${clientSchema.client_name})`}
                    </span>
                    {clientSchema.baseline_filename && (
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        1st File Template: {clientSchema.baseline_filename}
                      </span>
                    )}
                  </div>
                  {clientSchema.expected_headers.length > 0 && (
                    <div className="text-[var(--text-secondary)]">
                      Expected baseline columns ({clientSchema.expected_headers.length}):{' '}
                      <span className="font-mono text-[11px]">
                        {clientSchema.expected_headers.slice(0, 12).join(', ')}
                        {clientSchema.expected_headers.length > 12 ? ` +${clientSchema.expected_headers.length - 12} more` : ''}
                      </span>
                    </div>
                  )}
                  {parsedHeaders.length > 0 && schemaDiff.missingFromFile.length > 0 && (
                    <div className="mt-1 p-2 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>Missing information in the file ({schemaDiff.missingFromFile.length} baseline columns absent):</strong>{' '}
                        <span className="font-mono text-[11px]">{schemaDiff.missingFromFile.join(', ')}</span>.
                        Existing values in the database will remain untouched and missing fields will be labeled transparently in Customer 360&deg;.
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="border-2 border-dashed border-[var(--border-strong)] rounded-[8px] p-5 bg-[var(--bg-canvas)] flex flex-col items-center text-center gap-2">
                <FileSpreadsheet className="w-8 h-8 text-[var(--brand-primary)]" aria-hidden="true" />
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  Upload Excel (.xlsx / .xls) or CSV / TSV Master File
                </div>
                <div className="text-[12px] text-[var(--text-muted)] max-w-[680px]">
                  Required for new cases: Agreement ID, Customer Name, Mobile (10 digits), City, Bucket, EMI, POS · All extra columns (Co-borrower, Vehicle/Asset, Address, Disbursal Date, Custom columns) are automatically imported into Customer 360&deg;.
                </div>
                <label className="mt-2">
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.tsv,.txt"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px] font-medium cursor-pointer hover:bg-[var(--bg-subtle)]">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" /> Choose Excel / CSV File
                  </span>
                </label>
                {fileName && (
                  <div className="text-[12px] text-[var(--brand-primary)] font-medium mt-1">
                    Loaded: {fileName} {sheetInfo ? `(${sheetInfo})` : ''} — {formatCount(parsedRows.length)} data rows, {parsedHeaders.length} columns
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="imp-paste" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Or paste CSV / tab-separated rows directly
                </label>
                <textarea
                  id="imp-paste"
                  rows={4}
                  value={rawText}
                  onChange={(e) => parseText(fileName || 'pasted_master.csv', e.target.value)}
                  placeholder="agreement_id,customer_name,mobile_number,city,bucket,emi_amount,principal_outstanding,bcc_pending,penal_pending"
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[13px] text-[var(--text-secondary)]">
                  Matched spreadsheet columns ({parsedHeaders.length} detected) to Customer 360&deg; fields.
                  {isRepeatPortfolio && ' Repeat upload: omitted columns will keep existing database values safely.'}
                </div>
                {schemaDiff.missingFromFile.length > 0 && (
                  <span className="px-2.5 py-1 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[11.5px] font-medium">
                    Missing in file: {schemaDiff.missingFromFile.join(', ')}
                  </span>
                )}
              </div>

              {unmappedSpreadSheetHeaders.length > 0 && (
                <div className="p-3 rounded-[8px] bg-[var(--brand-tint)]/35 border border-[var(--border-default)] text-[12px] text-[var(--text-primary)]">
                  <strong>{unmappedSpreadSheetHeaders.length} extra custom column(s)</strong> not mapped below (
                  <span className="font-mono text-[11px]">{unmappedSpreadSheetHeaders.join(', ')}</span>) will be{' '}
                  <strong>automatically stored &amp; displayed in Customer 360&deg; Extended Info</strong>.
                </div>
              )}

              {(
                [
                  { id: 'core', title: 'Core Loan & Financial Metrics' },
                  { id: 'contacts', title: 'Borrower Relations & References' },
                  { id: 'address', title: 'Addresses & Employment' },
                  { id: 'loan', title: 'Loan Lifecycle & Vehicle / Asset Details' },
                ] as const
              ).map((grp) => (
                <div key={grp.id} className="border border-[var(--border-default)] rounded-[8px] p-3.5 flex flex-col gap-3">
                  <div className="text-[12px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {grp.title}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {TARGET_FIELDS.filter((f) => f.group === grp.id).map((field) => {
                      const isMissingBaseline = !mapping[field.key] && schemaDiff.missingFromFile.some((m) => m.toLowerCase() === field.key);
                      return (
                        <SelectInput
                          key={field.key}
                          id={`map-${field.key}`}
                          label={field.label}
                          required={field.key === 'agreement_id' || (!isRepeatPortfolio && field.required)}
                          value={mapping[field.key] ?? ''}
                          onChange={(e) => setMapping((m) => ({ ...m, [field.key]: e.target.value }))}
                        >
                          <option value="">
                            {isMissingBaseline ? '-- Missing information in the file --' : '-- Not mapped --'}
                          </option>
                          {parsedHeaders.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </SelectInput>
                      );
                    })}
                  </div>
                </div>
              ))}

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

              {preview.batch.missing_expected_columns && preview.batch.missing_expected_columns.length > 0 && (
                <div className="p-3.5 rounded-[8px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <strong>Missing information in the file ({preview.batch.missing_expected_columns.length} columns compared to 1st master file):</strong>{' '}
                    <span className="font-mono">{preview.batch.missing_expected_columns.join(', ')}</span>.
                    Existing case records will keep their earlier data for these columns and display &ldquo;Missing information in the file&rdquo; indicators if still blank.
                  </div>
                </div>
              )}

              <div className="px-3.5 py-2.5 rounded-[6px] bg-[var(--bg-subtle)] text-[12px] text-[var(--text-secondary)]">
                Existing cases updated by this import keep their <strong>current owner</strong>,{' '}
                <strong>case status</strong>, and <strong>ownership history</strong> intact. Extra spreadsheet columns are automatically saved into Customer 360&deg;.
              </div>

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
              {commitResult.missing_expected_columns && commitResult.missing_expected_columns.length > 0 && (
                <div className="text-[12px] text-[var(--status-warn-fg)] bg-[var(--status-warn-bg)] px-3 py-1.5 rounded-[6px]">
                  Recorded missing baseline columns: {commitResult.missing_expected_columns.join(', ')}
                </div>
              )}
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

      {/* VLOOKUP SUPPLEMENTARY ENRICHMENT WIZARD */}
      {tab === 'vlookup' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-5">
          <div className="grid grid-cols-3 gap-2 pb-4 border-b border-[var(--border-default)]">
            {[
              { n: 1, title: '1. Select Client & Sheet' },
              { n: 2, title: '2. VLOOKUP Key & Columns' },
              { n: 3, title: '3. Match Preview & Commit' },
            ].map((s) => (
              <div
                key={s.n}
                className={`px-3 py-2 rounded-[6px] border text-[12px] font-medium flex items-center gap-2 ${
                  vStep === s.n
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                    : vStep > s.n
                      ? 'border-[var(--border-default)] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)]'
                      : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                }`}
              >
                {vStep > s.n && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{s.title}</span>
              </div>
            ))}
          </div>

          {vStep === 1 && (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SelectInput
                  id="vlookup-client"
                  label="Target Client Database to Enrich"
                  required
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">Select client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </SelectInput>
                <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[12px] text-[var(--text-secondary)]">
                  <strong>How VLOOKUP Works Here:</strong> Just like Excel{' '}
                  <code className="font-mono">VLOOKUP(Agreement_ID, Sheet, Col)</code>, this enriches all matching accounts across the client&apos;s CRM database and surfaces the columns to your telecallers inside Customer 360&deg;.
                </div>
              </div>

              <div className="border-2 border-dashed border-[var(--border-strong)] rounded-[8px] p-5 bg-[var(--bg-canvas)] flex flex-col items-center text-center gap-2">
                <FileSpreadsheet className="w-8 h-8 text-[var(--brand-primary)]" />
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  Upload Extra Info Sheet (.xlsx / .xls / .csv / .tsv)
                </div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  Only requires Agreement ID + whichever extra columns you want to attach (e.g. Co-Borrower Phone, Office Address, Chassis No, Recovery Remarks, Special Tag).
                </div>
                <label className="mt-2">
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.tsv,.txt"
                    onChange={handleVlookupFileChange}
                    className="sr-only"
                  />
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[13px] font-medium cursor-pointer hover:bg-[var(--bg-subtle)]">
                    <Upload className="w-3.5 h-3.5" /> Choose Supplementary File
                  </span>
                </label>
                {vFileName && (
                  <div className="text-[12px] text-[var(--brand-primary)] font-medium mt-1">
                    Loaded: {vFileName} {vSheetInfo ? `(${vSheetInfo})` : ''} — {formatCount(vRows.length)} rows
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="vlookup-paste" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Or paste Agreement ID + Extra Columns CSV/TSV rows
                </label>
                <textarea
                  id="vlookup-paste"
                  rows={4}
                  value={vRawText}
                  onChange={(e) => {
                    const txt = e.target.value;
                    setVRawText(txt);
                    const { headers, rows } = parseDelimitedText(txt);
                    setVHeaders(headers);
                    setVRows(rows);
                    if (headers.length > 0 && !vKeyCol) {
                      const gk =
                        headers.find((h) => ['agreement_id', 'agreement id', 'loan_id'].includes(h.toLowerCase())) ??
                        headers[0];
                      setVKeyCol(gk);
                      setVColTargets(guessVlookupColumnTargets(headers, gk));
                    }
                  }}
                  placeholder="agreement_id,alternate_mobile,co_borrower_name,registration_number,Recovery Remarks"
                  className="focus-ring w-full px-3 py-2 text-[12px] font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>

              <div className="flex justify-end">
                <Button
                  variant="primary"
                  disabled={!clientId || vRows.length === 0}
                  onClick={() => {
                    if (!vKeyCol && vHeaders.length > 0) {
                      const gk = vHeaders[0];
                      setVKeyCol(gk);
                      setVColTargets(guessVlookupColumnTargets(vHeaders, gk));
                    }
                    setVStep(2);
                  }}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Configure VLOOKUP Columns
                </Button>
              </div>
            </div>
          )}

          {vStep === 2 && (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SelectInput
                  id="vlookup-key"
                  label="Lookup Key Column (Matches Agreement ID in DB)"
                  required
                  value={vKeyCol}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setVKeyCol(nextKey);
                    setVColTargets(guessVlookupColumnTargets(vHeaders, nextKey));
                  }}
                >
                  {vHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </SelectInput>
                <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[12px] text-[var(--text-secondary)] flex items-center">
                  Parsed <strong className="mx-1">{formatCount(vRows.length)}</strong> rows with{' '}
                  <strong className="mx-1">{vHeaders.length}</strong> columns from <strong className="ml-1 font-mono">{vFileName || 'pasted rows'}</strong>.
                </div>
              </div>

              <div className="border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[12px] font-semibold text-[var(--text-muted)]">
                  Map Each Uploaded Column → Standard Customer 360&deg; Field OR Custom Extra Attribute
                </div>
                <div className="divide-y divide-[var(--border-default)]">
                  {vHeaders
                    .filter((h) => h !== vKeyCol)
                    .map((col) => (
                      <div key={col} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)]">
                        <div>
                          <div className="text-[13px] font-mono font-medium text-[var(--text-primary)]">{col}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Sample: {String(vRows[0]?.[col] ?? '').trim() || 'Empty in row 1'}
                          </div>
                        </div>
                        <select
                          aria-label={`Destination for ${col}`}
                          value={vColTargets[col] ?? col}
                          onChange={(e) => setVColTargets((prev) => ({ ...prev, [col]: e.target.value }))}
                          className="focus-ring min-h-[36px] min-w-[260px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
                        >
                          <option value={col}>Save as Custom Extended Column: &ldquo;{col}&rdquo;</option>
                          <option value="__IGNORE__">-- Ignore / Skip this column --</option>
                          <optgroup label="Standard Customer 360° Fields">
                            {VLOOKUP_STANDARD_FIELDS.map((sf) => (
                              <option key={sf.key} value={sf.key}>
                                {sf.label} ({sf.key})
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </div>
                    ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <Button variant="secondary" onClick={() => setVStep(1)}>
                  Back
                </Button>
                <Button
                  variant="primary"
                  loading={vLoading}
                  disabled={!vKeyCol || vRows.length === 0}
                  onClick={() => runVlookup('PREVIEW')}
                  iconRight={<ArrowRight className="w-4 h-4" />}
                >
                  Run VLOOKUP Match Preview
                </Button>
              </div>
            </div>
          )}

          {vStep === 3 && vPreview && (
            <div className="flex flex-col gap-4">
              {vCommitDone ? (
                <div className="py-8 flex flex-col items-center text-center gap-3">
                  <span className="w-12 h-12 rounded-full bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] inline-flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6" />
                  </span>
                  <h2 className="text-[18px] font-semibold text-[var(--text-primary)] m-0">
                    Database Enriched via VLOOKUP
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)] m-0">
                    Matched <strong>{formatCount(vCommitDone.matched_cases)}</strong> cases and applied{' '}
                    <strong>{formatCount(vCommitDone.enriched_field_updates)}</strong> field updates. Unmatched rows:{' '}
                    <strong>{formatCount(vCommitDone.unmatched_rows)}</strong>.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <Button variant="secondary" onClick={resetVlookup}>
                      Enrich Another Sheet
                    </Button>
                    <Button variant="primary" onClick={() => navigate(`/cases?client_id=${clientId}`)}>
                      View Updated Cases 360&deg;
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                      <div className="text-[11px] text-[var(--text-muted)]">Total Sheet Rows</div>
                      <div className="text-[18px] font-semibold tabular-nums">{formatCount(vPreview.total_rows)}</div>
                    </div>
                    <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--status-ok-bg)]/40">
                      <div className="text-[11px] text-[var(--text-muted)]">Matched Agreements</div>
                      <div className="text-[18px] font-semibold tabular-nums text-[var(--status-ok-fg)]">
                        {formatCount(vPreview.matched_cases)}
                      </div>
                    </div>
                    <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--brand-tint)]/40">
                      <div className="text-[11px] text-[var(--text-muted)]">Field Updates Ready</div>
                      <div className="text-[18px] font-semibold tabular-nums text-[var(--brand-primary)]">
                        {formatCount(vPreview.enriched_field_updates)}
                      </div>
                    </div>
                    <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--status-warn-bg)]/50">
                      <div className="text-[11px] text-[var(--text-muted)]">Unmatched Agreements</div>
                      <div className="text-[18px] font-semibold tabular-nums text-[var(--status-warn-fg)]">
                        {formatCount(vPreview.unmatched_rows)}
                      </div>
                    </div>
                  </div>

                  {vPreview.preview_rows.length > 0 && (
                    <div className="border border-[var(--border-default)] rounded-[8px] overflow-hidden">
                      <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[12px] font-semibold text-[var(--text-muted)]">
                        VLOOKUP Match &amp; Field Preview (first {vPreview.preview_rows.length} rows)
                      </div>
                      <div className="overflow-x-auto max-h-[300px]">
                        <table className="w-full text-left border-collapse text-[12px]">
                          <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] sticky top-0">
                            <tr>
                              <th className="px-3 py-2">Row</th>
                              <th className="px-3 py-2">Agreement ID</th>
                              <th className="px-3 py-2">Match</th>
                              <th className="px-3 py-2">Customer</th>
                              <th className="px-3 py-2">Enriched Values / Missing</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-default)]">
                            {vPreview.preview_rows.map((pr) => (
                              <tr key={pr.row_number}>
                                <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">#{pr.row_number}</td>
                                <td className="px-3 py-2 font-mono font-medium">{pr.agreement_id || '—'}</td>
                                <td className="px-3 py-2">
                                  <StatusBadge status={pr.status === 'MATCHED' ? 'ACTIVE' : 'RELEASE_REQUESTED'} />
                                </td>
                                <td className="px-3 py-2">{pr.customer_name ?? 'Not in DB'}</td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap gap-1.5">
                                    {Object.entries(pr.changes).map(([fld, ch]) => (
                                      <span key={fld} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-subtle)] font-mono text-[11px]">
                                        <span className="text-[var(--text-muted)]">{fld}:</span>
                                        {ch.old && <span className="line-through text-[var(--status-danger-fg)]">{ch.old}</span>}
                                        <span className="font-semibold text-[var(--status-ok-fg)]">{ch.new}</span>
                                      </span>
                                    ))}
                                    {pr.missing_in_row.length > 0 && (
                                      <span className="inline-flex items-center px-2 py-0.5 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[11px]">
                                        Missing in row: {pr.missing_in_row.join(', ')}
                                      </span>
                                    )}
                                    {Object.keys(pr.changes).length === 0 && pr.missing_in_row.length === 0 && (
                                      <span className="text-[var(--text-muted)]">Already up to date</span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {vPreview.unmatched_samples.length > 0 && (
                    <div className="p-3 rounded-[8px] bg-[var(--status-warn-bg)]/50 border border-[var(--border-default)] text-[12px]">
                      <div className="font-semibold text-[var(--status-warn-fg)] mb-1">
                        Unmatched Agreement IDs (not found in selected client&apos;s master DB — safely skipped):
                      </div>
                      <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                        {vPreview.unmatched_samples.map((u) => `#${u.row_number} ${u.agreement_id || '(blank)'}`).join(' · ')}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <Button variant="secondary" onClick={() => setVStep(2)}>
                      Back to Column Mapping
                    </Button>
                    <Button
                      variant="primary"
                      loading={vLoading}
                      disabled={vPreview.matched_cases === 0}
                      onClick={() => runVlookup('COMMIT')}
                      iconLeft={<CheckCircle2 className="w-4 h-4" />}
                    >
                      Commit VLOOKUP Enrichment to DB
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* HISTORY TAB */}
      {tab === 'history' && (
        <DataTable
          columns={historyColumns}
          rows={historyRows}
          rowKey={(r) => r.id}
          loading={historyLoading}
          onRetry={loadHistory}
          emptyTitle="No import batches yet"
          emptyDescription="Completed Master Allocation imports and VLOOKUP enrichments will appear here."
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
            {inspectBatch.batch.missing_expected_columns && inspectBatch.batch.missing_expected_columns.length > 0 && (
              <div className="p-3 rounded-[8px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px]">
                <strong>Missing columns vs baseline file:</strong>{' '}
                <span className="font-mono">{inspectBatch.batch.missing_expected_columns.join(', ')}</span>
              </div>
            )}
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
