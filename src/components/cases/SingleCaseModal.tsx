import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, FileSpreadsheet, ShieldCheck, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../../lib/api';
import { formatINR } from '../../lib/format';
import type { ClientRecord, ImportPreviewResponse } from '../../types/domain';
import { BrandSpectrumBar } from '../brand/MahavtaarLogo';
import { Button } from '../ui/Button';
import { SelectInput, TextInput } from '../ui/FormFields';
import { useToast } from '../ui/Toast';

export interface SingleCaseModalProps {
  open: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  defaultClientId?: string;
  buckets: string[];
  cities: string[];
  onCreated: () => void;
}

const DEFAULT_BUCKETS = ['BKT 1', 'BKT 2', 'BKT 3', 'BKT 4', 'BKT 5', 'BKT 6+'];

export function SingleCaseModal({
  open,
  onClose,
  clients,
  defaultClientId = '',
  buckets,
  cities,
  onCreated,
}: SingleCaseModalProps) {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [clientId, setClientId] = useState(defaultClientId);
  const [agreementId, setAgreementId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [bucket, setBucket] = useState('BKT 1');
  const [emiAmount, setEmiAmount] = useState('');
  const [principalOutstanding, setPrincipalOutstanding] = useState('');
  const [bccPending, setBccPending] = useState('');
  const [penalPending, setPenalPending] = useState('');
  const [ref1Name, setRef1Name] = useState('');
  const [ref1Mobile, setRef1Mobile] = useState('');
  const [ref2Name, setRef2Name] = useState('');
  const [ref2Mobile, setRef2Mobile] = useState('');
  const [showOptional, setShowOptional] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [batchId, setBatchId] = useState<number | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('form');
    setClientId(defaultClientId || (clients[0] ? String(clients[0].id) : ''));
    setAgreementId('');
    setCustomerName('');
    setMobileNumber('');
    setCity('');
    setStateName('');
    setBucket(buckets[0] ?? 'BKT 1');
    setEmiAmount('');
    setPrincipalOutstanding('');
    setBccPending('');
    setPenalPending('');
    setRef1Name('');
    setRef1Mobile('');
    setRef2Name('');
    setRef2Mobile('');
    setShowOptional(false);
    setFieldErrors({});
    setServerError(null);
    setBatchId(null);
    setPreview(null);
  }, [open, defaultClientId, clients, buckets]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !validating && !committing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, validating, committing, onClose]);

  if (!open) return null;

  const bucketOptions = Array.from(new Set([...DEFAULT_BUCKETS, ...buckets])).filter(Boolean);
  const selectedClient = clients.find((c) => String(c.id) === clientId);

  const validateClientFields = (): boolean => {
    const errs: Record<string, string> = {};
    if (!clientId) errs.client_id = 'Select a client.';
    if (!agreementId.trim()) errs.agreement_id = 'Agreement ID is required.';
    if (!customerName.trim()) errs.customer_name = 'Customer name is required.';
    const cleanMobile = mobileNumber.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      errs.mobile_number = 'Enter a valid 10-digit Indian mobile number.';
    }
    if (!city.trim()) errs.city = 'City is required.';
    if (!bucket.trim()) errs.bucket = 'Bucket is required.';
    const emiNum = Number(emiAmount);
    if (!emiAmount.trim() || !Number.isFinite(emiNum) || emiNum <= 0) {
      errs.emi_amount = 'Enter a valid positive EMI amount.';
    }
    const posNum = Number(principalOutstanding);
    if (!principalOutstanding.trim() || !Number.isFinite(posNum) || posNum <= 0) {
      errs.principal_outstanding = 'Enter a valid positive Principal Outstanding.';
    }
    if (ref1Mobile.trim() && !/^[6-9]\d{9}$/.test(ref1Mobile.replace(/\D/g, ''))) {
      errs.ref1_mobile = 'REF 1 mobile must be a valid 10-digit Indian mobile number.';
    }
    if (ref2Mobile.trim() && !/^[6-9]\d{9}$/.test(ref2Mobile.replace(/\D/g, ''))) {
      errs.ref2_mobile = 'REF 2 mobile must be a valid 10-digit Indian mobile number.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleValidateStep = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    if (!validateClientFields()) return;

    setValidating(true);
    try {
      const cleanMobile = mobileNumber.replace(/\D/g, '');
      const rowPayload: Record<string, string> = {
        agreement_id: agreementId.trim(),
        customer_name: customerName.trim(),
        mobile_number: cleanMobile,
        city: city.trim(),
        state: stateName.trim(),
        bucket: bucket.trim(),
        emi_amount: emiAmount.trim(),
        principal_outstanding: principalOutstanding.trim(),
        bcc_pending: bccPending.trim() || '0',
        penal_pending: penalPending.trim() || '0',
        ref1_name: ref1Name.trim(),
        ref1_mobile: ref1Mobile.trim() ? ref1Mobile.replace(/\D/g, '') : '',
        ref2_name: ref2Name.trim(),
        ref2_mobile: ref2Mobile.trim() ? ref2Mobile.replace(/\D/g, '') : '',
      };

      const uploadRes = await apiRequest<{
        batch_id: number;
        detected_headers: string[];
        total_rows: number;
      }>('/imports/master/upload', {
        method: 'POST',
        body: {
          client_id: Number(clientId),
          file_name: `single_case_${agreementId.trim().replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`,
          rows: [rowPayload],
          allow_duplicate_file: true,
          duplicate_override_reason: 'Guided single-case entry from Case Register',
        },
      });

      const createdBatchId = uploadRes.data.batch_id;
      const mapping: Record<string, string> = {
        agreement_id: 'agreement_id',
        customer_name: 'customer_name',
        mobile_number: 'mobile_number',
        city: 'city',
        bucket: 'bucket',
        emi_amount: 'emi_amount',
        principal_outstanding: 'principal_outstanding',
        bcc_pending: 'bcc_pending',
        penal_pending: 'penal_pending',
      };
      if (stateName.trim()) mapping.state = 'state';
      if (ref1Name.trim()) mapping.ref1_name = 'ref1_name';
      if (ref1Mobile.trim()) mapping.ref1_mobile = 'ref1_mobile';
      if (ref2Name.trim()) mapping.ref2_name = 'ref2_name';
      if (ref2Mobile.trim()) mapping.ref2_mobile = 'ref2_mobile';

      const valRes = await apiRequest<ImportPreviewResponse>(`/imports/${createdBatchId}/validate`, {
        method: 'POST',
        body: { mapping },
      });

      if (valRes.data.errors.length > 0 || valRes.data.batch.valid_rows === 0) {
        const msg = valRes.data.errors
          .map((er) => `${er.field_name ? `${er.field_name}: ` : ''}${er.error_message}`)
          .join(' · ');
        setServerError(msg || 'Server validation rejected this case payload.');
        return;
      }

      setBatchId(createdBatchId);
      setPreview(valRes.data);
      setStep('confirm');
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setServerError(`${err.message} (Ref: ${err.requestId})`);
      } else {
        setServerError('Unable to validate case entry. Please try again.');
      }
    } finally {
      setValidating(false);
    }
  };

  const handleCommitCase = async () => {
    if (!batchId) return;
    setCommitting(true);
    setServerError(null);
    try {
      const res = await apiRequest<{ batch_id: number; status: string; inserted: number; updated: number }>(
        `/imports/${batchId}/commit`,
        {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: { skip_invalid_rows: false },
        }
      );
      pushToast({
        kind: 'success',
        title: res.data.inserted > 0 ? 'New case registered' : 'Existing case updated',
        message: `Agreement ${agreementId.trim()} committed via Master Import pipeline.`,
        requestId: res.requestId,
      });
      onCreated();
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setServerError(`${err.message} (Ref: ${err.requestId})`);
      } else {
        setServerError('Unable to commit case.');
      }
    } finally {
      setCommitting(false);
    }
  };

  const sampleChange = preview?.sample_changes?.[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/55"
      role="dialog"
      aria-modal="true"
      aria-labelledby="single-case-modal-title"
    >
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="w-full max-w-[660px] max-h-[92dvh] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden flex flex-col"
      >
        <BrandSpectrumBar heightClass="h-[3px]" />

        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-primary)]">
              {step === 'form' ? 'Step 1 of 2 · Case Details' : 'Step 2 of 2 · Validation & Confirmation'}
            </div>
            <h2 id="single-case-modal-title" className="text-[17px] font-semibold text-[var(--text-primary)] m-0 mt-0.5">
              Add Single Case
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
              Validates and commits through the audited Master Allocation engine.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={validating || committing}
            aria-label="Close Add Case modal"
            className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[8px] border border-[var(--border-default)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {serverError && (
            <div
              role="alert"
              style={{ backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)' }}
              className="mb-4 px-3.5 py-2.5 rounded-[8px] text-[12px] font-medium"
            >
              {serverError}
            </div>
          )}

          {step === 'form' ? (
            <form id="single-case-form" onSubmit={handleValidateStep} className="flex flex-col gap-3.5" noValidate>
              <div className="p-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-[var(--text-secondary)]">
                  Adding multiple loan accounts via CSV / spreadsheet?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate('/imports');
                  }}
                  className="inline-flex items-center gap-1.5 font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer bg-transparent border-0 p-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Open Master Imports
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SelectInput
                  id="single-case-client"
                  label="Client"
                  required
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  error={fieldErrors.client_id}
                >
                  <option value="">Select active client…</option>
                  {clients.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </SelectInput>

                <TextInput
                  id="single-case-agreement"
                  label="Agreement ID"
                  required
                  placeholder="e.g. 187329802"
                  value={agreementId}
                  onChange={(e) => setAgreementId(e.target.value)}
                  error={fieldErrors.agreement_id}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TextInput
                  id="single-case-customer"
                  label="Customer Name"
                  required
                  placeholder="Full borrower name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  error={fieldErrors.customer_name}
                />

                <TextInput
                  id="single-case-mobile"
                  label="Mobile Number (10 digits)"
                  type="tel"
                  required
                  placeholder="9893001234"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  error={fieldErrors.mobile_number}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <TextInput
                    id="single-case-city"
                    label="City"
                    required
                    list="single-case-city-list"
                    placeholder="e.g. Indore"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    error={fieldErrors.city}
                  />
                  <datalist id="single-case-city-list">
                    {cities.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>

                <TextInput
                  id="single-case-state"
                  label="State (optional)"
                  placeholder="Auto-inferred if blank"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                />

                <SelectInput
                  id="single-case-bucket"
                  label="Bucket (DPD)"
                  required
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  error={fieldErrors.bucket}
                >
                  {bucketOptions.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TextInput
                  id="single-case-pos"
                  label="Principal Outstanding (POS ₹)"
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  placeholder="48500.00"
                  value={principalOutstanding}
                  onChange={(e) => setPrincipalOutstanding(e.target.value)}
                  error={fieldErrors.principal_outstanding}
                />

                <TextInput
                  id="single-case-emi"
                  label="EMI Amount (₹)"
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  placeholder="4850.00"
                  value={emiAmount}
                  onChange={(e) => setEmiAmount(e.target.value)}
                  error={fieldErrors.emi_amount}
                />
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowOptional((v) => !v)}
                  className="text-[12px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer bg-transparent border-0 p-0"
                >
                  {showOptional
                    ? '− Hide optional charges & reference contacts'
                    : '+ Add optional BCC, Penal & REF 1 / REF 2 contacts'}
                </button>
              </div>

              {showOptional && (
                <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TextInput
                      id="single-case-bcc"
                      label="BCC Pending (₹)"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={bccPending}
                      onChange={(e) => setBccPending(e.target.value)}
                    />
                    <TextInput
                      id="single-case-penal"
                      label="Penal Pending (₹)"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={penalPending}
                      onChange={(e) => setPenalPending(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TextInput
                      id="single-case-ref1-name"
                      label="REF 1 Name"
                      placeholder="Reference 1 name"
                      value={ref1Name}
                      onChange={(e) => setRef1Name(e.target.value)}
                    />
                    <TextInput
                      id="single-case-ref1-mobile"
                      label="REF 1 Mobile (10 digits)"
                      type="tel"
                      placeholder="9893000001"
                      value={ref1Mobile}
                      onChange={(e) => setRef1Mobile(e.target.value)}
                      error={fieldErrors.ref1_mobile}
                    />
                    <TextInput
                      id="single-case-ref2-name"
                      label="REF 2 Name"
                      placeholder="Reference 2 name"
                      value={ref2Name}
                      onChange={(e) => setRef2Name(e.target.value)}
                    />
                    <TextInput
                      id="single-case-ref2-mobile"
                      label="REF 2 Mobile (10 digits)"
                      type="tel"
                      placeholder="9893000002"
                      value={ref2Mobile}
                      onChange={(e) => setRef2Mobile(e.target.value)}
                      error={fieldErrors.ref2_mobile}
                    />
                  </div>
                </div>
              )}
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              <div
                style={{ backgroundColor: 'var(--status-ok-bg)', color: 'var(--status-ok-fg)' }}
                className="p-3.5 rounded-[8px] flex items-start gap-2.5 text-[13px]"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Validation passed · Ready to {sampleChange?.action_type === 'UPDATE' ? 'update existing case' : 'register new case'}
                  </div>
                  <div className="text-[12px] opacity-90 mt-0.5">
                    Server Batch #{batchId} verified all decimal and duplicate rules. Review the summary before committing.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12px]">
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Client</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                    {selectedClient?.name ?? clientId}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Agreement ID</div>
                  <div className="font-mono font-semibold text-[var(--brand-primary)] mt-0.5">
                    {agreementId.trim()}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Principal Outstanding</div>
                  <div className="font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                    {formatINR(principalOutstanding)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">EMI Amount</div>
                  <div className="font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                    {formatINR(emiAmount)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Customer</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                    {customerName.trim()}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Mobile</div>
                  <div className="font-mono text-[var(--text-primary)] mt-0.5">
                    +91 {mobileNumber.replace(/\D/g, '')}
                  </div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">Bucket</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5">{bucket}</div>
                </div>
                <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--text-muted)]">City / State</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                    {city.trim()}
                    {stateName.trim() ? `, ${stateName.trim()}` : ''}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          {step === 'form' ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={validating}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="single-case-form"
                variant="primary"
                size="sm"
                loading={validating}
                iconRight={<ArrowRight className="w-3.5 h-3.5" />}
              >
                Validate &amp; Review
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setStep('form')}
                disabled={committing}
              >
                Back to Edit
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={committing}
                onClick={handleCommitCase}
                iconLeft={<ShieldCheck className="w-4 h-4" />}
              >
                Confirm &amp; Register Case
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
