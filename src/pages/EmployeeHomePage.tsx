import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRightLeft,
  Briefcase,
  Building2,
  CalendarClock,
  Eye,
  MapPin,
  PhoneCall,
  RefreshCw,
  Shield,
  Target,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { RevealAndDialModal } from '../components/cases/RevealAndDialModal';
import { QuickTransferModal } from '../components/transfers/QuickTransferModal';
import { Button } from '../components/ui/Button';
import { KpiCard } from '../components/ui/KpiCard';
import { PieChartCard } from '../components/ui/PieChartCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, apiRequest } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';
import type { CaseDetailResponse, CaseRecord, EmployeeDashboardResponse, WorkModeResponse } from '../types/domain';

function formatSecsCompact(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${r}s`;
  return `${r}s`;
}

function toPaise(val: string): bigint {
  const clean = (val || '0').trim();
  const [w, f = ''] = clean.split('.');
  return BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
}

export function EmployeeHomePage() {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { user, authorizedClients, organization } = useAuth();
  const [dashboard, setDashboard] = useState<EmployeeDashboardResponse | null>(null);
  const [workMode, setWorkMode] = useState<WorkModeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [dialCase, setDialCase] = useState<CaseRecord | null>(null);
  const [loadingDialCaseId, setLoadingDialCaseId] = useState<number | null>(null);
  const [transferCases, setTransferCases] = useState<CaseRecord[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [loadingTransferCases, setLoadingTransferCases] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, wmRes] = await Promise.all([
        apiRequest<EmployeeDashboardResponse>('/dashboard/employee'),
        apiRequest<WorkModeResponse>('/work-mode').catch(() => null),
      ]);
      setDashboard(res.data);
      if (wmRes) setWorkMode(wmRes.data);
      setLastUpdated(new Date().toISOString());
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Failed to load executive dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  const openRevealModalForCase = useCallback(
    async (caseId: number) => {
      setLoadingDialCaseId(caseId);
      try {
        const res = await apiRequest<CaseDetailResponse>(`/cases/${caseId}`);
        setDialCase(res.data.case);
      } catch (err) {
        pushToast({
          kind: 'error',
          title: 'Could not open case dialer',
          message: err instanceof ApiRequestError ? err.message : 'Unable to load case details.',
        });
      } finally {
        setLoadingDialCaseId(null);
      }
    },
    [pushToast]
  );

  const openTransferActive = useCallback(async () => {
    setLoadingTransferCases(true);
    try {
      const res = await apiRequest<CaseRecord[]>('/cases?case_status=ACTIVE&per_page=100');
      setTransferCases(res.data);
      setTransferOpen(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not load active cases',
        message: err instanceof ApiRequestError ? err.message : 'Unable to fetch active cases.',
      });
    } finally {
      setLoadingTransferCases(false);
    }
  }, [pushToast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (!user) return null;

  const activeCases = dashboard?.active_cases ?? user.active_cases_count;
  const activePos = dashboard?.active_pos ?? user.active_pos;
  const maxBucketPos = Math.max(
    1,
    ...(dashboard?.bucket_breakdown ?? []).map((b) => Number(toPaise(b.total_pos)))
  );
  const maxCityPos = Math.max(
    1,
    ...(dashboard?.city_breakdown ?? []).map((c) => Number(toPaise(c.total_pos)))
  );

  return (
    <div className="flex flex-col gap-6 max-w-[1180px] pb-16 md:pb-0">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Welcome, {user.full_name}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            {organization?.name} · Employee Code {user.employee_code}
            {user.city ? ` · ${user.city}` : ''}
            {lastUpdated ? ` · Updated ${formatISTDateTime(lastUpdated)} IST` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void openTransferActive()}
            loading={loadingTransferCases}
            iconLeft={<ArrowRightLeft className="w-3.5 h-3.5" />}
          >
            Transfer Cases
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadDashboard}
            loading={loading}
            iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <StatusBadge status={user.status} />
        </div>
      </div>

      {/* Primary 4-KPI Row */}
      <section aria-label="My portfolio summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="My Active Cases"
          value={formatCount(activeCases)}
          secondaryValue={`Capacity limit: ${formatCount(user.max_active_cases)} · ${formatCount(dashboard?.zero_feedback_cases ?? 0)} zero-feedback`}
          definitionTooltip="Active cases currently assigned to your ownership interval."
          icon={<Briefcase className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadDashboard}
          onClick={() => navigate('/my-cases')}
        />
        <KpiCard
          label="My Active POS"
          value={formatINRCompact(activePos)}
          exactValueTooltip={formatINR(activePos)}
          secondaryValue={`Max POS cap: ${formatINRCompact(user.max_active_pos)}`}
          definitionTooltip="Principal outstanding summed over your unique active assigned cases."
          icon={<Wallet className="w-4 h-4" />}
          loading={loading}
          error={error}
          onRetry={loadDashboard}
          onClick={() => navigate('/my-cases')}
        />
        <KpiCard
          label="Transfers & Releases"
          value={formatCount(
            (dashboard?.incoming_transfer_requests ?? 0) + (dashboard?.pending_release_requests ?? 0)
          )}
          secondaryValue={`${formatCount(dashboard?.incoming_transfer_requests ?? 0)} incoming · ${formatCount(dashboard?.pending_release_requests ?? 0)} releases`}
          icon={<ArrowRightLeft className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/transfers?tab=incoming')}
        />
        <KpiCard
          label="Team Paid % & Full EMIs"
          value={dashboard ? `${dashboard.team_paid_pct}%` : '0.00%'}
          exactValueTooltip={dashboard ? `Team Paid POS ${formatINR(dashboard.team_paid_pos)} · Total Paid ${formatINR(dashboard.total_collection)}` : undefined}
          secondaryValue={`${formatCount(dashboard?.full_emis_total ?? 0)} full EMI(s) · Rollback ${dashboard?.team_rollback_pct ?? '0.00'}%`}
          definitionTooltip="Principal exposure on cases meeting full EMI threshold, Settlement, or Foreclosure."
          icon={<Target className="w-4 h-4" />}
          loading={loading}
          onClick={() => navigate('/my-cases')}
        />
      </section>

      {/* 2 Interactive SVG Donut Visuals + Compact EMI Summary Ribbon */}
      <section aria-label="My collections and EMI resolution charts" className="flex flex-col gap-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <PieChartCard
            title="My Collections by Channel (DAC / ECS / SPECIAL)"
            subtitle="Strictly separated verified Paid receipts attributed by payment timestamp"
            valueFormat="inr"
            centerLabel="Total Paid"
            centerValue={dashboard ? formatINRCompact(dashboard.total_collection) : '₹0'}
            slices={[
              {
                key: 'DAC',
                label: 'DAC Collection',
                value: Number(dashboard?.dac_collection ?? 0),
                amountInr: dashboard?.dac_collection ?? '0.00',
                color: 'var(--pay-dac)',
                sublabel: `${formatCount(dashboard?.dac_count ?? 0)} Paid DAC`,
              },
              {
                key: 'ECS',
                label: 'ECS Collection',
                value: Number(dashboard?.ecs_collection ?? 0),
                amountInr: dashboard?.ecs_collection ?? '0.00',
                color: 'var(--pay-ecs)',
                sublabel: `${formatCount(dashboard?.ecs_count ?? 0)} Paid ECS`,
              },
              {
                key: 'SPECIAL',
                label: 'SPECIAL Collection',
                value: Number(dashboard?.special_collection ?? 0),
                amountInr: dashboard?.special_collection ?? '0.00',
                color: 'var(--pay-special)',
                sublabel: `${formatCount(dashboard?.special_count ?? 0)} Paid Special`,
              },
            ]}
            onSliceClick={() => navigate('/payments')}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span>Total Collected: <strong>{dashboard ? formatINR(dashboard.total_collection) : '₹0.00'}</strong></span>
                <button
                  type="button"
                  onClick={() => navigate('/payments')}
                  className="text-[var(--brand-primary)] hover:underline cursor-pointer font-medium"
                >
                  Open Payments →
                </button>
              </div>
            }
          />

          <PieChartCard
            title="My Portfolio EMI Resolution Split"
            subtitle="Rollback (2+ EMI / FC) vs 1-EMI Team Paid vs Remaining Active"
            centerLabel="Active Cases"
            centerValue={formatCount(activeCases)}
            slices={(() => {
              const rb = dashboard?.team_rollback_cases ?? 0;
              const singleEmiOrSettle = Math.max(0, (dashboard?.team_paid_cases ?? 0) - rb);
              const remaining = Math.max(0, activeCases - (dashboard?.team_paid_cases ?? 0));
              return [
                {
                  key: 'ROLLBACK',
                  label: 'Rollback (2+ EMIs / FC)',
                  value: rb,
                  amountInr: dashboard?.team_rollback_pos ?? '0.00',
                  color: 'var(--brand-primary)',
                  sublabel: `${dashboard?.team_rollback_pct ?? '0.00'}% of active POS`,
                },
                {
                  key: 'TEAM_PAID',
                  label: '1-EMI / Settlement Paid',
                  value: singleEmiOrSettle,
                  color: '#39A94A',
                  sublabel: `Total Team Paid: ${dashboard?.team_paid_pct ?? '0.00'}%`,
                },
                {
                  key: 'ACTIVE',
                  label: 'Remaining Active Unresolved',
                  value: remaining,
                  color: '#F59E0B',
                  sublabel: `Next shortfall: ${dashboard ? formatINRCompact(dashboard.shortfall_total) : '₹0'}`,
                },
              ];
            })()}
            onSliceClick={() => navigate('/my-cases')}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span>
                  Total EMIs: <strong>{dashboard?.total_emis_sum ?? '0.00'}</strong> ({formatCount(dashboard?.full_emis_total ?? 0)} full)
                </span>
                <span>
                  Next EMI Shortfall: <strong className="text-[var(--status-warn-fg)]">{dashboard ? formatINRCompact(dashboard.shortfall_total) : '₹0'}</strong>
                </span>
              </div>
            }
          />
        </div>
      </section>

      {/* Today's Working / Break / Idle & Call Activity Stats */}
      {workMode && (
        <section
          aria-label="Today's call and work activity"
          className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <PhoneCall className="w-4 h-4 text-[var(--brand-primary)]" />
              Today&apos;s Call &amp; Work Activity ({workMode.state})
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5 mb-0">
              Break &amp; Idle durations are excluded from average inter-feedback gap time.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
            <div>
              <span className="text-[var(--text-muted)] block text-[11px]">Working</span>
              <strong className="tabular-nums text-[var(--status-ok-fg)]">
                {formatSecsCompact(workMode.today.working_seconds)}
              </strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block text-[11px]">Break / Idle</span>
              <strong className="tabular-nums text-[var(--status-warn-fg)]">
                {formatSecsCompact(workMode.today.break_seconds + workMode.today.idle_seconds)}
              </strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block text-[11px]">Calls Revealed</span>
              <strong className="tabular-nums">{formatCount(workMode.today.calls_revealed_today)}</strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block text-[11px]">Feedbacks</span>
              <strong className="tabular-nums">{formatCount(workMode.today.feedback_submitted_today)}</strong>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block text-[11px]">Avg Call / Gap</span>
              <strong className="tabular-nums">
                {formatSecsCompact(workMode.today.avg_call_duration_seconds)} /{' '}
                {formatSecsCompact(workMode.today.avg_feedback_gap_seconds)}
              </strong>
            </div>
          </div>
        </section>
      )}

      {/* Zero-feedback attention callout + Reassigned Paid Cases & Queues */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <AlertCircle
                className="w-4 h-4 text-[var(--status-warn-fg)] shrink-0"
                aria-hidden="true"
              />
              <span>Pending Field Feedback</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0 tabular-nums">
              {formatCount(dashboard?.zero_feedback_cases ?? 0)} active assigned case(s) have no logged feedback yet.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => navigate('/my-cases')}>
            Open Cases
          </Button>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <ArrowRightLeft
                className="w-4 h-4 text-[var(--brand-primary)] shrink-0"
                aria-hidden="true"
              />
              <span>Transfers &amp; Releases</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0 tabular-nums">
              {formatCount(dashboard?.incoming_transfer_requests ?? 0)} incoming ·{' '}
              {formatCount(dashboard?.pending_release_requests ?? 0)} pending release
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigate('/transfers?tab=incoming')}>
            Review
          </Button>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <UserCheck
                className="w-4 h-4 text-[var(--brand-primary)] shrink-0"
                aria-hidden="true"
              />
              <span>Reassigned Paid Cases</span>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0 tabular-nums">
              {formatCount(dashboard?.reassigned_paid_cases ?? 0)} Paid case(s) assigned ({formatINRCompact(dashboard?.reassigned_paid_pos ?? '0.00')}).
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigate('/my-cases?case_status=ALREADY_PAID')}>
            View Cases
          </Button>
        </div>
      </section>

      {/* My Calling Scorecard, Personal Targets + DRR, and Today PTP / Overdue Follow-Ups (Own Data Only) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                My Calling Scorecard
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                Private to your profile · Calls, Contactability &amp; PTP-to-Paid Conversion
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate('/telecalling')}>
              Open Queue
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[12px]">
            <div className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="text-[var(--text-muted)]">Calls Today (IST)</div>
              <div className="text-[18px] font-semibold tabular-nums mt-0.5 text-[var(--text-primary)]">
                {formatCount(dashboard?.calling_scorecard?.calls_today_ist ?? 0)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {formatCount(dashboard?.calling_scorecard?.calls_logged ?? 0)} total calls
              </div>
            </div>
            <div className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="text-[var(--text-muted)]">Contactable %</div>
              <div className="text-[18px] font-semibold tabular-nums mt-0.5 text-[var(--brand-primary)]">
                {dashboard?.calling_scorecard?.contactable_pct ?? '0.00'}%
              </div>
              <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {formatCount(dashboard?.calling_scorecard?.contactable_calls ?? 0)} connected
              </div>
            </div>
            <div className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="text-[var(--text-muted)]">PTP → Paid %</div>
              <div className="text-[18px] font-semibold tabular-nums mt-0.5 text-[var(--status-ok-fg)]">
                {dashboard?.calling_scorecard?.ptp_conversion_pct ?? '0.00'}%
              </div>
              <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {formatCount(dashboard?.calling_scorecard?.ptps_converted ?? 0)} / {formatCount(dashboard?.calling_scorecard?.ptps_logged ?? 0)} PTPs paid
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border-default)] flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Target className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                My Monthly Targets &amp; Daily Run Rate
              </span>
            </div>
            {!dashboard?.personal_targets || dashboard.personal_targets.length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)] m-0">
                No personal monthly POS target assigned to your executive profile yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {dashboard.personal_targets.map((t) => (
                  <div
                    key={t.target_id}
                    className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  >
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {t.target_name} ({t.target_percentage}%)
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        Target POS: {formatINRCompact(t.target_pos)} · {t.remaining_days}d left (until {t.end_date})
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="font-semibold text-[var(--brand-primary)]">
                        DRR: {formatINRCompact(t.team_drr)}/day
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Needed: {formatINRCompact(t.team_needed_pos)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[var(--status-warn-fg)]" aria-hidden="true" />
                Today&apos;s PTP &amp; Overdue Follow-Ups
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5 tabular-nums">
                <span className="font-semibold text-[var(--status-danger-fg)]">
                  {formatCount(dashboard?.ptp_followups?.overdue_count ?? 0)} Overdue
                </span>{' '}
                ·{' '}
                <span className="font-semibold text-[var(--status-warn-fg)]">
                  {formatCount(dashboard?.ptp_followups?.due_today_count ?? 0)} Due Today
                </span>{' '}
                · {formatCount(dashboard?.ptp_followups?.upcoming_count ?? 0)} Upcoming
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/telecalling?feedback_filter=FOLLOW_UP_DUE')}
            >
              Call Due Queue
            </Button>
          </div>

          {!dashboard?.ptp_followups || dashboard.ptp_followups.items.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)] py-6 text-center m-0">
              No scheduled PTP or callback follow-ups right now.
            </p>
          ) : (
            <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
              {dashboard.ptp_followups.items.map((fu) => {
                const badgeStyle =
                  fu.schedule_bucket === 'OVERDUE'
                    ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                    : fu.schedule_bucket === 'TODAY'
                    ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]';
                return (
                  <div
                    key={fu.case_id}
                    className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--brand-primary)]">
                          {fu.agreement_id}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badgeStyle}`}>
                          {fu.schedule_bucket}
                        </span>
                        {fu.last_standard_feedback && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {fu.last_standard_feedback}
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-[var(--text-primary)] truncate mt-0.5">
                        {fu.customer_name} · <span className="font-mono text-[11px] text-[var(--text-muted)]">+91 {fu.mobile_number}</span> · {fu.city} · POS {formatINRCompact(fu.principal_outstanding)}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        Due: {formatISTDateTime(fu.next_follow_up_at)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="primary"
                        size="sm"
                        loading={loadingDialCaseId === fu.case_id}
                        onClick={() => void openRevealModalForCase(fu.case_id)}
                        iconLeft={<Eye className="w-3.5 h-3.5" />}
                      >
                        Reveal &amp; Dial
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/telecalling?q=${encodeURIComponent(fu.agreement_id)}`)}
                      >
                        Queue
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Bucket Breakdown + City Breakdown (N2) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                My Active Cases by Bucket
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                Unique active portfolio POS grouped by delinquency bucket.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate('/my-cases')}>
              All Cases
            </Button>
          </div>

          {loading ? (
            <div className="space-y-2.5 animate-pulse">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-9 rounded bg-[var(--bg-subtle)]" />
              ))}
            </div>
          ) : !dashboard || dashboard.bucket_breakdown.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)] py-6 text-center m-0">
              No active cases currently assigned to your queue.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {dashboard.bucket_breakdown.map((row) => {
                const pct = Math.max(4, Math.round((Number(toPaise(row.total_pos)) / maxBucketPos) * 100));
                return (
                  <button
                    key={row.bucket}
                    type="button"
                    onClick={() => navigate(`/my-cases?bucket=${encodeURIComponent(row.bucket)}`)}
                    className="focus-ring text-left p-2.5 rounded-[6px] border border-[var(--border-default)] hover:border-[var(--brand-primary)] bg-[var(--bg-canvas)] cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="font-medium text-[var(--text-primary)]">{row.bucket}</span>
                      <span className="tabular-nums text-[var(--text-primary)] font-semibold">
                        {formatINR(row.total_pos)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                        <div
                          style={{ width: `${pct}%`, backgroundColor: 'var(--brand-primary)' }}
                          className="h-full rounded-full"
                        />
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatCount(row.case_count)} case(s)
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                My Active Cases by City
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
                Unique active portfolio POS grouped by customer city.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate('/my-cases')}>
              Filter by City
            </Button>
          </div>

          {loading ? (
            <div className="space-y-2.5 animate-pulse">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-9 rounded bg-[var(--bg-subtle)]" />
              ))}
            </div>
          ) : !dashboard || dashboard.city_breakdown.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)] py-6 text-center m-0">
              No active cases currently assigned to your queue.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {dashboard.city_breakdown.map((row) => {
                const pct = Math.max(4, Math.round((Number(toPaise(row.total_pos)) / maxCityPos) * 100));
                return (
                  <button
                    key={row.city}
                    type="button"
                    onClick={() => navigate(`/my-cases?city=${encodeURIComponent(row.city)}`)}
                    className="focus-ring text-left p-2.5 rounded-[6px] border border-[var(--border-default)] hover:border-[var(--brand-primary)] bg-[var(--bg-canvas)] cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                        {row.city}
                      </span>
                      <span className="tabular-nums text-[var(--text-primary)] font-semibold">
                        {formatINR(row.total_pos)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                        <div
                          style={{ width: `${pct}%`, backgroundColor: 'var(--status-teal-fg)' }}
                          className="h-full rounded-full"
                        />
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatCount(row.case_count)} case(s)
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* N2: Dedicated Unpaid & Pending Payment Records Section */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Unpaid &amp; Pending Payment Records
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5 tabular-nums">
              {formatCount(dashboard?.unpaid_payments_count ?? 0)} record(s) excluded from realized credit · Total{' '}
              <strong className="text-[var(--text-primary)]">
                {formatINR(dashboard?.unpaid_payments_total ?? '0.00')}
              </strong>
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => navigate('/payments')}>
            View All Collections
          </Button>
        </div>

        {loading ? (
          <div className="p-5 text-[13px] text-[var(--text-muted)]">Loading payment records…</div>
        ) : !dashboard || dashboard.unpaid_records.length === 0 ? (
          <div className="p-6 text-center text-[13px] text-[var(--text-muted)]">
            No unpaid, reversed, or pending-review payment records in your attributed intervals.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                  <th className="py-2.5 px-4">Transaction</th>
                  <th className="py-2.5 px-3">Agreement / Customer</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Timestamp (IST)</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {dashboard.unpaid_records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-[var(--bg-subtle)]">
                    <td className="py-2.5 px-4 font-mono text-[12px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {rec.transaction_code}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-medium text-[var(--brand-primary)]">
                        {rec.agreement_id}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{rec.customer_name}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge status={rec.payment_type} />
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-medium whitespace-nowrap">
                      {formatINR(rec.amount)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusBadge status={rec.decision_status} />
                    </td>
                    <td className="py-2.5 px-3 text-[12px] text-[var(--text-secondary)] whitespace-nowrap">
                      {rec.raw_timestamp_string}
                    </td>
                    <td className="py-2.5 px-4 text-[12px] text-[var(--text-muted)] max-w-[220px] truncate">
                      {rec.decision_reason ?? 'Awaiting management decision'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Authorized Clients + Account Scope */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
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

        <section className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Account Scope
            </h2>
          </div>
          <div className="flex flex-col gap-2.5 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-muted)]">Role</span>
              <StatusBadge status={user.role} />
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Last Sign-In</div>
              <div className="mt-0.5 text-[var(--text-primary)] tabular-nums text-[12px]">
                {formatISTDateTime(user.last_login_at)}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">Mobile</div>
              <div className="mt-0.5 text-[var(--text-primary)] tabular-nums">
                {user.mobile_number}
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-muted)]">Allocation Weight</span>
              <span className="text-[var(--text-primary)] tabular-nums font-medium">
                {user.allocation_weight}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-muted)]">Authorized Clients</span>
              <span className="text-[var(--text-primary)] tabular-nums font-medium">
                <Building2 className="w-3.5 h-3.5 inline mr-1 opacity-70" />
                {formatCount(authorizedClients.length)}
              </span>
            </div>
          </div>
          <div className="mt-1 pt-2 border-t border-[var(--border-default)] flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span className="flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              {user.city ?? 'Multi-city scope'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => navigate('/profile')}>
              Open Profile
            </Button>
          </div>
        </section>
      </div>

      <RevealAndDialModal
        caseRecord={dialCase}
        onClose={() => setDialCase(null)}
        onContactsUpdated={(updated) => setDialCase(updated)}
        onSaved={loadDashboard}
      />

      <QuickTransferModal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        cases={transferCases}
        contextLabel="Your currently ACTIVE assigned cases"
        onTransferred={loadDashboard}
      />
    </div>
  );
}
