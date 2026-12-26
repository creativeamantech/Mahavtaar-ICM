import React, { useState } from 'react';
import { formatINR } from '../../lib/format';

export interface PieSliceItem {
  key: string;
  label: string;
  value: number;
  count?: number;
  amountInr?: string;
  color: string;
  sublabel?: string;
}

interface PieChartCardProps {
  title: string;
  subtitle?: string;
  slices: PieSliceItem[];
  centerLabel?: string;
  centerValue?: string;
  valueFormat?: 'count' | 'inr';
  onSliceClick?: (slice: PieSliceItem) => void;
  footer?: React.ReactNode;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180.0;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeDonutArc(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number
) {
  const clampedEnd = Math.min(startAngle + 359.99, endAngle);
  const startOuter = polarToCartesian(cx, cy, rOuter, clampedEnd);
  const endOuter = polarToCartesian(cx, cy, rOuter, startAngle);
  const startInner = polarToCartesian(cx, cy, rInner, clampedEnd);
  const endInner = polarToCartesian(cx, cy, rInner, startAngle);
  const largeArc = clampedEnd - startAngle <= 180 ? '0' : '1';
  return [
    'M', startOuter.x, startOuter.y,
    'A', rOuter, rOuter, 0, largeArc, 0, endOuter.x, endOuter.y,
    'L', endInner.x, endInner.y,
    'A', rInner, rInner, 0, largeArc, 1, startInner.x, startInner.y,
    'Z',
  ].join(' ');
}

export function PieChartCard({
  title,
  subtitle,
  slices,
  centerLabel,
  centerValue,
  valueFormat = 'count',
  onSliceClick,
  footer,
}: PieChartCardProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const positiveSlices = slices.filter((s) => s.value > 0);
  const total = positiveSlices.reduce((acc, s) => acc + s.value, 0);
  const activeSlice = slices.find((s) => s.key === hoveredKey) ?? null;

  let currentAngle = 0;
  const computed = positiveSlices.map((slice) => {
    const share = total > 0 ? slice.value / total : 0;
    const sweep = share * 360;
    const startAngle = currentAngle;
    const endAngle = currentAngle + sweep;
    currentAngle = endAngle;
    return {
      ...slice,
      sharePct: (share * 100).toFixed(1),
      startAngle,
      endAngle,
    };
  });

  const displayMainValue = activeSlice
    ? valueFormat === 'inr'
      ? formatINR(activeSlice.amountInr ?? activeSlice.value)
      : activeSlice.value.toLocaleString('en-IN')
    : centerValue ?? (valueFormat === 'inr' ? formatINR(total) : total.toLocaleString('en-IN'));

  const displayMainLabel = activeSlice
    ? `${activeSlice.label} (${total > 0 ? ((activeSlice.value / total) * 100).toFixed(1) : '0.0'}%)`
    : centerLabel ?? 'Total';

  return (
    <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)] m-0 truncate">{title}</h3>
          {subtitle && <p className="text-[11.5px] text-[var(--text-muted)] m-0 mt-0.5">{subtitle}</p>}
        </div>
      </div>

      {total <= 0 ? (
        <div className="py-8 text-center text-[12px] text-[var(--text-muted)] border border-dashed border-[var(--border-default)] rounded-[8px]">
          No non-zero records in current scope.
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <div className="relative w-[148px] h-[148px] shrink-0">
            <svg viewBox="0 0 160 160" className="w-full h-full overflow-visible" role="img" aria-label={title}>
              {computed.map((item) => {
                const isActive = hoveredKey === item.key;
                const outerR = isActive ? 74 : 70;
                const innerR = 45;
                return (
                  <path
                    key={item.key}
                    d={describeDonutArc(80, 80, outerR, innerR, item.startAngle, item.endAngle)}
                    fill={item.color}
                    stroke="var(--bg-surface)"
                    strokeWidth={2}
                    className={onSliceClick ? 'cursor-pointer transition-opacity' : 'transition-opacity'}
                    opacity={hoveredKey && !isActive ? 0.55 : 1}
                    onMouseEnter={() => setHoveredKey(item.key)}
                    onMouseLeave={() => setHoveredKey(null)}
                    onClick={() => onSliceClick?.(item)}
                  >
                    <title>{`${item.label}: ${item.sharePct}%`}</title>
                  </path>
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-4 text-center">
              <span className="text-[13px] font-bold text-[var(--text-primary)] tabular-nums leading-tight truncate max-w-full">
                {displayMainValue}
              </span>
              <span className="text-[10px] text-[var(--text-muted)] leading-tight mt-0.5 line-clamp-2">
                {displayMainLabel}
              </span>
            </div>
          </div>

          <div className="flex-1 w-full min-w-0 flex flex-col gap-1.5">
            {slices.map((slice) => {
              const pct = total > 0 ? ((slice.value / total) * 100).toFixed(1) : '0.0';
              const isActive = hoveredKey === slice.key;
              return (
                <button
                  key={slice.key}
                  type="button"
                  onMouseEnter={() => setHoveredKey(slice.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onSliceClick?.(slice)}
                  disabled={!onSliceClick && slice.value === 0}
                  className={`focus-ring w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] text-left transition-colors ${
                    isActive
                      ? 'bg-[var(--bg-subtle)]'
                      : 'hover:bg-[var(--bg-subtle)]/70'
                  } ${onSliceClick ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: slice.color }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                        {slice.label}
                      </div>
                      {slice.sublabel && (
                        <div className="text-[10.5px] text-[var(--text-muted)] truncate">{slice.sublabel}</div>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                      {valueFormat === 'inr'
                        ? formatINR(slice.amountInr ?? slice.value)
                        : (slice.count ?? slice.value).toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {pct}%{valueFormat === 'count' && slice.amountInr ? ` · ${formatINR(slice.amountInr)}` : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {footer && (
        <div className="pt-2 border-t border-[var(--border-default)] text-[11.5px] text-[var(--text-muted)]">
          {footer}
        </div>
      )}
    </div>
  );
}
