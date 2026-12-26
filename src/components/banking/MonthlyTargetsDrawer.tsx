import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calendar, Copy, Edit3, Layers, Plus, Target, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Drawer } from '../ui/Drawer';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/Toast';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../../lib/api';
import type { ClientRecord, MonthlyTargetRecord, UserRecord } from '../../types/domain';

interface ExecutiveOption {
  id: number;
  full_name: string;
  employee_code: string;
}

interface MonthlyTargetsDrawerProps {
  open: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  buckets: string[];
  executives?: ExecutiveOption[];
  selectedMonth: string;
  onChanged: () => void;
}

interface BatchTargetDraft {
  uid: string;
  target_name: string;
  target_month: string;
  target_percentage: string;
  start_date: string;
  end_date: string;
  target_scope: 'BOTH' | 'MAIN' | 'TEAM';
  client_id: string;
  bucket_code: string;
  executive_id: string;
}

function getMonthBounds(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  return {
    start: `${y}-${mm}-01`,
    end: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

function makeBatchDraft(month: string, index: number): BatchTargetDraft {
  const bounds = getMonthBounds(month);
  return {
    uid: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    target_name: index === 0 ? 'Mid-Month Checkpoint' : `Milestone ${index + 1}`,
    target_month: month,
    target_percentage: index === 0 ? '35.00' : '70.00',
    start_date: bounds.start,
    end_date: bounds.end,
    target_scope: 'BOTH',
    client_id: '',
    bucket_code: '',
    executive_id: '',
  };
}

export function MonthlyTargetsDrawer({
  open,
  onClose,
  clients,
  buckets,
  executives: propExecutives,
  selectedMonth,
  onChanged,
}: MonthlyTargetsDrawerProps) {
  const { pushToast } = useToast();
  const [targets, setTargets] = useState<MonthlyTargetRecord[]>([]);
  const [fetchedExecutives, setFetchedExecutives] = useState<ExecutiveOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [entryMode, setEntryMode] = useState<'single' | 'batch'>('single');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [targetName, setTargetName] = useState('');
  const [targetMonth, setTargetMonth] = useState(selectedMonth);
  const [targetPercentage, setTargetPercentage] = useState('70.00');
  const [startDate, setStartDate] = useState(() => getMonthBounds(selectedMonth).start);
  const [endDate, setEndDate] = useState(() => getMonthBounds(selectedMonth).end);
  const [targetScope, setTargetScope] = useState<'BOTH' | 'MAIN' | 'TEAM'>('BOTH');
  const [clientId, setClientId] = useState('');
  const [bucketCode, setBucketCode] = useState('');
  const [executiveId, setExecutiveId] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [batchRows, setBatchRows] = useState<BatchTargetDraft[]>(() => [
    makeBatchDraft(selectedMonth, 0),
    makeBatchDraft(selectedMonth, 1),
  ]);

  const [deleteTarget, setDeleteTarget] = useState<MonthlyTargetRecord | null>(null);

  const executiveOptions =
    propExecutives && propExecutives.length > 0 ? propExecutives : fetchedExecutives;

  const resetForm = useCallback(
    (monthOverride?: string) => {
      const m = monthOverride || selectedMonth;
      const bounds = getMonthBounds(m);
      setEditingId(null);
      setTargetName('');
      setTargetMonth(m);
      setTargetPercentage('70.00');
      setStartDate(bounds.start);
      setEndDate(bounds.end);
      setTargetScope('BOTH');
      setClientId('');
      setBucketCode('');
      setExecutiveId('');
      setFormErrors({});
    },
    [selectedMonth]
  );

  const loadTargets = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const requests: [
        ReturnType<typeof apiRequest<MonthlyTargetRecord[]>>,
        ReturnType<typeof apiRequest<UserRecord[]>> | null,
      ] = [
        apiRequest<MonthlyTargetRecord[]>('/targets'),
        !propExecutives || propExecutives.length === 0
          ? apiRequest<UserRecord[]>('/users?role=EMPLOYEE&status=ACTIVE&per_page=200')
          : null,
      ];
      const res = await requests[0];
      setTargets(res.data);
      if (requests[1]) {
        const usersRes = await requests[1];
        setFetchedExecutives(
          (usersRes.data ?? []).map((u) => ({
            id: u.id,
            full_name: u.full_name,
            employee_code: u.employee_code,
          }))
        );
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Failed to load monthly targets',
        message: err instanceof ApiRequestError ? err.message : 'Server error',
      });
    } finally {
      setLoading(false);
    }
  }, [open, propExecutives, pushToast]);

  useEffect(() => {
    if (open) {
      loadTargets();
      resetForm(selectedMonth);
      setBatchRows([makeBatchDraft(selectedMonth, 0), makeBatchDraft(selectedMonth, 1)]);
    }
  }, [open, selectedMonth, loadTargets, resetForm]);

  const handleEdit = (t: MonthlyTargetRecord) => {
    setEntryMode('single');
    setEditingId(t.id);
    setTargetName(t.target_name);
    setTargetMonth(t.target_month);
    setTargetPercentage(t.target_percentage);
    setStartDate(t.start_date);
    setEndDate(t.end_date);
    setTargetScope(t.target_scope);
    setClientId(t.client_id ? String(t.client_id) : '');
    setBucketCode(t.bucket_code ?? '');
    setExecutiveId(t.executive_id ? String(t.executive_id) : '');
    setFormErrors({});
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormErrors({});
    setSaving(true);
    try {
      if (editingId) {
        const res = await apiRequest<MonthlyTargetRecord>(`/targets/${editingId}`, {
          method: 'PATCH',
          body: {
            target_name: targetName.trim(),
            target_month: targetMonth.trim(),
            target_percentage: Number(targetPercentage),
            start_date: startDate,
            end_date: endDate,
            target_scope: targetScope,
            executive_id: executiveId ? Number(executiveId) : null,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Monthly target updated',
          message: `${res.data.target_name} (${res.data.target_percentage}%) · Achieve by ${res.data.end_date}`,
          requestId: res.requestId,
        });
      } else {
        const res = await apiRequest<MonthlyTargetRecord>('/targets', {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: {
            target_name: targetName.trim(),
            target_month: targetMonth.trim(),
            target_percentage: Number(targetPercentage),
            start_date: startDate,
            end_date: endDate,
            target_scope: executiveId ? 'TEAM' : targetScope,
            client_id: clientId ? Number(clientId) : null,
            bucket_code: bucketCode || null,
            executive_id: executiveId ? Number(executiveId) : null,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Monthly target created',
          message: executiveId
            ? `${res.data.target_name} assigned to ${res.data.executive_name ?? 'executive'} (Achieve by ${res.data.end_date}).`
            : `${res.data.target_name} added to City-priority DRR matrix (Achieve by ${res.data.end_date}).`,
          requestId: res.requestId,
        });
      }
      resetForm(targetMonth);
      await loadTargets();
      onChanged();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setFormErrors(err.fields);
        pushToast({
          kind: 'error',
          title: 'Target validation error',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleBatchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (batchRows.length === 0) return;
    setSaving(true);
    try {
      const payload = {
        targets: batchRows.map((row) => ({
          target_name: row.target_name.trim(),
          target_month: row.target_month.trim(),
          target_percentage: Number(row.target_percentage),
          start_date: row.start_date,
          end_date: row.end_date,
          target_scope: row.executive_id ? 'TEAM' : row.target_scope,
          client_id: row.client_id ? Number(row.client_id) : null,
          bucket_code: row.bucket_code || null,
          executive_id: row.executive_id ? Number(row.executive_id) : null,
        })),
      };
      const res = await apiRequest<{ created_count: number; targets: MonthlyTargetRecord[] }>('/targets/batch', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey(),
        body: payload,
      });
      pushToast({
        kind: 'success',
        title: `Created ${res.data.created_count} targets`,
        message: 'All milestones and custom achievement dates saved atomically.',
        requestId: res.requestId,
      });
      setBatchRows([makeBatchDraft(selectedMonth, 0), makeBatchDraft(selectedMonth, 1)]);
      await loadTargets();
      onChanged();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Batch target validation failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const updateBatchRow = (uid: string, patch: Partial<BatchTargetDraft>) => {
    setBatchRows((prev) =>
      prev.map((row) => {
        if (row.uid !== uid) return row;
        const next = { ...row, ...patch };
        if (patch.target_month && /^\d{4}-\d{2}$/.test(patch.target_month)) {
          const b = getMonthBounds(patch.target_month);
          next.start_date = b.start;
          next.end_date = b.end;
        }
        if (patch.executive_id) {
          next.target_scope = 'TEAM';
        }
        return next;
      })
    );
  };

  const handleToggleActive = async (t: MonthlyTargetRecord) => {
    try {
      await apiRequest(`/targets/${t.id}`, {
        method: 'PATCH',
        body: { is_active: !t.is_active },
      });
      pushToast({
        kind: 'success',
        title: `Target ${t.is_active ? 'paused' : 'activated'}`,
      });
      await loadTargets();
      onChanged();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Status change failed',
        message: err instanceof ApiRequestError ? err.message : 'Error',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiRequest(`/targets/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast({
        kind: 'success',
        title: 'Monthly target deleted',
        requestId: res.requestId,
      });
      setDeleteTarget(null);
      if (editingId === deleteTarget.id) resetForm();
      await loadTargets();
      onChanged();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete failed',
        message: err instanceof ApiRequestError ? err.message : 'Error',
      });
    }
  };

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title="Monthly Collection Targets & DRR Milestones"
        subtitle="Add single or multiple targets with custom achievement dates and daily run-rate tracking"
        widthClass="w-full sm:w-[700px] lg:w-[820px]"
        footer={
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          {!editingId && (
            <div className="inline-flex w-fit items-center gap-1 p-1 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)]">
              <button
                type="button"
                onClick={() => setEntryMode('single')}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  entryMode === 'single'
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <Target className="w-3.5 h-3.5" />
                Single Milestone
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('batch')}
                className={`focus-ring px-3 py-1.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  entryMode === 'batch'
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Batch Add Multiple ({batchRows.length})
              </button>
            </div>
          )}

          {entryMode === 'single' ? (
            <form
              onSubmit={handleSubmit}
              className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-[var(--brand-primary)]" />
                  {editingId ? 'Edit Monthly Target Milestone' : 'Add Monthly Target Milestone'}
                </div>
                {editingId && (
                  <Button variant="ghost" size="sm" onClick={() => resetForm()}>
                    Cancel Edit
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Milestone Name *</span>
                  <input
                    required
                    value={targetName}
                    onChange={(e) => setTargetName(e.target.value)}
                    placeholder="e.g. 15th Gate 40% or Month-End 75%"
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  />
                  {formErrors.target_name && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{formErrors.target_name}</span>
                  )}
                </label>

                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Target % *</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="100"
                    required
                    value={targetPercentage}
                    onChange={(e) => setTargetPercentage(e.target.value)}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-right tabular-nums text-[var(--text-primary)]"
                  />
                  {formErrors.target_percentage && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{formErrors.target_percentage}</span>
                  )}
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Month *</span>
                  <input
                    type="month"
                    required
                    value={targetMonth}
                    onChange={(e) => {
                      const m = e.target.value;
                      setTargetMonth(m);
                      if (!editingId && /^\d{4}-\d{2}$/.test(m)) {
                        const b = getMonthBounds(m);
                        setStartDate(b.start);
                        setEndDate(b.end);
                      }
                    }}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Start Date *</span>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Achievement Date (End) *</span>
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  />
                  {formErrors.end_date && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{formErrors.end_date}</span>
                  )}
                </label>

                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">DRR Scope</span>
                  <select
                    value={targetScope}
                    onChange={(e) => setTargetScope(e.target.value as 'BOTH' | 'MAIN' | 'TEAM')}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  >
                    <option value="BOTH">Main &amp; Team</option>
                    <option value="MAIN">Main Paid Only</option>
                    <option value="TEAM">Team Paid Only</option>
                  </select>
                </label>
              </div>

              <div className={`grid grid-cols-1 ${editingId ? 'sm:grid-cols-1' : 'sm:grid-cols-3'} gap-3`}>
                <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                  <span className="font-medium">Target Executive (Optional)</span>
                  <select
                    value={executiveId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExecutiveId(val);
                      if (val) setTargetScope('TEAM');
                    }}
                    className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                  >
                    <option value="">Portfolio / All Team (Default)</option>
                    {executiveOptions.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.full_name} ({ex.employee_code})
                      </option>
                    ))}
                  </select>
                  {formErrors.executive_id && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{formErrors.executive_id}</span>
                  )}
                </label>

                {!editingId && (
                  <>
                    <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                      <span className="font-medium">Client Scope (Optional)</span>
                      <select
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                        className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                      >
                        <option value="">All Clients</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.code})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
                      <span className="font-medium">Bucket Scope (Optional)</span>
                      <select
                        value={bucketCode}
                        onChange={(e) => setBucketCode(e.target.value)}
                        className="focus-ring min-h-[36px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
                      >
                        <option value="">All Buckets</option>
                        {buckets.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  DRR = <code className="font-mono">max(0, Total POS × % − Paid POS) / Days to Achievement Date</code>
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={saving}
                  iconLeft={editingId ? <Edit3 className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                >
                  {editingId ? 'Update Target' : 'Add Target'}
                </Button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleBatchSubmit}
              className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-[var(--brand-primary)]" />
                    Batch Add Multiple Targets (Custom Achievement Dates)
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                    Add staggered gates (e.g. 10th, 20th, Month-End) or multiple executive milestones in one save.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={batchRows.length >= 50}
                  onClick={() =>
                    setBatchRows((prev) => [...prev, makeBatchDraft(selectedMonth, prev.length)])
                  }
                  iconLeft={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Row
                </Button>
              </div>

              <div className="flex flex-col gap-2.5 max-h-[360px] overflow-y-auto pr-1">
                {batchRows.map((row, idx) => (
                  <div
                    key={row.uid}
                    className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[var(--brand-primary)]">
                        Target #{idx + 1}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={batchRows.length >= 50}
                          onClick={() =>
                            setBatchRows((prev) => [
                              ...prev,
                              {
                                ...row,
                                uid: `${Date.now()}-dup-${Math.random().toString(36).slice(2, 6)}`,
                                target_name: `${row.target_name} (Copy)`,
                              },
                            ])
                          }
                          className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] inline-flex items-center gap-1 cursor-pointer"
                          title="Duplicate row"
                        >
                          <Copy className="w-3 h-3" /> Duplicate
                        </button>
                        {batchRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setBatchRows((prev) => prev.filter((r) => r.uid !== row.uid))}
                            className="text-[11px] text-[var(--status-danger-fg)] hover:underline inline-flex items-center gap-1 cursor-pointer ml-2"
                          >
                            <Trash2 className="w-3 h-3" /> Remove
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        required
                        value={row.target_name}
                        onChange={(e) => updateBatchRow(row.uid, { target_name: e.target.value })}
                        placeholder="Milestone name *"
                        aria-label={`Row ${idx + 1} milestone name`}
                        className="sm:col-span-2 focus-ring min-h-[34px] px-2.5 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max="100"
                        required
                        value={row.target_percentage}
                        onChange={(e) => updateBatchRow(row.uid, { target_percentage: e.target.value })}
                        placeholder="Target %"
                        aria-label={`Row ${idx + 1} target percentage`}
                        className="focus-ring min-h-[34px] px-2.5 text-[12px] text-right tabular-nums rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                      <input
                        type="month"
                        required
                        value={row.target_month}
                        onChange={(e) => updateBatchRow(row.uid, { target_month: e.target.value })}
                        aria-label={`Row ${idx + 1} month`}
                        className="focus-ring min-h-[34px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                        Start Date
                        <input
                          type="date"
                          required
                          value={row.start_date}
                          onChange={(e) => updateBatchRow(row.uid, { start_date: e.target.value })}
                          className="focus-ring min-h-[32px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                        Achievement Date *
                        <input
                          type="date"
                          required
                          value={row.end_date}
                          onChange={(e) => updateBatchRow(row.uid, { end_date: e.target.value })}
                          className="focus-ring min-h-[32px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                        Executive (Opt.)
                        <select
                          value={row.executive_id}
                          onChange={(e) => updateBatchRow(row.uid, { executive_id: e.target.value })}
                          className="focus-ring min-h-[32px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                        >
                          <option value="">All Team</option>
                          {executiveOptions.map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.full_name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                        Client (Opt.)
                        <select
                          value={row.client_id}
                          onChange={(e) => updateBatchRow(row.uid, { client_id: e.target.value })}
                          className="focus-ring min-h-[32px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                        >
                          <option value="">All Clients</option>
                          {clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.code}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                        Bucket (Opt.)
                        <select
                          value={row.bucket_code}
                          onChange={(e) => updateBatchRow(row.uid, { bucket_code: e.target.value })}
                          className="focus-ring min-h-[32px] px-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                        >
                          <option value="">All Buckets</option>
                          {buckets.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={saving}
                  iconLeft={<Plus className="w-3.5 h-3.5" />}
                >
                  Save All {batchRows.length} Targets
                </Button>
              </div>
            </form>
          )}

          {/* Existing Targets Table */}
          <div className="flex flex-col gap-2">
            <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-[var(--brand-primary)]" />
              Configured Milestones ({targets.length})
            </div>

            {loading ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-12 rounded bg-[var(--bg-subtle)]" />
                ))}
              </div>
            ) : targets.length === 0 ? (
              <div className="p-6 text-center rounded-[8px] border border-[var(--border-default)] text-[13px] text-[var(--text-muted)]">
                No monthly targets configured yet. Add one above to compute Needed POS and Daily Run Rate.
              </div>
            ) : (
              <div className="border border-[var(--border-default)] rounded-[8px] divide-y divide-[var(--border-default)]">
                {targets.map((t) => (
                  <div
                    key={t.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[13px] text-[var(--text-primary)]">
                          {t.target_name}
                        </span>
                        <span className="font-mono text-[12px] font-semibold text-[var(--brand-primary)] tabular-nums">
                          {t.target_percentage}%
                        </span>
                        <StatusBadge status={t.is_active ? 'ACTIVE' : 'INACTIVE'} />
                        {t.executive_id ? (
                          <span className="px-2 py-0.5 rounded bg-[var(--brand-tint)] text-[var(--brand-primary)] text-[11px] font-medium">
                            Exec: {t.employee_code ? `${t.employee_code} · ` : ''}
                            {t.executive_name ?? `#${t.executive_id}`}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] text-[11px]">
                            Portfolio / All Team
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-1 flex flex-wrap gap-3 tabular-nums">
                        <span>Month: {t.target_month}</span>
                        <span>Window: {t.start_date} → {t.end_date} (Achieve Date)</span>
                        <span>Remaining: {t.remaining_days} day(s)</span>
                        <span>Scope: {t.target_scope}</span>
                        <span>{t.client_name ?? 'All Clients'}{t.bucket_code ? ` · ${t.bucket_code}` : ''}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="ghost" size="sm" onClick={() => handleToggleActive(t)}>
                        {t.is_active ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleEdit(t)}
                        iconLeft={<Edit3 className="w-3.5 h-3.5" />}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setDeleteTarget(t)}
                        aria-label={`Delete target ${t.target_name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Monthly Collection Target"
        description="Removing this milestone deletes it from the City-priority DRR columns immediately while keeping all historical audit logs."
        impactSummary={
          deleteTarget
            ? [
                { label: 'Milestone', value: deleteTarget.target_name },
                { label: 'Target %', value: `${deleteTarget.target_percentage}%` },
                { label: 'Achievement Date', value: deleteTarget.end_date },
              ]
            : undefined
        }
        confirmLabel="Delete Target"
        confirmVariant="danger"
      />
    </>
  );
}
