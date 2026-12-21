import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  FileClock,
  IndianRupee,
  RefreshCw,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type {
  AuditEntry,
  ClientRecord,
  CollectionsSummaryResponse,
  UserRecord,
} from '../types/domain';

function sumDecimalStrings(values: string[]): string {
  let totalPaise = 0n;
  for (const val of values) {
    const clean = (val || '0').trim();
    const [whole, frac = ''] = clean.split('.');
    const padded = (frac + '00').slice(0, 2);
    totalPaise += BigInt(whole || '0') * 100n + BigInt(padded);
  }
  const whole = totalPaise / 100n;
  const frac = (totalPaise % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}`;
}

export function ManagementOverviewPage() {
  const navigate = useNavigate();
  const { organization } = useAuth();

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [collections, setCollections] = useState<CollectionsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, uRes, aRes, colRes] = await Promise.all([
        apiRequest<ClientRecord[]>('/clients?per_page=200'),
        apiRequest<UserRecord[]>('/users?per_page=200'),
        apiRequest<AuditEntry[]>('/audit'),
        apiRequest<CollectionsSummaryResponse>('/collections/summary'),
      ]);
      setClients(cRes.data);
      setUsers(uRes.data);
      setAudits(aRes.data);
      setCollections(colRes.data);
      setLastRefreshed(new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load foundation metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeClients = clients.filter((c) => c.status === 'ACTIVE');
  const activeEmployees = users.filter((u) => u.role === 'EMPLOYEE' && u.status === 'ACTIVE');
  const totalPortfolioCases = clients.reduce((acc, c) => acc + c.total_cases, 0);
  const totalPortfolioPos = sumDecimalStrings(clients.map((c) => c.total_pos));
  const assignedCases = activeEmployees.reduce((acc, u) => acc + u.active_cases_count, 0);
  const assignedPos = sumDecimalStrings(activeEmployees.map((u) => u.active_pos));

  const checklist = [
    {
      label: 'Organization & Management role verified',
      done: true,
      actionLabel: 'Verified',
      onClick: () => navigate('/audit'),
    },
    {
      label: 'Create financial clients and configure transfer approval rules',
      done: clients.length > 0,
      actionLabel: clients.length > 0 ? `${clients.length} clients` : 'Add client',
      onClick: () => navigate('/clients'),
    },
    {
      label: 'Onboard employees, capacity limits, weights, and client scope',
      done: activeEmployees.length > 0,
      actionLabel:
        activeEmployees.length > 0 ? `${activeEmployees.length} executives` : 'Add employee',
      onClick: () => navigate('/employees'),
    },
    {
      label: 'Master allocation import & Case Register ready',
      done: totalPortfolioCases > 0,
      actionLabel: totalPortfolioCases > 0 ? `${formatCount(totalPortfolioCases)} cases` : 'Import Master',
      onClick: () => navigate(totalPortfolioCases > 0 ? '/cases' : '/imports'),
    },
    {
      label: 'Distribute unassigned & pool cases via Smart Distribution Engine',
      done: assignedCases > 0,
      actionLabel: 'Allocation Engine',
      onClick: () => navigate('/allocation'),
    },
    {
      label: 'Review Release Requests, Ready-to-Assign Pool & Case Transfers',
      done: true,
      actionLabel: 'Releases & Pool',
      onClick: () => navigate('/releases'),
    },
    {
      label: 'Verify uploaded payments, timestamp attribution & explicit settlements',
      done: Boolean(collections && (collections.dac.paid_count + collections.ecs.paid_count + collections.special.paid_count > 0)),
      actionLabel: 'Payments Workbench',
      onClick: () => navigate('/payments'),
    },
    {
      label: 'Monitor post-settlement Rollback Management & isolated recovery audit',
      done: true,
      actionLabel: 'Rollback Register',
      onClick: () => navigate('/rollback'),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Management Overview
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {organization?.name} · Foundation setup, authorized clients, executive capacity, and
            audit trail
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {lastRefreshed && (
            <span className="text-[12px] text-[var(--text-muted)] hidden sm:inline">
              Updated {formatISTDateTime(lastRefreshed)}
            </span>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={loadData}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/employees?new=1')}
            iconLeft={<Users className="w-3.5 h-3.5" />}
          >
            Add Employee
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <section aria-label="Foundation metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label="Active Financial Clients"
          value={formatCount(activeClients.length)}
          secondaryValue={`${formatCount(clients.length)} total configured`}
          definitionTooltip="Financial institutions whose loan portfolios are managed by this organization."
          icon={<Building2 className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadData}
          onClick={() => navigate('/clients')}
        />
        <KpiCard
          label="Active Employees"
          value={formatCount(activeEmployees.length)}
          secondaryValue={`${formatCount(users.length)} total user accounts`}
          definitionTooltip="Active executives eligible to hold case ownership within authorized clients."
          icon={<Users className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadData}
          onClick={() => navigate('/employees')}
        />
        <KpiCard
          label="Client Portfolio POS"
          value={formatINRCompact(totalPortfolioPos)}
          exactValueTooltip={formatINR(totalPortfolioPos)}
          secondaryValue={`${formatCount(totalPortfolioCases)} unique cases`}
          definitionTooltip="Principal Outstanding summed strictly over unique canonical case records, never payment joins."
          icon={<Wallet className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadData}
          onClick={() => navigate('/cases')}
        />
        <KpiCard
          label="Active Assigned POS"
          value={formatINRCompact(assignedPos)}
          exactValueTooltip={formatINR(assignedPos)}
          secondaryValue={`${formatCount(assignedCases)} active assigned cases`}
          definitionTooltip="Total POS currently held by active employees."
          icon={<ShieldCheck className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadData}
          onClick={() => navigate('/employees?role=EMPLOYEE&status=ACTIVE')}
        />
      </section>

      {/* Separated Collections Reconciliation Strip (DAC / ECS / SPECIAL never combined) */}
      <section aria-label="Collections reconciliation metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label="DAC Realized (Direct)"
          value={collections ? formatINRCompact(collections.dac.paid_total) : '₹0'}
          exactValueTooltip={collections ? formatINR(collections.dac.paid_total) : undefined}
          secondaryValue={
            collections
              ? `${collections.dac.paid_count} Paid · Pending ${formatINR(collections.dac.pending_total)}`
              : 'Loading…'
          }
          definitionTooltip="Verified Paid DAC collections attributed by actual payment timestamp. Never combined with ECS or SPECIAL."
          icon={<IndianRupee className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/payments?type=DAC')}
        />
        <KpiCard
          label="ECS Tracked (Mandate)"
          value={collections ? formatINRCompact(collections.ecs.paid_total) : '₹0'}
          exactValueTooltip={collections ? formatINR(collections.ecs.paid_total) : undefined}
          secondaryValue={
            collections
              ? `${collections.ecs.paid_count} Paid · Pending ${formatINR(collections.ecs.pending_total)}`
              : 'Loading…'
          }
          definitionTooltip="Verified Paid ECS collections tracked separately from executive DAC totals."
          icon={<IndianRupee className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/payments?type=ECS')}
        />
        <KpiCard
          label="SPECIAL Tracked"
          value={collections ? formatINRCompact(collections.special.paid_total) : '₹0'}
          exactValueTooltip={collections ? formatINR(collections.special.paid_total) : undefined}
          secondaryValue={
            collections
              ? `${collections.special.paid_count} Paid · Pending ${formatINR(collections.special.pending_total)}`
              : 'Loading…'
          }
          definitionTooltip="Verified Paid SPECIAL settlements/schemes tracked separately."
          icon={<IndianRupee className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/payments?type=SPECIAL')}
        />
        <KpiCard
          label="Pending Payment Review"
          value={formatCount((collections?.pending_review_count ?? 0) + (collections?.exceptions_count ?? 0))}
          secondaryValue={`${formatCount(collections?.pending_review_count ?? 0)} Pending · ${formatCount(collections?.exceptions_count ?? 0)} Exceptions`}
          definitionTooltip="Uploaded payments awaiting Paid/Unpaid confirmation or manual timestamp attribution resolution."
          icon={<AlertCircle className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/payments')}
        />
      </section>

      {/* Onboarding Checklist + Recent Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 mb-1">
            Foundation Readiness Checklist
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] m-0 mb-4">
            Complete Phase 1 setup before importing Master Allocation files.
          </p>

          <div className="divide-y divide-[var(--border-default)]">
            {checklist.map((item) => (
              <div key={item.label} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {item.done ? (
                    <CheckCircle2
                      className="w-4 h-4 mt-0.5 shrink-0 text-[var(--status-ok-fg)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Clock
                      className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-[13px] text-[var(--text-primary)]">{item.label}</span>
                </div>
                {item.onClick ? (
                  <Button variant="secondary" size="sm" onClick={item.onClick}>
                    {item.actionLabel}
                  </Button>
                ) : (
                  <span className="text-[12px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                    {item.actionLabel}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                Recent Audit Trail
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                Every login, client change, and employee update is immutably recorded.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/audit')}
              iconLeft={<FileClock className="w-3.5 h-3.5" />}
            >
              View all
            </Button>
          </div>

          {loading ? (
            <div className="flex flex-col gap-2.5 animate-pulse">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-10 rounded bg-[var(--bg-subtle)]" />
              ))}
            </div>
          ) : audits.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No audit events recorded in this session yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-default)]">
              {audits.slice(0, 6).map((a) => (
                <div
                  key={a.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <StatusBadge status={a.role_code === 'EMPLOYEE' ? 'EMPLOYEE' : 'MANAGEMENT'} />
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {a.action}
                    </span>
                    <span className="text-[var(--text-muted)] text-[12px] truncate">
                      {a.entity_type} #{a.entity_id ?? '—'}
                    </span>
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    {formatISTDateTime(a.created_at)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
