import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Shuffle } from 'lucide-react';
import { Button } from '../ui/Button';
import { formatCount, formatINR, formatINRCompact } from '../../lib/format';
import type { BucketMatrixRow } from '../../types/domain';

interface BucketCityMatrixProps {
  rows: BucketMatrixRow[];
  loading: boolean;
  onDrillCases: (params: Record<string, string | null>) => void;
  onAllocateUnpaid: (params: { bucket: string; city?: string }) => void;
  onOpenReadyPool: () => void;
}

export function BucketCityMatrix({
  rows,
  loading,
  onDrillCases,
  onAllocateUnpaid,
  onOpenReadyPool,
}: BucketCityMatrixProps) {
  const [expandedBuckets, setExpandedBuckets] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (rows[0]) init[rows[0].bucket] = true;
    return init;
  });

  const allExpanded = useMemo(
    () => rows.length > 0 && rows.every((r) => Boolean(expandedBuckets[r.bucket])),
    [rows, expandedBuckets]
  );

  const toggleBucket = (bucket: string) => {
    setExpandedBuckets((prev) => ({ ...prev, [bucket]: !prev[bucket] }));
  };

  const toggleAll = () => {
    if (allExpanded) {
      setExpandedBuckets({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const r of rows) next[r.bucket] = true;
    setExpandedBuckets(next);
  };

  const totals = useMemo(() => {
    let totalCases = 0;
    let totalPos = 0n;
    let assignedCases = 0;
    let assignedPos = 0n;
    let assignedPaidCases = 0;
    let assignedUnpaidCases = 0;
    let unassignedCases = 0;
    let unassignedPos = 0n;
    let unassignedPaidCases = 0;
    let unassignedUnpaidCases = 0;
    let unassignedUnpaidPos = 0n;
    let readyCases = 0;
    let releasedCount = 0;
    let dacPaid = 0n;
    let ecsPaid = 0n;
    let specialPaid = 0n;

    const toPaise = (v: string): bigint => {
      const clean = (v || '0').trim();
      const neg = clean.startsWith('-');
      const unsigned = neg ? clean.slice(1) : clean;
      const [w, f = ''] = unsigned.split('.');
      const p = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
      return neg ? -p : p;
    };

    for (const r of rows) {
      totalCases += r.total_cases;
      totalPos += toPaise(r.total_pos);
      assignedCases += r.assigned_cases;
      assignedPos += toPaise(r.assigned_pos);
      assignedPaidCases += r.assigned_paid_cases;
      assignedUnpaidCases += r.assigned_unpaid_cases;
      unassignedCases += r.unassigned_cases;
      unassignedPos += toPaise(r.unassigned_pos);
      unassignedPaidCases += r.unassigned_paid_cases;
      unassignedUnpaidCases += r.unassigned_unpaid_cases;
      unassignedUnpaidPos += toPaise(r.unassigned_unpaid_pos);
      readyCases += r.ready_to_assign_cases;
      releasedCount += r.released_cases;
      dacPaid += toPaise(r.dac_collection);
      ecsPaid += toPaise(r.ecs_collection);
      specialPaid += toPaise(r.special_collection);
    }

    const fromPaise = (p: bigint): string => {
      const sign = p < 0n ? '-' : '';
      const abs = p < 0n ? -p : p;
      return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
    };

    return {
      totalCases,
      totalPos: fromPaise(totalPos),
      assignedCases,
      assignedPos: fromPaise(assignedPos),
      assignedPaidCases,
      assignedUnpaidCases,
      unassignedCases,
      unassignedPos: fromPaise(unassignedPos),
      unassignedPaidCases,
      unassignedUnpaidCases,
      unassignedUnpaidPos: fromPaise(unassignedUnpaidPos),
      readyCases,
      releasedCount,
      dacPaid: fromPaise(dacPaid),
      ecsPaid: fromPaise(ecsPaid),
      specialPaid: fromPaise(specialPaid),
    };
  }, [rows]);

  return (
    <section
      aria-label="Bucket-first portfolio breakdown"
      className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
            Bucket-First Portfolio Matrix
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] m-0 mt-0.5">
            Expand any bucket for City &amp; State breakdown. Paid unassigned cases stay protected while Unpaid cases allocate in one click.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {rows.length > 0 && (
            <Button variant="ghost" size="sm" onClick={toggleAll}>
              {allExpanded ? 'Collapse All Cities' : 'Expand All Cities'}
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px] border-collapse">
          <thead>
            <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-left text-[11px] font-semibold text-[var(--text-muted)]">
              <th className="px-3 py-2.5 whitespace-nowrap">Bucket / City (State)</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Total (Cases · POS)</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Assigned (Paid / Unpaid)</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Unassigned (Protected / Unpaid)</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Ready / Released</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">DAC · ECS · SPECIAL</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-default)]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Computing bucket and city breakdown…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  No cases match the active filter scope.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const isExpanded = Boolean(expandedBuckets[row.bucket]);
                return (
                  <BucketGroupRows
                    key={row.bucket}
                    row={row}
                    expanded={isExpanded}
                    onToggle={() => toggleBucket(row.bucket)}
                    onDrillCases={onDrillCases}
                    onAllocateUnpaid={onAllocateUnpaid}
                    onOpenReadyPool={onOpenReadyPool}
                  />
                );
              })
            )}
          </tbody>
          {!loading && rows.length > 0 && (
            <tfoot>
              <tr className="bg-[var(--bg-canvas)] border-t-2 border-[var(--border-default)] font-semibold text-[12px]">
                <td className="px-3 py-2.5 text-[var(--text-primary)]">
                  Unique Total ({rows.length} Buckets)
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-primary)]">
                  <div>{formatCount(totals.totalCases)}</div>
                  <div className="text-[11px] text-[var(--brand-primary)]" title={formatINR(totals.totalPos)}>
                    {formatINRCompact(totals.totalPos)}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>
                    {formatCount(totals.assignedCases)} · {formatINRCompact(totals.assignedPos)}
                  </div>
                  <div className="text-[11px] font-normal text-[var(--text-muted)]">
                    <span className="text-[var(--status-ok-fg)]">{formatCount(totals.assignedPaidCases)} Paid</span>
                    {' / '}
                    <span>{formatCount(totals.assignedUnpaidCases)} Unpaid</span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>
                    {formatCount(totals.unassignedCases)} · {formatINRCompact(totals.unassignedPos)}
                  </div>
                  <div className="text-[11px] font-normal text-[var(--text-muted)]">
                    <span className="text-[var(--status-ok-fg)]">{formatCount(totals.unassignedPaidCases)} Protected</span>
                    {' / '}
                    <span className="text-[var(--status-warn-fg)] font-semibold">
                      {formatCount(totals.unassignedUnpaidCases)} Allocatable
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <span className="text-[var(--brand-primary)]">{formatCount(totals.readyCases)} Ready</span>
                  {' / '}
                  <span className="text-[var(--text-muted)] font-normal">{formatCount(totals.releasedCount)} Rel</span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-[11px]">
                  <span style={{ color: 'var(--pay-dac)' }}>{formatINRCompact(totals.dacPaid)}</span>
                  <span className="text-[var(--text-muted)]"> · </span>
                  <span style={{ color: 'var(--pay-ecs)' }}>{formatINRCompact(totals.ecsPaid)}</span>
                  <span className="text-[var(--text-muted)]"> · </span>
                  <span style={{ color: 'var(--pay-special)' }}>{formatINRCompact(totals.specialPaid)}</span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  {totals.unassignedUnpaidCases > 0 && (
                    <span className="text-[11px] font-normal text-[var(--text-muted)] tabular-nums">
                      {formatINRCompact(totals.unassignedUnpaidPos)} open
                    </span>
                  )}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

