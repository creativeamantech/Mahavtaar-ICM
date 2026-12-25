import type { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({
  title = 'Unable to load records',
  message,
  onRetry,
  retryLabel = 'Retry',
  compact = false,
  action,
  className = '',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] text-center flex flex-col items-center justify-center gap-3 ${
        compact ? 'p-4' : 'p-8 sm:p-10'
      } ${className}`}
    >
      <span
        style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}
        className="w-10 h-10 rounded-[8px] inline-flex items-center justify-center shrink-0"
      >
        <AlertTriangle className="w-5 h-5" aria-hidden="true" />
      </span>
      <div className="max-w-[460px]">
        <div className="text-[15px] font-semibold text-[var(--text-primary)]">{title}</div>
        <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0 leading-relaxed">{message}</p>
      </div>
      {(onRetry || action) && (
        <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
          {onRetry && (
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
