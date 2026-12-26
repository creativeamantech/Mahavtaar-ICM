import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building2, Plus, RefreshCw, Search, Settings2, SlidersHorizontal } from 'lucide-react';
import { ClientBucketRulesDrawer } from '../components/banking/ClientBucketRulesDrawer';
import { CustomFeedbackOptionsModal } from '../components/cases/CustomFeedbackOptionsModal';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { TextInput } from '../components/ui/FormFields';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type { ClientRecord } from '../types/domain';

function sumDecimalStrings(values: string[]): string {
  let total = 0n;
  for (const val of values) {
    const clean = (val || '0').trim();
    const [w, f = ''] = clean.split('.');
    total += BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  }
  return `${(total / 100n).toString()}.${(total % 100n).toString().padStart(2, '0')}`;
}

export function ClientsPage() {
  const { user, refreshSession } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  // URL-serialized filter state
  const q = searchParams.get('q') ?? '';
  const statusFilter = searchParams.get('status') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(1, Number(searchParams.get('per_page') ?? 25) || 25));

  const [searchInput, setSearchInput] = useState(q);
  const [rows, setRows] = useState<ClientRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [transferApproval, setTransferApproval] = useState(false);
  const [smallCasePosLimit, setSmallCasePosLimit] = useState('25000');
  const [smallCaseEmiLimit, setSmallCaseEmiLimit] = useState('3500');
  const [smallCaseRuleMode, setSmallCaseRuleMode] = useState<'AND' | 'OR'>('AND');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Status toggle confirm dialog
  const [statusTarget, setStatusTarget] = useState<ClientRecord | null>(null);
  const [rulesClientId, setRulesClientId] = useState<number | null>(null);
  const [feedbackFormatOpen, setFeedbackFormatOpen] = useState(false);

  const updateParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
  };

  const fetchClients = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('per_page', String(perPage));
      if (q) qs.set('q', q);
      if (statusFilter) qs.set('status', statusFilter);

      const res = await apiRequest<ClientRecord[]>(`/clients?${qs.toString()}`);
      setRows(res.data);
      setTotal(res.meta?.total ?? res.data.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load clients.');
    } finally {
      setLoading(false);
    }
  }, [page, perPage, q, statusFilter]);

  useEffect(() => {
    fetchClients();
  }, [fetchClients]);

  // Open create drawer if ?new=1
  useEffect(() => {
    if (searchParams.get('new') === '1' && isManagement) {
      openCreateDrawer();
      updateParams({ new: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, isManagement]);

  // Debounce search input -> URL
  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput !== q) {
        updateParams({ q: searchInput.trim() || null, page: '1' });
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const openCreateDrawer = () => {
    setEditingClient(null);
    setName('');
    setCode('');
    setContactName('');
    setContactEmail('');
    setContactPhone('');
    setTransferApproval(false);
    setSmallCasePosLimit('25000');
    setSmallCaseEmiLimit('3500');
    setSmallCaseRuleMode('AND');
    setFormErrors({});
    setDrawerOpen(true);
  };

  const openClientDrawer = (client: ClientRecord) => {
    setEditingClient(client);
    setName(client.name);
    setCode(client.code);
    setContactName(client.contact_name ?? '');
    setContactEmail(client.contact_email ?? '');
    setContactPhone(client.contact_phone ?? '');
    setTransferApproval(Boolean(client.transfer_requires_management_approval));
    setSmallCasePosLimit(client.small_case_pos_limit ?? '25000');
    setSmallCaseEmiLimit(client.small_case_emi_limit ?? '3500');
    setSmallCaseRuleMode(client.small_case_rule_mode === 'OR' ? 'OR' : 'AND');
    setFormErrors({});
    setDrawerOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isManagement) return;
    setFormErrors({});
    setSaving(true);
    const posLimitClean = smallCasePosLimit.trim() || '25000';
    const emiLimitClean = smallCaseEmiLimit.trim() || '3500';
    try {
      if (editingClient) {
        const res = await apiRequest<ClientRecord>(`/clients/${editingClient.id}`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            contact_name: contactName.trim(),
            contact_email: contactEmail.trim(),
            contact_phone: contactPhone.trim(),
            transfer_requires_management_approval: transferApproval,
            small_case_pos_limit: posLimitClean,
            small_case_emi_limit: emiLimitClean,
            small_case_rule_mode: smallCaseRuleMode,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Client updated',
          message: `${res.data.name} settings saved.`,
          requestId: res.requestId,
        });
      } else {
        const res = await apiRequest<ClientRecord>('/clients', {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: {
            name: name.trim(),
            code: code.trim().toUpperCase(),
            contact_name: contactName.trim(),
            contact_email: contactEmail.trim(),
            contact_phone: contactPhone.trim(),
            transfer_requires_management_approval: transferApproval,
            small_case_pos_limit: posLimitClean,
            small_case_emi_limit: emiLimitClean,
            small_case_rule_mode: smallCaseRuleMode,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Client created',
          message: `${res.data.name} (${res.data.code}) added to organization.`,
          requestId: res.requestId,
        });
      }
      setDrawerOpen(false);
      await Promise.all([fetchClients(), refreshSession()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setFormErrors(err.fields);
        pushToast({
          kind: 'error',
          title: 'Could not save client',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!statusTarget) return;
    const nextStatus = statusTarget.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      const res = await apiRequest<ClientRecord>(`/clients/${statusTarget.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      pushToast({
        kind: 'success',
        title: `Client ${nextStatus === 'ACTIVE' ? 'activated' : 'deactivated'}`,
        message: `${res.data.name} is now ${nextStatus.toLowerCase()}.`,
        requestId: res.requestId,
      });
      setStatusTarget(null);
      setDrawerOpen(false);
      await Promise.all([fetchClients(), refreshSession()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Status update failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    }
  };

  const totalCases = useMemo(() => rows.reduce((acc, r) => acc + r.total_cases, 0), [rows]);
  const totalPos = useMemo(() => sumDecimalStrings(rows.map((r) => r.total_pos)), [rows]);

  const columns: DataTableColumn<ClientRecord>[] = [
    {
      key: 'name',
      header: 'Client Name',
      hideable: false,
      render: (r) => (
        <div className="flex flex-col">
          <span className="font-medium text-[var(--text-primary)]">{r.name}</span>
          <span className="text-[12px] font-mono text-[var(--text-muted)]">{r.code}</span>
        </div>
      ),
      footerRender: () => <span>Total ({formatCount(rows.length)} visible)</span>,
    },
    {
      key: 'contact',
      header: 'Primary Contact',
      render: (r) =>
        r.contact_name || r.contact_email ? (
          <div className="flex flex-col">
            <span className="text-[var(--text-primary)]">{r.contact_name ?? '—'}</span>
            <span className="text-[12px] text-[var(--text-muted)]">{r.contact_email ?? ''}</span>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">—</span>
        ),
    },
    {
      key: 'transfer_rule',
      header: 'Transfer Approval',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)]">
          {r.transfer_requires_management_approval ? 'Management + Recipient' : 'Recipient only'}
        </span>
      ),
    },
    {
      key: 'small_case_rule',
      header: 'Small Case Rule',
      render: (r) => (
        <div className="flex flex-col text-[11.5px]">
          <span className="font-medium text-[var(--text-primary)] tabular-nums">
            POS &le; {formatINRCompact(r.small_case_pos_limit ?? '25000')}
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">
            {r.small_case_rule_mode === 'OR' ? 'OR' : 'AND'} EMI &le;{' '}
            {formatINRCompact(r.small_case_emi_limit ?? '3500')}
          </span>
        </div>
      ),
    },
    {
      key: 'total_cases',
      header: 'Cases',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatCount(r.total_cases)}</span>,
      footerRender: () => <span>{formatCount(totalCases)}</span>,
    },
    {
      key: 'total_pos',
      header: 'Portfolio POS',
      align: 'right',
      render: (r) => (
        <span title={formatINR(r.total_pos)} className="tabular-nums font-medium">
          {formatINR(r.total_pos)}
        </span>
      ),
      footerRender: () => <span>{formatINR(totalPos)}</span>,
    },
    {
      key: 'users',
      header: 'Authorized Users',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatCount(r.assigned_users_count)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'updated_at',
      header: 'Last Updated (IST)',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
          {formatISTDateTime(r.updated_at)}
        </span>
      ),
    },
  ];

  const hasActiveFilters = Boolean(q || statusFilter);

  return (
    <div className="flex flex-col gap-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            {isManagement ? 'Financial Clients' : 'Authorized Clients'}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {isManagement
              ? 'Manage financial client portfolios, transfer approval rules, and operational status.'
              : 'Clients explicitly authorized for your account scope.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManagement && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setFeedbackFormatOpen(true)}
              iconLeft={<Settings2 className="w-3.5 h-3.5" />}
            >
              Feedback Format
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={fetchClients}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          {isManagement && (
            <Button
              variant="primary"
              size="sm"
              data-action="client-create"
              onClick={openCreateDrawer}
              iconLeft={<Plus className="w-4 h-4" />}
            >
              Add Client
            </Button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[210px] max-w-[340px]">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search clients"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search client name, code, email…"
            className="focus-ring w-full min-h-[36px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
          />
        </div>

        <select
          aria-label="Filter by client status"
          value={statusFilter}
          onChange={(e) => updateParams({ status: e.target.value || null, page: '1' })}
          className="focus-ring min-h-[36px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
        >
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>

        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchInput('');
              updateParams({ q: null, status: null, page: '1' });
            }}
          >
            Reset filters
          </Button>
        )}
      </div>

      {/* DataTable */}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={fetchClients}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={() => {
          setSearchInput('');
          updateParams({ q: null, status: null, page: '1' });
        }}
        emptyTitle="No financial clients yet"
        emptyDescription={
          isManagement
            ? 'Add your first financial client to begin importing allocations.'
            : 'No clients have been assigned to your account.'
        }
        emptyAction={
          isManagement ? (
            <Button variant="primary" size="sm" onClick={openCreateDrawer}>
              Add First Client
            </Button>
          ) : undefined
        }
        onRowClick={openClientDrawer}
        showFooterTotals
        page={page}
        perPage={perPage}
        total={total}
        onPageChange={(p) => updateParams({ page: String(p) })}
        onPerPageChange={(pp) => updateParams({ per_page: String(pp), page: '1' })}
        renderMobileCard={(r) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">{r.name}</div>
                <div className="text-[12px] font-mono text-[var(--text-muted)]">{r.code}</div>
              </div>
              <StatusBadge status={r.status} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-[12px] pt-1 border-t border-[var(--border-default)]">
              <div>
                <span className="text-[var(--text-muted)] block">Cases</span>
                <span className="font-medium tabular-nums">{formatCount(r.total_cases)}</span>
              </div>
              <div className="text-right">
                <span className="text-[var(--text-muted)] block">Portfolio POS</span>
                <span className="font-medium tabular-nums">{formatINRCompact(r.total_pos)}</span>
              </div>
            </div>
          </div>
        )}
      />

      {/* Client Detail / Edit Drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingClient ? editingClient.name : 'Add Financial Client'}
        subtitle={
          editingClient
            ? `${editingClient.code} · Created ${formatISTDateTime(editingClient.created_at)}`
            : 'Organization-scoped client record'
        }
        headerActions={
          editingClient ? (
            <div className="flex items-center gap-2">
              {isManagement && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setRulesClientId(editingClient.id)}
                  iconLeft={<SlidersHorizontal className="w-3.5 h-3.5" />}
                >
                  Bucket Rules
                </Button>
              )}
              <StatusBadge status={editingClient.status} />
            </div>
          ) : undefined
        }
        footer={
          isManagement ? (
            <>
              {editingClient && (
                <Button
                  variant={editingClient.status === 'ACTIVE' ? 'danger' : 'secondary'}
                  size="sm"
                  onClick={() => setStatusTarget(editingClient)}
                  className="mr-auto"
                >
                  {editingClient.status === 'ACTIVE' ? 'Deactivate Client' : 'Activate Client'}
                </Button>
              )}
              <Button variant="secondary" onClick={() => setDrawerOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="client-form"
                variant="primary"
                loading={saving}
                iconLeft={<Building2 className="w-4 h-4" />}
              >
                {editingClient ? 'Save Changes' : 'Create Client'}
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          )
        }
      >
        <form id="client-form" onSubmit={handleSave} className="flex flex-col gap-4" noValidate>
          <TextInput
            id="client-name"
            label="Client Name"
            required
            disabled={!isManagement}
            placeholder="e.g. IDFC FIRST Bank"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={formErrors.name}
          />

          <TextInput
            id="client-code"
            label="Client Code"
            required
            disabled={!isManagement || Boolean(editingClient)}
            placeholder="e.g. IDFC_FIRST"
            hint={
              editingClient
                ? 'Client code is immutable after creation to protect uniqueness.'
                : '2-32 uppercase letters, numbers, or underscores.'
            }
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            error={formErrors.code}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextInput
              id="client-contact-name"
              label="Operations Contact Name"
              disabled={!isManagement}
              placeholder="Contact person"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              error={formErrors.contact_name}
            />
            <TextInput
              id="client-contact-phone"
              label="Contact Phone (10 digits)"
              disabled={!isManagement}
              placeholder="9820000000"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              error={formErrors.contact_phone}
            />
          </div>

          <TextInput
            id="client-contact-email"
            label="Contact Email"
            type="email"
            disabled={!isManagement}
            placeholder="collections@client.example"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            error={formErrors.contact_email}
          />

          <div className="p-3.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)]">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isManagement}
                checked={transferApproval}
                onChange={(e) => setTransferApproval(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="block text-[13px] font-medium text-[var(--text-primary)]">
                  Require management approval for employee transfer requests
                </span>
                <span className="block text-[12px] text-[var(--text-muted)] mt-0.5">
                  When disabled (default), recipient acceptance completes the transfer atomically.
                  When enabled, management must also approve after recipient acceptance.
                </span>
              </span>
            </label>
          </div>

          <div className="p-3.5 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-col gap-3">
            <div>
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                Small Case Auto-Classification Rule
              </div>
              <p className="text-[12px] text-[var(--text-muted)] mt-0.5 mb-0">
                Automatically marks accounts as &ldquo;Small Cases&rdquo; in Master Pivot, Allocation &amp;
                Cases 360&deg; based on Principal Outstanding (POS) and EMI limits.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <TextInput
                id="small-case-pos-limit"
                label="Max POS Limit (₹)"
                type="number"
                min="0"
                step="100"
                disabled={!isManagement}
                value={smallCasePosLimit}
                onChange={(e) => setSmallCasePosLimit(e.target.value)}
                error={formErrors.small_case_pos_limit}
              />
              <TextInput
                id="small-case-emi-limit"
                label="Max EMI Limit (₹)"
                type="number"
                min="0"
                step="50"
                disabled={!isManagement}
                value={smallCaseEmiLimit}
                onChange={(e) => setSmallCaseEmiLimit(e.target.value)}
                error={formErrors.small_case_emi_limit}
              />
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="small-case-rule-mode"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Condition Match
                </label>
                <select
                  id="small-case-rule-mode"
                  disabled={!isManagement}
                  value={smallCaseRuleMode}
                  onChange={(e) => setSmallCaseRuleMode(e.target.value === 'OR' ? 'OR' : 'AND')}
                  className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]"
                >
                  <option value="AND">AND (POS &amp; EMI both &le; limit)</option>
                  <option value="OR">OR (POS or EMI &le; limit)</option>
                </select>
              </div>
            </div>
            <div className="text-[11.5px] text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] px-2.5 py-1.5">
              Active rule preview: A case is classified as <strong>Small</strong> if POS &le;{' '}
              <strong>{formatINR(smallCasePosLimit || '0')}</strong>{' '}
              <strong>{smallCaseRuleMode}</strong> EMI &le;{' '}
              <strong>{formatINR(smallCaseEmiLimit || '0')}</strong>.
            </div>
          </div>
        </form>
      </Drawer>

      {/* Confirm Activate / Deactivate Client */}
      <ConfirmDialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        onConfirm={handleToggleStatus}
        title={
          statusTarget?.status === 'ACTIVE'
            ? `Deactivate ${statusTarget.name}?`
            : `Activate ${statusTarget?.name ?? ''}?`
        }
        description={
          statusTarget?.status === 'ACTIVE'
            ? 'Deactivating a client blocks new allocations and imports for this client while preserving all historical case, ownership, and payment records.'
            : 'Reactivating this client restores eligibility for allocations and imports.'
        }
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Deactivate Client' : 'Activate Client'}
        confirmVariant={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        impactSummary={
          statusTarget
            ? [
                { label: 'Client Code', value: statusTarget.code },
                { label: 'Existing Cases', value: formatCount(statusTarget.total_cases) },
                { label: 'Portfolio POS', value: formatINR(statusTarget.total_pos) },
              ]
            : undefined
        }
      />

      <ClientBucketRulesDrawer
        open={rulesClientId !== null}
        onClose={() => setRulesClientId(null)}
        clientId={rulesClientId}
        clients={rows}
      />

      {isManagement && (
        <CustomFeedbackOptionsModal
          open={feedbackFormatOpen}
          onClose={() => setFeedbackFormatOpen(false)}
        />
      )}
    </div>
  );
}
