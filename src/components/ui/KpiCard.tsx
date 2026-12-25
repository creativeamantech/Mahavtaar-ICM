import type { ReactNode } from 'react';
import { HelpCircle } from 'lucide-react';
import { ErrorState } from './ErrorState';
import { LoadingState } from './LoadingState';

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
    return <LoadingState variant="kpi" label={`Loading ${label}`} />;
  }

  if (error) {
    return <ErrorState compact title={label} message={error} onRetry={onRetry} />;
  }

  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 transition-colors duration-150 ${
        onClick ? 'focus-ring cursor-pointer hover:border-[var(--brand-primary)]' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-[var(--text-muted)] inline-flex items-center gap-1.5 min-w-0">
          {accentColorVar && (
            <span
              style={{ backgroundColor: accentColorVar }}
              className="w-2 h-2 rounded-[2px] shrink-0"
              aria-hidden="true"
            />
          )}
          <span className="truncate">{label}</span>
          {definitionTooltip && (
            <span title={definitionTooltip} className="inline-flex text-[var(--text-muted)] shrink-0">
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
        <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums truncate">
          {secondaryValue}
        </div>
      )}
    </Tag>
  );
}
