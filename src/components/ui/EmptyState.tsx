import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] text-center flex flex-col items-center justify-center gap-3 ${
        compact ? 'py-7 px-4' : 'py-12 px-6'
      } ${className}`}
    >
      <span className="w-10 h-10 rounded-[8px] bg-[var(--bg-subtle)] border border-[var(--border-default)] text-[var(--text-muted)] inline-flex items-center justify-center shrink-0">
        {icon ?? <Inbox className="w-5 h-5" aria-hidden="true" />}
      </span>
      <div className="max-w-[420px]">
        <div className="text-[15px] font-semibold text-[var(--text-primary)]">{title}</div>
        {description && (
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {action && <div className="pt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
