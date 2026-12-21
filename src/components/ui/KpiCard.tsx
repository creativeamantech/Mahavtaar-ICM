import type { ReactNode } from 'react';
import { AlertTriangle, HelpCircle, RefreshCw } from 'lucide-react';

export interface KpiCardProps {
  label: string;
  value: string;
  exactValueTooltip?: string;
  secondaryValue?: string;
  definitionTooltip?: string;
  accentColorVar?: string;
  icon?: ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onClick?: () => void;
}

export function KpiCard({
  label,
  value,
  exactValueTooltip,
  secondaryValue,
  definitionTooltip,
  accentColorVar,
  icon,
  loading = false,
  error = null,
  onRetry,
  onClick,
}: KpiCardProps) {
  if (loading) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 animate-pulse">
        <div className="h-3.5 w-24 rounded bg-[var(--bg-muted)] mb-3" />
        <div className="h-7 w-32 rounded bg-[var(--bg-muted)] mb-2" />
        <div className="h-3 w-20 rounded bg-[var(--bg-subtle)]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--status-danger-bg)] rounded-[8px] p-4 flex flex-col justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--status-danger-fg)]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </div>
        <p className="text-[12px] text-[var(--text-muted)] m-0">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="focus-ring inline-flex items-center gap-1 text-[12px] font-medium text-[var(--brand-primary)] hover:underline w-fit cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" /> Retry
          </button>
        )}
      </div>
    );
  }

  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      style={accentColorVar ? { borderTopColor: accentColorVar, borderTopWidth: '3px' } : undefined}
      className={`text-left w-full bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 transition-colors duration-150 ${
        onClick
          ? 'focus-ring cursor-pointer hover:border-[var(--brand-primary)]'
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-[var(--text-muted)] inline-flex items-center gap-1">
          <span>{label}</span>
          {definitionTooltip && (
            <span title={definitionTooltip} className="inline-flex text-[var(--text-muted)]">
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          )}
        </span>
        {icon && <span className="text-[var(--text-muted)] shrink-0">{icon}</span>}
      </div>
      <div
        title={exactValueTooltip}
        className="text-[22px] font-semibold leading-tight text-[var(--text-primary)] tabular-nums"
      >
        {value}
      </div>
      {secondaryValue && (
        <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">{secondaryValue}</div>
      )}
    </Tag>
  );
}
