export type LoadingVariant = 'page' | 'kpi' | 'runway' | 'table' | 'cards';

export interface LoadingStateProps {
  variant?: LoadingVariant;
  rows?: number;
  columns?: number;
  label?: string;
  className?: string;
}

export function LoadingState({
  variant = 'page',
  rows = 5,
  columns = 5,
  label = 'Loading content…',
  className = '',
}: LoadingStateProps) {
  if (variant === 'kpi') {
    return (
      <div
        role="status"
        aria-label={label}
        className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 ${className}`}
      >
        <div className="skeleton-block h-3 w-24 mb-3" />
        <div className="skeleton-block h-6 w-32 mb-2" />
        <div className="skeleton-block h-3 w-20 opacity-70" />
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (variant === 'runway') {
    return (
      <div
        role="status"
        aria-label={label}
        className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] p-5 flex flex-col gap-4 ${className}`}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="skeleton-block h-4 w-48" />
          <div className="skeleton-block h-5 w-28" />
        </div>
        <div className="skeleton-block h-7 w-64" />
        <div className="skeleton-block h-2.5 w-full" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-default)]">
          <div className="skeleton-block h-10 w-full opacity-75" />
          <div className="skeleton-block h-10 w-full opacity-75" />
          <div className="skeleton-block h-10 w-full opacity-75" />
        </div>
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (variant === 'cards') {
    return (
      <div role="status" aria-label={label} className={`flex flex-col gap-2.5 ${className}`}>
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="skeleton-block h-4 w-36" />
              <div className="skeleton-block h-5 w-20" />
            </div>
            <div className="skeleton-block h-3 w-48 opacity-80" />
            <div className="flex gap-2 pt-1">
              <div className="skeleton-block h-9 flex-1 opacity-70" />
              <div className="skeleton-block h-9 flex-1 opacity-70" />
            </div>
          </div>
        ))}
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (variant === 'table') {
    return (
      <div
        role="status"
        aria-label={label}
        className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden ${className}`}
      >
        <div className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] px-3.5 py-2.5 grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }).map((_, c) => (
            <div key={c} className="skeleton-block h-3 w-20 opacity-80" />
          ))}
        </div>
        <div className="divide-y divide-[var(--border-default)]">
          {Array.from({ length: rows }).map((_, r) => (
            <div
              key={r}
              className="px-3.5 py-3 grid gap-3"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: columns }).map((_, c) => (
                <div key={c} className="skeleton-block h-3.5 w-full max-w-[120px] opacity-75" />
              ))}
            </div>
          ))}
        </div>
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div role="status" aria-label={label} className={`flex flex-col gap-4 max-w-[1280px] ${className}`}>
      <div className="flex flex-col gap-2">
        <div className="skeleton-block h-6 w-56" />
        <div className="skeleton-block h-3.5 w-80 max-w-full opacity-75" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <LoadingState variant="kpi" />
        <LoadingState variant="kpi" />
        <LoadingState variant="kpi" />
        <LoadingState variant="kpi" />
      </div>
      <LoadingState variant="table" rows={4} columns={4} />
      <span className="sr-only">{label}</span>
    </div>
  );
}
