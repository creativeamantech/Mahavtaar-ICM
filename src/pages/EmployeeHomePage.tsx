import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightLeft,
  Briefcase,
  Building2,
  IndianRupee,
  MapPin,
  RotateCcw,
  Shield,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type { CollectionsSummaryResponse, QueueCounts } from '../types/domain';

export function EmployeeHomePage() {
  const navigate = useNavigate();
  const { user, authorizedClients, organization } = useAuth();
  const [counts, setCounts] = useState<QueueCounts>({
    pending_releases: 0,
    ready_to_assign: 0,
    pending_transfers: 0,
    pending_payments: 0,
    unattributed_payments: 0,
    active_rollbacks: 0,
  });
  const [collections, setCollections] = useState<CollectionsSummaryResponse | null>(null);

  useEffect(() => {
    apiRequest<QueueCounts>('/queues/counts')
      .then((res) => setCounts(res.data))
      .catch(() => {});
    apiRequest<CollectionsSummaryResponse>('/collections/summary')
      .then((res) => setCollections(res.data))
      .catch(() => {});
  }, []);

  if (!user) return null;

  return (
    <div className="flex flex-col gap-6 max-w-[1120px] pb-16 md:pb-0">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Welcome, {user.full_name}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {organization?.name} · Employee Code {user.employee_code}
            {user.city ? ` · ${user.city}` : ''}
          </p>
        </div>
        <StatusBadge status={user.status} />
      </div>

      {/* 4 Compact Stat Tiles (DAC strictly isolated from ECS & SPECIAL) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="My Active Cases"
          value={formatCount(user.active_cases_count)}
          secondaryValue={`Capacity limit: ${formatCount(user.max_active_cases)}`}
          definitionTooltip="Active cases currently assigned to your ownership interval."
          icon={<Briefcase className="w-4 h-4" />}
          onClick={() => navigate('/my-cases')}
        />
        <KpiCard
          label="My Active POS"
          value={formatINRCompact(user.active_pos)}
          exactValueTooltip={formatINR(user.active_pos)}
          secondaryValue={`Max POS cap: ${formatINRCompact(user.max_active_pos)}`}
          definitionTooltip="Principal outstanding across your active assigned cases."
          icon={<Wallet className="w-4 h-4" />}
          onClick={() => navigate('/my-cases')}
        />
        <KpiCard
          label="My DAC Collection"
          value={collections ? formatINRCompact(collections.dac.paid_total) : '₹0'}
          exactValueTooltip={collections ? formatINR(collections.dac.paid_total) : undefined}
          secondaryValue={
            collections
              ? `${collections.dac.paid_count} Paid · Pending ${formatINR(collections.dac.pending_total)}`
              : 'Direct executive collections'
          }
          definitionTooltip="Verified Paid DAC collections attributed to your historical ownership intervals. Never combined with ECS or SPECIAL."
          icon={<IndianRupee className="w-4 h-4" />}
          onClick={() => navigate('/payments')}
        />
        <KpiCard
          label="Incoming Transfers"
          value={formatCount(counts.pending_transfers)}
          secondaryValue={`${formatCount(counts.pending_releases)} open release request(s)`}
          icon={<ArrowRightLeft className="w-4 h-4" />}
          onClick={() => navigate('/transfers?tab=incoming')}
        />
      </section>

      {/* Separated ECS & SPECIAL Collection Trackers */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              <span>My ECS Tracked</span>
              <StatusBadge status="ECS" />
            </div>
            <div className="text-[16px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
              {collections ? formatINR(collections.ecs.paid_total) : '₹0.00'}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {collections ? `${collections.ecs.paid_count} Paid · ${collections.ecs.pending_count} Pending` : 'Separated from DAC'}
            </div>
          </div>
          <div className="hidden sm:block h-9 w-px bg-[var(--border-default)]" aria-hidden="true" />
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              <span>My Special Tracked</span>
              <StatusBadge status="SPECIAL" />
            </div>
            <div className="text-[16px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
              {collections ? formatINR(collections.special.paid_total) : '₹0.00'}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {collections ? `${collections.special.paid_count} Paid · ${collections.special.pending_count} Pending` : 'Separated from DAC'}
            </div>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => navigate('/payments')}>
          Open My Collections
        </Button>
      </section>

      {/* Live Action Queues */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
              <span>Incoming &amp; Outgoing Transfers</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0">
              {counts.pending_transfers > 0
                ? `${counts.pending_transfers} incoming transfer batch(es) waiting for your decision.`
                : 'Review transfers sent to you or initiated from My Cases.'}
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => navigate('/transfers?tab=incoming')}>
            Open Transfers
          </Button>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <UploadCloud className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
              <span>Release Requests &amp; Clarifications</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0">
              {counts.pending_releases > 0
                ? `${counts.pending_releases} release request(s) currently open or awaiting clarification.`
                : 'Submit or track release approvals from Management.'}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigate('/releases')}>
            View Releases
          </Button>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-[var(--status-rollback-fg)]" aria-hidden="true" />
              <span>Rollback Cases</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0">
              {counts.active_rollbacks > 0
                ? `${counts.active_rollbacks} isolated post-settlement rollback task(s) assigned to you.`
                : 'Post-settlement rollback queue (kept separate from My Cases).'}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigate('/rollback')}>
            View Rollbacks
          </Button>
        </div>
      </section>

      {/* Profile & Authorized Scope */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 mb-3">
            Authorized Clients
          </h2>
          {authorizedClients.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)] m-0">
              No clients are currently assigned to your account. Contact management.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-default)]">
              {authorizedClients.map((client) => (
                <div key={client.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      {client.name}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)] font-mono">
                      {client.code}
                    </div>
                  </div>
                  <StatusBadge status={client.status ?? 'ACTIVE'} />
                </div>
              ))}
            </div>
          )}
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => navigate('/clients')}>
              View Authorized Clients
            </Button>
          </div>
        </section>

        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Account &amp; Role Scope
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Role</div>
              <div className="mt-1">
                <StatusBadge status={user.role} />
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Last Sign-In</div>
              <div className="mt-1 text-[var(--text-primary)] tabular-nums">
                {formatISTDateTime(user.last_login_at)}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Email</div>
              <div className="mt-0.5 text-[var(--text-primary)] break-all">{user.email}</div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Mobile</div>
              <div className="mt-0.5 text-[var(--text-primary)] tabular-nums">
                {user.mobile_number}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Allocation Weight</div>
              <div className="mt-0.5 text-[var(--text-primary)] tabular-nums">{user.allocation_weight}</div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Authorized Clients</div>
              <div className="mt-0.5 text-[var(--text-primary)] tabular-nums">
                <Building2 className="w-3.5 h-3.5 inline mr-1 opacity-70" />
                {formatCount(authorizedClients.length)}
              </div>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--text-muted)] flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              {user.city ?? 'Multi-city scope'}
            </span>
            <Button variant="primary" size="sm" onClick={() => navigate('/my-cases')}>
              Open My Cases
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