interface BucketGroupRowsProps {
  row: BucketMatrixRow;
  expanded: boolean;
  onToggle: () => void;
  onDrillCases: (params: Record<string, string | null>) => void;
  onAllocateUnpaid: (params: { bucket: string; city?: string }) => void;
  onOpenReadyPool: () => void;
}

function BucketGroupRows({
  row,
  expanded,
  onToggle,
  onDrillCases,
  onAllocateUnpaid,
  onOpenReadyPool,
}: BucketGroupRowsProps) {
  return (
    <>
      <tr className="hover:bg-[var(--bg-subtle)] transition-colors">
        <td className="px-3 py-2.5">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="focus-ring inline-flex items-center gap-1.5 text-left font-semibold text-[var(--text-primary)] cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            )}
            <span className="font-mono text-[13px]">{row.bucket}</span>
            <span className="text-[11px] font-normal text-[var(--text-muted)]">
              ({row.cities.length} {row.cities.length === 1 ? 'city' : 'cities'})
            </span>
          </button>
        </td>

        <td className="px-3 py-2.5 text-right tabular-nums">
          <button
            type="button"
            onClick={() => onDrillCases({ bucket: row.bucket })}
            className="focus-ring text-right hover:underline cursor-pointer"
          >
            <div className="font-semibold text-[var(--text-primary)]">{formatCount(row.total_cases)}</div>
            <div className="text-[11px] text-[var(--text-muted)]" title={formatINR(row.total_pos)}>
              {formatINRCompact(row.total_pos)}
            </div>
          </button>
        </td>

        <td className="px-3 py-2.5 text-right tabular-nums">
          <button
            type="button"
            onClick={() => onDrillCases({ bucket: row.bucket, assignment_state: 'ASSIGNED' })}
            className="focus-ring text-right hover:underline cursor-pointer"
          >
            <div className="font-medium text-[var(--text-primary)]">
              {formatCount(row.assigned_cases)} · {formatINRCompact(row.assigned_pos)}
            </div>
          </button>
          <div className="text-[11px] text-[var(--text-muted)]">
            <button
              type="button"
              onClick={() =>
                onDrillCases({ bucket: row.bucket, assignment_state: 'ASSIGNED', payment_state: 'PAID' })
              }
              className="hover:underline text-[var(--status-ok-fg)] cursor-pointer"
            >
              {formatCount(row.assigned_paid_cases)} Paid
            </button>
            <span> / </span>
            <button
              type="button"
              onClick={() =>
                onDrillCases({ bucket: row.bucket, assignment_state: 'ASSIGNED', payment_state: 'UNPAID' })
              }
              className="hover:underline text-[var(--text-secondary)] cursor-pointer"
            >
              {formatCount(row.assigned_unpaid_cases)} Unpaid
            </button>
          </div>
        </td>

        <td className="px-3 py-2.5 text-right tabular-nums">
          <button
            type="button"
            onClick={() => onDrillCases({ bucket: row.bucket, assignment_state: 'UNASSIGNED' })}
            className="focus-ring text-right hover:underline cursor-pointer"
          >
            <div className="font-medium text-[var(--text-primary)]">
              {formatCount(row.unassigned_cases)} · {formatINRCompact(row.unassigned_pos)}
            </div>
          </button>
          <div className="text-[11px] text-[var(--text-muted)]">
            <button
              type="button"
              onClick={() =>
                onDrillCases({ bucket: row.bucket, assignment_state: 'UNASSIGNED', payment_state: 'PAID' })
              }
              title="Paid unassigned cases stay skipped automatically during allocation"
              className="hover:underline text-[var(--status-ok-fg)] cursor-pointer"
            >
              {formatCount(row.unassigned_paid_cases)} Paid
            </button>
            <span> / </span>
            <button
              type="button"
              onClick={() =>
                onDrillCases({ bucket: row.bucket, assignment_state: 'UNASSIGNED', payment_state: 'UNPAID' })
              }
              className="hover:underline font-semibold text-[var(--status-warn-fg)] cursor-pointer"
            >
              {formatCount(row.unassigned_unpaid_cases)} Unpaid
            </button>
          </div>
        </td>

        <td className="px-3 py-2.5 text-right tabular-nums">
          <button
            type="button"
            onClick={onOpenReadyPool}
            className="hover:underline text-[var(--brand-primary)] font-medium cursor-pointer"
          >
            {formatCount(row.ready_to_assign_cases)} Ready
          </button>
          <div className="text-[11px] text-[var(--text-muted)]">
            {formatCount(row.released_cases)} Released
          </div>
        </td>

        <td className="px-3 py-2.5 text-right tabular-nums text-[11px]">
          <div style={{ color: 'var(--pay-dac)' }} title={`DAC: ${formatINR(row.dac_collection)}`}>
            DAC {formatINRCompact(row.dac_collection)}
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <span style={{ color: 'var(--pay-ecs)' }} title={`ECS: ${formatINR(row.ecs_collection)}`}>
              ECS {formatINRCompact(row.ecs_collection)}
            </span>
            <span className="text-[var(--text-muted)]">·</span>
            <span style={{ color: 'var(--pay-special)' }} title={`SPECIAL: ${formatINR(row.special_collection)}`}>
              SP {formatINRCompact(row.special_collection)}
            </span>
          </div>
        </td>

        <td className="px-3 py-2.5 text-right whitespace-nowrap">
          {row.unassigned_unpaid_cases > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onAllocateUnpaid({ bucket: row.bucket })}
              iconLeft={<Shuffle className="w-3 h-3" />}
            >
              Allocate Unpaid
            </Button>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">No open pool</span>
          )}
        </td>
      </tr>

      {expanded &&
        row.cities.map((ct) => (
          <tr
            key={`${row.bucket}::${ct.city}`}
            className="bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] transition-colors text-[12px]"
          >
            <td className="pl-9 pr-3 py-2">
              <button
                type="button"
                onClick={() => onDrillCases({ bucket: row.bucket, city: ct.city })}
                className="focus-ring text-left hover:underline cursor-pointer"
              >
                <span className="font-medium text-[var(--text-primary)]">{ct.city}</span>
                {ct.state && (
                  <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">({ct.state})</span>
                )}
              </button>
            </td>

            <td className="px-3 py-2 text-right tabular-nums">
              <span className="font-medium text-[var(--text-primary)]">{formatCount(ct.total_cases)}</span>
              <span className="text-[var(--text-muted)]"> · {formatINRCompact(ct.total_pos)}</span>
            </td>

            <td className="px-3 py-2 text-right tabular-nums">
              <div>
                {formatCount(ct.assigned_cases)} · {formatINRCompact(ct.assigned_pos)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                <span className="text-[var(--status-ok-fg)]">{formatCount(ct.assigned_paid_cases)} Paid</span>
                {' / '}
                <span>{formatCount(ct.assigned_unpaid_cases)} Unpaid</span>
              </div>
            </td>

            <td className="px-3 py-2 text-right tabular-nums">
              <div>
                {formatCount(ct.unassigned_cases)} · {formatINRCompact(ct.unassigned_pos)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                <span className="text-[var(--status-ok-fg)]">{formatCount(ct.unassigned_paid_cases)} Paid</span>
                {' / '}
                <span className="text-[var(--status-warn-fg)] font-medium">
                  {formatCount(ct.unassigned_unpaid_cases)} Unpaid
                </span>
              </div>
            </td>

            <td className="px-3 py-2 text-right tabular-nums">
              <span className="text-[var(--brand-primary)]">{formatCount(ct.ready_to_assign_cases)}</span>
              <span className="text-[var(--text-muted)]"> / {formatCount(ct.released_cases)}</span>
            </td>

            <td className="px-3 py-2 text-right tabular-nums text-[10.5px]">
              <span style={{ color: 'var(--pay-dac)' }}>{formatINRCompact(ct.dac_collection)}</span>
              <span className="text-[var(--text-muted)]"> · </span>
              <span style={{ color: 'var(--pay-ecs)' }}>{formatINRCompact(ct.ecs_collection)}</span>
              <span className="text-[var(--text-muted)]"> · </span>
              <span style={{ color: 'var(--pay-special)' }}>{formatINRCompact(ct.special_collection)}</span>
            </td>

            <td className="px-3 py-2 text-right whitespace-nowrap">
              {ct.unassigned_unpaid_cases > 0 ? (
                <button
                  type="button"
                  onClick={() => onAllocateUnpaid({ bucket: row.bucket, city: ct.city })}
                  className="focus-ring text-[11.5px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                >
                  Allocate ({formatCount(ct.unassigned_unpaid_cases)})
                </button>
              ) : (
                <span className="text-[11px] text-[var(--text-muted)]">—</span>
              )}
            </td>
          </tr>
        ))}
    </>
  );
}
