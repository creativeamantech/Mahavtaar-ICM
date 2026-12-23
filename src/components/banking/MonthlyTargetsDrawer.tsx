import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calendar, Edit3, Plus, Target, Trash2 } from 'lucide-react';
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
    }
  }, [open, selectedMonth, loadTargets, resetForm]);

  const handleEdit = (t: MonthlyTargetRecord) => {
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
          message: `${res.data.target_name} (${res.data.target_percentage}%)`,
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
            ? `${res.data.target_name} assigned to ${res.data.executive_name ?? 'executive'}.`
            : `${res.data.target_name} added to City-priority DRR matrix.`,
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
        subtitle="Configure portfolio City-priority DRR gates or individual executive targets with daily run-rate tracking"
        widthClass="w-full sm:w-[680px] lg:w-[780px]"
        footer={
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          {/* Create / Edit Target Form */}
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
                  placeholder="e.g. Mid-Month 65% Gate or Executive Month-End 75%"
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
                <span className="font-medium">End Date *</span>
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
                DRR = <code className="font-mono">max(0, Total POS × % − Paid POS) / Remaining Days (IST)</code>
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
                        <span>Window: {t.start_date} → {t.end_date}</span>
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
                { label: 'Month', value: deleteTarget.target_month },
              ]
            : undefined
        }
        confirmLabel="Delete Target"
        confirmVariant="danger"
      />
    </>
  );
}
