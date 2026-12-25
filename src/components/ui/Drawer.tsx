import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface DrawerTab {
  key: string;
  label: string;
}

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  tabs?: DrawerTab[];
  activeTab?: string;
  onTabChange?: (key: string) => void;
  widthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  tabs,
  activeTab,
  onTabChange,
  widthClass = 'w-full sm:w-[560px] lg:w-[640px]',
  children,
  footer,
}: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0 bg-slate-950/50 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className={`relative z-10 w-full max-h-[92dvh] sm:max-h-full sm:h-full ${widthClass} bg-[var(--bg-surface)] border-t sm:border-t-0 sm:border-l border-[var(--border-default)] rounded-t-[12px] sm:rounded-none flex flex-col max-w-full`}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-9 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>

        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[var(--border-default)] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {subtitle && (
              <div className="text-[12px] text-[var(--text-muted)] truncate">{subtitle}</div>
            )}
            <h2 className="text-[16px] sm:text-[18px] font-semibold text-[var(--text-primary)] m-0 truncate">
              {title}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="focus-ring min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-[8px] border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {tabs && tabs.length > 0 && (
          <div
            role="tablist"
            className="flex items-center gap-1 px-4 sm:px-5 border-b border-[var(--border-default)] overflow-x-auto shrink-0"
          >
            {tabs.map((tab) => {
              const isActive = tab.key === activeTab;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onTabChange?.(tab.key)}
                  className={`focus-ring px-3 min-h-[44px] sm:min-h-[40px] text-[13px] font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}
