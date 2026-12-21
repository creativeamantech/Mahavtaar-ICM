import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, Search, ShieldAlert, UserPlus } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { SelectInput, TextInput } from '../components/ui/FormFields';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../lib/api';
import {
  formatCount,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  getInitials,
} from '../lib/format';
import type { ClientRecord, RoleCode, UserRecord } from '../types/domain';

export function EmployeesPage() {
  const navigate = useNavigate();
  const { user, refreshSession } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const isManagement = user?.role === 'MANAGEMENT';

  // URL-serialized filters
  const q = searchParams.get('q') ?? '';
  const roleFilter = searchParams.get('role') ?? '';
  const statusFilter = searchParams.get('status') ?? '';
  const cityFilter = searchParams.get('city') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const perPage = Math.min(200, Math.max(1, Number(searchParams.get('per_page') ?? 25) || 25));

  const [searchInput, setSearchInput] = useState(q);
  const [rows, setRows] = useState<UserRecord[]>([]);
  const [allClients, setAllClients] = useState<ClientRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [employeeCode, setEmployeeCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [city, setCity] = useState('');
  const [role, setRole] = useState<RoleCode>('EMPLOYEE');
  const [password, setPassword] = useState('');
  const [maxCases, setMaxCases] = useState('100');
  const [maxPos, setMaxPos] = useState('50000000.00');
  const [weight, setWeight] = useState('1.0000');
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>([]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Safe deactivation dialog
  const [deactivateTarget, setDeactivateTarget] = useState<UserRecord | null>(null);
  const [handlingMode, setHandlingMode] = useState<'REASSIGN' | 'RELEASE_TO_POOL'>('REASSIGN');
  const [reassignToId, setReassignToId] = useState<string>('');

  const updateParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
  };

  const fetchEmployeesAndClients = useCallback(async () => {
    if (!isManagement) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('per_page', String(perPage));
      if (q) qs.set('q', q);
      if (roleFilter) qs.set('role', roleFilter);
      if (statusFilter) qs.set('status', statusFilter);
      if (cityFilter) qs.set('city', cityFilter);

      const [uRes, cRes] = await Promise.all([
        apiRequest<UserRecord[]>(`/users?${qs.toString()}`),
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
      ]);
      setRows(uRes.data);
      setTotal(uRes.meta?.total ?? uRes.data.length);
      setAllClients(cRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load employees.');
    } finally {
      setLoading(false);
    }
  }, [isManagement, page, perPage, q, roleFilter, statusFilter, cityFilter]);

  useEffect(() => {
    fetchEmployeesAndClients();
  }, [fetchEmployeesAndClients]);

  useEffect(() => {
    if (searchParams.get('new') === '1' && isManagement) {
      openCreateDrawer();
      updateParams({ new: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, isManagement]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput !== q) {
        updateParams({ q: searchInput.trim() || null, page: '1' });
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const distinctCities = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.city) set.add(r.city);
    }
    return Array.from(set).sort();
  }, [rows]);

  const openCreateDrawer = () => {
    setEditingUser(null);
    setEmployeeCode('');
    setFullName('');
    setEmail('');
    setMobile('');
    setCity('');
    setRole('EMPLOYEE');
    setPassword('');
    setMaxCases('100');
    setMaxPos('50000000.00');
    setWeight('1.0000');
    setSelectedClientIds(allClients.filter((c) => c.status === 'ACTIVE').map((c) => c.id));
    setFormErrors({});
    setDrawerOpen(true);
  };

  const openEditDrawer = (emp: UserRecord) => {
    setEditingUser(emp);
    setEmployeeCode(emp.employee_code);
    setFullName(emp.full_name);
    setEmail(emp.email);
    setMobile(emp.mobile_number);
    setCity(emp.city ?? '');
    setRole(emp.role);
    setPassword('');
    setMaxCases(String(emp.max_active_cases));
    setMaxPos(emp.max_active_pos);
    setWeight(emp.allocation_weight);
    setSelectedClientIds(emp.authorized_clients.map((c) => c.id));
    setFormErrors({});
    setDrawerOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormErrors({});
    setSaving(true);
    try {
      if (editingUser) {
        const res = await apiRequest<UserRecord>(`/users/${editingUser.id}`, {
          method: 'PATCH',
          body: {
            full_name: fullName.trim(),
            mobile_number: mobile.trim(),
            city: city.trim(),
            role,
            max_active_cases: Number(maxCases),
            max_active_pos: maxPos.trim(),
            allocation_weight: weight.trim(),
            client_ids: selectedClientIds,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Employee updated',
          message: `${res.data.full_name} saved with capacity & client scope.`,
          requestId: res.requestId,
        });
      } else {
        const res = await apiRequest<UserRecord>('/users', {
          method: 'POST',
          idempotencyKey: generateIdempotencyKey(),
          body: {
            employee_code: employeeCode.trim().toUpperCase(),
            full_name: fullName.trim(),
            email: email.trim(),
            mobile_number: mobile.trim(),
            city: city.trim(),
            role,
            password,
            max_active_cases: Number(maxCases),
            max_active_pos: maxPos.trim(),
            allocation_weight: weight.trim(),
            client_ids: selectedClientIds,
          },
        });
        pushToast({
          kind: 'success',
          title: 'Employee created',
          message: `${res.data.full_name} (${res.data.employee_code}) onboarded.`,
          requestId: res.requestId,
        });
      }
      setDrawerOpen(false);
      await Promise.all([fetchEmployeesAndClients(), refreshSession()]);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setFormErrors(err.fields);
        pushToast({
          kind: 'error',
          title: 'Unable to save employee',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const openDeactivateDialog = (emp: UserRecord) => {
    setDeactivateTarget(emp);
    setHandlingMode('REASSIGN');
    const firstActiveOther = rows.find(
      (r) => r.id !== emp.id && r.status === 'ACTIVE' && r.role === 'EMPLOYEE'
    );
    setReassignToId(firstActiveOther ? String(firstActiveOther.id) : '');
  };

  const handleDeactivateConfirm = async () => {
    if (!deactivateTarget) return;
    try {
      const payload =
        deactivateTarget.active_cases_count > 0
          ? {
              active_cases_handling: handlingMode,
              reassign_to_user_id: handlingMode === 'REASSIGN' ? Number(reassignToId) : undefined,
            }
          : {};
      const res = await apiRequest<{ id: number; status: string; cases_processed: number }>(
        `/users/${deactivateTarget.id}/deactivate`,
        {
          method: 'POST',
          body: payload,
        }
      );
      pushToast({
        kind: 'success',
        title: 'Employee deactivated',
        message:
          res.data.cases_processed > 0
            ? `${deactivateTarget.full_name} deactivated and ${res.data.cases_processed} active cases handled.`
            : `${deactivateTarget.full_name} has been deactivated.`,
        requestId: res.requestId,
      });
      setDeactivateTarget(null);
      setDrawerOpen(false);
      await fetchEmployeesAndClients();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Deactivation failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    }
  };

  const handleActivate = async (emp: UserRecord) => {
    try {
      const res = await apiRequest(`/users/${emp.id}/activate`, { method: 'POST', body: {} });
      pushToast({
        kind: 'success',
        title: 'Employee activated',
        message: `${emp.full_name} is now active.`,
        requestId: res.requestId,
      });
      setDrawerOpen(false);
      await fetchEmployeesAndClients();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({
          kind: 'error',
          title: 'Activation failed',
          message: err.message,
          requestId: err.requestId,
        });
      }
    }
  };

  if (!isManagement) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-10 max-w-[560px] mx-auto text-center flex flex-col items-center gap-3 mt-8">
        <span
          style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}
          className="w-11 h-11 rounded-[8px] inline-flex items-center justify-center"
        >
          <ShieldAlert className="w-5 h-5" aria-hidden="true" />
        </span>
        <h1 className="text-[18px] font-semibold text-[var(--text-primary)] m-0">
          Management Access Required
        </h1>
        <p className="text-[13px] text-[var(--text-muted)] m-0">
          Employee accounts cannot view or modify organization user records.
        </p>
        <Button variant="primary" size="sm" onClick={() => navigate('/employee')}>
          Return to My Workspace
        </Button>
      </div>
    );
  }

  const columns: DataTableColumn<UserRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      hideable: false,
      render: (r) => (
        <div className="flex items-center gap-2.5">
          <span
            style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[11px] font-semibold shrink-0"
          >
            {getInitials(r.full_name)}
          </span>
          <div className="min-w-0">
            <div className="font-medium text-[var(--text-primary)]">{r.full_name}</div>
            <div className="text-[12px] text-[var(--text-muted)]">
              <span className="font-mono">{r.employee_code}</span> · {r.email}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (r) => <StatusBadge status={r.role} />,
    },
    {
      key: 'city',
      header: 'City',
      render: (r) => <span>{r.city ?? '—'}</span>,
    },
    {
      key: 'clients',
      header: 'Authorized Clients',
      render: (r) =>
        r.role === 'MANAGEMENT' ? (
          <span className="text-[12px] text-[var(--text-muted)]">All organization clients</span>
        ) : r.authorized_clients.length === 0 ? (
          <span className="text-[12px] text-[var(--status-warn-fg)]">None assigned</span>
        ) : (
          <span className="text-[12px] text-[var(--text-secondary)]">
            {r.authorized_clients.map((c) => c.name).join(', ')}
          </span>
        ),
    },
    {
      key: 'workload',
      header: 'Active / Cap',
      align: 'right',
      render: (r) => (
        <span className="tabular-nums">
          {formatCount(r.active_cases_count)} / {formatCount(r.max_active_cases)}
        </span>
      ),
    },
    {
      key: 'active_pos',
      header: 'Active POS',
      align: 'right',
      render: (r) => (
        <span title={formatINR(r.active_pos)} className="tabular-nums font-medium">
          {formatINR(r.active_pos)}
        </span>
      ),
    },
    {
      key: 'weight',
      header: 'Weight',
      align: 'right',
      render: (r) => <span className="tabular-nums">{Number(r.allocation_weight).toFixed(2)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'last_login',
      header: 'Last Login (IST)',
      render: (r) => (
        <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
          {formatISTDateTime(r.last_login_at)}
        </span>
      ),
    },
  ];

  const hasActiveFilters = Boolean(q || roleFilter || statusFilter || cityFilter);
  const eligibleRecipients = rows.filter(
    (r) => r.id !== deactivateTarget?.id && r.status === 'ACTIVE' && r.role === 'EMPLOYEE'
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Employees &amp; Capacity
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Manage Management and Employee accounts, client authorization scope, and allocation
            capacity.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={fetchEmployeesAndClients}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-action="employee-create"
            onClick={openCreateDrawer}
            iconLeft={<Plus className="w-4 h-4" />}
          >
            Add Employee
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[210px] max-w-[320px]">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search employees"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name, code, email, mobile…"
            className="focus-ring w-full min-h-[36px] pl-9 pr-3 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
          />
        </div>

        <select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => updateParams({ role: e.target.value || null, page: '1' })}
          className="focus-ring min-h-[36px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
        >
          <option value="">All roles</option>
          <option value="MANAGEMENT">Management</option>
          <option value="EMPLOYEE">Employee</option>
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => updateParams({ status: e.target.value || null, page: '1' })}
          className="focus-ring min-h-[36px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
        >
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>

        <select
          aria-label="Filter by city"
          value={cityFilter}
          onChange={(e) => updateParams({ city: e.target.value || null, page: '1' })}
          className="focus-ring min-h-[36px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[var(--text-primary)]"
        >
          <option value="">All cities</option>
          {distinctCities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchInput('');
              updateParams({ q: null, role: null, status: null, city: null, page: '1' });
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
        onRetry={fetchEmployeesAndClients}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={() => {
          setSearchInput('');
          updateParams({ q: null, role: null, status: null, city: null, page: '1' });
        }}
        emptyTitle="No employees found"
        emptyDescription="Onboard your field and desk executives to begin assigning cases."
        emptyAction={
          <Button variant="primary" size="sm" onClick={openCreateDrawer}>
            Add First Employee
          </Button>
        }
        onRowClick={openEditDrawer}
        page={page}
        perPage={perPage}
        total={total}
        onPageChange={(p) => updateParams({ page: String(p) })}
        onPerPageChange={(pp) => updateParams({ per_page: String(pp), page: '1' })}
        renderMobileCard={(r) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">{r.full_name}</div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  {r.employee_code} · {r.city ?? 'No city'}
                </div>
              </div>
              <StatusBadge status={r.status} />
            </div>
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <StatusBadge status={r.role} />
              <span className="tabular-nums text-[var(--text-secondary)]">
                {formatCount(r.active_cases_count)}/{formatCount(r.max_active_cases)} cases ·{' '}
                {formatINRCompact(r.active_pos)}
              </span>
            </div>
          </div>
        )}
      />

      {/* Create / Edit Employee Drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingUser ? editingUser.full_name : 'Add Employee Account'}
        subtitle={
          editingUser
            ? `${editingUser.employee_code} · ${editingUser.email}`
            : 'Strictly two roles: Management or Employee'
        }
        headerActions={editingUser ? <StatusBadge status={editingUser.status} /> : undefined}
        footer={
          <>
            {editingUser && editingUser.id !== user?.id && (
              <Button
                variant={editingUser.status === 'ACTIVE' ? 'danger' : 'secondary'}
                size="sm"
                onClick={() =>
                  editingUser.status === 'ACTIVE'
                    ? openDeactivateDialog(editingUser)
                    : handleActivate(editingUser)
                }
                className="mr-auto"
              >
                {editingUser.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setDrawerOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="employee-form"
              variant="primary"
              loading={saving}
              iconLeft={<UserPlus className="w-4 h-4" />}
            >
              {editingUser ? 'Save Changes' : 'Create Employee'}
            </Button>
          </>
        }
      >
        <form id="employee-form" onSubmit={handleSave} className="flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextInput
              id="emp-code"
              label="Employee Code"
              required
              disabled={Boolean(editingUser)}
              placeholder="EMP-001"
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value.toUpperCase())}
              error={formErrors.employee_code}
            />
            <SelectInput
              id="emp-role"
              label="Application Role"
              required
              value={role}
              onChange={(e) => setRole(e.target.value as RoleCode)}
              error={formErrors.role}
            >
              <option value="EMPLOYEE">Employee (Field / Desk Executive)</option>
              <option value="MANAGEMENT">Management / Admin</option>
            </SelectInput>
          </div>

          <TextInput
            id="emp-name"
            label="Full Name"
            required
            placeholder="e.g. Rahul Verma"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            error={formErrors.full_name}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextInput
              id="emp-email"
              label="Work Email"
              type="email"
              required
              disabled={Boolean(editingUser)}
              placeholder="rahul@company.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={formErrors.email}
            />
            <TextInput
              id="emp-mobile"
              label="10-Digit Mobile"
              type="tel"
              required
              placeholder="9893000000"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              error={formErrors.mobile_number}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextInput
              id="emp-city"
              label="Base City"
              placeholder="e.g. Indore"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              error={formErrors.city}
            />
            {!editingUser && (
              <TextInput
                id="emp-password"
                label="Initial Password (min 8 chars)"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                error={formErrors.password}
              />
            )}
          </div>

          {/* Capacity & Weight Settings */}
          <div className="pt-2 border-t border-[var(--border-default)]">
            <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-3">
              Capacity &amp; Allocation Weight
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <TextInput
                id="emp-max-cases"
                label="Max Active Cases"
                type="number"
                min={1}
                required
                value={maxCases}
                onChange={(e) => setMaxCases(e.target.value)}
                error={formErrors.max_active_cases}
              />
              <TextInput
                id="emp-max-pos"
                label="Max POS (₹)"
                required
                value={maxPos}
                onChange={(e) => setMaxPos(e.target.value)}
                error={formErrors.max_active_pos}
              />
              <TextInput
                id="emp-weight"
                label="Weight"
                required
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                error={formErrors.allocation_weight}
              />
            </div>
          </div>

          {/* Client Scope Permissions */}
          <div className="pt-2 border-t border-[var(--border-default)]">
            <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-1">
              Authorized Clients Scope
            </div>
            <p className="text-[12px] text-[var(--text-muted)] m-0 mb-2.5">
              {role === 'MANAGEMENT'
                ? 'Management users automatically have access to all authorized organization clients.'
                : 'Select which financial clients this employee is authorized to work on.'}
            </p>
            {role === 'EMPLOYEE' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {allClients.map((client) => {
                  const checked = selectedClientIds.includes(client.id);
                  return (
                    <label
                      key={client.id}
                      className="flex items-center gap-2 px-3 py-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] cursor-pointer text-[13px]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedClientIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== client.id)
                              : [...prev, client.id]
                          )
                        }
                      />
                      <span className="truncate">{client.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </form>
      </Drawer>

      {/* Safe Deactivation ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={handleDeactivateConfirm}
        title={`Deactivate ${deactivateTarget?.full_name ?? ''}?`}
        description={
          deactivateTarget && deactivateTarget.active_cases_count > 0
            ? 'This employee currently holds active cases. Select how to handle their active workload atomically before deactivation.'
            : 'This user has no active cases. Deactivating revokes all active sessions immediately while preserving historical ownership and payment attribution.'
        }
        confirmLabel="Deactivate Employee"
        confirmVariant="danger"
        requireConfirmWord={
          deactivateTarget && deactivateTarget.active_cases_count > 0 ? 'DEACTIVATE' : undefined
        }
        impactSummary={
          deactivateTarget
            ? [
                { label: 'Employee Code', value: deactivateTarget.employee_code },
                {
                  label: 'Active Cases Held',
                  value: formatCount(deactivateTarget.active_cases_count),
                },
                { label: 'Active POS Held', value: formatINR(deactivateTarget.active_pos) },
              ]
            : undefined
        }
      >
        {deactivateTarget && deactivateTarget.active_cases_count > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <label className="flex items-start gap-2.5 p-2.5 rounded-[6px] border border-[var(--border-default)] cursor-pointer text-[13px]">
                <input
                  type="radio"
                  name="handling-mode"
                  checked={handlingMode === 'REASSIGN'}
                  onChange={() => setHandlingMode('REASSIGN')}
                  className="mt-1"
                />
                <span>
                  <span className="font-medium block">Reassign all active cases</span>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    Closes current ownership intervals and opens new intervals for the chosen
                    executive.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-2.5 rounded-[6px] border border-[var(--border-default)] cursor-pointer text-[13px]">
                <input
                  type="radio"
                  name="handling-mode"
                  checked={handlingMode === 'RELEASE_TO_POOL'}
                  onChange={() => setHandlingMode('RELEASE_TO_POOL')}
                  className="mt-1"
                />
                <span>
                  <span className="font-medium block">Release to Ready-to-Assign pool</span>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    Closes current ownership intervals and queues cases for Smart Distribution.
                  </span>
                </span>
              </label>
            </div>

            {handlingMode === 'REASSIGN' && (
              <SelectInput
                id="reassign-target"
                label="Reassign Active Cases To"
                required
                value={reassignToId}
                onChange={(e) => setReassignToId(e.target.value)}
              >
                {eligibleRecipients.length === 0 ? (
                  <option value="">No active employees available</option>
                ) : (
                  eligibleRecipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name} ({r.employee_code} · {formatCount(r.active_cases_count)} cases)
                    </option>
                  ))
                )}
              </SelectInput>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
